/* Fixture for demo-page.html: five made-up personas and their marks on the page.
   Events follow docs/PROTOCOL.md. Nothing here comes from a real test. */
(async () => {
  const st = window.synthtest;
  await st.ready;
  const page = st._core.pageKey();
  const personas = [
    { id: 'dana', name: 'Dana Whitfield', color: '#f97316' },
    { id: 'sam', name: 'Sam Ortiz', color: '#22d3ee' },
    { id: 'riya', name: 'Riya Shah', color: '#a3e635' },
    { id: 'leo', name: 'Leo Brandt', color: '#c084fc' },
    { id: 'mina', name: 'Mina Okafor', color: '#fbbf24' },
  ];
  let n = 0;
  const ts = Date.now();
  const target = (sel, rx = 0.5, ry = 0.5) => {
    const el = document.querySelector(sel), r = el.getBoundingClientRect();
    return {
      target: { selector: sel, tag: el.tagName.toLowerCase(), text: el.textContent.trim().slice(0, 80), rx, ry,
        rect: { x: Math.round(r.left), y: Math.round(r.top + scrollY), w: Math.round(r.width), h: Math.round(r.height) } },
      x: Math.round(r.left + r.width * rx), y: Math.round(r.top + scrollY + r.height * ry),
    };
  };
  const ev = (persona, extra) => Object.assign({ v: 1, id: 'demo' + (++n), ts: ts + n * 900, run: persona + '-demo', persona, step: 'landing',
    origin: location.origin, path: location.pathname, page, title: document.title, vw: innerWidth, vh: innerHeight }, extra);
  const click = (persona, sel, rx, ry) => ev(persona, Object.assign({ type: 'click', layer: 'clicks' }, target(sel, rx, ry)));
  const note = (persona, layer, sel, o) => ev(persona, Object.assign({ type: 'note', layer }, target(sel), o));
  const predict = (persona, sel, p) => ev(persona, Object.assign({ type: 'predict', layer: 'predicted', batch: 'b1', p }, target(sel)));

  const events = [
    click('dana', '#cta-start', 0.42, 0.5), click('sam', '#cta-start', 0.55, 0.45), click('riya', '#cta-start', 0.5, 0.6),
    click('leo', '#cta-start', 0.62, 0.5), click('mina', '#cta-start', 0.47, 0.4), click('sam', '#cta-start', 0.5, 0.55),
    click('riya', '#cta-sample', 0.4, 0.5), click('leo', '#cta-sample', 0.55, 0.5),
    click('riya', '#nav-pricing', 0.5, 0.5), click('dana', '#nav-pricing', 0.6, 0.5), click('mina', '#nav-pricing', 0.4, 0.5),
    click('leo', '#buy-team', 0.5, 0.5), click('riya', '#buy-team', 0.45, 0.5), click('dana', '#buy-solo', 0.5, 0.5),
    click('mina', '#price-team', 0.3, 0.5), click('sam', '#nav-docs', 0.5, 0.5),
    predict('dana', '#cta-start', 0.46), predict('dana', '#cta-sample', 0.21), predict('dana', '#nav-pricing', 0.17),
    ev('sam', { type: 'scroll', layer: 'scroll', scroller: 'window', reach: 520, total: 900, depth: 0.585 }),
    note('dana', 'dropoff', '#buy-solo', { severity: 5, p: 0.5,
      note: 'Every button under the prices is a paid plan. I thought Start Free meant I could try one report first.',
      quote: 'Every door on this page is a paid plan.', suggestion: 'Offer one free report before the plan choice.' }),
    note('sam', 'confusion', '#fine', { severity: 4,
      note: 'Credits that reset weekly. I do not know how many reports a credit buys.',
      quote: 'What is a credit worth?', suggestion: 'State the plan in reports, for example 10 reports a week.' }),
    note('riya', 'confusion', '#price-team', { severity: 3,
      note: 'Five seats, but I cannot tell if clients who only read a report need a seat.',
      suggestion: 'Say that readers are free and only editors need a seat.' }),
    note('leo', 'improve', '#cta-sample', { severity: 3,
      note: 'I want the sample before I sign up, and this button is easy to miss beside the dark one.',
      suggestion: 'Show a preview of the sample report under the headline.' }),
    note('mina', 'delight', '#headline', { severity: 2,
      note: 'The headline says the outcome in plain words. I know what this is in three seconds.' }),
  ];
  st.import({ personas, events });
  st.show();
  document.documentElement.dataset.demo = 'ready';
})();
