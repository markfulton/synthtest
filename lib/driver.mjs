// Driver mode: the bridge launches a dedicated test browser and talks to it over the Chrome
// DevTools Protocol. The recorder is injected into every page before the site's own scripts
// run, so nothing has to be installed, a site's content security policy cannot block it, and
// a run continues across domains. The same connection gives an agent human-like input:
// curved mouse paths, per-character typing and wheel scrolling, all as trusted events.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { predictClicks } from './jev.mjs';

const EXT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'extension');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);

const SHIM = `(() => {
  if (window.__phShim || !/^https?:$/.test(location.protocol) || window.top !== window) return;
  window.__phShim = true;
  window.__SYNTHTEST_MODE = 'driver';
  window.addEventListener('message', (e) => {
    const d = e.data;
    if (e.source !== window || !d || d.__ph !== 'req') return;
    if (d.op === 'ping') { window.postMessage({ __ph: 'push', op: 'relay-ready' }, location.origin); return; }
    window.__phSend(JSON.stringify({ id: d.id, op: d.op, payload: d.payload || {}, origin: location.origin }));
  });
})();`;

function bootSource() {
  const guard = (src) => `if (/^https?:$/.test(location.protocol) && window.top === window) {\n${src}\n}`;
  return [
    SHIM,
    guard(readFileSync(join(EXT_DIR, 'recorder.js'), 'utf8')),
    guard(readFileSync(join(EXT_DIR, 'overlay.js'), 'utf8')),
  ].join('\n;\n');
}

export function findChrome() {
  const env = process.env.SYNTHTEST_CHROME;
  if (env && existsSync(env)) return env;
  const local = process.env.LOCALAPPDATA || '';
  const candidates = [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    join(local, 'Google/Chrome/Application/chrome.exe'),
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  ];
  return candidates.find((p) => p && existsSync(p)) || null;
}

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.waiting = new Map();
    this.handlers = new Map();
    ws.addEventListener('message', (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id && this.waiting.has(msg.id)) {
        const { resolve: ok, reject } = this.waiting.get(msg.id);
        this.waiting.delete(msg.id);
        msg.error ? reject(new Error(msg.error.message)) : ok(msg.result);
      } else if (msg.method) {
        for (const fn of this.handlers.get(msg.method) || []) fn(msg.params, msg.sessionId);
      }
    });
  }
  static connect(url) {
    return new Promise((ok, fail) => {
      const ws = new WebSocket(url);
      ws.addEventListener('open', () => ok(new CDP(ws)));
      ws.addEventListener('error', () => fail(new Error('Could not connect to the browser.')));
    });
  }
  send(method, params = {}, sessionId) {
    return new Promise((ok, reject) => {
      const id = ++this.id;
      this.waiting.set(id, { resolve: ok, reject });
      // A command the browser never answers must not stall every action queued behind it.
      setTimeout(() => {
        if (this.waiting.delete(id)) reject(new Error(`The browser did not answer ${method} within 25 seconds.`));
      }, 25000);
      this.ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
    });
  }
  on(method, fn) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(fn);
  }
}

const KEYS = {
  Enter: [13, '\r'], Tab: [9], Escape: [27], Backspace: [8], Delete: [46], Space: [32, ' '],
  ArrowUp: [38], ArrowDown: [40], ArrowLeft: [37], ArrowRight: [39], Home: [36], End: [35], PageUp: [33], PageDown: [34],
};
const MODS = { Alt: 1, Control: 2, Ctrl: 2, Meta: 4, Shift: 8 };
const MOBILE_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

export async function startDriver({ store, chrome, profile, headless = false, size = [1280, 800], port = 9377, url = 'about:blank', log = () => {} }) {
  const bin = chrome || findChrome();
  if (!bin) throw new Error('No Chrome, Edge or Chromium found. Set SYNTHTEST_CHROME to the browser path.');
  const dataDir = resolve(profile || join(homedir(), '.synthtest', 'browser-profile'));
  mkdirSync(dataDir, { recursive: true });
  const screens = join(store.root, 'screens');
  mkdirSync(screens, { recursive: true });

  const args = [
    `--remote-debugging-port=${port}`, `--user-data-dir=${dataDir}`, '--no-first-run', '--no-default-browser-check',
    `--window-size=${size[0]},${size[1] + 90}`, '--disable-features=Translate',
  ];
  if (headless) args.push('--headless=new');
  args.push(url);
  const child = spawn(bin, args, { stdio: 'ignore' });
  const stop = () => { try { child.kill(); } catch { /* already gone */ } };
  process.on('exit', stop);

  let version = null;
  for (let i = 0; i < 60 && !version; i++) {
    await sleep(250);
    try { version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch { /* not up yet */ }
  }
  if (!version) { stop(); throw new Error('The browser did not open its debugging port.'); }
  const cdp = await CDP.connect(version.webSocketDebuggerUrl);
  log(`browser ready: ${version.Browser}${headless ? ' (headless)' : ''}`);

  const sessionFile = join(store.root, 'session.json');
  let session = { run: null, handoff: null, lastHandoff: null, prefs: { overlay: false, layers: {}, personas: null, panel: true } };
  try { session = Object.assign(session, JSON.parse(readFileSync(sessionFile, 'utf8'))); } catch { /* first run */ }
  const saveSession = () => writeFileSync(sessionFile, JSON.stringify(session, null, 2));

  const boot = bootSource();
  const pages = new Map(); // sessionId -> { targetId }
  let active = null;
  let mouse = { x: Math.round(size[0] / 2), y: Math.round(size[1] / 2) };
  let viewport = { w: size[0], h: size[1], mobile: false };
  let shotCount = 0;

  const page = (method, params, sid = active) => {
    if (!sid) throw new Error('No page is open in the test browser.');
    return cdp.send(method, params, sid);
  };
  const evaluate = async (expression, sid = active) => {
    const out = await page('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sid);
    if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description || out.exceptionDetails.text);
    return out.result.value;
  };
  const applyViewport = (sid) => Promise.all([
    cdp.send('Emulation.setDeviceMetricsOverride', { width: viewport.w, height: viewport.h, deviceScaleFactor: 1, mobile: viewport.mobile }, sid),
    cdp.send('Emulation.setTouchEmulationEnabled', { enabled: viewport.mobile }, sid),
    cdp.send('Emulation.setUserAgentOverride', viewport.mobile ? { userAgent: MOBILE_UA, platform: 'Android' } : { userAgent: '' }, sid).catch(() => {}),
  ]);

  async function attach(targetId) {
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    pages.set(sessionId, { targetId });
    active = sessionId;
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Runtime.enable', {}, sessionId);
    await cdp.send('Runtime.addBinding', { name: '__phSend' }, sessionId);
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: boot }, sessionId);
    await applyViewport(sessionId);
    await cdp.send('Runtime.evaluate', { expression: boot }, sessionId).catch(() => {});
  }

  // ---- recorder transport: same operations the extension's background worker serves
  let shotChain = Promise.resolve();
  async function captureEvidence(p, sid) {
    const r = p.rect, pad = 36;
    const at = JSON.parse(await evaluate('JSON.stringify([window.scrollX, window.scrollY])', sid));
    const clip = { x: Math.max(0, r.x - pad) + at[0], y: Math.max(0, r.y - pad) + at[1], width: Math.min(r.w + pad * 2, viewport.w), height: Math.min(r.h + pad * 2, viewport.h), scale: 1 };
    const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 72, clip, captureBeyondViewport: true }, sid);
    store.saveShot(p.id, Buffer.from(shot.data, 'base64'));
    return { ok: true };
  }

  async function serve(msg, sid) {
    const p = msg.payload || {};
    switch (msg.op) {
      case 'hello': {
        const sites = store.config().sites || [];
        return { allowed: true, record: !sites.length || sites.includes(msg.origin), tabId: sid, run: session.run, personas: store.personas().personas, prefs: session.prefs, handoff: session.handoff, lastHandoff: session.lastHandoff };
      }
      case 'load':
        return { events: store.events().events.filter((e) => e.origin === msg.origin), personas: store.personas().personas, run: session.run, handoff: session.handoff, lastHandoff: session.lastHandoff };
      case 'append':
        return { ok: true, added: store.append(p.events) };
      case 'meta':
        if ('run' in p) session.run = p.run;
        if (p.prefs) session.prefs = p.prefs;
        if ('handoff' in p) session.handoff = p.handoff;
        if ('lastHandoff' in p) session.lastHandoff = p.lastHandoff;
        if (Array.isArray(p.personas)) store.mergePersonas(p.personas);
        saveSession();
        return { ok: true };
      case 'clear':
        store.rewrite((e) => !((p.all || e.origin === (p.origin || msg.origin)) &&
          (p.run ? e.run === p.run : p.persona ? e.persona === p.persona : p.layer ? e.layer === p.layer : true)));
        return { ok: true };
      case 'capture': {
        // One evidence capture at a time: overlapping captures can stall the page.
        const turn = shotChain;
        let release;
        shotChain = new Promise((r) => (release = r));
        await turn;
        try {
          return await captureEvidence(p, sid);
        } finally {
          setTimeout(release, 250);
        }
      }
      case 'predict':
        return predictClicks(p).catch((e) => ({ ok: false, error: String(e.message || e) }));
      default:
        return { ok: false };
    }
  }
  cdp.on('Runtime.bindingCalled', async (params, sid) => {
    if (params.name !== '__phSend') return;
    let msg;
    try { msg = JSON.parse(params.payload); } catch { return; }
    const data = await serve(msg, sid).catch(() => null);
    const reply = JSON.stringify({ __ph: 'res', id: msg.id, data });
    cdp.send('Runtime.evaluate', { expression: `window.postMessage(${reply}, location.origin)` }, sid).catch(() => {});
  });
  cdp.on('Target.targetCreated', ({ targetInfo }) => {
    if (targetInfo.type === 'page' && ![...pages.values()].some((p) => p.targetId === targetInfo.targetId)) attach(targetInfo.targetId).catch(() => {});
  });
  cdp.on('Target.targetDestroyed', ({ targetId }) => {
    for (const [sid, p] of pages) {
      if (p.targetId !== targetId) continue;
      pages.delete(sid);
      if (active === sid) active = [...pages.keys()].pop() || null;
    }
  });
  await cdp.send('Target.setDiscoverTargets', { discover: true });
  for (let i = 0; i < 20 && !active; i++) await sleep(150);

  // ---- human-like input
  async function moveTo(x, y) {
    if (viewport.mobile) { mouse = { x, y }; return; } // a finger does not hover
    const from = { ...mouse };
    const dist = Math.hypot(x - from.x, y - from.y);
    const steps = Math.max(5, Math.min(30, Math.round(dist / 24)));
    const bend = rand(-0.18, 0.18) * dist;
    const cx = (from.x + x) / 2 - ((y - from.y) / (dist || 1)) * bend;
    const cy = (from.y + y) / 2 + ((x - from.x) / (dist || 1)) * bend;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const ease = t * t * (3 - 2 * t);
      const px = (1 - ease) ** 2 * from.x + 2 * (1 - ease) * ease * cx + ease ** 2 * x + (i < steps ? rand(-1.2, 1.2) : 0);
      const py = (1 - ease) ** 2 * from.y + 2 * (1 - ease) * ease * cy + ease ** 2 * y + (i < steps ? rand(-1.2, 1.2) : 0);
      await page('Input.dispatchMouseEvent', { type: 'mouseMoved', x: px, y: py });
      await sleep(rand(6, 15));
    }
    mouse = { x, y };
  }
  async function click(x, y, count = 1) {
    await moveTo(x, y);
    await sleep(rand(70, 190));
    if (viewport.mobile) {
      // A real tap: the browser turns it into pointer, touch and click events.
      await page('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      await sleep(rand(50, 110));
      await page('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      return;
    }
    for (let n = 1; n <= count; n++) {
      await page('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: n });
      await sleep(rand(45, 110));
      await page('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: n });
      if (n < count) await sleep(rand(60, 120));
    }
  }
  async function type(text, wpm = 65) {
    const per = 60000 / (wpm * 5);
    for (const ch of String(text)) {
      if (ch === '\n') await page('Input.insertText', { text: '\n' });
      else {
        await page('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch, unmodifiedText: ch });
        await page('Input.dispatchKeyEvent', { type: 'keyUp', key: ch });
      }
      await sleep(per * rand(0.45, 1.6) + (/[.,!?]/.test(ch) ? rand(80, 260) : 0));
    }
  }
  async function key(combo) {
    const parts = String(combo).split('+');
    const name = parts.pop();
    const modifiers = parts.reduce((m, k) => m | (MODS[k] || 0), 0);
    const known = KEYS[name];
    const code = known ? known[0] : name.length === 1 ? name.toUpperCase().charCodeAt(0) : 0;
    const text = known ? known[1] : name.length === 1 && !modifiers ? name : undefined;
    await page('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: name, code: known ? name : undefined, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, modifiers, text });
    await sleep(rand(30, 80));
    await page('Input.dispatchKeyEvent', { type: 'keyUp', key: name, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, modifiers });
  }
  async function settle(ms = 12000) {
    const start = Date.now();
    while (Date.now() - start < ms) {
      const state = await evaluate('document.readyState').catch(() => 'loading');
      if (state === 'complete') break;
      await sleep(150);
    }
    await sleep(350);
  }

  async function act(a) {
    switch (a.do) {
      case 'goto': await page('Page.navigate', { url: /^[a-z]+:/.test(a.url) ? a.url : 'https://' + a.url }); await settle(); return { url: await evaluate('location.href') };
      case 'back': await evaluate('history.back()'); await settle(4000); return { url: await evaluate('location.href') };
      case 'reload': await page('Page.reload'); await settle(); return { ok: true };
      case 'move': await moveTo(a.x, a.y); return { ok: true };
      case 'click': await click(a.x, a.y, a.count || 1); await sleep(a.after ?? 450); return { ok: true };
      case 'type': await type(a.text, a.wpm); return { ok: true, chars: String(a.text).length };
      case 'paste': await page('Input.insertText', { text: String(a.text) }); return { ok: true, chars: String(a.text).length };
      case 'key': await key(a.key); await sleep(a.after ?? 250); return { ok: true };
      case 'scroll': {
        const x = a.x ?? viewport.w / 2, y = a.y ?? viewport.h / 2;
        const total = a.dy ?? 400, notches = Math.max(1, Math.round(Math.abs(total) / 110));
        if (viewport.mobile) {
          // A finger drag, not a wheel: phones have no wheel events.
          const top0 = await evaluate('(document.scrollingElement || document.documentElement).scrollTop');
          await page('Input.synthesizeScrollGesture', { x, y, yDistance: -total, speed: 900, gestureSourceType: 'touch' }).catch(() => {});
          await sleep(350);
          if ((await evaluate('(document.scrollingElement || document.documentElement).scrollTop')) === top0) {
            await evaluate(`window.scrollBy({ top: ${total}, behavior: 'smooth' })`);
            await sleep(550);
          }
          return { ok: true };
        }
        await moveTo(x, y);
        // Remember what should scroll under the pointer, so a wheel that the browser ignores can be made good.
        const before = await evaluate(`(() => {
          let el = document.elementFromPoint(${x}, ${y});
          while (el && el !== document.documentElement && el !== document.body) {
            const cs = getComputedStyle(el);
            if (/(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 4) break;
            el = el.parentElement;
          }
          window.__phScroller = el && el !== document.documentElement && el !== document.body ? el : document.scrollingElement;
          return window.__phScroller.scrollTop;
        })()`);
        for (let i = 0; i < notches; i++) {
          await page('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: total / notches });
          await sleep(rand(40, 110));
        }
        await sleep(300);
        const after = await evaluate('window.__phScroller.scrollTop');
        if (after === before) {
          // Headless builds sometimes drop wheel scrolling under an emulated viewport. Scroll the same target smoothly instead.
          await evaluate(`window.__phScroller.scrollBy({ top: ${total}, behavior: 'smooth' })`);
          await sleep(550);
        }
        return { ok: true, scrollTop: await evaluate('window.__phScroller.scrollTop') };
      }
      case 'wait': await sleep(Math.min(a.ms || 1000, 60000)); return { ok: true };
      case 'size':
        viewport = { w: a.w, h: a.h, mobile: !!a.mobile };
        for (const sid of pages.keys()) await applyViewport(sid).catch(() => {});
        mouse = { x: Math.round(a.w / 2), y: Math.round(a.h / 2) };
        return { ok: true, viewport };
      case 'shot': {
        const file = a.file ? resolve(a.file) : join(screens, `shot-${String(++shotCount).padStart(3, '0')}.jpg`);
        // Rendering the region directly (rather than grabbing the last compositor frame) avoids stale
        // frames in headless mode after a navigation.
        const params = { format: 'jpeg', quality: a.quality || 62, captureBeyondViewport: true };
        if (!a.full) {
          const at = JSON.parse(await evaluate('JSON.stringify([window.scrollX, window.scrollY])'));
          params.clip = { x: at[0], y: at[1], width: viewport.w, height: viewport.h, scale: 1 };
        }
        const shot = await page('Page.captureScreenshot', params);
        writeFileSync(file, Buffer.from(shot.data, 'base64'));
        return { file, viewport: { w: viewport.w, h: viewport.h }, url: await evaluate('location.href') };
      }
      case 'capture': {
        // Full-page image plus the current position of every element that has events, so the static
        // report can place marks the same way the live overlay does: by element, not by old pixels.
        const info = JSON.parse(await evaluate(`(() => {
          const c = synthtest._core, key = c.pageKey(), rects = {};
          const scope = ${JSON.stringify(a.within || '')};
          for (const e of c.state.events) {
            if (e.page !== key || !e.target) continue;
            const el = c.resolve(e.target);
            if (!el || (scope && !el.closest(scope))) continue;
            const r = el.getBoundingClientRect();
            if (r.width && r.height) rects[e.id] = [Math.round(r.left + scrollX), Math.round(r.top + scrollY), Math.round(r.width), Math.round(r.height)];
          }
          const se = document.scrollingElement || document.documentElement;
          return JSON.stringify({ page: key, w: innerWidth, h: Math.max(innerHeight, se.scrollHeight), rects });
        })()`));
        const h = Math.min(info.h, 14000);
        const shot = await page('Page.captureScreenshot', { format: 'jpeg', quality: 68, captureBeyondViewport: true, clip: { x: 0, y: 0, width: info.w, height: h, scale: a.scale || 0.6 } });
        const key = a.label ? info.page + '#' + a.label : info.page;
        store.savePage(key, Buffer.from(shot.data, 'base64'), { w: info.w, h, rects: info.rects, label: a.label || null, page: info.page });
        return { page: key, w: info.w, h, anchored: Object.keys(info.rects).length };
      }
      case 'handoff': {
        // Hand a step to the person at the keyboard: signing in, creating a test account, entering a code.
        if (headless) throw new Error('The test browser is hidden, so nobody can act in it. Restart the bridge with a visible window: serve --browser (without --headless).');
        const out = await evaluate(`(async () => { await synthtest.ready; return JSON.stringify(synthtest.handoff(${JSON.stringify({ reason: a.reason, title: a.title, hint: a.hint })})); })()`);
        await page('Page.bringToFront').catch(() => {});
        return JSON.parse(out);
      }
      case 'await-handoff': {
        // Returns when the person presses Continue (or Skip), or after a slice of waiting so callers can poll.
        const until = Date.now() + Math.min(a.ms || 200000, 240000);
        while (session.handoff && Date.now() < until) await sleep(700);
        return session.handoff ? { pending: true, reason: session.handoff.reason } : { pending: false, result: session.lastHandoff ? session.lastHandoff.result : 'done', url: await evaluate('location.href').catch(() => null) };
      }
      case 'fresh': {
        // A new visitor: forget this site's cookies and stored state (signs the current account out).
        const origin = a.origin || (await evaluate('location.origin'));
        await cdp.send('Storage.clearDataForOrigin', { origin, storageTypes: 'all' }, active);
        return { ok: true, origin };
      }
      case 'eval': return { value: await evaluate(a.js) };
      case 'ph': {
        // Call the page API without hand-writing JavaScript: { do: 'ph', call: 'note', arg: { at: [x, y], ... } }
        const out = await evaluate(`(async () => { await synthtest.ready; return JSON.stringify(await synthtest[${JSON.stringify(a.call)}](${JSON.stringify(a.arg ?? null) === 'null' ? '' : JSON.stringify(a.arg)})); })()`);
        return { call: a.call, result: out ? JSON.parse(out) : null };
      }
      case 'text': return { text: String(await evaluate('document.body ? document.body.innerText : ""')).slice(0, a.max || 6000) };
      case 'url': return { url: await evaluate('location.href'), title: await evaluate('document.title') };
      case 'tabs': {
        const out = [];
        for (const sid of pages.keys()) out.push({ active: sid === active, url: await evaluate('location.href', sid).catch(() => '?') });
        return { tabs: out };
      }
      case 'tab': { const sid = [...pages.keys()][a.i]; if (!sid) throw new Error('No such tab.'); active = sid; await page('Page.bringToFront'); return { ok: true }; }
      default: throw new Error(`Unknown action "${a.do}".`);
    }
  }

  let busy = Promise.resolve();
  return {
    version: version.Browser,
    profile: dataDir,
    /** Run actions in order; stop at the first failure and say which one. */
    run(actions) {
      // Waiting for a person must not hold up other actions (a screenshot, a status check).
      if (actions.length === 1 && actions[0].do === 'await-handoff') {
        return act(actions[0]).then((r) => [Object.assign({ do: 'await-handoff' }, r)], (e) => [{ do: 'await-handoff', error: String(e.message || e) }]);
      }
      const job = busy.then(async () => {
        const results = [];
        for (const a of actions) {
          try { results.push(Object.assign({ do: a.do }, await act(a))); }
          catch (e) { results.push({ do: a.do, error: String(e.message || e) }); break; }
        }
        return results;
      });
      busy = job.catch(() => {});
      return job;
    },
    stop,
  };
}
