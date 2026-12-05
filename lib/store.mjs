// File store for one project: events as JSON lines, personas, enabled sites and screenshots.
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { randomBytes, createHash } from 'node:crypto';
import { join, resolve } from 'node:path';

const readJson = (file, fallback) => {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; }
};

export function openStore(dir = '.synthtest') {
  const root = resolve(dir);
  mkdirSync(join(root, 'shots'), { recursive: true });
  mkdirSync(join(root, 'pages'), { recursive: true });
  const files = {
    events: join(root, 'events.jsonl'),
    config: join(root, 'config.json'),
    personas: join(root, 'personas.json'),
    pages: join(root, 'pages', 'index.json'),
  };

  let config = readJson(files.config, null);
  if (!config) {
    config = { store: randomBytes(6).toString('hex'), project: 'default', sites: [] };
    writeFileSync(files.config, JSON.stringify(config, null, 2));
  }

  let events = [];
  let ids = new Set();
  let size = -1;
  function refresh() {
    const now = existsSync(files.events) ? statSync(files.events).size : 0;
    if (now === size) return;
    size = now;
    events = [];
    ids = new Set();
    if (!now) return;
    for (const line of readFileSync(files.events, 'utf8').split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const e = JSON.parse(line);
        if (e && e.id && !ids.has(e.id)) { ids.add(e.id); events.push(e); }
      } catch { /* skip a torn line */ }
    }
  }
  refresh();

  const pageFile = (page) => createHash('sha1').update(page).digest('hex').slice(0, 16) + '.jpg';

  return {
    root,
    config: () => (config = readJson(files.config, config)),
    setConfig(patch) {
      config = Object.assign(readJson(files.config, config), patch);
      writeFileSync(files.config, JSON.stringify(config, null, 2));
      return config;
    },
    personas: () => readJson(files.personas, { personas: [] }),
    setPersonas(doc) {
      const next = Array.isArray(doc) ? { personas: doc } : doc;
      writeFileSync(files.personas, JSON.stringify(next, null, 2));
      return next.personas.length;
    },
    mergePersonas(list) {
      const doc = readJson(files.personas, { personas: [] });
      const have = new Set(doc.personas.map((p) => p.id));
      const fresh = (list || []).filter((p) => p && p.id && !have.has(p.id));
      if (fresh.length) {
        doc.personas.push(...fresh);
        writeFileSync(files.personas, JSON.stringify(doc, null, 2));
      }
      return fresh.length;
    },
    append(list) {
      refresh();
      const fresh = (list || []).filter((e) => e && e.id && !ids.has(e.id));
      if (!fresh.length) return 0;
      appendFileSync(files.events, fresh.map((e) => JSON.stringify(e)).join('\n') + '\n');
      refresh();
      return fresh.length;
    },
    /** Keep only events the predicate accepts. */
    rewrite(keep) {
      refresh();
      const kept = events.filter(keep);
      writeFileSync(files.events, kept.length ? kept.map((e) => JSON.stringify(e)).join('\n') + '\n' : '');
      size = -1;
      refresh();
      return kept.length;
    },
    events(after = 0) {
      refresh();
      return { events: events.slice(after), cursor: events.length };
    },
    saveShot(id, buf) {
      writeFileSync(join(root, 'shots', id.replace(/[^a-z0-9_-]/gi, '') + '.jpg'), buf);
    },
    shot(id) {
      const file = join(root, 'shots', id.replace(/[^a-z0-9_-]/gi, '') + '.jpg');
      return existsSync(file) ? readFileSync(file) : null;
    },
    shotIds: () => readdirSync(join(root, 'shots')).filter((f) => f.endsWith('.jpg')).map((f) => f.slice(0, -4)),
    savePage(page, buf, meta) {
      const index = readJson(files.pages, {});
      index[page] = Object.assign({ file: pageFile(page), captured: new Date().toISOString() }, meta);
      writeFileSync(join(root, 'pages', index[page].file), buf);
      writeFileSync(files.pages, JSON.stringify(index));
    },
    patchPage(page, patch) {
      const index = readJson(files.pages, {});
      if (!index[page]) return false;
      Object.assign(index[page], patch);
      writeFileSync(files.pages, JSON.stringify(index));
      return true;
    },
    pages() {
      const index = readJson(files.pages, {});
      const out = {};
      for (const [page, meta] of Object.entries(index)) {
        const file = join(root, 'pages', meta.file);
        if (existsSync(file)) out[page] = Object.assign({}, meta, { path: file });
      }
      return out;
    },
  };
}
