// The local bridge. The extension's background worker syncs sessions here, agents read
// findings back from here, and Jev prediction runs here so the key never touches a page.
import { createServer } from 'node:http';
import { analyze, summarize } from './analyze.mjs';
import { predictClicks } from './jev.mjs';
import { renderReport } from './report.mjs';

const VERSION = '0.1.0';

function readBody(req, limit = 40 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('too large')); req.destroy(); } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export function reportMeta(store) {
  const doc = store.personas();
  const cfg = store.config();
  return {
    project: cfg.title || (doc.product && doc.product.name ? doc.product.name + ' synthetic user test' : cfg.project),
    title: cfg.reportTitle,
    lede: cfg.lede,
    stageOrder: cfg.stageOrder,
    pendingStages: cfg.pendingStages,
    pendingNote: cfg.pendingNote,
    headlineStat: cfg.headlineStat,
    baseline: doc.baseline_from_early_testers ? flattenBaseline(doc.baseline_from_early_testers) : null,
    baselineNote: doc.baseline_from_early_testers && doc.baseline_from_early_testers.window ? `Real accounts, ${doc.baseline_from_early_testers.window}.` : null,
  };
}
function flattenBaseline(b) {
  const out = {};
  for (const [k, v] of Object.entries(b)) {
    if (k === 'window') continue;
    if (typeof v === 'number') out[k] = k.includes('rate') ? Math.round(v * 100) + '%' : v;
    else if (typeof v === 'string') out[k] = v;
  }
  return out;
}

export function startBridge({ store, port = 4317, host = '127.0.0.1', log = () => {}, driver = null }) {
  const server = createServer(async (req, res) => {
    // Only this machine's tools and the extension may talk to the bridge. A web page may not.
    const origin = req.headers.origin;
    if (origin && !origin.startsWith('chrome-extension://')) {
      res.writeHead(403).end();
      return;
    }
    const send = (code, body, type = 'application/json') => {
      const headers = { 'Content-Type': type, 'Cache-Control': 'no-store' };
      if (origin) headers['Access-Control-Allow-Origin'] = origin;
      res.writeHead(code, headers);
      res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
    };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': origin || '*',
        'Access-Control-Allow-Methods': 'GET,POST',
        'Access-Control-Allow-Headers': 'Content-Type',
      }).end();
      return;
    }
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;
    try {
      if (req.method === 'GET' && path === '/health') return send(200, { ok: true, version: VERSION });
      if (req.method === 'GET' && path === '/config') {
        const c = store.config();
        return send(200, { store: c.store, project: c.project, sites: c.sites || [], version: VERSION });
      }
      if (req.method === 'GET' && path === '/personas') return send(200, store.personas());
      if (req.method === 'GET' && path === '/events') return send(200, store.events(Number(url.searchParams.get('after')) || 0));
      if (req.method === 'GET' && path === '/summary') {
        const a = analyze(store.events().events, store.personas().personas);
        return url.searchParams.get('format') === 'json' ? send(200, a) : send(200, summarize(a), 'text/plain; charset=utf-8');
      }
      if (req.method === 'GET' && path === '/report') {
        return send(200, renderReport({ events: store.events().events, personas: store.personas().personas, meta: reportMeta(store), store }), 'text/html; charset=utf-8');
      }
      if (req.method === 'POST' && path === '/events') {
        const body = JSON.parse((await readBody(req)).toString('utf8'));
        const added = store.append(Array.isArray(body) ? body : body.events);
        if (!store.personas().personas.length && body.personas) store.mergePersonas(body.personas);
        if (added) log(`+${added} events`);
        return send(200, { ok: true, added });
      }
      if (req.method === 'POST' && path === '/do') {
        if (!driver) return send(409, { ok: false, error: 'The bridge was started without a test browser. Start it with: serve --browser' });
        const body = JSON.parse((await readBody(req)).toString('utf8'));
        return send(200, { ok: true, results: await driver.run(Array.isArray(body) ? body : body.actions || []) });
      }
      if (req.method === 'POST' && path === '/predict') {
        const body = JSON.parse((await readBody(req)).toString('utf8'));
        let persona = body.persona;
        if (typeof persona === 'string') persona = store.personas().personas.find((p) => p.id === persona) || persona;
        return send(200, await predictClicks({ persona, context: body.context, elements: body.elements, model: body.model }));
      }
      if (req.method === 'POST' && path.startsWith('/shots/')) {
        store.saveShot(decodeURIComponent(path.slice(7)), await readBody(req));
        return send(200, { ok: true });
      }
      if (req.method === 'POST' && path === '/pages') {
        const page = url.searchParams.get('page');
        store.savePage(page, await readBody(req), { w: Number(url.searchParams.get('w')), h: Number(url.searchParams.get('h')) });
        log(`captured ${page}`);
        return send(200, { ok: true });
      }
      if (req.method === 'POST' && path === '/pages/rects') {
        const body = JSON.parse((await readBody(req)).toString('utf8'));
        store.patchPage(body.page, { rects: body.rects || {} });
        return send(200, { ok: true });
      }
      send(404, { ok: false, error: 'not found' });
    } catch (e) {
      send(500, { ok: false, error: String(e.message || e) });
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve(server));
  });
}
