// Click-probability prediction with Jev (TypeSafe AI). One batched call per page and persona:
// Jev's choice primitive returns a probability for every option, which is a ranking of the
// page's controls for this person. The key stays on this machine and never reaches a page.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const ENDPOINT = 'https://api.typesafe.ai/v1/systemone';

export function loadKey() {
  if (process.env.TYPESAFE_API_KEY) return process.env.TYPESAFE_API_KEY;
  const files = [process.env.SYNTHTEST_ENV, join(process.cwd(), '.env'), join(homedir(), '.synthtest', '.env')].filter(Boolean);
  for (const file of files) {
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*TYPESAFE_API_KEY\s*=\s*"?([^"\s]+)"?\s*$/);
      if (m) return m[1];
    }
  }
  return null;
}

async function systemOne({ state, questions, model = 'jev-latest', key, retries = 3 }) {
  let last;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, state, questions }),
    });
    if (res.ok) return res.json();
    last = new Error(`Jev ${res.status}: ${(await res.text()).slice(0, 240)}`);
    if (res.status !== 429 && res.status !== 529) throw last;
    await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
  }
  throw last;
}

/** Keep the parts of a persona that change what someone clicks. */
export function slimPersona(p) {
  if (!p || typeof p !== 'object') return { id: String(p) };
  const pick = (o, keys) => (o ? Object.fromEntries(keys.filter((k) => o[k] != null).map((k) => [k, o[k]])) : undefined);
  return {
    name: p.name,
    segment: p.segment,
    work: pick(p.firmographics, ['role', 'company_type', 'team_size']),
    ai_experience: pick(p.ai_maturity, ['level', 'tools_today', 'has_tried_agents']),
    why_they_came: p.reason_for_buying,
    job_to_be_done: p.job_to_be_done,
    wants_first: p.outcomes && p.outcomes.primary ? p.outcomes.primary.label : undefined,
    wants_second: p.outcomes && p.outcomes.secondary ? p.outcomes.secondary.label : undefined,
    objections: p.objections,
    habits: pick(p.behavior, ['device', 'reading_style', 'patience', 'tolerance_for_jargon', 'exploration_before_commit', 'abandon_triggers']),
    arrived_from: p.acquisition ? p.acquisition.channel : undefined,
  };
}

export async function predictClicks({ persona, context = {}, elements = [], model }) {
  const key = loadKey();
  if (!key) return { ok: false, error: 'TYPESAFE_API_KEY is not set. Add it to the environment, or to a .env file next to where the bridge runs.' };
  const controls = elements.slice(0, 200);
  if (controls.length < 2) return { ok: false, error: 'Need at least two visible controls to rank.' };

  const options = {};
  controls.forEach((el, n) => {
    options['e' + n] = `${el.role || el.tag} labelled "${el.text}", ${String(el.region || '').replace('-', ' ')} of the screen${el.inView === false ? ', below the fold' : ''}`;
  });
  const clickOptions = Object.assign({}, options, {
    leave: 'They leave the page or close the tab without using any control',
  });
  const confuseOptions = Object.assign({}, options, { none: 'Nothing on this screen would confuse them' });

  const state = {
    person: slimPersona(persona),
    moment: {
      page_title: context.title || null,
      page_path: context.path || null,
      stage_of_journey: context.step || null,
      what_they_are_trying_to_do: context.goal || null,
      what_the_page_says: context.summary || null,
    },
  };
  const questions = {
    next_click: {
      type: 'choice',
      instructions: 'This person is looking at this screen right now. Which one control do they use next? Judge from who they are, what they came to do and how patient they are, not from which control is largest.',
      criteria: clickOptions,
    },
    confusing: {
      type: 'choice',
      instructions: 'Which one control on this screen is this person least likely to understand from its label alone?',
      criteria: confuseOptions,
    },
    knows_next_step: {
      type: 'noul',
      instructions: 'Looking at this screen, this person can tell what to do next without help.',
      criteria: { true: 'The next step toward what they want is obvious to them', false: 'They would hesitate, guess or look for help' },
    },
    clarity: {
      type: 'score',
      instructions: 'How clear is this screen to this person?',
      criteria: [
        'They cannot tell what this screen wants from them or what they would get',
        'They can guess the next step but are unsure what it will cost or do',
        'They understand the next step and what happens after it',
      ],
    },
  };

  const res = await systemOne({ state, questions, model, key });
  const a = res.answers || {};
  const probs = (a.next_click && a.next_click.probabilities) || {};
  const conf = (a.confusing && a.confusing.probabilities) || {};
  const predictions = controls
    .map((el, n) => ({ i: el.i ?? n, selector: el.selector, text: el.text, tag: el.tag, p: probs['e' + n] || 0, confusing: conf['e' + n] || 0 }))
    .sort((x, y) => y.p - x.p);
  return {
    ok: true,
    model: res.model,
    predictions,
    leave: probs.leave || 0,
    knowsNextStep: a.knows_next_step ? a.knows_next_step.noul : null,
    clarity: a.clarity ? a.clarity.score / 2 : null,
    confidence: a.next_click ? a.next_click.confidence : null,
    usage: res.usage || null,
  };
}
