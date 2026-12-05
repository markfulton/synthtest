// The menu shows one thing at a time: what is happening on this site and the next step to take.
const $ = (id) => document.getElementById(id);
const send = (op, payload) => chrome.runtime.sendMessage({ ph: true, popup: true, op, payload: payload || {} });

let tab = null;
let origin = null;
let st = null;
let onPrimary = null;
let onSecondary = null;

function tell(cmd) {
  return tab ? chrome.tabs.sendMessage(tab.id, { phCmd: cmd }).catch(() => {}) : Promise.resolve();
}
const later = (fn, ms = 450) => setTimeout(fn, ms);

/** Fill the main card. */
function card(c) {
  $('now').classList.toggle('attention', !!c.attention);
  $('title').textContent = c.title;
  $('text').textContent = c.text || '';
  $('text').hidden = !c.text;
  $('prompt').hidden = !c.prompt;
  $('prompt').textContent = c.prompt || '';
  $('primary').hidden = !c.primary;
  $('primary').textContent = c.primary || '';
  $('secondary').hidden = !c.secondary;
  $('secondary').textContent = c.secondary || '';
  onPrimary = c.onPrimary || null;
  onSecondary = c.onSecondary || null;
}

function personaName(id) {
  const p = st.personas.find((x) => x.id === id);
  return p ? p.name || p.id : id;
}

function render() {
  const here = st.here || { findings: 0, clicks: 0, personas: [] };
  $('site').textContent = origin ? origin.replace(/^https?:\/\//, '') : '';
  $('feedback').textContent = '';

  if (!origin) {
    card({ title: 'Open the site you want to test', text: 'SynthTest works on ordinary web pages. Go to your site, then open this menu again.' });
  } else if (st.handoff) {
    card({
      attention: true,
      title: 'Your agent is waiting for you',
      text: st.handoff.reason + (st.handoff.hint ? ' ' + st.handoff.hint : ''),
      primary: 'Done, continue the test',
      onPrimary: async () => { await tell({ op: 'handoffDone', result: 'done' }); later(refresh); },
      secondary: 'Skip this step',
      onSecondary: async () => { await tell({ op: 'handoffDone', result: 'skipped' }); later(refresh); },
    });
  } else if (!st.enabled) {
    card({
      title: 'Turn it on for this site',
      text: 'SynthTest is off here. Nothing is recorded or shown on a site until you turn it on.',
      primary: 'Turn on for this site',
      onPrimary: async () => { await send('site', { origin, on: true, tabId: tab.id }); refresh(); },
    });
  } else if (st.run) {
    card({
      attention: true,
      title: `Recording as ${personaName(st.run.persona)}`,
      text: `Clicks, scrolling and notes on enabled sites are being saved to this run. Stage: ${st.run.step || 'start'}.`,
      primary: 'Stop recording',
      onPrimary: async () => { await tell({ op: 'stop', outcome: 'completed' }); later(refresh); },
    });
  } else if (here.findings || here.clicks) {
    const n = here.personas.length;
    card({
      title: `${here.findings} finding${here.findings === 1 ? '' : 's'} from ${n} persona${n === 1 ? '' : 's'}`,
      text: 'See where they clicked, what confused them and where they would leave, drawn on this page.',
      primary: 'Show the heatmap',
      onPrimary: async () => { await tell({ op: 'show' }); window.close(); },
      secondary: 'Hide it',
      onSecondary: () => tell({ op: 'hide' }),
    });
  } else {
    card({
      title: 'No test results for this site yet',
      text: 'Ask your agent to run a test here. Copy this and paste it to your agent:',
      prompt: `Run a SynthTest test on ${origin} with my personas, then show me the report.`,
      primary: 'Copy the prompt',
      onPrimary: async () => {
        try {
          await navigator.clipboard.writeText($('prompt').textContent);
          $('feedback').textContent = 'Copied. Paste it to your agent.';
        } catch (_) {
          $('feedback').textContent = 'Select the text above and copy it.';
        }
      },
      secondary: 'Test it myself',
      onSecondary: () => { $('more').open = true; $('persona').focus(); },
    });
  }

  // Who has been here
  const list = $('personaList');
  list.textContent = '';
  for (const p of here.personas) {
    const li = document.createElement('li');
    const dot = document.createElement('i');
    dot.style.background = p.color || '#9db4ff';
    const name = document.createElement('span');
    name.textContent = p.name;
    const meta = document.createElement('b');
    meta.textContent = `${p.findings} finding${p.findings === 1 ? '' : 's'}${p.outcome ? ' · ' + p.outcome : ''}`;
    li.append(dot, name, meta);
    list.appendChild(li);
  }
  $('people').hidden = !here.personas.length || !st.enabled;
  $('report').disabled = !st.bridge;
  $('report').title = st.bridge ? '' : 'The report opens when your agent is connected.';

  // More tools
  const sel = $('persona');
  const keep = sel.value;
  sel.textContent = '';
  const options = st.personas.length ? st.personas : [{ id: 'tester', name: 'Tester (no personas loaded yet)' }];
  for (const p of options) {
    const o = document.createElement('option');
    o.value = p.id;
    o.textContent = p.name || p.id;
    sel.appendChild(o);
  }
  if (keep) sel.value = keep;
  $('start').disabled = !st.enabled || !!st.run;
  $('capture').disabled = !st.enabled || !st.bridge;
  $('siteOn').checked = !!st.enabled;
  $('siteOn').disabled = !origin;
  $('bridgeUrl').value = st.cfg.bridge;
  $('bridgeNote').textContent = 'Your agent runs a small helper on this computer that stores sessions and builds the report. This is its address.';

  $('bridgeDot').classList.toggle('on', !!st.bridge);
  $('bridgeLine').textContent = st.bridge
    ? 'Connected to your agent. New runs appear here by themselves.'
    : 'Not connected to an agent right now. Saved results still show.';
}

async function refresh() {
  st = await send('state', { origin });
  render();
}

async function init() {
  // popup.html?for=https://site.com opens the menu as a page for a given site (used by the tests).
  const forced = new URLSearchParams(location.search).get('for');
  if (forced) {
    origin = new URL(forced).origin;
    [tab] = await chrome.tabs.query({ url: origin + '/*' });
  } else {
    [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    origin = tab && /^https?:/.test(tab.url || '') ? new URL(tab.url).origin : null;
  }
  await refresh();
}

$('primary').addEventListener('click', () => onPrimary && onPrimary());
$('secondary').addEventListener('click', () => onSecondary && onSecondary());
$('report').addEventListener('click', () => chrome.tabs.create({ url: st.cfg.bridge + '/report' }));
$('siteOn').addEventListener('change', async (e) => {
  await send('site', { origin, on: e.target.checked, tabId: tab.id });
  refresh();
});
$('start').addEventListener('click', async () => {
  const id = $('persona').value;
  await tell({ op: 'start', persona: id, run: `${id}-manual-${Date.now().toString(36)}` });
  later(refresh);
});
$('capture').addEventListener('click', async () => {
  $('capture').textContent = 'Capturing, keep this tab open';
  const out = await send('capturePage');
  $('capture').textContent = out && out.ok ? 'Captured' : 'Capture this page';
  if (out && !out.ok) $('feedback').textContent = out.error || 'The capture did not work.';
});
$('sync').addEventListener('click', async () => {
  await send('config', { bridge: $('bridgeUrl').value.trim().replace(/\/$/, '') });
  refresh();
});
$('export').addEventListener('click', async () => {
  const data = await send('export');
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `synthtest-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
});
$('import').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const text = await file.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch (_) {
    data = { events: text.split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)) };
  }
  if (Array.isArray(data)) data = { events: data };
  if (Array.isArray(data.personas) && !data.events) data = { events: [], personas: data.personas };
  await send('import', data);
  refresh();
});
$('clear').addEventListener('click', async () => {
  if (!confirm('Remove every recorded session from the extension? Files your agent saved are not touched.')) return;
  await send('clear', { all: true });
  refresh();
});

init();
