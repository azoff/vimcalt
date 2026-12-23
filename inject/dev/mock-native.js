/* Desktop stand-in for the Android shell's "VauNative" WebMessageListener (SPEC §3.1, §9.2).
 * Load it before dist/inject.js (tools/dev-inject.py does). It logs message types (never
 * payloads, which can carry event titles), maps notify.* to the browser's real Notification,
 * and exposes window.__vauMock.send({t: ...}) to simulate native -> JS messages, e.g.
 *   __vauMock.send({t: 'back'})            // answer arrives as back.result
 *   __vauMock.send({t: 'view.set', view: 'week'})
 *   __vauMock.send({t: 'notify.click', nid: 1}) */
(function () {
  'use strict';
  if (window.VauNative) return;
  const RealNotification = typeof window.Notification === 'function' ? window.Notification : null;
  const listeners = [];
  const shown = new Map();
  const received = [];

  function deliver(msg) {
    const ev = { data: JSON.stringify(msg) };
    setTimeout(() => {
      if (typeof native.onmessage === 'function') native.onmessage(ev);
      for (const l of listeners) l(ev);
    }, 0);
  }

  function handle(msg) {
    received.push({ t: msg.t, at: Date.now() });
    switch (msg.t) {
      case 'ready':
        console.info('[vau-mock] ready', JSON.stringify(msg.modules), JSON.stringify(msg.checks || {}));
        return;
      case 'notify.show':
        console.info('[vau-mock] notify.show nid=' + msg.nid);
        if (RealNotification && RealNotification.permission === 'granted') {
          const n = new RealNotification(msg.title || '', { body: msg.body || '', tag: msg.tag || undefined });
          n.onclick = () => {
            window.focus();
            deliver({ t: 'notify.click', nid: msg.nid });
          };
          shown.set(msg.nid, n);
        }
        return;
      case 'notify.close': {
        const n = shown.get(msg.nid);
        if (n) n.close();
        shown.delete(msg.nid);
        return;
      }
      case 'notify.requestPermission': {
        const reply = (state) => deliver({ t: 'notify.permission', re: msg.id, state });
        if (!RealNotification) return reply('denied');
        Promise.resolve(RealNotification.requestPermission()).then(reply, () => reply('denied'));
        return;
      }
      case 'open.external':
        window.open(msg.url, '_blank', 'noopener');
        return;
      default:
        console.info('[vau-mock] ' + msg.t + (msg.t === 'back.result' ? ' handled=' + msg.handled : ''));
    }
  }

  const native = {
    onmessage: null,
    postMessage(data) {
      let msg;
      try {
        msg = JSON.parse(data);
      } catch (e) {
        console.warn('[vau-mock] non-JSON message dropped');
        return;
      }
      handle(msg);
    },
    addEventListener(type, cb) {
      if (type === 'message') listeners.push(cb);
    },
    removeEventListener(type, cb) {
      const i = listeners.indexOf(cb);
      if (i !== -1) listeners.splice(i, 1);
    },
  };
  window.VauNative = native;
  window.__vauMock = { send: deliver, received };
})();
