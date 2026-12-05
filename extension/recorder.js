/* SynthTest recorder.
 * Runs in the page. Captures real interaction events while a persona run is active and
 * exposes window.synthtest, the API an agent harness calls to start a run, attach
 * notes to elements and export results. Works two ways:
 *   - loaded by the extension (events relay to the extension's storage and the local bridge)
 *   - injected by the bridge's test browser (events relay straight to the bridge)
 *   - injected as a plain script (events stay in this origin's localStorage until exported)
 */
(() => {
  'use strict';
  if (window.synthtest) return;

  const VERSION = '0.1.0';
  const LS_KEY = '__synthtest_v1';
  const HOST_ID = '__synthtest-root';
  const MODE = window.__SYNTHTEST_MODE === 'extension' || window.__SYNTHTEST_MODE === 'driver' ? window.__SYNTHTEST_MODE : 'inject';
  // "EXT" means events are relayed out of the page (to the extension or to the driver) instead of kept in localStorage.
  const EXT = MODE !== 'inject';
  const NOTE_LAYERS = ['confusion', 'improve', 'dropoff', 'delight'];
  const INTERACTIVE =
    'a[href],button,input,select,textarea,summary,label,[role=button],[role=link],[role=tab],' +
    '[role=menuitem],[role=option],[role=checkbox],[role=switch],[role=radio],[contenteditable=""],' +
    '[contenteditable=true],[onclick],[tabindex]:not([tabindex="-1"])';

  const state = {
    events: [],
    run: null,
    personas: [],
    prefs: { overlay: false, layers: {}, personas: null, panel: true },
    handoff: null, // set while the agent is waiting for a person to do something it must not do itself
    lastHandoff: null,
    drained: 0,
    ready: false,
    blocked: false,
    tabId: null,
  };
  const listeners = new Set();
  const notify = (why) => listeners.forEach((fn) => { try { fn(why); } catch (_) {} });

  // ---------------------------------------------------------------- transport
  let reqId = 0;
  const waiting = new Map();
  let relayUp;
  const relayReady = new Promise((r) => (relayUp = r));

  function post(op, payload) {
    return new Promise((resolve) => {
      const id = ++reqId;
      waiting.set(id, resolve);
      window.postMessage({ __ph: 'req', id, op, payload }, location.origin);
      setTimeout(() => {
        if (waiting.has(id)) { waiting.delete(id); resolve(null); }
      }, 10000);
    });
  }

  if (EXT) {
    window.addEventListener('message', (e) => {
      const d = e.data;
      if (e.source !== window || !d || typeof d !== 'object') return;
      if (d.__ph === 'res' && waiting.has(d.id)) {
        const done = waiting.get(d.id);
        waiting.delete(d.id);
        done(d.data);
      } else if (d.__ph === 'push') {
        if (d.op === 'relay-ready') relayUp();
        else if (d.op === 'changed') reload();
        else if (d.op === 'cmd') command(d.payload || {});
      }
    });
    window.postMessage({ __ph: 'req', id: 0, op: 'ping' }, location.origin);
  }

  function lsRead() {
    try { return JSON.parse(localStorage.getItem(LS_KEY) || '{}') || {}; } catch (_) { return {}; }
  }
  function lsWrite() {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({
        events: state.events, run: state.run, personas: state.personas,
        prefs: state.prefs, drained: state.drained, handoff: state.handoff, lastHandoff: state.lastHandoff,
      }));
    } catch (_) {}
  }

  let queue = [];
  let flushTimer = 0;
  function persist() {
    if (!EXT) { lsWrite(); return; }
    if (flushTimer) return;
    flushTimer = setTimeout(flush, 250);
  }
  function flush() {
    flushTimer = 0;
    if (!EXT || !queue.length) return;
    const batch = queue;
    queue = [];
    post('append', { events: batch });
  }
  function saveMeta() {
    if (EXT) post('meta', { run: state.run, prefs: state.prefs, personas: state.personas, handoff: state.handoff, lastHandoff: state.lastHandoff });
    else lsWrite();
  }

  async function reload() {
    if (!EXT) return;
    const data = await post('load', { origin: location.origin });
    if (!data) return;
    // Storage is the source of truth; keep anything recorded here that has not been flushed yet.
    const stored = data.events || [];
    const have = new Set(stored.map((e) => e.id));
    state.events = stored.concat(queue.filter((e) => !have.has(e.id)));
    if (data.personas) state.personas = data.personas;
    if ('run' in data) state.run = data.run;
    if ('handoff' in data) state.handoff = data.handoff;
    if ('lastHandoff' in data) state.lastHandoff = data.lastHandoff;
    notify('reload');
  }

  // ------------------------------------------------------------------ helpers
  const uid = () => 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const clamp01 = (n) => Math.max(0, Math.min(1, n));
  const squash = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();

  function normPath(pathname) {
    const segs = pathname.split('/');
    for (let i = 1; i < segs.length; i++) {
      const s = segs[i];
      if (!s) continue;
      const afterShortPrefix = segs[i - 1] && segs[i - 1].length === 1;
      const idLike =
        /^\d+$/.test(s) ||
        /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(s) ||
        (s.length >= 16 && /\d/.test(s) && !/^[a-z]+(-[a-z]+)+$/.test(s)) ||
        /^[0-9a-f]{12,}$/i.test(s);
      if (idLike || afterShortPrefix) segs[i] = ':id';
    }
    return segs.join('/') || '/';
  }
  const pageKey = () => location.origin + normPath(location.pathname);

  function inOverlay(node) {
    const host = document.getElementById(HOST_ID);
    return !!host && (node === host || host.contains(node));
  }
  function eventInOverlay(e) {
    const path = e.composedPath ? e.composedPath() : [];
    return path.some((n) => n && n.id === HOST_ID);
  }
  function shown(el) {
    if (!el || !el.getClientRects().length) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && parseFloat(cs.opacity || '1') > 0.02;
  }

  function label(el) {
    if (!el) return '';
    const tag = el.tagName.toLowerCase();
    const aria = el.getAttribute('aria-label');
    if (aria) return squash(aria).slice(0, 100);
    if (tag === 'input' || tag === 'textarea' || tag === 'select') {
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (type === 'submit' || type === 'button') return squash(el.value).slice(0, 100);
      const lab = el.labels && el.labels[0] ? el.labels[0].innerText : '';
      return squash(lab || el.getAttribute('placeholder') || el.getAttribute('name') || tag).slice(0, 100);
    }
    const text = squash(el.innerText || el.textContent);
    if (text) return text.slice(0, 100);
    return squash(el.getAttribute('title') || el.getAttribute('alt') || '').slice(0, 100);
  }

  const esc = (v) => String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const stableId = (id) => id && !/^:|^_[rR]_|\d{4,}|^radix-|^headlessui-|^react-/.test(id);
  function unique(sel) {
    try { return document.querySelectorAll(sel).length === 1; } catch (_) { return false; }
  }

  function cssPath(el) {
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && node !== document.documentElement) {
      const tag = node.tagName.toLowerCase();
      if (tag === 'body') { parts.unshift('body'); break; }
      const testId = node.getAttribute('data-testid');
      if (testId && unique(`[data-testid="${esc(testId)}"]`)) { parts.unshift(`[data-testid="${esc(testId)}"]`); break; }
      if (stableId(node.id) && unique('#' + CSS.escape(node.id))) { parts.unshift('#' + CSS.escape(node.id)); break; }
      const aria = node.getAttribute('aria-label');
      if (aria && aria.length < 70) {
        const s = `${tag}[aria-label="${esc(aria)}"]`;
        if (unique(s)) { parts.unshift(s); break; }
      }
      const href = tag === 'a' ? node.getAttribute('href') : null;
      if (href && href.length < 120 && !/[?#]/.test(href)) {
        const s = `a[href="${esc(href)}"]`;
        if (unique(s)) { parts.unshift(s); break; }
      }
      let seg = tag;
      const parent = node.parentElement;
      if (parent) {
        const same = Array.prototype.filter.call(parent.children, (c) => c.tagName === node.tagName);
        if (same.length > 1) seg += `:nth-of-type(${same.indexOf(node) + 1})`;
      }
      parts.unshift(seg);
      node = parent;
    }
    return parts.join(' > ');
  }

  function describe(el, cx, cy) {
    const r = el.getBoundingClientRect();
    const x = cx == null ? r.left + r.width / 2 : cx;
    const y = cy == null ? r.top + r.height / 2 : cy;
    const tag = el.tagName.toLowerCase();
    const out = {
      selector: cssPath(el),
      tag,
      text: label(el),
      rect: {
        x: Math.round(r.left + window.scrollX), y: Math.round(r.top + window.scrollY),
        w: Math.round(r.width), h: Math.round(r.height),
      },
      rx: r.width ? +clamp01((x - r.left) / r.width).toFixed(3) : 0.5,
      ry: r.height ? +clamp01((y - r.top) / r.height).toFixed(3) : 0.5,
    };
    if (!out.text) {
      let up = el.parentElement;
      for (let i = 0; up && i < 5 && !out.text; i++, up = up.parentElement) out.text = label(up).slice(0, 60);
      if (out.text) out.near = true;
    }
    const role = el.getAttribute('role');
    if (role) out.role = role;
    if (tag === 'a') {
      const href = el.getAttribute('href') || '';
      out.href = href.split('?')[0].slice(0, 160);
    }
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') out.disabled = true;
    return out;
  }

  /** Find the live element for a stored target. Selector first, then tag plus label. */
  function resolve(t) {
    if (!t) return null;
    let list = [];
    try { list = Array.from(document.querySelectorAll(t.selector)); } catch (_) {}
    list = list.filter(shown);
    if (list.length === 1) return list[0];
    if (list.length > 1) {
      const same = list.filter((el) => label(el) === t.text);
      if (same.length) return same[0];
      return list[0];
    }
    if (t.text && t.tag) {
      const cands = document.getElementsByTagName(t.tag);
      for (let i = 0; i < cands.length && i < 4000; i++) {
        if (label(cands[i]) === t.text && shown(cands[i])) return cands[i];
      }
    }
    return null;
  }

  function meaningful(el) {
    if (!el) return null;
    const hit = el.closest(INTERACTIVE);
    if (hit && !inOverlay(hit)) return hit;
    let node = el;
    while (node.parentElement && /^(path|g|svg|span|b|i|em|strong|small|use|circle|rect|line|polyline)$/i.test(node.tagName)) {
      node = node.parentElement;
    }
    return node;
  }

  /** For a note, climb from an unlabeled fragment (a bar in an illustration, an icon) to the block that carries text. */
  function anchor(el) {
    let node = el;
    const limit = window.innerWidth * window.innerHeight * 0.6;
    for (let i = 0; i < 6 && node.parentElement && !label(node); i++) {
      const r = node.parentElement.getBoundingClientRect();
      if (r.width * r.height > limit) break;
      node = node.parentElement;
    }
    return node;
  }

  function pick(x, y) {
    const stack = document.elementsFromPoint(x, y);
    for (const n of stack) if (!inOverlay(n)) return n;
    return null;
  }

  /** Find an element by the words a person sees. Prefers an exact match that is on screen. */
  function findByText(text) {
    const want = squash(text).toLowerCase();
    if (!want) return null;
    let best = null, bestScore = -Infinity;
    const consider = (el, exact) => {
      if (!el || inOverlay(el) || !shown(el)) return;
      const r = el.getBoundingClientRect();
      const onScreen = r.bottom > 0 && r.top < window.innerHeight;
      const inToc = !!el.closest('nav');
      const score = (exact ? 4 : 0) + (onScreen ? 2 : 0) + (el.matches(INTERACTIVE) ? 0.5 : 0) - (inToc ? 1.5 : 0) - Math.min(0.9, (r.width * r.height) / 1e7);
      if (score > bestScore) { best = el; bestScore = score; }
    };
    for (const el of document.querySelectorAll(INTERACTIVE)) {
      const l = label(el).toLowerCase();
      if (l === want) consider(el, true);
      else if (want.length > 3 && l.includes(want)) consider(el, false);
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(), i = 0; n && i < 30000; n = walker.nextNode(), i++) {
      const t = squash(n.nodeValue).toLowerCase();
      if (!t) continue;
      if (t === want) consider(n.parentElement, true);
      else if (t.includes(want)) consider(n.parentElement, false);
    }
    if (!best) {
      // Words split across inline children, such as a bold figure inside a sentence.
      let tight = null, tightLen = Infinity;
      for (const el of document.querySelectorAll('p,li,h1,h2,h3,h4,h5,td,th,dd,dt,small,label,span,div')) {
        if (el.children.length > 8) continue;
        const t = squash(el.innerText || '').toLowerCase();
        if (!t || !t.includes(want) || inOverlay(el) || !shown(el)) continue;
        if (t.length < tightLen) { tight = el; tightLen = t.length; }
      }
      best = tight;
    }
    return best;
  }

  // ---------------------------------------------------------------- recording
  function emit(fields) {
    const run = state.run;
    const ev = Object.assign({
      v: 1,
      id: uid(),
      ts: Date.now(),
      run: run ? run.id : null,
      persona: run ? run.persona : null,
      step: run ? run.step : null,
      origin: location.origin,
      path: normPath(location.pathname),
      page: pageKey(),
      title: document.title.slice(0, 120),
      vw: window.innerWidth,
      vh: window.innerHeight,
    }, fields);
    state.events.push(ev);
    if (EXT) queue.push(ev);
    persist();
    notify('event');
    return ev;
  }

  let pendingDown = null;
  function onPointerDown(e) {
    if (!state.run || state.handoff || state.muted || eventInOverlay(e) || e.button !== 0) return;
    const el = e.target instanceof Element ? e.target : null;
    if (!el) return;
    clearTimeout(pendingDown && pendingDown.timer);
    const snap = { target: describe(meaningful(el) || el, e.clientX, e.clientY), x: Math.round(e.pageX), y: Math.round(e.pageY) };
    snap.timer = setTimeout(() => {
      // A press that never became a click: disabled control, dead area, or a drag.
      if (pendingDown === snap) {
        pendingDown = null;
        emit({ type: 'click', layer: 'clicks', dead: true, x: snap.x, y: snap.y, target: snap.target });
      }
    }, 700);
    pendingDown = snap;
  }
  function onClick(e) {
    if (!state.run || state.handoff || state.muted || eventInOverlay(e)) return;
    const el = e.target instanceof Element ? e.target : null;
    if (!el) return;
    if (pendingDown) { clearTimeout(pendingDown.timer); pendingDown = null; }
    const hasPoint = e.clientX || e.clientY;
    const subject = meaningful(el) || el;
    const target = hasPoint ? describe(subject, e.clientX, e.clientY) : describe(subject);
    const r = subject.getBoundingClientRect();
    const inert = !subject.closest(INTERACTIVE) && getComputedStyle(el).cursor !== 'pointer';
    emit({
      type: 'click', layer: 'clicks', dead: inert || undefined,
      x: Math.round(hasPoint ? e.pageX : r.left + r.width / 2 + window.scrollX),
      y: Math.round(hasPoint ? e.pageY : r.top + r.height / 2 + window.scrollY),
      target,
    });
  }

  // Typing is counted, never read: no field values leave the page.
  const typing = new WeakMap();
  function onInput(e) {
    if (!state.run || state.handoff || state.muted || eventInOverlay(e)) return;
    const el = e.target;
    if (!(el instanceof Element)) return;
    typing.set(el, (typing.get(el) || 0) + 1);
  }
  function onFieldDone(e) {
    if (!state.run) return;
    const el = e.target;
    if (!(el instanceof Element) || !typing.has(el)) return;
    const edits = typing.get(el);
    typing.delete(el);
    emit({ type: 'input', layer: 'clicks', edits, target: describe(el) });
  }

  const depth = new Map();
  function onScroll(e) {
    if (!state.run || state.handoff || state.muted) return;
    const isDoc = e.target === document || e.target === document.documentElement || e.target === document.body;
    const el = isDoc ? document.scrollingElement || document.documentElement : e.target;
    if (!(el instanceof Element) || inOverlay(el)) return;
    const viewH = isDoc ? window.innerHeight : el.clientHeight;
    if (el.scrollHeight - viewH < 80) return;
    const key = isDoc ? 'window' : cssPath(el);
    const reach = Math.round(el.scrollTop + viewH);
    const prev = depth.get(key);
    if (!prev || reach > prev.reach) depth.set(key, { reach, total: el.scrollHeight, dirty: true, page: pageKey() });
  }
  function flushScroll() {
    if (!state.run) { depth.clear(); return; }
    depth.forEach((d, key) => {
      if (!d.dirty) return;
      d.dirty = false;
      emit({
        type: 'scroll', layer: 'scroll', scroller: key, reach: d.reach, total: d.total,
        depth: +clamp01(d.reach / d.total).toFixed(3), page: d.page,
      });
    });
  }

  let lastPage = pageKey();
  function onRoute(kind) {
    const now = pageKey();
    if (now === lastPage && kind !== 'load') return;
    flushScroll();
    depth.clear();
    const from = lastPage;
    lastPage = now;
    if (state.run && !state.handoff && !state.muted) emit({ type: 'nav', kind, from: kind === 'load' ? null : from });
    notify('route');
  }
  for (const name of ['pushState', 'replaceState']) {
    const original = history[name];
    history[name] = function () {
      const out = original.apply(this, arguments);
      setTimeout(() => onRoute('spa'), 0);
      return out;
    };
  }
  window.addEventListener('popstate', () => setTimeout(() => onRoute('spa'), 0));
  window.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('click', onClick, true);
  window.addEventListener('input', onInput, true);
  window.addEventListener('change', onFieldDone, true);
  window.addEventListener('blur', onFieldDone, true);
  document.addEventListener('scroll', onScroll, true);
  setInterval(flushScroll, 2500);
  window.addEventListener('pagehide', () => { flushScroll(); flush(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { flushScroll(); flush(); }
    else if (EXT && state.ready) reload();
  });

  // ---------------------------------------------------------------------- API
  const fail = (error) => ({ ok: false, error });
  const guard = () =>
    state.blocked
      ? fail('This site is not enabled in SynthTest. Enable it in the extension popup, or have the bridge allow this origin, then reload.')
      : null;

  function personaOf(id) {
    return state.personas.find((p) => p.id === id) || null;
  }

  function start(opts) {
    const g = guard(); if (g) return g;
    opts = opts || {};
    let persona = opts.persona;
    if (persona && typeof persona === 'object') {
      const i = state.personas.findIndex((p) => p.id === persona.id);
      if (i >= 0) state.personas[i] = persona; else state.personas.push(persona);
      persona = persona.id;
    }
    if (!persona) return fail('start() needs a persona id or persona object.');
    const id = opts.run || `${persona}-${new Date().toISOString().slice(0, 10)}`;
    if (state.run && state.run.id === id) {
      if (opts.step) state.run.step = opts.step;
      saveMeta();
      return { ok: true, resumed: true, run: state.run };
    }
    if (state.run) stop({ outcome: 'interrupted' });
    state.run = { id, persona, goal: opts.goal || null, step: opts.step || 'start', started: Date.now() };
    const p = personaOf(persona);
    emit({ type: 'start', goal: state.run.goal, personaName: p ? p.name : persona });
    emit({ type: 'nav', kind: 'load', from: null });
    saveMeta();
    return { ok: true, run: state.run };
  }

  function step(name, note) {
    const g = guard(); if (g) return g;
    if (!state.run) return fail('No run is active. Call start() first.');
    flushScroll();
    state.run.step = String(name);
    emit({ type: 'step', note: note || null });
    saveMeta();
    return { ok: true, step: state.run.step };
  }

  function locate(spec) {
    if (Array.isArray(spec.at)) {
      let x = spec.at[0], y = spec.at[1];
      if (Array.isArray(spec.frame) && spec.frame[0] && spec.frame[1]) {
        x = (x * window.innerWidth) / spec.frame[0];
        y = (y * window.innerHeight) / spec.frame[1];
      }
      const hit = pick(x, y);
      return hit ? { el: spec.exact ? hit : anchor(meaningful(hit) || hit), cx: x, cy: y } : {};
    }
    let el = null;
    if (spec.selector) { try { el = document.querySelector(spec.selector); } catch (_) {} }
    if (!el && spec.find) el = findByText(spec.find);
    return el ? { el } : {};
  }

  /** Attach an observation to an element or to the page.
   *  Target: { at:[x,y], frame:[w,h] } in screenshot pixels, { find:'visible text' } or { selector }.
   *  Omit all three for a page-level note. */
  function note(spec) {
    const g = guard(); if (g) return g;
    spec = spec || {};
    if (!state.run) return fail('No run is active. Call start() first.');
    const layer = spec.layer;
    if (!NOTE_LAYERS.includes(layer)) return fail('layer must be one of: ' + NOTE_LAYERS.join(', '));
    const text = squash(spec.note || spec.text);
    if (!text) return fail('note text is required.');
    const wantsTarget = spec.at || spec.selector || spec.find;
    const hit = wantsTarget ? locate(spec) : {};
    if (wantsTarget && !hit.el) return fail('No element matched that target. Check the coordinates, text or selector, or omit the target for a page-level note.');
    const fields = {
      type: 'note', layer, note: text.slice(0, 600),
      severity: Math.max(1, Math.min(5, Math.round(spec.severity || 3))),
    };
    if (spec.suggestion) fields.suggestion = squash(spec.suggestion).slice(0, 600);
    if (spec.quote) fields.quote = squash(spec.quote).slice(0, 240);
    if (typeof spec.probability === 'number') fields.p = +clamp01(spec.probability).toFixed(3);
    if (hit.el) {
      fields.target = describe(hit.el, hit.cx, hit.cy);
      const r = hit.el.getBoundingClientRect();
      fields.x = Math.round((hit.cx == null ? r.left + r.width / 2 : hit.cx) + window.scrollX);
      fields.y = Math.round((hit.cy == null ? r.top + r.height / 2 : hit.cy) + window.scrollY);
    }
    const ev = emit(fields);
    if (EXT && hit.el && spec.shot !== false) {
      const r = hit.el.getBoundingClientRect();
      post('capture', { id: ev.id, rect: { x: r.left, y: r.top, w: r.width, h: r.height }, dpr: window.devicePixelRatio || 1 });
    }
    return { ok: true, id: ev.id, layer, target: fields.target ? { text: fields.target.text, tag: fields.target.tag, selector: fields.target.selector } : null };
  }

  function stop(opts) {
    const g = guard(); if (g) return g;
    if (!state.run) return fail('No run is active.');
    opts = opts || {};
    flushScroll();
    const fields = { type: 'stop', outcome: opts.outcome || 'completed' };
    if (opts.reason) fields.reason = squash(opts.reason).slice(0, 400);
    if (typeof opts.satisfaction === 'number') fields.satisfaction = Math.max(1, Math.min(5, opts.satisfaction));
    if (typeof opts.wouldPay === 'number') fields.wouldPay = +clamp01(opts.wouldPay).toFixed(2);
    emit(fields);
    const ended = state.run;
    state.run = null;
    flush();
    saveMeta();
    return { ok: true, run: ended.id, events: state.events.filter((e) => e.run === ended.id).length };
  }

  /** Ask the person at the keyboard to do a step the agent must not do: sign in, create a test
   *  account, enter a code, approve a permission. A banner appears on every page until they press
   *  Continue. Nothing they do in the meantime is recorded. Poll status().handoff to know when to resume. */
  function handoff(opts) {
    const g = guard(); if (g) return g;
    opts = typeof opts === 'string' ? { reason: opts } : opts || {};
    if (!opts.reason) return fail('handoff() needs a reason: one sentence saying what the person should do.');
    flushScroll();
    if (state.run) emit({ type: 'handoff', reason: squash(opts.reason).slice(0, 300) });
    state.handoff = {
      reason: squash(opts.reason).slice(0, 400),
      title: squash(opts.title || 'Your turn').slice(0, 60),
      hint: opts.hint ? squash(opts.hint).slice(0, 300) : null,
      since: Date.now(),
    };
    state.lastHandoff = null;
    saveMeta();
    notify('handoff');
    return { ok: true, waiting: true };
  }
  function handoffDone(result) {
    if (!state.handoff) return { ok: true, result: state.lastHandoff ? state.lastHandoff.result : null };
    const took = Date.now() - state.handoff.since;
    state.lastHandoff = { result: result === 'skipped' ? 'skipped' : 'done', at: Date.now(), tookMs: took };
    state.handoff = null;
    if (state.run) emit({ type: 'handoff-done', result: state.lastHandoff.result, tookMs: took });
    saveMeta();
    notify('handoff');
    return { ok: true, result: state.lastHandoff.result };
  }

  /** Visible interactive elements, for click-probability prediction. */
  function elements(opts) {
    opts = opts || {};
    const limit = opts.limit || 60;
    const seen = new Set();
    const out = [];
    for (const el of document.querySelectorAll(INTERACTIVE)) {
      if (out.length >= limit) break;
      if (inOverlay(el) || !shown(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) continue;
      const inView = r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth;
      if (!opts.all && !inView) continue;
      const text = label(el);
      if (!text) continue;
      const sel = cssPath(el);
      if (seen.has(sel)) continue;
      seen.add(sel);
      out.push({
        i: out.length, selector: sel, tag: el.tagName.toLowerCase(), text,
        role: el.getAttribute('role') || undefined,
        region: (r.top < window.innerHeight / 3 ? 'top' : r.top < (2 * window.innerHeight) / 3 ? 'middle' : 'bottom') +
          '-' + (r.left < window.innerWidth / 3 ? 'left' : r.left < (2 * window.innerWidth) / 3 ? 'center' : 'right'),
        size: Math.round(r.width) + 'x' + Math.round(r.height),
        at: [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)],
        inView,
      });
    }
    return out;
  }

  /** Store predicted interaction probabilities: [{ selector | find, p, why? }]. */
  function predict(items, meta) {
    const g = guard(); if (g) return g;
    meta = meta || {};
    const persona = meta.persona || (state.run && state.run.persona);
    if (!persona) return fail('predict() needs meta.persona or an active run.');
    const batch = uid();
    let stored = 0;
    for (const it of items || []) {
      const hit = locate(it);
      if (!hit.el || typeof it.p !== 'number') continue;
      const r = hit.el.getBoundingClientRect();
      emit({
        type: 'predict', layer: 'predicted', batch, persona, run: meta.run || (state.run && state.run.id) || 'predicted',
        p: +clamp01(it.p).toFixed(4), source: meta.source || 'jev', note: it.why || null,
        target: describe(hit.el),
        x: Math.round(r.left + r.width / 2 + window.scrollX), y: Math.round(r.top + r.height / 2 + window.scrollY),
      });
      stored++;
    }
    return { ok: true, stored, batch };
  }

  /** Extension mode: rank this page's controls for a persona with Jev, through the bridge, and store the result. */
  async function predictWithJev(opts) {
    const g = guard(); if (g) return g;
    if (!EXT) return fail('Prediction runs through the bridge. In inject mode, pass elements() to the predict command instead.');
    opts = opts || {};
    const id = opts.persona || (state.run && state.run.persona);
    const persona = personaOf(id);
    if (!persona) return fail('Unknown persona. Load personas first.');
    const res = await post('predict', {
      persona,
      elements: elements({ limit: opts.limit || 60, all: !!opts.all }),
      context: {
        title: document.title, path: normPath(location.pathname), summary: opts.summary,
        goal: opts.goal || (state.run && state.run.goal), step: opts.step || (state.run && state.run.step),
      },
    });
    if (!res || !res.ok) return res || fail('The bridge did not answer. Is it running?');
    const kept = res.predictions.filter((p) => p.p >= 0.005).map((p) => ({ selector: p.selector, p: p.p }));
    const stored = predict(kept, { persona: id, source: 'jev' });
    // The screen-level read: would this person leave, do they know the next step, how clear is it.
    emit({
      type: 'screen', layer: 'predicted', source: 'jev', persona: id, run: (state.run && state.run.id) || 'predicted',
      leave: +(+res.leave).toFixed(3), knows: res.knowsNextStep == null ? null : +(+res.knowsNextStep).toFixed(3),
      clarity: res.clarity == null ? null : +(+res.clarity).toFixed(3),
    });
    return {
      ok: true, stored: stored.stored, leave: res.leave, knowsNextStep: res.knowsNextStep, clarity: res.clarity,
      top: res.predictions.slice(0, 5).map((p) => ({ text: p.text, p: +p.p.toFixed(3) })),
    };
  }

  function personas(list) {
    if (Array.isArray(list)) { state.personas = list; saveMeta(); notify('personas'); }
    return state.personas;
  }

  function status() {
    const here = pageKey();
    const counts = {};
    for (const e of state.events) if (e.page === here && e.layer) counts[e.layer] = (counts[e.layer] || 0) + 1;
    return {
      ok: !state.blocked, version: VERSION, mode: MODE, ready: state.ready,
      recording: !!state.run, run: state.run, page: here, events: state.events.length, onThisPage: counts,
      personas: state.personas.map((p) => p.id), overlay: !!(api._overlay && api._overlay.visible()),
      handoff: state.handoff ? { reason: state.handoff.reason, since: state.handoff.since } : null,
      lastHandoff: state.lastHandoff,
    };
  }

  function exportData(opts) {
    opts = opts || {};
    let events = state.events;
    if (opts.run) events = events.filter((e) => e.run === opts.run);
    if (opts.persona) events = events.filter((e) => e.persona === opts.persona);
    return { schema: 'synthtest/events@1', exported: new Date().toISOString(), personas: state.personas, events };
  }

  /** Inject mode: hand back events recorded since the last drain so the agent can pass them to the bridge. */
  function drain() {
    flushScroll();
    const fresh = state.events.slice(state.drained);
    state.drained = state.events.length;
    lsWrite();
    return { schema: 'synthtest/events@1', events: fresh };
  }

  function importData(data) {
    const g = guard(); if (g) return g;
    const incoming = Array.isArray(data) ? data : (data && data.events) || [];
    const have = new Set(state.events.map((e) => e.id));
    const fresh = incoming.filter((e) => e && e.id && !have.has(e.id));
    state.events.push(...fresh);
    if (data && Array.isArray(data.personas)) {
      for (const p of data.personas) if (!personaOf(p.id)) state.personas.push(p);
    }
    if (EXT) { post('append', { events: fresh }); saveMeta(); } else { state.drained = state.events.length; lsWrite(); }
    notify('import');
    return { ok: true, added: fresh.length, total: state.events.length };
  }

  function clear(opts) {
    opts = opts || {};
    const keep = (e) => (opts.run ? e.run !== opts.run : opts.persona ? e.persona !== opts.persona : opts.layer ? e.layer !== opts.layer : false);
    const before = state.events.length;
    state.events = state.events.filter(keep);
    state.drained = Math.min(state.drained, state.events.length);
    if (EXT) post('clear', Object.assign({ origin: location.origin }, opts)); else lsWrite();
    notify('clear');
    return { ok: true, removed: before - state.events.length };
  }

  function show(opts) {
    if (!api._overlay) return fail('The overlay script is not loaded on this page.');
    state.prefs.overlay = true;
    if (opts && opts.layers) state.prefs.layers = opts.layers;
    if (opts && 'personas' in opts) state.prefs.personas = opts.personas;
    saveMeta();
    api._overlay.show();
    return { ok: true };
  }
  function hide() {
    state.prefs.overlay = false;
    saveMeta();
    if (api._overlay) api._overlay.hide();
    return { ok: true };
  }

  function command(c) {
    if (c.op === 'show') show(c);
    else if (c.op === 'hide') hide();
    else if (c.op === 'stop') stop(c);
    else if (c.op === 'start') start(c);
    else if (c.op === 'handoffDone') handoffDone(c.result);
  }

  const api = {
    version: VERSION,
    ready: null,
    status, personas, start, step, note, stop, elements, predict, predictWithJev, handoff, handoffDone,
    show, hide, clear, drain,
    export: exportData,
    import: importData,
    _overlay: null,
    _core: {
      state, HOST_ID, NOTE_LAYERS, resolve, describe, label, shown, pageKey, normPath, personaOf, inOverlay,
      on: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
      saveMeta, post, EXT,
    },
  };
  Object.defineProperty(window, 'synthtest', { value: api, configurable: true });

  api.ready = (async () => {
    if (EXT) {
      await Promise.race([relayReady, new Promise((r) => setTimeout(r, 4000))]);
      const hello = await post('hello', { origin: location.origin });
      if (!hello || !hello.allowed) {
        state.blocked = true;
      } else {
        state.tabId = hello.tabId;
        // The test browser visits other sites too (a source link, a sign-in provider). Only the project's own sites are recorded.
        state.muted = hello.record === false;
        state.run = hello.run || null;
        state.handoff = hello.handoff || null;
        state.lastHandoff = hello.lastHandoff || null;
        state.personas = hello.personas || [];
        if (hello.prefs) Object.assign(state.prefs, hello.prefs);
        const data = await post('load', { origin: location.origin });
        state.events = (data && data.events) || [];
      }
    } else {
      const d = lsRead();
      state.events = Array.isArray(d.events) ? d.events : [];
      state.run = d.run || null;
      state.handoff = d.handoff || null;
      state.lastHandoff = d.lastHandoff || null;
      state.personas = Array.isArray(d.personas) ? d.personas : [];
      state.drained = Math.min(d.drained || 0, state.events.length);
      if (d.prefs) Object.assign(state.prefs, d.prefs);
    }
    state.ready = true;
    if (state.run && !state.blocked && !state.handoff && !state.muted) emit({ type: 'nav', kind: 'load', from: null });
    notify('ready');
    return status();
  })();
})();
