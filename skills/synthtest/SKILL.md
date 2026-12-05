---
name: synthtest
description: Run a synthetic user test on a website or web app. Play customer personas in a real browser, record where they click and what confuses them, and produce a heatmap overlay and a shareable report. Use for "synthetic user test", "persona test", "heatmap this page", "where do users get lost", "test my signup flow with personas", or when asked to evaluate a landing page, onboarding or dashboard from a customer's point of view.
---

# SynthTest

Follow `AGENTS.md` at the root of the SynthTest folder. It holds the setup commands, the browser actions, the page API and the rules for notes. Read it before the first run.

## The short version

1. Load a persona file into a project and allow the site.
2. Start the bridge with the test browser in the background.
3. For each persona: set the viewport, clear stored state, go to the entry page, `start`, then act as that person. Screenshot each new screen, call `predictWithJev` when a key is set, and leave notes with `note` on the layers `confusion`, `improve`, `dropoff` and `delight`. Mark stages with `step`. End with `stop`.
4. Capture each visited page, print the `summary`, write the `report`.
5. Tell the user the few findings that matter most and give them the report.

## What makes a run useful

- Stay in character. The persona's goal, patience and vocabulary decide what you click and what you notice.
- Cover the whole path the user asked for: arrival, pricing, signup, onboarding, the dashboard, then the persona's primary and secondary outcome.
- Stop at account creation, credentials and payment. Ask the user to sign a test account in, then resume the same run.
- No personas yet? Write a persona file first from what the user knows about their customers. `personas/SCHEMA.md` has the format. Give each persona a different reason for buying and a different primary outcome.
