/* SynthTest relay (isolated world).
 * Passes messages between the in-page recorder and the extension's background worker.
 * The page never talks to extension storage or to the local bridge directly.
 */
(() => {
  if (window.__synthtestRelay) return;
  window.__synthtestRelay = true;

  let tabId = null;

  window.addEventListener('message', (e) => {
    const d = e.data;
    if (e.source !== window || !d || d.__ph !== 'req') return;
    if (d.op === 'ping') {
      window.postMessage({ __ph: 'push', op: 'relay-ready' }, location.origin);
      return;
    }
    let sent;
    try {
      sent = chrome.runtime.sendMessage({ ph: true, op: d.op, payload: d.payload || {}, origin: location.origin });
    } catch (_) {
      // Extension was reloaded; this page needs a refresh to reconnect.
      window.postMessage({ __ph: 'res', id: d.id, data: null }, location.origin);
      return;
    }
    sent.then(
      (data) => {
        if (d.op === 'hello' && data) tabId = data.tabId;
        window.postMessage({ __ph: 'res', id: d.id, data }, location.origin);
      },
      () => window.postMessage({ __ph: 'res', id: d.id, data: null }, location.origin),
    );
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.rev) return;
    const rev = changes.rev.newValue;
    if (rev && rev.src === tabId) return;
    window.postMessage({ __ph: 'push', op: 'changed' }, location.origin);
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.phCmd) window.postMessage({ __ph: 'push', op: 'cmd', payload: msg.phCmd }, location.origin);
  });

  window.postMessage({ __ph: 'push', op: 'relay-ready' }, location.origin);
})();
