// Static report: one self-contained HTML page with the funnel, ranked findings, a map of
// every page the personas touched and the persona cards. No scripts to load, no server needed.
import { readFileSync } from 'node:fs';
import { analyze } from './analyze.mjs';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LAYERS = {
  dropoff: { label: 'Drop-off risk', glyph: '!' },
  confusion: { label: 'Confusing', glyph: '?' },
  improve: { label: 'Improve', glyph: '↑' },
  delight: { label: 'Worked well', glyph: '✓' },
};
const FALLBACK = ['#f97316', '#22d3ee', '#a78bfa', '#34d399', '#f472b6', '#facc15'];

const STYLE = `
/* Layout: a single reading column of evidence. Summary first, then the funnel grid, ranked findings, page maps, people. */
:root{
  --bg:#f6f5f2;--surface:#ffffff;--ink:#16181d;--muted:#5d6470;--line:#dcdad3;--wash:#eceae4;
  --accent:#e2521d;--drop:#d6335a;--confuse:#b57b00;--improve:#2563c9;--good:#0f8a5f;--predict:#7c3aed;
  --display:"Bricolage Grotesque","Segoe UI",system-ui,sans-serif;
  --body:"IBM Plex Sans","Segoe UI",system-ui,sans-serif;
  --mono:"IBM Plex Mono",ui-monospace,Consolas,monospace;
}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){
  --bg:#0f1116;--surface:#181b22;--ink:#eceef2;--muted:#9aa2b1;--line:#2b303b;--wash:#1f232c;
  --accent:#ff7a45;--drop:#ff6b8b;--confuse:#f5b83d;--improve:#6ea8ff;--good:#3ddc97;--predict:#b794f6;color-scheme:dark}}
:root[data-theme="dark"]{
  --bg:#0f1116;--surface:#181b22;--ink:#eceef2;--muted:#9aa2b1;--line:#2b303b;--wash:#1f232c;
  --accent:#ff7a45;--drop:#ff6b8b;--confuse:#f5b83d;--improve:#6ea8ff;--good:#3ddc97;--predict:#b794f6;color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 var(--body)}
.wrap{max-width:1040px;margin:0 auto;padding-inline:20px;padding-block:36px 72px;display:flex;flex-direction:column;gap:44px}
h1,h2,h3{font-family:var(--display);text-wrap:balance;margin:0;line-height:1.15}
h1{font-size:clamp(28px,5vw,42px);font-weight:700;letter-spacing:-.01em}
h2{font-size:22px;font-weight:650}
h3{font-size:15px;font-weight:650}
p{margin:0}
.eyebrow{font:600 11px/1 var(--mono);letter-spacing:.12em;text-transform:uppercase;color:var(--accent)}
.lede{color:var(--muted);max-width:68ch;font-size:16px}
header{display:flex;flex-direction:column;gap:12px}
section{display:flex;flex-direction:column;gap:16px}
.sub{color:var(--muted);max-width:70ch}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:1px;background:var(--line);border:1px solid var(--line);border-radius:12px;overflow:hidden}
.stat{background:var(--surface);padding:14px 16px;display:flex;flex-direction:column;gap:2px}
.stat b{font:650 26px/1.1 var(--display);font-variant-numeric:tabular-nums}
.stat span{font-size:12px;color:var(--muted)}
.scroll{overflow-x:auto}
table{border-collapse:collapse;width:100%;font-size:13.5px}
th,td{padding:9px 10px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
th{font:600 11px/1.2 var(--mono);letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
td.c,th.c{text-align:center}
.who{display:inline-flex;align-items:center;gap:6px;white-space:nowrap}
.dot{width:9px;height:9px;border-radius:50%;display:inline-block;flex:none}
.mark{display:inline-grid;place-items:center;width:22px;height:22px;border-radius:50%;font:700 12px/1 var(--mono)}
.mark.ok{background:color-mix(in srgb,var(--good) 18%,transparent);color:var(--good)}
.mark.lost{background:var(--drop);color:var(--bg)}
.mark.no{color:var(--line)}
tr.pending td{color:var(--muted);font-style:italic;background:var(--wash)}
.num{font:13px var(--mono);font-variant-numeric:tabular-nums}
.num.hot{color:var(--drop);font-weight:700}
.filters button{font:500 13px var(--body);color:var(--ink);background:var(--surface);border:1px solid var(--line);border-radius:999px;padding:5px 12px;cursor:pointer;display:inline-flex;align-items:center;gap:6px}
.filters button[aria-pressed="false"]{opacity:.45}
.filters button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.pill{font:600 11px/1 var(--mono);letter-spacing:.04em;text-transform:uppercase;padding:4px 8px;border-radius:999px;background:color-mix(in srgb,var(--c) 16%,transparent);color:var(--c)}
.sev{font:12px var(--mono);color:var(--muted);letter-spacing:1px}
.where{font:12px var(--mono);color:var(--muted);overflow-wrap:anywhere}
.quote{color:var(--muted);font-style:italic}
.fix{margin-top:2px;padding:6px 10px;border-radius:8px;background:var(--wash);font-size:14px}
.fix b{font:600 11px var(--mono);letter-spacing:.06em;text-transform:uppercase;color:var(--improve);margin-right:6px}
.shot{margin-top:10px;border:1px solid var(--line);border-radius:8px;max-width:100%;display:block}
.maps{display:flex;flex-direction:column;gap:12px;min-width:0}
.map{background:var(--surface);border:1px solid var(--line);border-radius:10px;overflow:hidden;margin:0}
.frame{max-height:640px;overflow-y:auto;scrollbar-width:thin}
.frame:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
.whos{display:flex;flex-wrap:wrap;gap:4px 12px}
.map svg{display:block;width:100%;height:auto}
.cap{font:12px var(--mono);color:var(--muted);display:flex;gap:4px 14px;flex-wrap:wrap}
.map .cap{padding:8px 12px;border-top:1px solid var(--line)}
.side{display:flex;flex-direction:column;gap:10px;min-width:0}
.side .path{font:600 13px var(--mono);overflow-wrap:anywhere}
.bars{display:flex;flex-direction:column;gap:6px;font-size:13px}
.bar{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;align-items:center}
.bar .t{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bar .n{font:12px var(--mono);color:var(--muted);font-variant-numeric:tabular-nums}
.bar i{grid-column:1/-1;height:4px;border-radius:2px;background:var(--accent);display:block}
.people{display:grid;grid-template-columns:repeat(auto-fit,minmax(290px,1fr));gap:12px}
.person{background:var(--surface);border:1px solid var(--line);border-top:4px solid var(--c);border-radius:10px;padding:14px 16px;display:flex;flex-direction:column;gap:8px;min-width:0}
.person .role{color:var(--muted);font-size:13px}
.badge{font:600 11px/1 var(--mono);letter-spacing:.04em;text-transform:uppercase;padding:4px 8px;border-radius:999px;align-self:flex-start}
.badge.completed{background:color-mix(in srgb,var(--good) 18%,transparent);color:var(--good)}
.badge.paused{background:color-mix(in srgb,var(--confuse) 20%,transparent);color:var(--confuse)}
.badge.abandoned,.badge.unfinished,.badge.blocked{background:color-mix(in srgb,var(--drop) 18%,transparent);color:var(--drop)}
.kv{display:grid;grid-template-columns:auto minmax(0,1fr);gap:2px 10px;font-size:13px}
.kv dt{color:var(--muted)}
.kv dd{margin:0}
.steps{font:12px var(--mono);color:var(--muted);overflow-wrap:anywhere}
footer{color:var(--muted);font-size:13px;border-top:1px solid var(--line);padding-top:16px}
[hidden]{display:none!important}

.wrap{gap:32px}
.tabs{position:sticky;top:env(safe-area-inset-top,0px);z-index:5;display:flex;gap:4px;overflow-x:auto;background:var(--bg);padding-block:10px;border-bottom:1px solid var(--line);scrollbar-width:none}
.tabs button{font:600 14px var(--body);color:var(--muted);background:transparent;border:0;border-radius:8px;padding:8px 14px;cursor:pointer;white-space:nowrap}
.tabs button span{font:12px var(--mono);opacity:.7;margin-left:2px}
.tabs button[aria-selected="true"]{background:var(--ink);color:var(--bg)}
.tabs button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.view{gap:28px}
.block{display:flex;flex-direction:column;gap:12px}
.toolbar{display:flex;flex-direction:column;gap:10px;background:var(--bg);padding-block:8px;border-bottom:1px solid var(--line)}
@media (min-width:760px){.toolbar{position:sticky;top:calc(env(safe-area-inset-top,0px) + 57px);z-index:4}}
.filters{display:flex;flex-wrap:wrap;gap:6px}
.toolbar .row{display:flex;flex-wrap:wrap;align-items:center;gap:10px 14px;font-size:13px}
.toolbar select{font:13px var(--body);color:var(--ink);background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:5px 8px;max-width:100%;min-width:0}
.link{font:600 13px var(--body);color:var(--accent);background:none;border:0;padding:4px 0;cursor:pointer;text-align:left;align-self:flex-start}
.link:hover{text-decoration:underline}
.link:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.count{margin-left:auto;font:12px var(--mono);color:var(--muted)}
.findings{display:flex;flex-direction:column;gap:6px;list-style:none;margin:0;padding:0}
.finding{background:var(--surface);border:1px solid var(--line);border-left:4px solid var(--c);border-radius:10px}
.finding summary{display:grid;grid-template-columns:30px auto minmax(0,1fr) auto;gap:10px;align-items:center;padding:10px 14px;cursor:pointer;list-style:none}
.finding summary::-webkit-details-marker{display:none}
.finding summary:focus-visible{outline:2px solid var(--accent);outline-offset:-2px;border-radius:8px}
.finding.flash{box-shadow:0 0 0 3px var(--accent)}
.rank{font:650 14px var(--mono);color:var(--muted);font-variant-numeric:tabular-nums}
.title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.finding[open] .title{white-space:normal;font-weight:600}
.meta{display:inline-flex;align-items:center;gap:6px;font:12px var(--mono);color:var(--muted);white-space:nowrap}
.detail{padding:2px 14px 14px 54px;display:flex;flex-direction:column;gap:10px}
.voice{display:flex;flex-direction:column;gap:10px}
.voice > div{display:flex;flex-direction:column;gap:3px}
.mini{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px}
.mini a{display:grid;grid-template-columns:26px minmax(0,1fr);gap:8px;align-items:baseline;padding:6px 10px;border-left:3px solid var(--c);border-radius:6px;background:var(--surface);color:var(--ink);text-decoration:none;font-size:13.5px}
.mini a:hover{background:var(--wash)}
.mini a:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.mini .title{white-space:normal;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.mini.big{gap:6px}
.mini.big a{grid-template-columns:30px auto minmax(0,1fr) auto;padding:11px 14px;border:1px solid var(--line);border-left:4px solid var(--c);border-radius:10px;align-items:center;gap:10px;font-size:15px}
.mini.big .title{display:block;white-space:nowrap}
@media (max-width:640px){
  .finding summary{grid-template-columns:26px minmax(0,1fr) auto}
  .finding summary .pill{display:none}
  .detail{padding-left:14px}
  .mini.big a{grid-template-columns:26px minmax(0,1fr)}
  .mini.big .pill,.mini.big .meta{display:none}
  .mini.big .title{white-space:normal}
}
.pages{display:grid;grid-template-columns:250px minmax(0,1fr);gap:20px;align-items:start}
.picker{display:flex;flex-direction:column;gap:6px;position:sticky;top:calc(env(safe-area-inset-top,0px) + 70px);max-height:calc(100vh - 100px);overflow-y:auto;scrollbar-width:thin}
.pick{display:flex;flex-direction:column;gap:3px;align-items:flex-start;text-align:left;padding:9px 12px;border-radius:10px;border:1px solid var(--line);background:var(--surface);color:var(--ink);cursor:pointer;font:inherit;min-width:0}
.pick .t{font:600 13px var(--mono);overflow-wrap:anywhere}
.pick .s{font-size:12px;color:var(--muted)}
.pick[aria-pressed="true"]{border-color:var(--accent);box-shadow:inset 3px 0 0 var(--accent)}
.pick:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.panels{min-width:0}
.page{display:flex;flex-direction:column;gap:14px;min-width:0}
.pagehead{display:flex;flex-direction:column;gap:6px}
.pagebody{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:18px;align-items:start}
.frame{max-height:72vh}
@media (max-width:1000px){.pagebody{grid-template-columns:minmax(0,1fr)}}
@media (max-width:820px){
  .pages{grid-template-columns:minmax(0,1fr)}
  .picker{position:static;flex-direction:row;overflow-x:auto;max-height:none;padding-bottom:6px}
  .pick{flex:0 0 210px}
}
`;

/** One map of a page: a captured image when there is one, otherwise a wireframe of the recorded elements.
 *  With a capture, every mark is placed by where its element sat when the page was captured. */
function pageMap(page, findings, color, capture) {
  const evs = page.clicks.concat(page.noteEvents).filter((e) => e.target && e.target.rect);
  if (!evs.length) return { svg: '', missing: 0 };
  let W, H, rectOf, missing = 0;
  const parts = [];
  parts.push('<defs><radialGradient id="heat"><stop offset="0" stop-color="#ff3b1f" stop-opacity=".85"/><stop offset=".45" stop-color="#ffb020" stop-opacity=".45"/><stop offset="1" stop-color="#ffb020" stop-opacity="0"/></radialGradient></defs>');
  if (capture) {
    W = capture.w; H = capture.h;
    const rects = capture.rects || {};
    rectOf = (e) => (rects[e.id] ? { x: rects[e.id][0], y: rects[e.id][1], w: rects[e.id][2], h: rects[e.id][3] } : null);
    parts.push(`<image href="data:image/jpeg;base64,${readFileSync(capture.path).toString('base64')}" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="none"/>`);
  } else {
    const widths = {};
    for (const e of evs) widths[e.vw] = (widths[e.vw] || 0) + 1;
    W = +Object.entries(widths).sort((x, y) => y[1] - x[1])[0][0];
    const near = (e) => Math.abs(e.vw - W) / W < 0.08;
    rectOf = (e) => (near(e) ? e.target.rect : null);
    H = Math.max(page.vh || 600, ...evs.filter(near).map((e) => e.target.rect.y + e.target.rect.h + 40));
    parts.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="var(--surface)"/>`);
    const fs = Math.max(11, W / 78);
    const seen = new Set();
    for (const e of evs) {
      const r = rectOf(e), t = e.target;
      if (!r || seen.has(t.selector) || (r.w > W * 0.92 && r.h > H * 0.6)) continue;
      seen.add(t.selector);
      parts.push(`<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" rx="6" fill="var(--wash)" stroke="var(--line)" stroke-width="1.5"/>`);
      const room = Math.floor(r.w / (fs * 0.56));
      if (t.text && room >= 4 && r.h >= fs) {
        const text = t.text.length > room ? t.text.slice(0, room - 1) + '…' : t.text;
        parts.push(`<text x="${r.x + r.w / 2}" y="${r.y + Math.min(r.h / 2, fs * 1.6) + fs * 0.35}" text-anchor="middle" font-size="${fs}" fill="var(--muted)" font-family="var(--body)">${esc(text)}</text>`);
      }
    }
  }
  const at = (e) => {
    const r = rectOf(e);
    return r ? { x: r.x + r.w * (e.target.rx ?? 0.5), y: r.y + r.h * (e.target.ry ?? 0.5) } : null;
  };
  const clicks = page.clicks.filter((e) => e.type === 'click' && e.target);
  const placed = [];
  for (const e of clicks) { const p = at(e); if (p) placed.push([e, p]); else missing++; }
  for (const [, p] of placed) parts.push(`<circle cx="${p.x}" cy="${p.y}" r="${W / 24}" fill="url(#heat)"/>`);
  for (const [e, p] of placed) {
    parts.push(e.dead
      ? `<path d="M${p.x - 7} ${p.y - 7}l14 14m0-14l-14 14" stroke="#ff2d55" stroke-width="3.5" fill="none"/>`
      : `<circle cx="${p.x}" cy="${p.y}" r="${Math.max(5, W / 220)}" fill="${color(e.persona)}" stroke="#fff" stroke-width="1.5"/>`);
  }
  for (const [persona, depth] of Object.entries(page.scroll)) {
    const y = depth * H;
    if (y > H - 6 || y < 60) continue;
    parts.push(`<line x1="0" x2="${W}" y1="${y}" y2="${y}" stroke="${color(persona)}" stroke-width="${Math.max(2, W / 500)}" stroke-dasharray="${W / 100} ${W / 130}"/>`);
  }
  const slot = new Map();
  for (const f of findings) {
    if (f.page !== page.page || !f.target) continue;
    const src = page.noteEvents.filter((e) => e.layer === f.layer && e.target && e.target.selector === f.target.selector).map((e) => rectOf(e)).find(Boolean);
    if (!src) { missing++; continue; }
    const n = slot.get(f.target.selector) || 0;
    slot.set(f.target.selector, n + 1);
    const R = Math.max(12, W / 80);
    const cx = Math.min(W - R - 2, Math.max(R + 2, src.x + src.w - 4 - n * R * 2.2));
    const cy = Math.max(R + 2, src.y + 4);
    parts.push(`<a href="#f-${f.rank}"><circle cx="${cx}" cy="${cy}" r="${R}" fill="var(--${f.cssVar})" stroke="#fff" stroke-width="2"/><text x="${cx}" y="${cy + R * 0.36}" text-anchor="middle" font-size="${R * 1.05}" font-weight="700" fill="#111" font-family="var(--mono)">${f.rank}</text></a>`);
  }
  return { svg: `<svg viewBox="0 0 ${W} ${Math.round(H)}" role="img" aria-label="Map of clicks and findings on ${esc(page.path)}">${parts.join('')}</svg>`, missing };
}

export function renderReport({ events, personas = [], meta = {}, store = null, fragment = false }) {
  const a = analyze(events, personas);
  const byId = Object.fromEntries(personas.map((p) => [p.id, p]));
  const ids = [...new Set(a.runs.map((r) => r.persona))];
  const color = (id) => (byId[id] && byId[id].color) || FALLBACK[Math.max(0, ids.indexOf(id)) % FALLBACK.length];
  const who = (id) => `<span class="who"><i class="dot" style="background:${esc(color(id))}"></i>${esc(byId[id] ? byId[id].name : id)}</span>`;
  const cssVar = { dropoff: 'drop', confusion: 'confuse', improve: 'improve', delight: 'good' };
  a.findings.forEach((f, i) => { f.rank = i + 1; f.cssVar = cssVar[f.layer]; });
  const captures = store ? store.pages() : {};
  const shots = store ? new Set(store.shotIds()) : new Set();
  const project = meta.project || 'Synthetic sessions';
  const t = a.totals;

  const stats = [
    [t.personas, 'personas'],
    [meta.headlineStat ? meta.headlineStat[0] : `${t.completed}/${t.runs}`, meta.headlineStat ? meta.headlineStat[1] : 'runs reached their outcome'],
    [t.dropoff, 'drop-off risks'],
    [t.confusion, 'confusing spots'],
    [t.improve, 'improvements'],
    [t.clicks, `clicks, ${t.deadClicks} dead`],
  ].map(([n, l]) => `<div class="stat"><b>${esc(n)}</b><span>${esc(l)}</span></div>`).join('');

  const baseline = meta.baseline
    ? `<section><h2>Real tester baseline</h2><p class="sub">${esc(meta.baselineNote || 'What early accounts actually did, for comparison with the synthetic runs.')}</p><div class="stats">${Object.entries(meta.baseline).filter(([, v]) => typeof v === 'number' || typeof v === 'string').map(([k, v]) => `<div class="stat"><b>${esc(v)}</b><span>${esc(k.replace(/_/g, ' '))}</span></div>`).join('')}</div></section>`
    : '';

  const order = meta.stageOrder || [];
  const rankOf = (step) => (order.indexOf(step) < 0 ? 999 : order.indexOf(step));
  a.funnel.sort((x, y) => rankOf(x.step) - rankOf(y.step));
  const pending = (meta.pendingStages || []).map((step) => `<tr class="pending"><td>${esc(step)}</td><td colspan="${ids.length + 1}">${esc(meta.pendingNote || 'Not run yet')}</td></tr>`).join('');
  const funnel = a.funnel.length ? `<section><h2>Where each persona got to</h2><p class="sub">Each row is a stage of the journey in the order personas met it. A filled mark means the persona reached it. A red mark is where a run ended without its outcome.</p><div class="scroll"><table><thead><tr><th>Stage</th>${ids.map((id) => `<th class="c">${who(id)}</th>`).join('')}<th>Lost here</th></tr></thead><tbody>${a.funnel.map((f) => `<tr><td>${esc(f.step)}</td>${ids.map((id) => {
    const lost = f.lost.find((l) => l.persona === id);
    return `<td class="c">${lost ? '<span class="mark lost" title="Run ended here">×</span>' : f.reached.includes(id) ? '<span class="mark ok">✓</span>' : '<span class="mark no">·</span>'}</td>`;
  }).join('')}<td>${f.lost.map((l) => `${who(l.persona)}${l.reason ? ': ' + esc(l.reason) : ''}`).join('<br>')}</td></tr>`).join('')}${pending}</tbody></table></div></section>` : '';

  const screens = a.screens && a.screens.length ? `<section><h2>Jev's read of each screen</h2><p class="sub">Before a persona acted, Jev (a model that returns calibrated probabilities) judged the screen for that person: the chance they leave without using anything, whether they can tell what to do next, and how clear the screen is to them.</p><div class="scroll"><table><thead><tr><th>Screen</th><th>Persona</th><th class="c">Would leave</th><th class="c">Knows next step</th><th class="c">Clarity</th></tr></thead><tbody>${a.screens.slice().sort((x, y) => y.leave - x.leave).map((g) => `<tr><td><span class="where">${esc(g.origin.replace(/^https?:\/\//, ''))}${esc(g.path)}</span>${g.step ? '<br>' + esc(g.step) : ''}</td><td>${who(g.persona)}</td><td class="c num${g.leave >= 0.3 ? ' hot' : ''}">${Math.round(g.leave * 100)}%</td><td class="c num${g.knows != null && g.knows < 0.3 ? ' hot' : ''}">${g.knows == null ? '' : Math.round(g.knows * 100) + '%'}</td><td class="c num">${g.clarity == null ? '' : Math.round(g.clarity * 100) + '%'}</td></tr>`).join('')}</tbody></table></div></section>` : '';

  // ---- findings: compact rows that open for the detail
  const sevDots = (n) => `<span class="sev" title="Severity ${n} of 5">${'●'.repeat(n)}${'○'.repeat(5 - n)}</span>`;
  const pageIndex = new Map(a.pages.map((p, i) => [p.page, i]));
  const findingHtml = a.findings.map((f) => {
    const lead = f.entries.slice().sort((x, y) => y.severity - x.severity)[0];
    const shot = f.entries.map((e) => e.id).find((id) => shots.has(id));
    const fixes = [...new Set(f.entries.map((e) => e.suggestion).filter(Boolean))];
    return `<li><details class="finding" id="f-${f.rank}" style="--c:var(--${f.cssVar})" data-layer="${f.layer}" data-personas="${esc(f.personas.join(' '))}" data-page="${pageIndex.get(f.page) ?? ''}">
<summary><span class="rank">${f.rank}</span><span class="pill">${LAYERS[f.layer].label}</span><span class="title">${esc(lead.note)}</span><span class="meta">${f.personas.map((id) => `<i class="dot" title="${esc(byId[id] ? byId[id].name : id)}" style="background:${esc(color(id))}"></i>`).join('')}${sevDots(f.severity)}</span></summary>
<div class="detail">
<div class="where">${esc(f.origin.replace(/^https?:\/\//, ''))}${esc(f.path)}${f.target ? ' · on “' + esc(f.target.text || f.target.tag) + '”' : ' · whole page'}${f.step ? ' · ' + esc(f.step) : ''}${f.p != null ? ` · ${Math.round(f.p * 100)}% would leave` : ''}</div>
<div class="voice">${f.entries.map((e) => `<div>${who(e.persona)}<span>${esc(e.note)}</span>${e.quote ? `<span class="quote">“${esc(e.quote)}”</span>` : ''}</div>`).join('')}</div>
${fixes.map((s) => `<div class="fix"><b>Fix</b>${esc(s)}</div>`).join('')}
${shot ? `<img class="shot" loading="lazy" alt="The element this finding points at" src="data:image/jpeg;base64,${store.shot(shot).toString('base64')}">` : ''}
${pageIndex.has(f.page) ? `<button type="button" class="link" data-goto-page="${pageIndex.get(f.page)}">See it on the page map</button>` : ''}
</div></details></li>`;
  }).join('');

  const usedLayers = Object.keys(LAYERS).filter((id) => t[id]);
  const toolbar = `<div class="toolbar">
<div class="filters" role="group" aria-label="Filter by type">${usedLayers.map((id) => `<button type="button" id="flt-${id}" data-layer="${id}" aria-pressed="true"><i class="dot" style="background:var(--${cssVar[id]})"></i>${LAYERS[id].label} <span>${t[id]}</span></button>`).join('')}</div>
<div class="filters" role="group" aria-label="Filter by persona">${ids.map((id) => `<button type="button" id="flt-p-${esc(id)}" data-persona="${esc(id)}" aria-pressed="true"><i class="dot" style="background:${esc(color(id))}"></i>${esc(byId[id] ? byId[id].name.split(' ')[0] : id)}</button>`).join('')}</div>
<div class="row"><label for="flt-page">Page</label><select id="flt-page"><option value="">All pages</option>${a.pages.filter((p) => p.notes).map((p) => `<option value="${pageIndex.get(p.page)}">${esc(p.origin.replace(/^https?:\/\//, ''))}${esc(p.path)} (${p.notes})</option>`).join('')}</select>
<button type="button" id="expand-all" class="link" aria-pressed="false">Open all</button><button type="button" id="reset-filters" class="link">Reset</button><span id="shown" class="count" role="status"></span></div>
</div>`;

  // ---- overview: the few findings to read first
  const startHere = a.findings.filter((f) => f.layer !== 'delight').slice(0, 7).map((f) => {
    const lead = f.entries.slice().sort((x, y) => y.severity - x.severity)[0];
    return `<li style="--c:var(--${f.cssVar})"><a href="#f-${f.rank}"><span class="rank">${f.rank}</span><span class="pill">${LAYERS[f.layer].label}</span><span class="title">${esc(lead.note)}</span><span class="meta">${f.personas.length > 1 ? `${f.personas.length} personas` : esc((byId[f.personas[0]] ? byId[f.personas[0]].name : f.personas[0]).split(' ')[0])}</span></a></li>`;
  }).join('');
  const worked = a.findings.filter((f) => f.layer === 'delight').slice(0, 5).map((f) => `<li style="--c:var(--good)"><a href="#f-${f.rank}"><span class="rank">${f.rank}</span><span class="pill">${LAYERS.delight.label}</span><span class="title">${esc(f.entries[0].note)}</span><span class="meta">${esc((byId[f.personas[0]] ? byId[f.personas[0]].name : f.personas[0]).split(' ')[0])}</span></a></li>`).join('');

  // ---- pages: pick one on the left, see its map on the right
  const pageItems = [];
  const pagePanels = [];
  a.pages.forEach((p, i) => {
    p.noteEvents = events.filter((e) => e.type === 'note' && e.page === p.page);
    const variants = Object.entries(captures).filter(([key, c]) => (c.page || key) === p.page).map(([, c]) => c);
    const maps = (variants.length ? variants : [null]).map((cap) => Object.assign(pageMap(p, a.findings, color, cap), { cap }));
    if (!maps.some((m) => m.svg) && !p.notes) return;
    const max = Math.max(1, ...p.top.map((x) => x.count));
    const here = a.findings.filter((f) => f.page === p.page);
    const drops = here.filter((f) => f.layer === 'dropoff').length;
    const clicks = p.clicks.filter((c) => c.type === 'click').length;
    pageItems.push(`<button type="button" class="pick" id="pick-${i}" data-page="${i}" aria-pressed="false"><span class="t">${esc(p.path)}</span><span class="s">${esc(p.origin.replace(/^https?:\/\//, ''))} · ${clicks} clicks · ${here.length} findings</span>${drops ? `<span class="badge abandoned">${drops} drop-off</span>` : ''}</button>`);
    pagePanels.push(`<div class="page" id="page-${i}" data-page="${i}" hidden>
<div class="pagehead"><div class="path">${esc(p.origin.replace(/^https?:\/\//, ''))}${esc(p.path)}</div><div class="whos">${p.personas.map(who).join(' ')}</div>
<div class="cap"><span>${clicks} clicks</span><span>${here.length} findings</span>${Object.entries(p.scroll).map(([id, d]) => `<span>${esc((byId[id] ? byId[id].name : id).split(' ')[0])} scrolled ${Math.round(d * 100)}%</span>`).join('')}</div></div>
<div class="pagebody">
<div class="maps">${maps.filter((m) => m.svg).map((m) => `<figure class="map"><div class="frame" tabindex="0">${m.svg}</div><figcaption class="cap"><span>${m.cap ? (m.cap.label ? esc(m.cap.label) : 'captured page') + ', ' + m.cap.w + ' px wide' : 'wireframe from recorded elements'}</span>${m.missing ? `<span>${m.missing} marks sit on something not open in this view</span>` : ''}</figcaption></figure>`).join('')}</div>
<div class="side">
${here.length ? `<h3>Findings on this page</h3><ul class="mini">${here.map((f) => `<li style="--c:var(--${f.cssVar})"><a href="#f-${f.rank}"><span class="rank">${f.rank}</span><span class="title">${esc(f.entries[0].note)}</span></a></li>`).join('')}</ul>` : ''}
${p.top.length ? `<h3>Most clicked</h3><div class="bars">${p.top.map((x) => `<div class="bar"><span class="t">${esc(x.text)}${x.dead ? ' (did nothing)' : ''}</span><span class="n">${x.count} · ${x.personas.length}p</span><i style="width:${Math.round((x.count / max) * 100)}%"></i></div>`).join('')}</div>` : ''}
</div></div></div>`);
  });

  const people = a.runs.map((r) => {
    const p = byId[r.persona] || {};
    const f = p.firmographics || {};
    const mine = a.findings.filter((x) => x.personas.includes(r.persona) && x.layer !== 'delight').slice(0, 3);
    return `<div class="person" style="--c:${esc(color(r.persona))}">
<div><h3>${esc(r.name)}</h3><div class="role">${esc([f.role, f.company_type].filter(Boolean).join(', ') || p.segment || '')}</div></div>
<span class="badge ${esc(r.outcome)}">${esc(r.outcome)}</span>
${r.reason ? `<p>${esc(r.reason)}</p>` : ''}
<dl class="kv">${p.reason_for_buying ? `<dt>Came for</dt><dd>${esc(p.reason_for_buying)}</dd>` : ''}${r.goal ? `<dt>Goal</dt><dd>${esc(r.goal)}</dd>` : ''}<dt>Session</dt><dd>${r.minutes} min, ${r.clicks} clicks${r.deadClicks ? `, ${r.deadClicks} did nothing` : ''}</dd><dt>Findings</dt><dd>${r.notes.dropoff} drop-off, ${r.notes.confusion} confusing, ${r.notes.improve} improve, ${r.notes.delight} worked</dd>${r.satisfaction != null ? `<dt>Satisfaction</dt><dd>${r.satisfaction} of 5</dd>` : ''}${r.wouldPay != null ? `<dt>Would pay</dt><dd>${Math.round(r.wouldPay * 100)}% likely</dd>` : ''}</dl>
<div class="steps">${r.steps.map((s) => esc(s.name)).join(' › ')}</div>
${mine.length ? `<ul class="mini">${mine.map((x) => `<li style="--c:var(--${x.cssVar})"><a href="#f-${x.rank}"><span class="rank">${x.rank}</span><span class="title">${esc((x.entries.find((e) => e.persona === r.persona) || x.entries[0]).note)}</span></a></li>`).join('')}</ul>` : ''}
<button type="button" class="link" data-only-persona="${esc(r.persona)}">All of ${esc(r.name.split(' ')[0])}'s findings</button></div>`;
  }).join('');

  const agreement = a.agreement.length ? `<div class="block"><h2>Predicted against observed</h2><p class="sub">Before a persona acted, Jev ranked the controls on the screen for that person. This compares its ranking with the first control the persona used.</p><div class="scroll"><table><thead><tr><th>Page</th><th>Persona</th><th>Used first</th><th class="c">Jev rank</th><th>Jev's top pick</th></tr></thead><tbody>${a.agreement.map((g) => `<tr><td>${esc(g.page)}</td><td>${who(g.persona)}</td><td>${esc(g.clicked)}</td><td class="c num">${g.rank ?? 'unranked'}</td><td>${esc(g.top)} (${Math.round(g.topP * 100)}%)</td></tr>`).join('')}</tbody></table></div></div>` : '';
  const hasPredictions = !!(screens || agreement);

  const tabs = [
    ['overview', 'Overview', ''],
    ['findings', 'Findings', a.findings.length],
    ['pages', 'Pages', pageItems.length],
    ['personas', 'Personas', a.runs.length],
  ];
  if (hasPredictions) tabs.push(['predictions', 'Predictions', '']);

  const script = `<script>(function(){
var views=['${tabs.map((x) => x[0]).join("','")}'];
var $=function(s,r){return (r||document).querySelector(s)},$$=function(s,r){return Array.prototype.slice.call((r||document).querySelectorAll(s))};
function setHash(h){try{history.replaceState(null,'','#'+h)}catch(e){}}
function show(v,keep){if(views.indexOf(v)<0)v='overview';views.forEach(function(x){$('#view-'+x).hidden=x!==v;var b=$('#tab-'+x);b.setAttribute('aria-selected',String(x===v));b.tabIndex=x===v?0:-1});if(!keep){setHash(v);window.scrollTo(0,0)}}
var off={layer:{},persona:{}};
function apply(){var page=$('#flt-page').value,n=0,all=$$('.finding');all.forEach(function(el){var ok=!off.layer[el.dataset.layer]&&el.dataset.personas.split(' ').some(function(p){return !off.persona[p]})&&(!page||el.dataset.page===page);el.parentNode.hidden=!ok;if(ok)n++});$('#shown').textContent=n===all.length?n+' findings':n+' of '+all.length+' findings'}
function reset(){off={layer:{},persona:{}};$$('.filters button').forEach(function(b){b.setAttribute('aria-pressed','true')});$('#flt-page').value='';apply()}
function openFinding(id){var el=document.getElementById(id);if(!el)return;reset();show('findings',true);el.open=true;setHash(id);el.scrollIntoView({block:'center'});el.classList.add('flash');setTimeout(function(){el.classList.remove('flash')},1600)}
function showPage(i){$$('.page').forEach(function(p){p.hidden=p.dataset.page!==String(i)});$$('.pick').forEach(function(b){b.setAttribute('aria-pressed',String(b.dataset.page===String(i)))})}
$$('.tabs button').forEach(function(b){b.addEventListener('click',function(){show(b.dataset.tab)})});
$('.tabs').addEventListener('keydown',function(e){var i=views.indexOf((document.activeElement.dataset||{}).tab);if(i<0)return;if(e.key==='ArrowRight'||e.key==='ArrowLeft'){var n=(i+(e.key==='ArrowRight'?1:views.length-1))%views.length;show(views[n]);$('#tab-'+views[n]).focus()}});
$$('.filters button').forEach(function(b){b.addEventListener('click',function(){var on=b.getAttribute('aria-pressed')==='true';b.setAttribute('aria-pressed',String(!on));if(b.dataset.layer)off.layer[b.dataset.layer]=on;else off.persona[b.dataset.persona]=on;apply()})});
$('#flt-page').addEventListener('change',apply);
$('#reset-filters').addEventListener('click',reset);
$('#expand-all').addEventListener('click',function(){var b=this,on=b.getAttribute('aria-pressed')!=='true';b.setAttribute('aria-pressed',String(on));b.textContent=on?'Close all':'Open all';$$('.finding').forEach(function(d){if(!d.parentNode.hidden)d.open=on})});
$$('.pick').forEach(function(b){b.addEventListener('click',function(){showPage(b.dataset.page)})});
document.addEventListener('click',function(e){var a=e.target.closest('a[href^="#f-"]');if(a){e.preventDefault();openFinding(a.getAttribute('href').slice(1));return}var g=e.target.closest('[data-goto-page]');if(g){show('pages');showPage(g.dataset.gotoPage);return}var o=e.target.closest('[data-only-persona]');if(o){reset();$$('.filters button[data-persona]').forEach(function(b){var keep=b.dataset.persona===o.dataset.onlyPersona;b.setAttribute('aria-pressed',String(keep));off.persona[b.dataset.persona]=!keep});apply();show('findings')}});
var first=$('.pick');if(first)showPage(first.dataset.page);
apply();
var h=(location.hash||'').slice(1);if(/^f-\\d+$/.test(h))openFinding(h);else show(h||'overview',true);
})();</script>`;

  const body = `<div class="wrap">
<header><div class="eyebrow">Synthetic user test · ${esc(meta.date || new Date().toISOString().slice(0, 10))}</div><h1>${esc(project)}</h1><p class="lede">${esc(meta.lede || `${t.personas} AI-driven personas worked through the product the way their real counterparts would. This is where they clicked, where they stalled and what would have kept them.`)}</p></header>
<nav class="tabs" role="tablist" aria-label="Report sections">${tabs.map(([id, label, n]) => `<button type="button" role="tab" id="tab-${id}" data-tab="${id}" aria-controls="view-${id}" aria-selected="${id === 'overview'}">${label}${n === '' ? '' : ` <span>${n}</span>`}</button>`).join('')}</nav>

<section class="view" id="view-overview" role="tabpanel" aria-labelledby="tab-overview">
<div class="stats">${stats}</div>
<div class="block"><h2>Read these first</h2><p class="sub">The highest-ranked problems across all personas. Select one to open it with its evidence and fix.</p><ol class="mini big">${startHere || '<li class="sub">No problems recorded.</li>'}</ol></div>
${worked ? `<div class="block"><h2>What already works</h2><ol class="mini big">${worked}</ol></div>` : ''}
${funnel}
${baseline}
</section>

<section class="view" id="view-findings" role="tabpanel" aria-labelledby="tab-findings" hidden>
<p class="sub">Ranked by severity, how many personas hit the same element, and whether it risks losing the person. Numbers match the pins on the page maps. Select a row to open it.</p>
${toolbar}
<ol class="findings">${findingHtml || '<li class="sub">No findings recorded.</li>'}</ol>
</section>

<section class="view" id="view-pages" role="tabpanel" aria-labelledby="tab-pages" hidden>
<p class="sub">Heat marks where personas clicked. Coloured dots are single clicks by persona, a cross is a click that did nothing, a dashed line is how far a persona scrolled, and numbered pins open the finding.</p>
<div class="pages"><div class="picker" role="group" aria-label="Pages">${pageItems.join('')}</div><div class="panels">${pagePanels.join('')}</div></div>
</section>

<section class="view" id="view-personas" role="tabpanel" aria-labelledby="tab-personas" hidden>
<div class="people">${people}</div>
</section>

${hasPredictions ? `<section class="view" id="view-predictions" role="tabpanel" aria-labelledby="tab-predictions" hidden>${screens}${agreement}</section>` : ''}

<footer>Synthetic sessions are a fast first read, not a replacement for watching real people. Treat a finding several personas share as a strong lead and a single-persona finding as a question to test.</footer>
</div>`;

  const head = `<title>${esc(meta.title || project + ' Heatmap')}</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,600;12..96,700&family=IBM+Plex+Mono:wght@400;600;700&family=IBM+Plex+Sans:wght@400;500;600&display=swap">
<style>${STYLE}</style>`;
  if (fragment) return `${head}\n${body}\n${script}`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${head}</head><body>${body}${script}</body></html>`;
}
