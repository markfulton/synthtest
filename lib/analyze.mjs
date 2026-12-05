// Turns raw events into the things a person reads: runs, a funnel, ranked findings, page maps.

const NOTE_WEIGHT = { dropoff: 1.4, confusion: 1.1, improve: 1, delight: 0 };

export function analyze(events, personas = []) {
  const byId = Object.fromEntries(personas.map((p) => [p.id, p]));
  const name = (id) => (byId[id] ? byId[id].name : id);
  const sorted = events.slice().sort((a, b) => a.ts - b.ts);

  // ---- runs
  const runs = new Map();
  for (const e of sorted) {
    if (!e.run || e.type === 'predict' || e.type === 'screen') continue;
    if (!runs.has(e.run)) {
      runs.set(e.run, {
        id: e.run, persona: e.persona, name: name(e.persona), goal: null, started: e.ts, ended: e.ts,
        outcome: 'unfinished', reason: null, satisfaction: null, wouldPay: null,
        steps: [], pages: [], clicks: 0, deadClicks: 0, typed: 0, notes: { confusion: 0, improve: 0, dropoff: 0, delight: 0 },
      });
    }
    const r = runs.get(e.run);
    r.ended = Math.max(r.ended, e.ts);
    if (e.type === 'start' && e.goal) r.goal = e.goal;
    if (e.step && (!r.steps.length || r.steps[r.steps.length - 1].name !== e.step)) r.steps.push({ name: e.step, at: e.ts });
    if (e.page && r.pages[r.pages.length - 1] !== e.page) r.pages.push(e.page);
    if (e.type === 'click') { r.clicks++; if (e.dead) r.deadClicks++; }
    if (e.type === 'input') r.typed++;
    if (e.type === 'note' && e.layer in r.notes) r.notes[e.layer]++;
    if (e.type === 'stop') {
      r.outcome = e.outcome || 'completed';
      r.reason = e.reason || null;
      r.satisfaction = e.satisfaction ?? null;
      r.wouldPay = e.wouldPay ?? null;
    }
  }
  const runList = [...runs.values()].map((r) => Object.assign(r, { minutes: +((r.ended - r.started) / 60000).toFixed(1) }));

  // ---- funnel: steps in first-seen order, who reached each, who ended there without finishing
  const order = [];
  for (const r of runList) for (const s of r.steps) if (!order.includes(s.name)) order.push(s.name);
  const funnel = order.map((step) => {
    const reached = runList.filter((r) => r.steps.some((s) => s.name === step));
    const lost = reached.filter((r) => ['abandoned', 'blocked', 'unfinished'].includes(r.outcome) && r.steps[r.steps.length - 1].name === step);
    return { step, reached: reached.map((r) => r.persona), lost: lost.map((r) => ({ persona: r.persona, reason: r.reason })) };
  });

  // ---- findings: notes on the same element and layer merge across personas
  const groups = new Map();
  for (const e of sorted) {
    if (e.type !== 'note') continue;
    const key = `${e.page}|${e.target ? e.target.selector : 'page'}|${e.layer}`;
    if (!groups.has(key)) {
      groups.set(key, { key, page: e.page, path: e.path, origin: e.origin, layer: e.layer, target: e.target || null, step: e.step, entries: [] });
    }
    groups.get(key).entries.push({
      id: e.id, persona: e.persona, name: name(e.persona), note: e.note, suggestion: e.suggestion || null,
      quote: e.quote || null, severity: e.severity || 3, p: typeof e.p === 'number' ? e.p : null, step: e.step,
    });
  }
  const findings = [...groups.values()].map((g) => {
    const people = [...new Set(g.entries.map((x) => x.persona))];
    const severity = Math.max(...g.entries.map((x) => x.severity));
    const ps = g.entries.map((x) => x.p).filter((p) => p != null);
    return Object.assign(g, {
      personas: people,
      severity,
      p: ps.length ? Math.max(...ps) : null,
      score: +(severity * (1 + 0.5 * (people.length - 1)) * (NOTE_WEIGHT[g.layer] ?? 1)).toFixed(2),
    });
  }).sort((a, b) => b.score - a.score);

  // ---- pages
  const pages = new Map();
  for (const e of sorted) {
    if (!e.page) continue;
    if (!pages.has(e.page)) {
      pages.set(e.page, { page: e.page, path: e.path, origin: e.origin, title: e.title, personas: new Set(), clicks: [], scroll: {}, notes: 0, predicted: [], vw: e.vw, vh: e.vh, firstSeen: e.ts });
    }
    const p = pages.get(e.page);
    if (e.persona) p.personas.add(e.persona);
    if (e.type === 'click' || e.type === 'input') p.clicks.push(e);
    if (e.type === 'note') p.notes++;
    if (e.type === 'scroll' && e.scroller === 'window') p.scroll[e.persona] = Math.max(p.scroll[e.persona] || 0, e.depth);
    if (e.type === 'predict') p.predicted.push(e);
  }
  const pageList = [...pages.values()].map((p) => {
    const hot = new Map();
    for (const c of p.clicks) {
      if (c.type !== 'click' || !c.target) continue;
      const k = c.target.selector;
      if (!hot.has(k)) hot.set(k, { text: c.target.text || 'an unlabelled area', tag: c.target.tag, count: 0, personas: new Set(), dead: 0 });
      const h = hot.get(k);
      h.count++;
      h.personas.add(c.persona);
      if (c.dead) h.dead++;
    }
    return Object.assign(p, {
      personas: [...p.personas],
      top: [...hot.values()].map((h) => Object.assign(h, { personas: [...h.personas] })).sort((a, b) => b.count - a.count).slice(0, 8),
    });
  }).sort((a, b) => a.firstSeen - b.firstSeen);

  // ---- predicted against observed: did the persona's first click on a page land in Jev's top 3?
  const agreement = [];
  for (const p of pageList) {
    const latest = {};
    for (const e of p.predicted) latest[e.persona] = e.batch;
    for (const persona of Object.keys(latest)) {
      const ranked = p.predicted.filter((e) => e.persona === persona && e.batch === latest[persona]).sort((a, b) => b.p - a.p);
      const first = p.clicks.find((c) => c.persona === persona && c.type === 'click' && c.target);
      if (!first || !ranked.length) continue;
      const rank = ranked.findIndex((e) => e.target.selector === first.target.selector);
      agreement.push({ page: p.path, persona, clicked: first.target.text, rank: rank < 0 ? null : rank + 1, top: ranked[0].target.text, topP: ranked[0].p });
    }
  }

  // ---- Jev's read of each screen, latest per page and persona
  const screenMap = new Map();
  for (const e of sorted) if (e.type === 'screen') screenMap.set(e.page + '|' + e.persona, e);
  const screens = [...screenMap.values()].map((e) => ({ page: e.page, path: e.path, origin: e.origin, step: e.step, persona: e.persona, name: name(e.persona), leave: e.leave, knows: e.knows, clarity: e.clarity }));

  const totals = {
    personas: new Set(runList.map((r) => r.persona)).size,
    runs: runList.length,
    completed: runList.filter((r) => r.outcome === 'completed').length,
    abandoned: runList.filter((r) => r.outcome === 'abandoned').length,
    paused: runList.filter((r) => r.outcome === 'paused').length,
    clicks: sorted.filter((e) => e.type === 'click').length,
    deadClicks: sorted.filter((e) => e.type === 'click' && e.dead).length,
    findings: findings.length,
    pages: pageList.length,
  };
  for (const l of Object.keys(NOTE_WEIGHT)) totals[l] = findings.filter((f) => f.layer === l).length;

  return { totals, runs: runList, funnel, findings, pages: pageList, agreement, screens };
}

/** Plain-text digest an agent can read back after a set of runs. */
export function summarize(a) {
  const out = [];
  const t = a.totals;
  out.push(`${t.personas} personas, ${t.runs} runs: ${t.completed} completed, ${t.abandoned} abandoned. ${t.clicks} clicks (${t.deadClicks} dead) across ${t.pages} pages. ${t.findings} findings.`);
  out.push('');
  out.push('FUNNEL');
  for (const f of a.funnel) {
    out.push(`  ${f.step}: ${f.reached.length} reached` + (f.lost.length ? `, lost ${f.lost.map((l) => l.persona).join(', ')}` : ''));
  }
  out.push('');
  out.push('TOP FINDINGS');
  a.findings.filter((f) => f.layer !== 'delight').slice(0, 15).forEach((f, i) => {
    const e = f.entries.slice().sort((x, y) => y.severity - x.severity)[0];
    out.push(`  ${i + 1}. [${f.layer}, severity ${f.severity}, ${f.personas.length} persona${f.personas.length === 1 ? '' : 's'}] ${f.path} on "${f.target ? f.target.text || f.target.tag : 'page'}": ${e.note}` + (e.suggestion ? ` Fix: ${e.suggestion}` : ''));
  });
  const good = a.findings.filter((f) => f.layer === 'delight').slice(0, 6);
  if (good.length) {
    out.push('');
    out.push('WORKED WELL');
    good.forEach((f) => out.push(`  - ${f.path} on "${f.target ? f.target.text || f.target.tag : 'page'}": ${f.entries[0].note}`));
  }
  out.push('');
  out.push('RUNS');
  for (const r of a.runs) {
    out.push(`  ${r.name}: ${r.outcome}${r.reason ? ' (' + r.reason + ')' : ''}, ${r.minutes} min, ${r.clicks} clicks, steps: ${r.steps.map((s) => s.name).join(' > ')}`);
  }
  return out.join('\n');
}
