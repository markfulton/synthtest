import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../lib/store.mjs';
import { analyze, summarize } from '../lib/analyze.mjs';
import { renderReport } from '../lib/report.mjs';
import { slimPersona } from '../lib/jev.mjs';

const personas = [
  { id: 'a', name: 'Ada Example', color: '#f97316', firmographics: { role: 'Owner' } },
  { id: 'b', name: 'Ben Example', color: '#22d3ee' },
];
const target = (text, y) => ({ selector: `#${text.replace(/\W/g, '')}`, tag: 'button', text, rect: { x: 100, y, w: 200, h: 40 }, rx: 0.5, ry: 0.5 });
let n = 0;
const ev = (fields) => Object.assign({ v: 1, id: 'e' + ++n, ts: 1000 + n * 1000, origin: 'https://example.com', path: '/', page: 'https://example.com/', vw: 1280, vh: 800 }, fields);

function sample() {
  n = 0;
  return [
    ev({ type: 'start', run: 'a1', persona: 'a', step: 'landing', goal: 'Try it' }),
    ev({ type: 'click', layer: 'clicks', run: 'a1', persona: 'a', step: 'landing', target: target('Start', 300), x: 200, y: 320 }),
    ev({ type: 'note', layer: 'confusion', run: 'a1', persona: 'a', step: 'landing', severity: 4, note: 'Unclear price', suggestion: 'Say it', target: target('Price', 500) }),
    ev({ type: 'step', run: 'a1', persona: 'a', step: 'signup' }),
    ev({ type: 'stop', run: 'a1', persona: 'a', step: 'signup', outcome: 'abandoned', reason: 'Asked for a card' }),
    ev({ type: 'start', run: 'b1', persona: 'b', step: 'landing' }),
    ev({ type: 'note', layer: 'confusion', run: 'b1', persona: 'b', step: 'landing', severity: 3, note: 'What does it cost', target: target('Price', 500) }),
    ev({ type: 'note', layer: 'dropoff', run: 'b1', persona: 'b', step: 'landing', severity: 5, p: 0.5, note: 'No trial', target: target('Start', 300) }),
    ev({ type: 'click', layer: 'clicks', run: 'b1', persona: 'b', step: 'landing', dead: true, target: target('Card', 700), x: 200, y: 720 }),
    ev({ type: 'stop', run: 'b1', persona: 'b', step: 'landing', outcome: 'completed' }),
  ];
}

test('store appends once per id and survives a reopen', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ph-'));
  try {
    const store = openStore(dir);
    assert.equal(store.append(sample()), 10);
    assert.equal(store.append(sample()), 0, 'duplicates are ignored');
    assert.equal(openStore(dir).events().cursor, 10);
    assert.equal(store.events(8).events.length, 2);
    store.rewrite((e) => e.persona !== 'b');
    assert.equal(store.events().cursor, 5);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('analyze merges notes on one element and ranks shared findings first', () => {
  const a = analyze(sample(), personas);
  assert.equal(a.totals.runs, 2);
  assert.equal(a.totals.abandoned, 1);
  assert.equal(a.totals.deadClicks, 1);
  const price = a.findings.find((f) => f.layer === 'confusion');
  assert.deepEqual(price.personas.sort(), ['a', 'b']);
  assert.equal(price.entries.length, 2);
  assert.equal(a.findings[0].layer, 'dropoff', 'a severe drop-off risk outranks a shared confusion');
  const signup = a.funnel.find((f) => f.step === 'signup');
  assert.deepEqual(signup.lost.map((l) => l.persona), ['a']);
  assert.match(summarize(a), /TOP FINDINGS/);
});

test('report renders every finding and escapes page text', () => {
  const events = sample();
  events[2].note = 'Price is <b>hidden</b>';
  const html = renderReport({ events, personas, meta: { project: 'Example test' } });
  assert.match(html, /<!doctype html>/);
  assert.match(html, /Price is &lt;b&gt;hidden&lt;\/b&gt;/);
  assert.equal((html.match(/class="finding"/g) || []).length, 2);
  const fragment = renderReport({ events, personas, fragment: true });
  assert.ok(fragment.startsWith('<title>'));
});

test('slimPersona keeps what changes a click and drops the rest', () => {
  const slim = slimPersona({ id: 'a', name: 'Ada', demographics: { age: 40 }, behavior: { patience: 0.3, viewport: { width: 1 } }, objections: ['Price?'] });
  assert.equal(slim.name, 'Ada');
  assert.equal(slim.habits.patience, 0.3);
  assert.equal(slim.demographics, undefined);
  assert.equal(slim.habits.viewport, undefined);
});
