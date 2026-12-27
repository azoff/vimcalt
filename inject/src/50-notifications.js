/* 50-notifications: a Web Notification API shim backed by the native shell.
 *
 * Android System WebView has no window.Notification, so Vimcal's reminders (Push.js ->
 * `new Notification(title, {body, ...})`) would silently do nothing. The shim forwards them as
 * notify.show; native taps come back as notify.click and fire the instance's click handlers.
 * Installed only when Notification is missing, or when vau:config.forceNotificationShim is set. */
VAU.define('notifications', function () {
  if (typeof window.Notification !== 'undefined' && !VAU.config.forceNotificationShim) return { installed: false };
  const bridge = VAU.mod('bridge');
  if (!bridge) throw new Error('bridge unavailable');

  const STATES = ['default', 'granted', 'denied'];
  let permission = STATES.indexOf(VAU.boot.notificationPermission) !== -1 ? VAU.boot.notificationPermission : 'default';
  let nextNid = 1;
  const live = new Map();

  bridge.on('notify.permission', (msg) => {
    if (STATES.indexOf(msg.state) !== -1) permission = msg.state;
  });

  function fire(target, type) {
    const ev = new Event(type, { cancelable: true });
    target.dispatchEvent(ev);
    const handler = target['on' + type];
    if (typeof handler === 'function') {
      try {
        handler.call(target, ev);
      } catch (e) {
        setTimeout(() => {
          throw e;
        });
      }
    }
    return ev;
  }

  class Notification extends EventTarget {
    constructor(title, options) {
      super();
      if (arguments.length === 0) throw new TypeError("Failed to construct 'Notification': 1 argument required.");
      const o = options || {};
      this.title = String(title);
      this.body = o.body != null ? String(o.body) : '';
      this.tag = o.tag != null ? String(o.tag) : '';
      this.data = o.data === undefined ? null : o.data;
      this.icon = o.icon || '';
      this.badge = o.badge || '';
      this.image = o.image || '';
      this.lang = o.lang || '';
      this.dir = o.dir || 'auto';
      this.requireInteraction = !!o.requireInteraction;
      this.silent = o.silent == null ? null : !!o.silent;
      this.renotify = !!o.renotify;
      this.timestamp = o.timestamp || Date.now();
      this.actions = [];
      this.vibrate = [];
      this.onclick = null;
      this.onclose = null;
      this.onerror = null;
      this.onshow = null;
      const nid = nextNid++;
      Object.defineProperty(this, '_vauNid', { value: nid });
      if (permission !== 'granted') {
        setTimeout(() => fire(this, 'error'), 0);
        return;
      }
      live.set(nid, this);
      const t0 = Date.now();
      // `match` says how the event was found (for the shell's log: no titles, only how and how long).
      const post = (event, how) =>
        bridge.post('notify.show', { nid, title: this.title, body: this.body, tag: this.tag, event: event || null, match: { how, ms: Date.now() - t0 } });
      // 55-reminders: which event this is, for the tap and the notification's actions. The direct
      // lookup reads IndexedDB, which can be slow on a phone; past 5 s the notification goes without.
      const quick = typeof VAU.notifyExtras === 'function' ? VAU.notifyExtras(this.title) : null;
      if (quick) {
        post(quick, 'scan');
      } else {
        const find = typeof VAU.notifyExtrasAsync === 'function' ? VAU.notifyExtrasAsync(this.title) : Promise.resolve(null);
        let sent = false;
        const once = (event, how) => {
          if (sent) return;
          sent = true;
          post(event, how);
        };
        Promise.resolve(find).then((ev) => once(ev, ev ? 'direct' : 'none'), (e) => once(null, 'error ' + String((e && e.name) || e).slice(0, 40)));
        setTimeout(() => once(null, 'timeout'), 5000);
      }
      setTimeout(() => fire(this, 'show'), 0);
    }

    close() {
      const nid = this._vauNid;
      if (!live.has(nid)) return;
      live.delete(nid);
      bridge.post('notify.close', { nid });
      setTimeout(() => fire(this, 'close'), 0);
    }

    static get permission() {
      return permission;
    }

    static get maxActions() {
      return 0;
    }

    static requestPermission(callback) {
      const done = (state) => {
        if (STATES.indexOf(state) !== -1) permission = state;
        if (typeof callback === 'function') {
          try {
            callback(permission);
          } catch (e) {
            setTimeout(() => {
              throw e;
            });
          }
        }
        return permission;
      };
      if (permission !== 'default') return Promise.resolve(done(permission));
      return bridge.request('notify.requestPermission', {}, 120000).then((reply) => done(reply ? reply.state : permission));
    }
  }

  bridge.on('notify.click', (msg) => {
    const n = live.get(msg.nid);
    if (!n) return;
    try {
      window.focus();
    } catch (e) {
      /* ignore */
    }
    fire(n, 'click');
  });

  Object.defineProperty(window, 'Notification', { value: Notification, writable: true, configurable: true });
  return {
    installed: true,
    get live() {
      return live.size;
    },
  };
});
