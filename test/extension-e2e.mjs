// End-to-end check of the extension in a real Chromium browser.
//
// Start a bridge whose project allows the test site, launch a browser that still accepts
// --load-extension (Edge, Chromium, Chrome for Testing) with remote debugging, then run:
//   node test/extension-e2e.mjs --port 9389 --url https://example.com/
//
// It confirms the extension enabled the site from the bridge, the page API is live in
// extension mode, a note is relayed to the bridge, and the overlay mounts.
const arg = (name, fallback) => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const port = arg('port', '9389');
const url = arg('url', 'https://example.com/');
const bridge = arg('bridge', 'http://127.0.0.1:4317');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const worker = targets.find((t) => t.type === 'service_worker' && /\/background\.js$/.test(t.url));
if (!worker) throw new Error('The extension service worker is not running. Was the browser started with --load-extension?');
console.log('extension worker:', worker.url);

const pageTarget = targets.find((t) => t.type === 'page' && !t.url.startsWith('edge://') && !t.url.startsWith('chrome://'));
const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const waiting = new Map();
ws.addEventListener('message', (m) => {
  const d = JSON.parse(m.data);
  if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); }
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async (expression) => {
  const out = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (out.result.exceptionDetails) throw new Error(out.result.exceptionDetails.exception?.description || 'evaluate failed');
  return out.result.result.value;
};

const before = (await (await fetch(bridge + '/events')).json()).cursor;
// The first visit lets the extension learn the allowed sites from the bridge; the second runs with scripts registered.
await send('Page.navigate', { url });
await sleep(5000);
await send('Page.navigate', { url });
await sleep(4000);

const status = JSON.parse(await evaluate('(async () => { if (!window.synthtest) return JSON.stringify({ missing: true }); await synthtest.ready; return JSON.stringify(synthtest.status()); })()'));
console.log('status:', JSON.stringify(status));
if (status.missing) throw new Error('The page API is not present: the site was not enabled.');
if (status.mode !== 'extension' || !status.ok) throw new Error('Expected extension mode on an enabled site.');

const run = 'ext-e2e-' + Date.now().toString(36);
const result = JSON.parse(await evaluate(`(async () => {
  const start = synthtest.start({ persona: { id: 'e2e', name: 'E2E Check' }, run: ${JSON.stringify(run)}, step: 'check' });
  const note = synthtest.note({ at: [innerWidth / 2, 120], layer: 'improve', note: 'Extension end-to-end check', shot: false });
  const stop = synthtest.stop({ outcome: 'completed' });
  synthtest.show();
  await new Promise((r) => setTimeout(r, 1500));
  const host = document.getElementById('__synthtest-root');
  const mounted = !!(host && host.shadowRoot && host.shadowRoot.querySelector('.bar'));
  synthtest.hide();
  return JSON.stringify({ start: start.ok, note: note.ok, stop: stop.ok, mounted });
})()`));
console.log('page api:', JSON.stringify(result));
await sleep(2500);
const after = await (await fetch(bridge + '/events?after=' + before)).json();
const relayed = after.events.filter((e) => e.run === run).length;
console.log('events relayed to bridge:', relayed);
ws.close();

const ok = result.start && result.note && result.stop && result.mounted && relayed >= 3;
console.log(ok ? 'PASS' : 'FAIL');
process.exit(ok ? 0 : 1);
