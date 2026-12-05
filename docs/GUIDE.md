# SynthTest guide

Detail that the README leaves out: how the pieces fit, sign-ins, what is recorded, and limits.

## How it fits together

| Piece | What it does |
| --- | --- |
| **Recorder** | Runs in the page. Captures real clicks, typing (counted, never read), scrolling and navigation while a persona run is active, and gives the agent a small page API for notes. |
| **Overlay** | Draws the layers on the live page. |
| **Bridge** | A small local service. Stores sessions as plain files, builds the report, and makes the Jev calls so a key never reaches a web page. |
| **Test browser** | The bridge can open a dedicated browser with the recorder already inside. Nothing to install, and the agent gets human-like input: curved mouse paths, per-character typing, touch taps on phone sizes. |
| **Chrome extension** | The same recorder and overlay for your everyday Chrome, so you can look at the heatmap on your own screen or let an agent that drives your Chrome record there. |

The agent does not upload anything. Clicks are captured from the real events it causes, and notes go through one call on the page. In the test browser and in the extension, everything syncs to the bridge by itself.

## Your own personas

A persona set built from your real customer data works best. Ask your agent to write a persona file for your product. `personas/SCHEMA.md` describes the format, and `personas/example.personas.json` is a starting point.

## The extension

The extension stays off on every site until you enable it there, either from its popup or by having the agent allow the site through the bridge. Sites the agent tested are already enabled. Keep the bridge running while you look at results.

## When the test needs a sign-in

Your agent can walk every public page by itself, but it should not create accounts, type passwords or enter sign-in codes. That step is yours.

1. The agent reaches the sign-in screen and asks for you. A yellow **Your turn** banner appears in the test browser saying what to do, for example "Sign in with a new test email for this persona".
2. You sign in. Nothing you click or type while the banner is up is recorded.
3. You press **Done, continue the test**. The agent picks up where it left off, in the same run.

The test browser keeps its own profile, so a sign-in lasts. The next test on the same site starts already signed in.

Tips that save time:

- **Use test accounts, not your own.** Many mail providers deliver an address like `you+dana@example.com` to your normal inbox, and most sites count it as a new account.
- **One account per persona** if you want each persona to meet onboarding fresh. One shared account is fine when you only care about the screens after setup.
- **Give test accounts what they need before the run:** a trial, an invite, a coupon or test-mode billing. A paywall you did not intend is a finding about your product, and it also ends the run early.
- **Never use live payment details.** If a persona has to pay, use your payment provider's test mode on a staging site.
- **Tell your agent up front** if a flow has a sign-in, so it can ask you once at the start.

The same banner works in your own Chrome through the extension, for agents that drive your everyday browser.

## What it records, and what it does not

- Only on sites you enable, and only while a run is active.
- Clicks, scroll depth, page changes and the notes a persona leaves.
- Typing is counted, never read. No field values, passwords or page content leave the page.
- Sessions are files on your machine. The bridge listens on your machine only and refuses requests from web pages.

## Limits

- Synthetic personas are a fast first read. They find unclear copy, dead ends, missing information and broken flows well. They are not a substitute for watching real people.
- A finding several personas share is a strong lead. A finding from one persona is a question worth testing.
- Predicted click probabilities come from a model. Treat them as a ranking to compare against behaviour, not as a forecast.
- An agent should not create accounts, enter real credentials or pay for anything during a test. Sign a test account in yourself if the flow needs one.

## Requirements

Node 22 or newer, and Chrome, Edge or Chromium. No other dependencies. Jev prediction needs a TypeSafe API key in `TYPESAFE_API_KEY`.
