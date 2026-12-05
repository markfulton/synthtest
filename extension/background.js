/* SynthTest background worker.
 * Owns storage, the list of enabled sites, content script registration, screenshots and
 * the connection to the local bridge. Pages never reach the bridge themselves.
 */
const DEFAULTS = {
  cfg: { bridge: 'http://127.0.0.1:4317', sites: [], allSites: false },
  events: [],
  personas: [],
  run: null,
  handoff: null,
  lastHandoff: null,
  prefs: { overlay: false, layers: {}, personas: null, panel: true },
  pending: [],
  cursor: 0,
  store: null,
};
const HOST_ID = '__synthtest-root';

let mem = null;
let chain = Promise.resolve();
const serial = (fn) => (chain = chain.then(fn, fn));

async function load() {
  if (!mem) {
    const got = await chrome.storage.local.get(Object.keys(DEFAULTS));
    mem = structuredClone(DEFAULTS);
    for (const k of Object.keys(DEFAULTS)) if (got[k] !== undefined) mem[k] = got[k];
    mem.cfg = Object.assign({}, DEFAULTS.cfg, mem.cfg);
  }
  return mem;
}
async function save(keys, src, bump) {
  const out = {};
  for (const k of keys) out[k] = mem[k];
  if (bump) out.rev = { n: Date.now(), src: src == null ? null : src };
  await chrome.storage.local.set(out);
}
const allowed = (origin) => mem.cfg.allSites || mem.cfg.sites.includes(origin);

// ------------------------------------------------------------ content scripts
async function syncScripts() {
  const ids = ['ph-relay', 'ph-main'];
  try { await chrome.scripting.unregisterContentScripts({ ids }); } catch (_) {}
  const matches = mem.cfg.allSites ? ['http://*/*', 'https://*/*'] : mem.cfg.sites.map((o) => o + '/*');
  if (!matches.length) return;
  await chrome.scripting.registerContentScripts([
    { id: 'ph-relay', js: ['relay.js'], matches, runAt: 'document_start', world: 'ISOLATED' },
    { id: 'ph-main', js: ['mode.js', 'recorder.js', 'overlay.js'], matches, runAt: 'document_start', world: 'MAIN' },
  ]);
}
async function injectNow(tabId) {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['relay.js'] });
    await chrome.scripting.executeScript({ target: { tabId }, files: ['mode.js', 'recorder.js', 'overlay.js'], world: 'MAIN' });
  } catch (_) {}
}
async function setSite(origin, on) {
  const has = mem.cfg.sites.includes(origin);
  if (on && !has) mem.cfg.sites.push(origin);
  if (!on && has) mem.cfg.sites = mem.cfg.sites.filter((o) => o !== origin);
  await save(['cfg']);
  await syncScripts();
}

/** What the menu shows about the site in the active tab: who has been here and what they found. */
function summarizeSite(origin) {
  const out = { clicks: 0, findings: 0, personas: [] };
  if (!origin) return out;
  const people = new Map();
  for (const e of mem.events) {
    if (e.origin !== origin || !e.persona || e.type === 'predict' || e.type === 'screen') continue;
    if (!people.has(e.persona)) {
      const p = mem.personas.find((x) => x.id === e.persona) || {};
      people.set(e.persona, { id: e.persona, name: p.name || e.persona, color: p.color || null, findings: 0, outcome: null });
    }
    const who = people.get(e.persona);
    if (e.type === 'click') out.clicks++;
    if (e.type === 'note') { out.findings++; who.findings++; }
    if (e.type === 'stop') who.outcome = e.outcome || null;
  }
  out.personas = [...people.values()];
  return out;
}

// --------------------------------------------------------------------- bridge
async function bridge(path, init) {
  const res = await fetch(mem.cfg.bridge + path, Object.assign({ signal: AbortSignal.timeout(2500) }, init));
  if (!res.ok) throw new Error('bridge ' + res.status);
  return res.json();
}
const postJson = (path, body) =>
  bridge(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

async function flushBridge() {
  if (!mem.pending.length) return true;
  const ids = new Set(mem.pending);
  const batch = mem.events.filter((e) => ids.has(e.id));
  try {
    await postJson('/events', { events: batch, personas: mem.personas });
    mem.pending = mem.pending.filter((id) => !ids.has(id));
    await save(['pending']);
    return true;
  } catch (_) {
    return false;
  }
}

let lastPull = 0;
let bridgeOk = false;
async function pullBridge(force) {
  // Back off when the bridge is not running so ordinary browsing does not poll localhost.
  if (!force && Date.now() - lastPull < (bridgeOk ? 4000 : 60000)) return { ok: bridgeOk };
  lastPull = Date.now();
  try {
    const cfg = await bridge('/config');
    bridgeOk = true;
    if (cfg.store !== mem.store) { mem.store = cfg.store; mem.cursor = 0; }
    let sitesChanged = false;
    for (const o of cfg.sites || []) if (!mem.cfg.sites.includes(o)) { mem.cfg.sites.push(o); sitesChanged = true; }
    const pers = await bridge('/personas');
    const personasChanged = Array.isArray(pers.personas) && pers.personas.length && JSON.stringify(pers.personas) !== JSON.stringify(mem.personas);
    if (personasChanged) mem.personas = pers.personas;
    const got = await bridge('/events?after=' + mem.cursor);
    const have = new Set(mem.events.map((e) => e.id));
    const fresh = (got.events || []).filter((e) => !have.has(e.id));
    mem.events.push(...fresh);
    mem.cursor = got.cursor;
    await save(['cfg', 'personas', 'events', 'cursor', 'store'], null, fresh.length > 0 || personasChanged);
    if (sitesChanged) await syncScripts();
    await flushBridge();
    return { ok: true, added: fresh.length, project: cfg.project };
  } catch (_) {
    bridgeOk = false;
    return { ok: false };
  }
}

// ---------------------------------------------------------------- screenshots
let lastShot = 0;
async function grab(windowId) {
  const wait = 600 - (Date.now() - lastShot);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastShot = Date.now();
  const url = await chrome.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality: 80 });
  return createImageBitmap(await (await fetch(url)).blob());
}

/** Crop the element a finding points at, with some context, and hand it to the bridge as evidence. */
async function captureEvidence(tab, payload) {
  if (!bridgeOk) return { ok: false };
  const bmp = await grab(tab.windowId);
  const dpr = payload.dpr || 1;
  const pad = 36;
  const r = payload.rect;
  const sx = Math.max(0, (r.x - pad) * dpr);
  const sy = Math.max(0, (r.y - pad) * dpr);
  const sw = Math.min(bmp.width - sx, (r.w + pad * 2) * dpr);
  const sh = Math.min(bmp.height - sy, (r.h + pad * 2) * dpr);
  if (sw < 4 || sh < 4) return { ok: false };
  const scale = Math.min(1, 760 / sw);
  const canvas = new OffscreenCanvas(Math.round(sw * scale), Math.round(sh * scale));
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bmp, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = '#ff3d71';
  ctx.lineWidth = 3;
  ctx.strokeRect((r.x * dpr - sx) * scale, (r.y * dpr - sy) * scale, r.w * dpr * scale, r.h * dpr * scale);
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.75 });
  await bridge('/shots/' + encodeURIComponent(payload.id), { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
  return { ok: true };
}

/** Scroll the page top to bottom and stitch one tall image for the static report. */
async function capturePage(tab) {
  const tabId = tab.id;
  const run = (func, args, world) =>
    chrome.scripting.executeScript({ target: { tabId }, func, args: args || [], world: world || 'ISOLATED' }).then((r) => r[0] && r[0].result);
  const page = await run(() => (window.synthtest ? window.synthtest.status().page : location.origin + location.pathname), [], 'MAIN');
  const m = await run((hostId) => {
    const host = document.getElementById(hostId);
    if (host) host.style.display = 'none';
    const se = document.scrollingElement || document.documentElement;
    return { w: window.innerWidth, h: window.innerHeight, total: se.scrollHeight, y: se.scrollTop, dpr: window.devicePixelRatio || 1 };
  }, [HOST_ID]);
  const total = Math.min(m.total, 14000);
  const scale = Math.min(1, 1280 / (m.w * m.dpr)) * m.dpr;
  const canvas = new OffscreenCanvas(Math.round(m.w * scale), Math.round(total * scale));
  const ctx = canvas.getContext('2d');
  try {
    for (let i = 0, y = 0; y < total; i++, y += m.h) {
      const top = Math.max(0, Math.min(y, total - m.h));
      await run((to, hideFixed) => {
        window.scrollTo(0, to);
        if (!hideFixed) return;
        for (const el of document.querySelectorAll('body *')) {
          const pos = getComputedStyle(el).position;
          if ((pos === 'fixed' || pos === 'sticky') && el.dataset.phHid === undefined) {
            el.dataset.phHid = el.style.visibility || '';
            el.style.visibility = 'hidden';
          }
        }
      }, [top, i > 0]);
      await new Promise((r) => setTimeout(r, 350));
      const bmp = await grab(tab.windowId);
      ctx.drawImage(bmp, 0, 0, bmp.width, bmp.height, 0, Math.round(top * scale), canvas.width, Math.round(m.h * scale));
    }
  } finally {
    await run((hostId, y) => {
      for (const el of document.querySelectorAll('[data-ph-hid]')) {
        el.style.visibility = el.dataset.phHid;
        delete el.dataset.phHid;
      }
      window.scrollTo(0, y);
      const host = document.getElementById(hostId);
      if (host) host.style.display = '';
    }, [HOST_ID, m.y]);
  }
  const rects = await run(() => {
    const out = {};
    const c = window.synthtest && window.synthtest._core;
    if (!c) return out;
    const key = c.pageKey();
    for (const e of c.state.events) {
      if (e.page !== key || !e.target) continue;
      const el = c.resolve(e.target);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width && r.height) out[e.id] = [Math.round(r.left + window.scrollX), Math.round(r.top + window.scrollY), Math.round(r.width), Math.round(r.height)];
    }
    return out;
  }, [], 'MAIN');
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
  await bridge(`/pages?page=${encodeURIComponent(page)}&w=${m.w}&h=${total}`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
  await postJson('/pages/rects', { page, rects: rects || {} });
  return { ok: true, page, height: total };
}

// ------------------------------------------------------------------- messages
async function handle(msg, sender) {
  await load();
  const p = msg.payload || {};
  const tab = sender.tab;
  const src = tab ? tab.id : null;
  const origin = tab && sender.url ? new URL(sender.url).origin : msg.origin;

  switch (msg.op) {
    case 'hello':
      return { allowed: allowed(origin), tabId: src, run: mem.run, personas: mem.personas, prefs: mem.prefs, handoff: mem.handoff, lastHandoff: mem.lastHandoff };
    case 'load':
      if (!allowed(origin)) return { events: [] };
      return { events: mem.events.filter((e) => e.origin === origin), personas: mem.personas, run: mem.run, handoff: mem.handoff, lastHandoff: mem.lastHandoff };
    case 'append': {
      if (!allowed(origin)) return { ok: false };
      const have = new Set(mem.events.map((e) => e.id));
      const fresh = (p.events || []).filter((e) => e && e.id && !have.has(e.id));
      mem.events.push(...fresh);
      mem.pending.push(...fresh.map((e) => e.id));
      await save(['events', 'pending'], src, true);
      flushBridge();
      return { ok: true, added: fresh.length };
    }
    case 'meta':
      if (!allowed(origin)) return { ok: false };
      if ('run' in p) mem.run = p.run;
      if (p.prefs) mem.prefs = p.prefs;
      if ('handoff' in p) mem.handoff = p.handoff;
      if ('lastHandoff' in p) mem.lastHandoff = p.lastHandoff;
      if (Array.isArray(p.personas)) mem.personas = p.personas;
      await save(['run', 'prefs', 'personas', 'handoff', 'lastHandoff'], src, true);
      return { ok: true };
    case 'clear': {
      const scoped = (e) => (p.all ? true : e.origin === (p.origin || origin));
      const match = (e) => scoped(e) && (p.run ? e.run === p.run : p.persona ? e.persona === p.persona : p.layer ? e.layer === p.layer : true);
      mem.events = mem.events.filter((e) => !match(e));
      const left = new Set(mem.events.map((e) => e.id));
      mem.pending = mem.pending.filter((id) => left.has(id));
      if (p.all) mem.run = null;
      await save(['events', 'pending', 'run'], msg.popup ? null : src, true);
      return { ok: true, events: mem.events.length };
    }
    case 'capture':
      return captureEvidence(tab, p).catch(() => ({ ok: false }));
    case 'predict':
      return postJson('/predict', p).catch((e) => ({ ok: false, error: String(e.message || e) }));

    // ---- popup only
    case 'state': {
      const sync = await pullBridge(false);
      const byPersona = {};
      for (const e of mem.events) if (e.persona) byPersona[e.persona] = (byPersona[e.persona] || 0) + 1;
      return {
        cfg: mem.cfg, run: mem.run, prefs: mem.prefs, handoff: mem.handoff, personas: mem.personas.map((x) => ({ id: x.id, name: x.name, color: x.color })),
        events: mem.events.length, pending: mem.pending.length, byPersona, bridge: sync.ok, project: sync.project || null,
        enabled: p.origin ? allowed(p.origin) : false,
        here: summarizeSite(p.origin),
      };
    }
    case 'site':
      await setSite(p.origin, p.on);
      if (p.on && p.tabId) await injectNow(p.tabId);
      return { ok: true };
    case 'config':
      Object.assign(mem.cfg, p);
      await save(['cfg']);
      await syncScripts();
      return { ok: true, sync: await pullBridge(true) };
    case 'sync':
      return pullBridge(true);
    case 'export':
      return { schema: 'synthtest/events@1', exported: new Date().toISOString(), personas: mem.personas, events: mem.events };
    case 'import': {
      const have = new Set(mem.events.map((e) => e.id));
      const fresh = (p.events || []).filter((e) => e && e.id && !have.has(e.id));
      mem.events.push(...fresh);
      mem.pending.push(...fresh.map((e) => e.id));
      const personaIds = new Set(mem.personas.map((x) => x.id));
      for (const x of p.personas || []) if (x && x.id && !personaIds.has(x.id)) mem.personas.push(x);
      await save(['events', 'pending', 'personas'], null, true);
      flushBridge();
      return { ok: true, added: fresh.length };
    }
    case 'capturePage': {
      const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!active) return { ok: false, error: 'No active tab.' };
      if (!(await pullBridge(true)).ok) return { ok: false, error: 'The bridge is not running, so there is nowhere to save the capture.' };
      return capturePage(active).catch((e) => ({ ok: false, error: String(e.message || e) }));
    }
    default:
      return { ok: false, error: 'unknown op' };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (!msg || !msg.ph) return false;
  // Page-originated messages may only use the page ops.
  const pageOps = ['hello', 'load', 'append', 'meta', 'clear', 'capture', 'predict'];
  if (sender.tab && !pageOps.includes(msg.op)) { respond({ ok: false }); return false; }
  const slow = msg.op === 'capture' || msg.op === 'capturePage' || msg.op === 'predict';
  const work = () => handle(msg, sender).catch((e) => ({ ok: false, error: String(e && e.message ? e.message : e) }));
  (slow ? load().then(work) : serial(work)).then(respond);
  return true;
});

// A site the bridge has just allowed becomes live on its next navigation, without the popup.
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status !== 'complete' || !tab.url || !/^https?:/.test(tab.url)) return;
  serial(async () => {
    await load();
    const origin = new URL(tab.url).origin;
    if (allowed(origin)) return;
    await pullBridge(false);
    if (allowed(origin)) await injectNow(tabId);
  });
});

chrome.alarms.create('ph-sync', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === 'ph-sync') serial(async () => { await load(); await pullBridge(true); });
});
chrome.runtime.onInstalled.addListener((details) => {
  // First install: open the short guide so the menu is not a mystery.
  if (details.reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('help.html') });
  serial(async () => { await load(); await syncScripts(); await pullBridge(true); });
});
chrome.runtime.onStartup.addListener(() => serial(async () => { await load(); await syncScripts(); await pullBridge(true); }));
