#!/usr/bin/env node
// SynthTest command line. Zero dependencies, Node 22 or newer.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from '../lib/store.mjs';
import { startBridge, reportMeta } from '../lib/server.mjs';
import { analyze, summarize } from '../lib/analyze.mjs';
import { renderReport } from '../lib/report.mjs';
import { predictClicks } from '../lib/jev.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function parse(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) out[a.slice(2)] = true;
      else { out[a.slice(2)] = next; i++; }
    } else out._.push(a);
  }
  return out;
}
const args = parse(process.argv.slice(2));
const cmd = args._[0];
const store = () => openStore(args.dir || process.env.SYNTHTEST_DIR || '.synthtest');
const readInput = (file) => (file && file !== '-' ? readFileSync(file, 'utf8') : readFileSync(0, 'utf8'));
const originOf = (v) => new URL(/^https?:/.test(v) ? v : 'https://' + v).origin;

function parseEvents(text) {
  try {
    const data = JSON.parse(text);
    return { events: Array.isArray(data) ? data : data.events || [], personas: data.personas };
  } catch {
    return { events: text.split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l)) };
  }
}

/** `goto url + click 10 20 + type "hello" + shot` becomes a list of action objects. */
function parseActions(tokens) {
  const groups = [[]];
  for (const t of tokens) {
    if (t === '+') groups.push([]);
    else if (t === '--port' || t === '--dir') break;
    else groups[groups.length - 1].push(t);
  }
  return groups.filter((g) => g.length).map(([name, ...rest]) => {
    const n = rest.map(Number);
    switch (name) {
      case 'goto': return { do: 'goto', url: rest[0] };
      case 'click': return { do: 'click', x: n[0], y: n[1], count: n[2] || 1 };
      case 'move': return { do: 'move', x: n[0], y: n[1] };
      case 'type': return { do: 'type', text: rest[0], wpm: n[1] || undefined };
      case 'paste': return { do: 'paste', text: rest[0] };
      case 'key': return { do: 'key', key: rest[0] };
      case 'scroll': return rest.length >= 3 ? { do: 'scroll', x: n[0], y: n[1], dy: n[2] } : { do: 'scroll', dy: n[0] };
      case 'wait': return { do: 'wait', ms: n[0] };
      case 'size': return { do: 'size', w: n[0], h: n[1], mobile: rest[2] === 'mobile' };
      case 'shot': return { do: 'shot', file: rest[0] && rest[0] !== 'full' ? rest[0] : undefined, full: rest.includes('full') };
      case 'eval': return { do: 'eval', js: rest.join(' ') };
      case 'tab': return { do: 'tab', i: n[0] };
      case 'capture': return { do: 'capture', label: rest[0] };
      case 'fresh': return { do: 'fresh', origin: rest[0] };
      default: return { do: name };
    }
  });
}

const HELP = `synthtest <command> [--dir .synthtest]

  serve [--port 4317]            Run the local bridge the extension syncs with
  serve --browser [url] [--size 1280x800] [--headless] [--profile dir]
                                 Also open a dedicated test browser with the recorder built in
  do <action> [+ <action> ...]   Drive the test browser: goto, click x y, move x y, type "text",
                                 paste "text", key Enter, scroll dy, wait ms, size w h [mobile],
                                 shot [file] [full], capture [label], fresh, eval <js>, text, url, back, reload, tabs, tab n
  handoff "<what to do>" [--hint "..."] [--wait seconds]
                                 Ask the person to do a step in the test browser (sign in, enter a code)
                                 and wait until they press Continue
  personas <file.json>           Load a persona set into the project
  allow <origin> [...]           Enable sites for recording (the extension picks this up by itself)
  ingest [file|-]                Add exported events (JSON or JSON lines) to the project
  predict --persona <id> --elements <file> [--page <url>] [--goal "..."] [--step "..."] [--store]
                                 Rank a page's controls for a persona with Jev
  summary [--json]               Print the funnel and ranked findings
  report [--out report.html] [--fragment]
                                 Write the static report
  paths                          Print where the extension and the injectable recorder live
`;

async function main() {
  switch (cmd) {
    case 'serve': {
      const s = store();
      if (args.project) s.setConfig({ project: args.project });
      const port = Number(args.port) || 4317;
      const log = (m) => console.log(new Date().toISOString().slice(11, 19), m);
      let driver = null;
      if (args.browser) {
        const { startDriver } = await import('../lib/driver.mjs');
        const size = String(args.size || '1280x800').split('x').map(Number);
        driver = await startDriver({
          store: s, log, size, headless: !!args.headless, chrome: args.chrome, profile: args.profile,
          url: typeof args.browser === 'string' ? args.browser : 'about:blank',
        });
      }
      await startBridge({ store: s, port, log, driver });
      console.log(`SynthTest bridge on http://127.0.0.1:${port}`);
      console.log(`Project "${s.config().project}" in ${s.root}`);
      console.log(`Report: http://127.0.0.1:${port}/report`);
      if (driver) console.log(`Test browser profile: ${driver.profile}`);
      break;
    }
    case 'do': {
      // Actions for the test browser: `do goto example.com + wait 800 + shot`, or --json '[{"do":"click","x":10,"y":20}]'
      const actions = args.json ? JSON.parse(args.json) : args.file ? JSON.parse(readFileSync(args.file, 'utf8')) : parseActions(process.argv.slice(3));
      const res = await fetch(`http://127.0.0.1:${Number(args.port) || 4317}/do`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actions }),
      });
      const out = await res.json();
      console.log(JSON.stringify(out.results || out, null, 1));
      if (!out.ok || (out.results || []).some((r) => r.error)) process.exitCode = 1;
      break;
    }
    case 'handoff': {
      // Ask the person at the keyboard to do a step the agent must not do, then wait for them.
      //   handoff "Sign in with a test account" [--hint "..."] [--title "..."] [--wait 1800]
      const base = `http://127.0.0.1:${Number(args.port) || 4317}/do`;
      const call = async (actions) => (await (await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actions }) })).json()).results || [];
      const reason = args._.slice(1).join(' ');
      if (reason) {
        const [first] = await call([{ do: 'handoff', reason, hint: typeof args.hint === 'string' ? args.hint : undefined, title: typeof args.title === 'string' ? args.title : undefined }]);
        if (!first || first.error) throw new Error(first ? first.error : 'The bridge did not answer.');
        console.log('Waiting for the person in the test browser.');
      }
      const deadline = Date.now() + (Number(args.wait) || 1800) * 1000;
      let last = { pending: true };
      while (last.pending && Date.now() < deadline) {
        [last] = await call([{ do: 'await-handoff', ms: 180000 }]);
        if (!last || last.error) throw new Error(last ? last.error : 'The bridge did not answer.');
      }
      console.log(JSON.stringify(last.pending ? { result: 'timeout', reason: last.reason } : { result: last.result, url: last.url }));
      if (last.pending) process.exitCode = 2;
      break;
    }
    case 'personas': {
      const doc = JSON.parse(readFileSync(args._[1], 'utf8'));
      const s = store();
      const n = s.setPersonas(doc);
      if (doc.project) s.setConfig({ project: doc.project });
      console.log(`Loaded ${n} personas.`);
      break;
    }
    case 'allow': {
      const s = store();
      const sites = new Set(s.config().sites || []);
      for (const v of args._.slice(1)) sites.add(originOf(v));
      s.setConfig({ sites: [...sites] });
      console.log('Enabled sites:\n  ' + [...sites].join('\n  '));
      break;
    }
    case 'ingest': {
      const s = store();
      const { events, personas } = parseEvents(readInput(args._[1]));
      const added = s.append(events);
      if (personas) s.mergePersonas(personas);
      console.log(`Added ${added} of ${events.length} events. Project now holds ${s.events().cursor}.`);
      break;
    }
    case 'predict': {
      const s = store();
      const persona = s.personas().personas.find((p) => p.id === args.persona);
      if (!persona) throw new Error(`No persona "${args.persona}" in this project. Load a persona file first.`);
      const elements = JSON.parse(readInput(args.elements));
      const page = args.page ? new URL(args.page) : null;
      const out = await predictClicks({
        persona, elements,
        context: { title: args.title, path: page ? page.pathname : undefined, goal: args.goal, step: args.step, summary: args.summary },
      });
      if (out.ok && args.store && page) {
        const batch = 'b' + Date.now().toString(36);
        const events = out.predictions.filter((p) => p.p >= 0.005).map((p, n) => ({
          v: 1, id: `${batch}-${n}`, ts: Date.now(), type: 'predict', layer: 'predicted', batch, source: 'jev',
          run: 'predicted', persona: persona.id, step: args.step || null, p: +p.p.toFixed(4),
          origin: page.origin, path: page.pathname, page: page.origin + page.pathname,
          target: { selector: p.selector, tag: p.tag, text: p.text, rx: 0.5, ry: 0.5 },
        }));
        s.append(events);
        out.stored = events.length;
      }
      console.log(JSON.stringify(out, null, 2));
      break;
    }
    case 'summary': {
      const s = store();
      const a = analyze(s.events().events, s.personas().personas);
      console.log(args.json ? JSON.stringify(a, null, 2) : summarize(a));
      break;
    }
    case 'report': {
      const s = store();
      const meta = reportMeta(s);
      if (args.title) meta.project = args.title;
      const html = renderReport({ events: s.events().events, personas: s.personas().personas, meta, store: s, fragment: !!args.fragment });
      const out = resolve(args.out || join(s.root, 'report.html'));
      writeFileSync(out, html);
      console.log(`Report written to ${out}`);
      break;
    }
    case 'paths': {
      console.log(`extension: ${join(ROOT, 'extension')}`);
      console.log(`recorder:  ${join(ROOT, 'extension', 'recorder.js')}`);
      console.log(`overlay:   ${join(ROOT, 'extension', 'overlay.js')}`);
      break;
    }
    default:
      console.log(HELP);
      if (cmd && cmd !== 'help') process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});
