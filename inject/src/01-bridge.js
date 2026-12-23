/* 01-bridge: JSON messages to/from the native shell over the "VauNative" WebMessageListener.
 *
 * JS -> native:  VauNative.postMessage(JSON.stringify({t, id?, ...payload}))
 * native -> JS:  delivered to VauNative.onmessage as JSON strings {t, re?, ...payload}
 *
 * Without VauNative (desktop browser, userscript) the bridge runs an inline fallback that
 * mirrors inject/dev/mock-native.js: it logs message types (never payloads) and maps
 * notify.* to the browser's real Notification. */
VAU.define('bridge', function () {
  const RealNotification = typeof window.Notification === 'function' ? window.Notification : null;
  const handlers = {};
  const pending = new Map();
  let nextId = 1;
  let attachedTo = null;

  function nativeObj() {
    const n = window.VauNative;
    return n && typeof n.postMessage === 'function' ? n : null;
  }

  function receive(data) {
    let msg;
    try {
      msg = typeof data === 'string' ? JSON.parse(data) : data;
    } catch (e) {
      return;
    }
    if (!msg || typeof msg.t !== 'string') return;
    if (msg.re != null && pending.has(msg.re)) {
      const p = pending.get(msg.re);
      pending.delete(msg.re);
      clearTimeout(p.timer);
      p.resolve(msg);
    }
    for (const cb of (handlers[msg.t] || []).slice()) {
      try {
        cb(msg);
      } catch (e) {
        VAU.log('warn', 'bridge handler failed:', msg.t, e && e.message);
      }
    }
  }

  function attach() {
    const n = nativeObj();
    if (!n || attachedTo === n) return !!n;
    attachedTo = n;
    const onMessage = (ev) => receive(ev && 'data' in ev ? ev.data : ev);
    if (typeof n.addEventListener === 'function') n.addEventListener('message', onMessage);
    else n.onmessage = onMessage;
    return true;
  }
  attach();
  // The listener object normally exists at document start; re-check once the DOM is up.
  VAU.onDomReady(attach);

  /* Inline desktop fallback (no native shell). */
  const fallbackLive = new Map();
  function fallback(msg) {
    VAU.log('debug', 'bridge (no native) ->', msg.t);
    switch (msg.t) {
      case 'notify.show': {
        if (!RealNotification || RealNotification.permission !== 'granted') return;
        const n = new RealNotification(msg.title || '', { body: msg.body || '', tag: msg.tag || undefined });
        fallbackLive.set(msg.nid, n);
        n.onclick = () => {
          window.focus();
          receive({ t: 'notify.click', nid: msg.nid });
        };
        return;
      }
      case 'notify.close': {
        const n = fallbackLive.get(msg.nid);
        if (n) n.close();
        fallbackLive.delete(msg.nid);
        return;
      }
      case 'notify.requestPermission': {
        const done = (state) => receive({ t: 'notify.permission', re: msg.id, state });
        if (!RealNotification) return done('denied');
        Promise.resolve(RealNotification.requestPermission()).then(done, () => done('denied'));
        return;
      }
      case 'open.external':
        window.open(msg.url, '_blank', 'noopener');
        return;
      default:
    }
  }

  function post(t, payload) {
    const msg = Object.assign({ t }, payload || {});
    const n = attach() ? nativeObj() : null;
    if (n) {
      try {
        n.postMessage(JSON.stringify(msg));
      } catch (e) {
        VAU.log('warn', 'bridge post failed:', t);
      }
    } else {
      setTimeout(() => fallback(msg), 0);
    }
    return msg;
  }

  /** Post `t` and resolve with the first message that carries `re` = our id (null on timeout). */
  function request(t, payload, timeoutMs) {
    const id = nextId++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        resolve(null);
      }, timeoutMs || 60000);
      pending.set(id, { resolve, timer });
      post(t, Object.assign({}, payload, { id }));
    });
  }

  function on(t, cb) {
    (handlers[t] = handlers[t] || []).push(cb);
  }

  return {
    post,
    request,
    on,
    receive, // used by tests and the desktop mock
    get hasNative() {
      return !!nativeObj();
    },
  };
});
