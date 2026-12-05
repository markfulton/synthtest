# Protocol

Everything SynthTest stores is an event. Events are plain JSON, one per line in `events.jsonl`, and any tool that can write this shape can feed the overlay and the report.

## Event

```json
{
  "v": 1,
  "id": "emupo2spl0dj9cv",
  "ts": 1790867400000,
  "type": "note",
  "layer": "dropoff",
  "run": "dana-2026-10-01",
  "persona": "dana-agency-owner",
  "step": "sign-in wall",
  "origin": "https://example.com",
  "path": "/pricing",
  "page": "https://example.com/pricing",
  "title": "Pricing",
  "vw": 1280,
  "vh": 800,
  "x": 640,
  "y": 505,
  "target": {
    "selector": "#plans > div > table > tbody > tr:nth-of-type(2) > td:nth-of-type(1)",
    "tag": "td",
    "text": "$6.70 every week",
    "rect": { "x": 391, "y": 480, "w": 202, "h": 79 },
    "rx": 0.5,
    "ry": 0.5
  },
  "note": "What the persona noticed, in their voice.",
  "suggestion": "The fix.",
  "quote": "A short line the persona would say.",
  "severity": 4,
  "p": 0.35
}
```

| Field | Meaning |
| --- | --- |
| `type` | `start`, `nav`, `step`, `click`, `input`, `scroll`, `note`, `predict`, `screen`, `handoff`, `handoff-done`, `stop` |
| `layer` | Which overlay layer draws it: `clicks`, `scroll`, `confusion`, `improve`, `dropoff`, `delight`, `predicted` |
| `page` | Origin plus a normalized path. Ids and tokens in the path become `:id`. Query strings are never stored. |
| `target` | The element. `selector` and `text` find it again on the live page, `rx` and `ry` are the position inside it (0 to 1), `rect` is where it sat in the document when recorded. |
| `x`, `y` | Document coordinates at recording time. |
| `severity` | 1 to 5, notes only. |
| `p` | A probability. On a `dropoff` note: the chance the persona leaves. On a `predict` event: the chance they click this element next. |

Type-specific fields: `click` has `dead: true` when the press did nothing. `input` has `edits`, the number of changes, never the value. `scroll` has `scroller`, `reach`, `total` and `depth`. `screen` has `leave`, `knows` and `clarity` from Jev. `stop` has `outcome`, `reason`, `satisfaction` and `wouldPay`.

## Page API

`window.synthtest` exists on enabled sites. `await synthtest.ready` before the first call.

`status()`, `personas([list])`, `start(opts)`, `step(name)`, `note(spec)`, `stop(opts)`, `elements(opts)`, `predict(items, meta)`, `predictWithJev(opts)`, `handoff(opts)`, `handoffDone()`, `show(opts)`, `hide()`, `export(opts)`, `import(data)`, `drain()`, `clear(opts)`.

Every call returns a plain object with `ok`. The recorder runs in one of three modes, reported by `status().mode`:

| Mode | How it got there | Where events go |
| --- | --- | --- |
| `driver` | Injected by the bridge's test browser | Straight to the bridge |
| `extension` | Loaded by the Chrome extension on an enabled site | Extension storage, then the bridge |
| `inject` | The script was pasted or evaluated into the page | This origin's `localStorage`, until `drain()` or `export()` |

## Bridge

Listens on `127.0.0.1:4317`. Requests carrying a web page origin are refused. Only local tools and the extension may call it.

| Route | Purpose |
| --- | --- |
| `GET /health`, `GET /config` | Liveness, project name, enabled sites |
| `GET /personas` | The project's persona file |
| `GET /events?after=N` | Events after a cursor |
| `POST /events` | Append events: `{ "events": [...] }` |
| `POST /predict` | Jev ranking for `{ persona, context, elements }` |
| `POST /do` | Test browser actions: `{ "actions": [...] }`, including `handoff`, `await-handoff` and `fresh` |
| `POST /shots/:eventId` | Evidence image for a note (JPEG body) |
| `POST /pages?page=&w=&h=` | A captured page image (JPEG body) |
| `GET /summary`, `GET /summary?format=json` | Funnel and ranked findings |
| `GET /report` | The static report |

## Project folder

```
.synthtest/<project>/
  config.json     project name, enabled sites, report settings
  personas.json   the persona file
  events.jsonl    every event
  session.json    the active run and overlay preferences (test browser)
  shots/          one cropped image per note
  pages/          captured pages for the report maps
  screens/        screenshots the agent took while driving
```

Report settings in `config.json`: `title`, `lede`, `stageOrder` (the order of funnel rows), `pendingStages` and `pendingNote` (stages planned but not run yet).
