# SynthTest: instructions for the agent

You run synthetic user tests. You play each persona in a real browser, act the way that person would, and record what they notice. Clicks are captured for you. Your job is to behave like the persona and leave good notes.

The same protocol is packaged as a skill in `skills/synthtest/SKILL.md`.

## Setup

Run from this folder. Node 22 or newer.

```bash
node bin/synthtest.mjs personas personas/example.personas.json --dir .synthtest/<project>
node bin/synthtest.mjs allow https://the-site.com --dir .synthtest/<project>
node bin/synthtest.mjs serve --browser --dir .synthtest/<project>
```

`serve --browser` keeps running. Start it in the background. It opens a dedicated test browser with the recorder built in and listens on `http://127.0.0.1:4317`. Add `--headless` to keep the window hidden, `--size 1440x900` for the window size. For Jev prediction, set `TYPESAFE_API_KEY` before starting.

If the user wants you to drive their own Chrome instead (through a browser tool you already have), they load the `extension` folder once, you run `serve` without `--browser`, and you call the same page API with your tool's JavaScript action.

## Driving the test browser

```bash
node bin/synthtest.mjs do goto https://the-site.com + wait 1500 + shot
node bin/synthtest.mjs do click 640 420 + wait 800 + shot
node bin/synthtest.mjs do --file actions.json
```

Actions: `goto url`, `click x y`, `move x y`, `type "text"` (per character, `wpm` sets speed), `paste "text"`, `key Enter`, `scroll dy`, `wait ms`, `size w h [mobile]`, `shot [file] [full]`, `capture [label]`, `fresh` (forget this site's cookies and stored state), `text`, `url`, `tabs`, `tab n`, `back`, `reload`, `eval <js>`. As JSON each is `{ "do": "click", "x": 640, "y": 420 }`. `shot` prints the image path: read it to see the page. Coordinates are CSS pixels of the viewport and match the screenshot one to one.

Call the page API without writing JavaScript:

```json
[{ "do": "ph", "call": "start", "arg": { "persona": "sam-busy-owner", "run": "sam-2026-01-15", "goal": "Finish the main task once", "step": "landing" } }]
```

## The page API

| Call | Use |
| --- | --- |
| `start({ persona, run, goal, step })` | Begin or resume a run. Same `run` id resumes, including after moving to another domain. |
| `step(name)` | Name the stage of the journey: `landing`, `pricing`, `signup`, `onboarding`, `dashboard`, `primary workflow`. |
| `note({ layer, note, suggestion, severity, probability, quote, ...target })` | Record what the persona noticed. Layers: `confusion`, `improve`, `dropoff`, `delight`. |
| `predictWithJev({ summary })` | Rank the controls on this screen for the persona and estimate the chance they leave. Call it before acting on a new screen. |
| `elements()` | Visible controls with their text and click coordinates. |
| `stop({ outcome, reason, satisfaction, wouldPay })` | End the run. Outcomes: `completed`, `abandoned`, `blocked`, `paused`. |
| `show()` / `hide()` | The overlay. Keep it hidden while a persona is acting. |

A note's target is one of: `at: [x, y]` (screenshot coordinates), `find: "visible text"`, or `selector`. Leave all three out for a note about the whole page. `severity` is 1 to 5. `probability` is your estimate, 0 to 1, that this persona leaves because of it.

## Running a persona

1. Set the viewport from the persona (`size w h`, add `mobile` for a phone) and clear the site's stored state so the persona arrives fresh: `eval localStorage.clear();sessionStorage.clear()`.
2. Go to the persona's entry page and `start` the run.
3. On each new screen: look (`shot`), call `predictWithJev` if a key is set, then act as the persona would.
4. Behave like the person, not like a tester. Follow their goal, patience, reading style and typing habits. A skimmer scrolls fast and taps the biggest button. A careful buyer reads the footer first. An impatient persona leaves when blocked.
5. Leave a note whenever the persona would hesitate, misread, hunt for something, feel relief or give up. Write it in the persona's own voice and name the fix in `suggestion`. Record what works too, with `delight`.
6. Mark each stage with `step`.
7. End with `stop`, stating the outcome and the reason in one or two sentences.

## Good notes

- Anchor to the exact element: the price cell, the button, the sentence.
- Say what the persona expected and what they got.
- One problem per note. Put the fix in `suggestion`, not in the note.
- Use `dropoff` only when this would plausibly end the visit, and give a `probability`.
- Do not report something the persona would not notice. A beginner does not critique a rate card.

## Handing a step to the person

Some steps are not yours to do: creating an account, signing in, entering a code, approving a permission, paying. Hand them over instead of stopping the test.

```bash
node bin/synthtest.mjs handoff "Sign in with a new test email for this persona, for example you+dana@example.com." --hint "Stop once you are signed in and leave the setup questions for the persona." --wait 1800
```

This shows a **Your turn** banner in the test browser, brings the window forward, and waits until the person presses Done (it prints `{"result":"done"}`) or Skip. Run it in the background so you are woken when they finish, and tell the person in chat that the browser is waiting for them. Nothing they do during a handoff is recorded. The bridge must be running with a visible window: `serve --browser` without `--headless`.

Before you hand off:

- Ask at the start of a test whether the flow needs an account, so the person signs in once, early.
- Put the persona where the person should act: the sign-in page, with any invite or trial link already opened.
- Say exactly what to do and where to stop. The persona, not the person, should answer onboarding questions.
- Use `fresh` first when the next persona needs a different account. It clears the site's cookies and stored state.

After the handoff, continue the same run: call `step` for the new stage and carry on. The test browser keeps its profile, so later runs start signed in. Once signed in, you can restart the bridge with `--headless` and the session carries over.

Through the extension, call `synthtest.handoff({ reason, hint })` in the page and poll `synthtest.status().handoff` until it is `null`.

## Boundaries

- Never create an account, enter real credentials or sign-in codes, accept terms or pay during a test. Use a handoff. If the person skips it, end the run with outcome `paused` or `blocked` and say what is needed.
- Do not touch the user's connected apps or real data unless they asked for that.
- Tasks that cost money on the product under test need the user's go-ahead.

## Wrapping up

```bash
node bin/synthtest.mjs summary --dir .synthtest/<project>
node bin/synthtest.mjs report --dir .synthtest/<project> --out report.html
```

Before the report, visit each page that has events and run `capture` so the report can draw its maps on real page images. Use `capture "label"` for a second state of the same page, such as an open dialog. `summary` gives you the funnel and ranked findings as text. Tell the user the three or four findings that matter most, then hand over the report.
