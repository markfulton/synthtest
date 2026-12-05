/* SynthTest overlay.
 * Draws the recorded layers on top of the live page: click heat, scroll reach, pinned
 * findings (confusing, improve, drop-off risk, worked well) and predicted click probability.
 * Everything is anchored to live elements, so marks follow the layout at any viewport size.
 */
(() => {
  'use strict';
  const api = window.synthtest;
  if (!api || api._overlay) return;
  const core = api._core;
  const state = core.state;

  const LAYERS = [
    { id: 'clicks', label: 'Clicks', color: '#ff6a3d', kind: 'heat' },
    { id: 'scroll', label: 'Scroll reach', color: '#38bdf8', kind: 'line' },
    { id: 'confusion', label: 'Confusing', color: '#fbbf24', kind: 'pin', glyph: '?' },
    { id: 'improve', label: 'Improve', color: '#60a5fa', kind: 'pin', glyph: '↑' },
    { id: 'dropoff', label: 'Drop-off risk', color: '#fb5a7a', kind: 'pin', glyph: '!' },
    { id: 'delight', label: 'Worked well', color: '#34d399', kind: 'pin', glyph: '✓' },
    { id: 'predicted', label: 'Predicted', color: '#c084fc', kind: 'box' },
  ];
  const LAYER = Object.fromEntries(LAYERS.map((l) => [l.id, l]));
  const FALLBACK_COLORS = ['#f97316', '#22d3ee', '#a78bfa', '#34d399', '#f472b6', '#facc15', '#60a5fa', '#fb7185'];

  const CSS_TEXT = `
:host{all:initial}
*{box-sizing:border-box}
.stage{position:fixed;inset:0;pointer-events:none;font:12px/1.45 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#e8eaf0}
canvas{position:absolute;inset:0;width:100%;height:100%;opacity:.8}
.marks{position:absolute;inset:0;overflow:hidden}
.pin{position:absolute;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;display:grid;place-items:center;font-weight:800;font-size:12px;color:#0b0d12;border:2px solid #0b0d12;box-shadow:0 2px 10px rgba(0,0,0,.5);pointer-events:auto;cursor:pointer;transition:transform .12s}
.pin:hover,.pin.on{transform:scale(1.2)}
.pin .n{position:absolute;top:-8px;right:-10px;min-width:15px;height:15px;border-radius:8px;background:#0b0d12;color:#fff;font-size:9px;font-weight:700;display:grid;place-items:center;padding:0 3px}
.box{position:absolute;border:2px solid;border-radius:6px}
.box .pct{position:absolute;left:-2px;top:-17px;font-size:10px;font-weight:800;padding:1px 5px;border-radius:4px 4px 4px 0;color:#0b0d12;white-space:nowrap}
.outline{position:absolute;border:2px dashed;border-radius:7px}
.flash{animation:ph-flash 1.4s ease-out 1}
@keyframes ph-flash{0%{box-shadow:0 0 0 0 rgba(255,255,255,.75)}100%{box-shadow:0 0 0 22px rgba(255,255,255,0)}}
.line{position:absolute;left:0;right:0;height:0;border-top:2px dashed}
.line span{position:absolute;right:12px;top:-21px;font-size:11px;font-weight:700;padding:2px 8px;border-radius:6px;color:#0b0d12;white-space:nowrap}
.rec{position:fixed;top:0;left:0;right:0;height:3px;pointer-events:none}
.bar{position:fixed;left:50%;bottom:14px;transform:translateX(-50%);display:flex;gap:6px;align-items:center;padding:6px 8px;background:rgba(13,15,22,.94);border:1px solid rgba(255,255,255,.14);border-radius:14px;box-shadow:0 12px 44px rgba(0,0,0,.55);pointer-events:auto;max-width:calc(100vw - 20px);overflow-x:auto;scrollbar-width:none;font:12px/1.45 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#e8eaf0}
.brand{display:flex;align-items:center;gap:7px;font-weight:700;padding:0 6px 0 4px;white-space:nowrap}
.brand i{width:10px;height:10px;border-radius:50%;background:conic-gradient(#ff6a3d,#fbbf24,#34d399,#38bdf8,#c084fc,#ff6a3d)}
button{font:inherit;color:inherit}
.chip{display:flex;align-items:center;gap:6px;padding:5px 9px;border-radius:9px;border:1px solid transparent;background:rgba(255,255,255,.07);cursor:pointer;white-space:nowrap}
.chip:hover{background:rgba(255,255,255,.13)}
.chip.off{opacity:.4}
.chip i{width:9px;height:9px;border-radius:50%;display:inline-block}
.chip b{font-weight:600;opacity:.65;font-size:11px}
.sep{width:1px;align-self:stretch;background:rgba(255,255,255,.12);margin:2px 2px}
.panel{position:fixed;top:12px;right:12px;bottom:68px;width:344px;max-width:calc(100vw - 24px);display:flex;flex-direction:column;background:rgba(13,15,22,.96);border:1px solid rgba(255,255,255,.14);border-radius:14px;pointer-events:auto;box-shadow:0 12px 44px rgba(0,0,0,.55);overflow:hidden;font:12px/1.45 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#e8eaf0}
.panel[hidden]{display:none}
.head{padding:12px 14px 8px}
.head h1{margin:0;font-size:13px;font-weight:700}
.head p{margin:2px 0 0;opacity:.6;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tabs{display:flex;gap:4px;padding:0 10px 8px;border-bottom:1px solid rgba(255,255,255,.09)}
.tabs button{flex:1;padding:6px 4px;border-radius:8px;border:0;background:transparent;cursor:pointer;opacity:.6}
.tabs button.on{background:rgba(255,255,255,.1);opacity:1;font-weight:600}
.body{flex:1;overflow-y:auto;padding:8px 10px 12px;scrollbar-width:thin}
.item{padding:9px 10px;border-radius:10px;background:rgba(255,255,255,.045);margin-bottom:6px;cursor:pointer;border:1px solid transparent}
.item:hover,.item.on{border-color:rgba(255,255,255,.22);background:rgba(255,255,255,.08)}
.item.gone{opacity:.55}
.meta{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:4px;font-size:11px}
.tag{display:inline-flex;align-items:center;gap:5px;padding:1px 7px;border-radius:999px;font-weight:700;color:#0b0d12}
.who{display:inline-flex;align-items:center;gap:5px;opacity:.85}
.who i{width:8px;height:8px;border-radius:50%;display:inline-block}
.sev{margin-left:auto;letter-spacing:1px;opacity:.75}
.note{font-size:12.5px}
.fix{margin-top:5px;padding-left:9px;border-left:2px solid #60a5fa;opacity:.9}
.on-el{margin-top:5px;opacity:.55;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.empty{opacity:.55;padding:18px 8px;text-align:center}
.row{display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:10px;background:rgba(255,255,255,.045);margin-bottom:6px;cursor:pointer}
.row:hover{background:rgba(255,255,255,.09)}
.row.cur{outline:1px solid rgba(255,255,255,.28)}
.row .grow{flex:1;min-width:0}
.row .t{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.row .s{opacity:.6;font-size:11px}
.dot{width:10px;height:10px;border-radius:50%;flex:none}
.badge{font-size:10px;font-weight:700;padding:1px 7px;border-radius:999px;background:rgba(255,255,255,.12)}
.badge.bad{background:#fb5a7a;color:#0b0d12}
.badge.good{background:#34d399;color:#0b0d12}
.foot{padding:7px 12px;border-top:1px solid rgba(255,255,255,.09);opacity:.6;font-size:11px}
.handoff{position:fixed;top:14px;left:50%;transform:translateX(-50%);width:440px;max-width:calc(100vw - 24px);padding:14px 16px;background:#fff8e6;color:#1a1408;border:2px solid #f5a524;border-radius:14px;box-shadow:0 14px 50px rgba(0,0,0,.45);pointer-events:auto;font:13px/1.45 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.handoff[hidden]{display:none}
.handoff h2{margin:0 0 4px;font-size:14px;font-weight:800;display:flex;align-items:center;gap:8px}
.handoff h2 i{width:9px;height:9px;border-radius:50%;background:#f5a524;animation:ph-pulse 1.4s ease-in-out infinite}
@keyframes ph-pulse{50%{opacity:.25}}
.handoff p{margin:0 0 4px}
.handoff .hint{opacity:.7;font-size:12px}
.handoff .acts{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;align-items:center}
.handoff button{white-space:nowrap;padding:7px 14px;border-radius:9px;border:1px solid #1a1408;background:#1a1408;color:#fff8e6;font-weight:700;cursor:pointer}
.handoff button.ghost{background:transparent;color:#1a1408;font-weight:500;border-color:rgba(26,20,8,.35)}
.handoff small{margin-left:auto;opacity:.6}
.card{position:fixed;width:300px;max-width:calc(100vw - 24px);padding:10px 12px;background:rgba(13,15,22,.98);border:1px solid rgba(255,255,255,.2);border-radius:12px;box-shadow:0 12px 44px rgba(0,0,0,.6);pointer-events:none;font:12px/1.45 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#e8eaf0}
.card[hidden]{display:none}
.card .entry+.entry{margin-top:9px;padding-top:9px;border-top:1px solid rgba(255,255,255,.1)}
`;

  let host, root, stage, canvas, ctx, marks, bar, panel, card, rec, banner;
  let visible = false;
  let tab = 'findings';
  let focusKey = null;
  let raf = 0;
  let stamp, palette;
  const cache = new Map();

  // ------------------------------------------------------------------ helpers
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    if (props) {
      for (const k in props) {
        const v = props[k];
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'style') Object.assign(el.style, v);
        else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      el.appendChild(typeof kid === 'object' ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }
  const empty = (el) => { while (el.firstChild) el.removeChild(el.firstChild); };

  function personaColor(id) {
    const p = core.personaOf(id);
    if (p && p.color) return p.color;
    const ids = [...new Set(state.events.map((e) => e.persona).filter(Boolean))];
    return FALLBACK_COLORS[Math.max(0, ids.indexOf(id)) % FALLBACK_COLORS.length];
  }
  function personaName(id) {
    const p = core.personaOf(id);
    return p ? p.name : id || 'Unknown';
  }
  const layerOn = (id) => state.prefs.layers[id] !== false;
  const personaOn = (id) => !state.prefs.personas || state.prefs.personas.includes(id);

  function pageEvents() {
    const key = core.pageKey();
    return state.events.filter((e) => e.page === key);
  }
  function live(target) {
    if (!target) return null;
    const key = target.selector + '|' + target.text;
    if (cache.has(key)) {
      const hit = cache.get(key);
      if (!hit || hit.isConnected) return hit;
    }
    const el = core.resolve(target);
    cache.set(key, el);
    return el;
  }
  function inView(r) {
    return r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth && r.width > 0;
  }
  /** False when something else (a dialog, a menu, a backdrop) sits on top of the element. */
  function uncovered(el, r) {
    const x = Math.min(window.innerWidth - 1, Math.max(0, r.left + r.width / 2));
    const y = Math.min(window.innerHeight - 1, Math.max(0, r.top + r.height / 2));
    const top = document.elementsFromPoint(x, y).find((n) => !core.inOverlay(n));
    return !top || el.contains(top) || top.contains(el);
  }
  const seen = (el, r) => inView(r) && uncovered(el, r);

  // ------------------------------------------------------------------- mount
  function mount() {
    if (host) return true;
    if (!document.body) return false;
    host = document.createElement('div');
    host.id = core.HOST_ID;
    host.style.cssText = 'position:fixed;inset:0;z-index:2147483646;pointer-events:none;';
    root = host.attachShadow({ mode: 'open' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS_TEXT);
    root.adoptedStyleSheets = [sheet];
    canvas = h('canvas');
    marks = h('div', { class: 'marks' });
    stage = h('div', { class: 'stage' }, canvas, marks);
    rec = h('div', { class: 'rec' });
    bar = h('div', { class: 'bar' });
    panel = h('div', { class: 'panel' });
    card = h('div', { class: 'card', hidden: true });
    banner = h('div', { class: 'handoff', hidden: true, role: 'alertdialog', 'aria-label': 'SynthTest needs you' });
    root.append(stage, rec, bar, panel, card, banner);
    document.documentElement.appendChild(host);
    ctx = canvas.getContext('2d', { willReadFrequently: true });
    return true;
  }

  function buildStamp() {
    const r = 24, blur = 22, d = Math.round((r + blur * 1.8) * 2); // room for the full blur falloff
    stamp = document.createElement('canvas');
    stamp.width = stamp.height = d;
    const c = stamp.getContext('2d');
    c.shadowOffsetX = c.shadowOffsetY = d * 2;
    c.shadowBlur = blur;
    c.shadowColor = 'black';
    c.beginPath();
    c.arc(-d * 1.5, -d * 1.5, r, 0, Math.PI * 2);
    c.fill();
    const g = document.createElement('canvas');
    g.width = 1; g.height = 256;
    const gc = g.getContext('2d');
    const grad = gc.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0.2, '#2b6cff');
    grad.addColorStop(0.45, '#22d3ee');
    grad.addColorStop(0.65, '#a3e635');
    grad.addColorStop(0.85, '#fbbf24');
    grad.addColorStop(1, '#ef4444');
    gc.fillStyle = grad;
    gc.fillRect(0, 0, 1, 256);
    palette = gc.getImageData(0, 0, 1, 256).data;
  }

  // ------------------------------------------------------------------ render
  function drawHeat(points) {
    const W = window.innerWidth, H = window.innerHeight;
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    ctx.clearRect(0, 0, W, H);
    if (!points.length) return;
    if (!stamp) buildStamp();
    const half = stamp.width / 2;
    const weight = Math.max(0.3, Math.min(0.7, 2.2 / Math.sqrt(points.length)));
    for (const p of points) {
      ctx.globalAlpha = Math.min(1, weight * (p.w || 1));
      ctx.drawImage(stamp, p.x - half, p.y - half);
    }
    ctx.globalAlpha = 1;
    const img = ctx.getImageData(0, 0, W, H);
    const px = img.data;
    for (let i = 3; i < px.length; i += 4) {
      const a = px[i];
      if (!a) continue;
      const j = a * 4;
      px[i - 3] = palette[j];
      px[i - 2] = palette[j + 1];
      px[i - 1] = palette[j + 2];
      px[i] = Math.min(235, a + 40);
    }
    ctx.putImageData(img, 0, 0);
  }

  let hidden = 0;
  function layout() {
    raf = 0;
    if (!visible || !host) return;
    const events = pageEvents().filter((e) => personaOn(e.persona));
    empty(marks);
    hidden = 0;

    // Clicks
    const points = [];
    if (layerOn('clicks')) {
      for (const e of events) {
        if (e.layer !== 'clicks' || !e.target) continue;
        const el = live(e.target);
        if (!el) { hidden++; continue; }
        const r = el.getBoundingClientRect();
        if (!seen(el, r)) continue;
        points.push({ x: r.left + r.width * e.target.rx, y: r.top + r.height * e.target.ry, w: e.type === 'input' ? 0.6 : 1 });
      }
    }
    drawHeat(points);

    // Predicted click probability, latest batch per persona
    if (layerOn('predicted')) {
      const latest = {};
      for (const e of events) if (e.type === 'predict') latest[e.persona] = e.batch;
      const byEl = new Map();
      for (const e of events) {
        if (e.type !== 'predict' || latest[e.persona] !== e.batch) continue;
        const el = live(e.target);
        if (!el) continue;
        if (!byEl.has(el)) byEl.set(el, []);
        byEl.get(el).push(e);
      }
      const color = LAYER.predicted.color;
      byEl.forEach((list, el) => {
        const r = el.getBoundingClientRect();
        if (!seen(el, r)) return;
        const p = list.reduce((s, e) => s + e.p, 0) / list.length;
        if (p < 0.03) return;
        const box = h('div', { class: 'box', style: {
          left: r.left - 3 + 'px', top: r.top - 3 + 'px', width: r.width + 6 + 'px', height: r.height + 6 + 'px',
          borderColor: color, background: `rgba(192,132,252,${Math.min(0.5, 0.06 + p * 0.9).toFixed(2)})`,
        } }, h('span', { class: 'pct', style: { background: color } }, Math.round(p * 100) + '%'));
        marks.appendChild(box);
      });
    }

    // Scroll reach, furthest point per persona
    if (layerOn('scroll')) {
      const best = new Map();
      for (const e of events) {
        if (e.type !== 'scroll') continue;
        const k = e.persona + '|' + e.scroller;
        if (!best.has(k) || best.get(k).reach < e.reach) best.set(k, e);
      }
      best.forEach((e) => {
        let y, left = 0, width = window.innerWidth;
        if (e.scroller === 'window') {
          const total = (document.scrollingElement || document.documentElement).scrollHeight;
          y = e.depth * total - window.scrollY;
        } else {
          let sc = null;
          try { sc = document.querySelector(e.scroller); } catch (_) {}
          if (!sc) return;
          const r = sc.getBoundingClientRect();
          y = r.top + e.depth * sc.scrollHeight - sc.scrollTop;
          if (y < r.top || y > r.bottom + 2) return;
          left = r.left; width = r.width;
        }
        if (y < 24 || y > window.innerHeight) return;
        const color = personaColor(e.persona);
        marks.appendChild(h('div', { class: 'line', style: { top: y + 'px', left: left + 'px', width: width + 'px', right: 'auto', borderColor: color } },
          h('span', { style: { background: color } }, `${personaName(e.persona).split(' ')[0]} stopped here · ${Math.round(e.depth * 100)}%`)));
      });
    }

    // Findings pinned to elements
    const groups = new Map();
    for (const e of events) {
      if (e.type !== 'note' || !layerOn(e.layer)) continue;
      const el = e.target ? live(e.target) : null;
      if (e.target && !el) continue;
      const key = (e.target ? e.target.selector : 'page') + '|' + e.layer;
      if (!groups.has(key)) groups.set(key, { key, layer: e.layer, el, list: [], anchor: e.target ? e.target.selector : 'page' });
      groups.get(key).list.push(e);
    }
    const slots = new Map();
    let pageSlot = 0;
    groups.forEach((g) => {
      let x, y, r = null;
      if (g.el) {
        r = g.el.getBoundingClientRect();
        if (!seen(g.el, r)) return;
        const n = slots.get(g.anchor) || 0;
        slots.set(g.anchor, n + 1);
        x = Math.min(window.innerWidth - 14, Math.max(14, r.right - 4 - n * 24));
        y = Math.min(window.innerHeight - 14, Math.max(14, r.top + 4));
      } else {
        x = 22 + pageSlot++ * 26;
        y = 22;
      }
      const L = LAYER[g.layer];
      if (focusKey === g.key && r) {
        marks.appendChild(h('div', { class: 'outline', style: {
          left: r.left - 4 + 'px', top: r.top - 4 + 'px', width: r.width + 8 + 'px', height: r.height + 8 + 'px', borderColor: L.color,
        } }));
      }
      const pin = h('div', {
        class: 'pin' + (focusKey === g.key ? ' on' : ''), style: { left: x + 'px', top: y + 'px', background: L.color },
        onmouseenter: () => { focusKey = g.key; showCard(g, x, y); schedule(); },
        onmouseleave: () => { focusKey = null; card.hidden = true; schedule(); },
        onclick: (ev) => { ev.stopPropagation(); tab = 'findings'; state.prefs.panel = true; renderPanel(g.key); },
      }, L.glyph, g.list.length > 1 ? h('span', { class: 'n' }, g.list.length) : null);
      marks.appendChild(pin);
    });

    rec.style.background = state.run ? personaColor(state.run.persona) : 'transparent';
    const foot = panel.querySelector('.foot');
    if (foot) foot.textContent = hidden
      ? `${hidden} click${hidden === 1 ? '' : 's'} on elements not on screen now (a closed menu, modal or step).`
      : 'Marks follow live elements. Alt+Shift+H hides the overlay.';
  }
  function schedule() {
    if (!raf) raf = requestAnimationFrame(layout);
  }

  function entry(e) {
    const L = LAYER[e.layer];
    return h('div', { class: 'entry' },
      h('div', { class: 'meta' },
        h('span', { class: 'tag', style: { background: L.color } }, L.label),
        h('span', { class: 'who' }, h('i', { style: { background: personaColor(e.persona) } }), personaName(e.persona)),
        typeof e.p === 'number' ? h('span', { class: 'badge bad' }, Math.round(e.p * 100) + '% leave') : null,
        h('span', { class: 'sev', title: 'Severity ' + e.severity + ' of 5' }, '●'.repeat(e.severity) + '○'.repeat(5 - e.severity))),
      h('div', { class: 'note' }, e.note),
      e.quote ? h('div', { class: 'on-el' }, '“' + e.quote + '”') : null,
      e.suggestion ? h('div', { class: 'fix' }, e.suggestion) : null);
  }

  function showCard(group, x, y) {
    empty(card);
    group.list.slice().sort((a, b) => b.severity - a.severity).forEach((e) => card.appendChild(entry(e)));
    card.hidden = false;
    const w = Math.min(300, window.innerWidth - 24);
    const left = x + 18 + w > window.innerWidth - 8 ? Math.max(8, x - w - 18) : x + 18;
    card.style.left = left + 'px';
    const hgt = card.offsetHeight;
    card.style.top = Math.max(8, Math.min(window.innerHeight - hgt - 8, y - 12)) + 'px';
  }

  function goTo(e) {
    const el = e.target ? live(e.target) : null;
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    focusKey = e.target.selector + '|' + e.layer;
    setTimeout(() => {
      const r = el.getBoundingClientRect();
      const ring = h('div', { class: 'outline flash', style: {
        left: r.left - 4 + 'px', top: r.top - 4 + 'px', width: r.width + 8 + 'px', height: r.height + 8 + 'px', borderColor: LAYER[e.layer].color,
      } });
      stage.appendChild(ring);
      setTimeout(() => ring.remove(), 1500);
      schedule();
    }, 380);
  }

  // ---------------------------------------------------------------- controls
  function renderBar() {
    empty(bar);
    const events = pageEvents().filter((e) => personaOn(e.persona));
    const count = {};
    for (const e of events) if (e.layer) count[e.layer] = (count[e.layer] || 0) + 1;
    bar.appendChild(h('div', { class: 'brand' }, h('i'), 'SynthTest'));
    bar.appendChild(h('div', { class: 'sep' }));
    for (const L of LAYERS) {
      bar.appendChild(h('button', {
        class: 'chip' + (layerOn(L.id) ? '' : ' off'), title: 'Show or hide ' + L.label,
        onclick: () => { state.prefs.layers[L.id] = !layerOn(L.id); core.saveMeta(); refresh(); },
      }, h('i', { style: { background: L.color } }), L.label, h('b', null, count[L.id] || 0)));
    }
    bar.appendChild(h('div', { class: 'sep' }));
    bar.appendChild(h('button', { class: 'chip', title: 'Findings, pages and personas',
      onclick: () => { state.prefs.panel = !state.prefs.panel; core.saveMeta(); renderPanel(); } }, 'Panel'));
    bar.appendChild(h('button', { class: 'chip', title: 'Hide the overlay', onclick: () => api.hide() }, '✕'));
  }

  function renderPanel(scrollKey) {
    panel.hidden = !state.prefs.panel;
    if (panel.hidden) return;
    empty(panel);
    const all = state.events;
    const here = pageEvents();
    const people = [...new Set(all.map((e) => e.persona).filter(Boolean))];
    panel.appendChild(h('div', { class: 'head' },
      h('h1', null, 'Synthetic session findings'),
      h('p', null, `${location.host}${core.normPath(location.pathname)} · ${people.length} persona${people.length === 1 ? '' : 's'}`)));
    const tabs = h('div', { class: 'tabs' });
    for (const [id, text] of [['findings', 'This page'], ['pages', 'Pages'], ['personas', 'Personas']]) {
      tabs.appendChild(h('button', { class: tab === id ? 'on' : '', onclick: () => { tab = id; renderPanel(); } }, text));
    }
    panel.appendChild(tabs);
    const body = h('div', { class: 'body' });
    panel.appendChild(body);

    if (tab === 'findings') {
      const notes = here.filter((e) => e.type === 'note' && personaOn(e.persona) && layerOn(e.layer))
        .sort((a, b) => b.severity - a.severity || a.ts - b.ts);
      if (!notes.length) body.appendChild(h('div', { class: 'empty' }, 'No findings recorded on this page for the selected personas and layers.'));
      for (const e of notes) {
        const el = e.target ? live(e.target) : null;
        const key = (e.target ? e.target.selector : 'page') + '|' + e.layer;
        const item = h('div', { class: 'item' + (e.target && !el ? ' gone' : '') + (scrollKey === key ? ' on' : ''), onclick: () => goTo(e) }, entry(e),
          h('div', { class: 'on-el' }, e.target ? `On: ${e.target.text || e.target.tag}${el ? '' : ' (not on screen now)'}` : 'Whole page'));
        body.appendChild(item);
        if (scrollKey === key) setTimeout(() => item.scrollIntoView({ block: 'nearest' }), 0);
      }
    } else if (tab === 'pages') {
      const pages = new Map();
      for (const e of all) {
        if (!e.page || !personaOn(e.persona)) continue;
        if (!pages.has(e.page)) pages.set(e.page, { page: e.page, path: e.path, origin: e.origin, clicks: 0, notes: 0, drop: 0, people: new Set() });
        const p = pages.get(e.page);
        if (e.type === 'click') p.clicks++;
        if (e.type === 'note') { p.notes++; if (e.layer === 'dropoff') p.drop++; }
        if (e.persona) p.people.add(e.persona);
      }
      const cur = core.pageKey();
      [...pages.values()].sort((a, b) => b.notes - a.notes || b.clicks - a.clicks).forEach((p) => {
        const reachable = p.origin === location.origin && !p.path.includes(':id');
        body.appendChild(h('div', { class: 'row' + (p.page === cur ? ' cur' : ''), title: reachable ? 'Open this page' : p.page,
          onclick: () => { if (reachable && p.page !== cur) location.assign(p.path); } },
          h('div', { class: 'grow' }, h('div', { class: 't' }, p.path), h('div', { class: 's' }, `${p.people.size} persona${p.people.size === 1 ? '' : 's'} · ${p.clicks} clicks · ${p.notes} findings`)),
          p.drop ? h('span', { class: 'badge bad' }, p.drop + ' drop-off') : null));
      });
      if (!pages.size) body.appendChild(h('div', { class: 'empty' }, 'Nothing recorded yet.'));
    } else {
      for (const id of people) {
        const p = core.personaOf(id);
        const mine = all.filter((e) => e.persona === id);
        const end = mine.filter((e) => e.type === 'stop').pop();
        const on = personaOn(id);
        body.appendChild(h('div', { class: 'row', style: { opacity: on ? 1 : 0.45 }, title: end && end.reason ? end.reason : '',
          onclick: () => {
            const cur = state.prefs.personas || people.slice();
            const next = cur.includes(id) ? cur.filter((x) => x !== id) : cur.concat(id);
            state.prefs.personas = next.length === people.length ? null : next;
            core.saveMeta(); refresh();
          } },
          h('span', { class: 'dot', style: { background: personaColor(id) } }),
          h('div', { class: 'grow' },
            h('div', { class: 't' }, personaName(id)),
            h('div', { class: 's' }, (p && (p.segment || (p.firmographics && p.firmographics.role))) || `${mine.filter((e) => e.type === 'click').length} clicks`)),
          end ? h('span', { class: 'badge ' + (end.outcome === 'completed' ? 'good' : 'bad') }, end.outcome) : state.run && state.run.persona === id ? h('span', { class: 'badge' }, 'recording') : null));
      }
      if (!people.length) body.appendChild(h('div', { class: 'empty' }, 'No personas have run yet.'));
      else body.appendChild(h('div', { class: 'empty' }, 'Click a persona to include or exclude it from every layer.'));
    }
    panel.appendChild(h('div', { class: 'foot' }, ''));
    schedule();
  }

  /** The "your turn" banner: shown on every page while the agent waits for a person. */
  function renderBanner() {
    if (!banner) return;
    const ho = state.handoff;
    banner.hidden = !ho;
    if (!ho) return;
    empty(banner);
    banner.append(
      h('h2', null, h('i'), ho.title || 'Your turn'),
      h('p', null, ho.reason),
      ho.hint ? h('p', { class: 'hint' }, ho.hint) : null,
      h('div', { class: 'acts' },
        h('button', { onclick: () => api.handoffDone('done') }, 'Done, continue the test'),
        h('button', { class: 'ghost', onclick: () => api.handoffDone('skipped') }, 'Skip this step'),
        h('small', null, 'Nothing you do here is recorded')),
    );
  }

  function refresh() {
    if (!host && !mount()) return;
    renderBanner();
    bar.style.display = visible ? '' : 'none';
    stage.style.display = visible ? '' : 'none';
    rec.style.background = state.run ? personaColor(state.run.persona) : 'transparent';
    if (!visible) { panel.hidden = true; card.hidden = true; return; }
    renderBar();
    renderPanel();
    schedule();
  }

  function show() {
    const go = () => {
      if (!mount()) return;
      if (window.innerWidth < 720 && state.prefs.panel === true && !state.prefs._panelTouched) state.prefs.panel = false;
      visible = true;
      cache.clear();
      refresh();
    };
    if (document.body) go(); else document.addEventListener('DOMContentLoaded', go, { once: true });
  }
  function hide() {
    visible = false;
    if (host) refresh();
  }

  // ------------------------------------------------------------------ wiring
  let mutTimer = 0;
  const invalidate = () => {
    if (!visible || mutTimer) return;
    mutTimer = setTimeout(() => {
      mutTimer = 0;
      cache.clear();
      const body = panel && panel.querySelector('.body');
      const at = body ? body.scrollTop : 0;
      if (tab === 'findings' && !panel.hidden && !panel.matches(':hover')) {
        renderPanel();
        const next = panel.querySelector('.body');
        if (next) next.scrollTop = at;
      }
      schedule();
    }, 250);
  };
  document.addEventListener('scroll', () => visible && schedule(), true);
  window.addEventListener('resize', () => { cache.clear(); if (visible) schedule(); });
  new MutationObserver((list) => {
    if (!visible) return;
    for (const m of list) if (!core.inOverlay(m.target)) { invalidate(); return; }
  }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'open', 'aria-expanded'] });
  window.addEventListener('keydown', (e) => {
    if (e.altKey && e.shiftKey && e.code === 'KeyH') { visible ? api.hide() : api.show(); }
  });

  core.on((why) => {
    if (why === 'ready' && state.prefs.overlay && !state.run) show();
    else if ((state.run || state.handoff || banner) && !visible) { if (mount()) refresh(); }
    else if (visible) { cache.clear(); refresh(); }
  });

  document.addEventListener('DOMContentLoaded', () => { if ((state.handoff || state.run) && mount()) refresh(); });
  api._overlay = { show, hide, visible: () => visible, layers: LAYERS };
  if (state.ready && state.prefs.overlay && !state.run) show();
})();
