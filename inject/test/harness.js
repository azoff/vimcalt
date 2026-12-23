/* Self-test harness: fake fetch, fake VauNative, synthetic Vimcal DOM, tiny assertion lib.
 * Fixtures are synthetic (user@example.com, "Example Event"); see cases.js. */
(function () {
  'use strict';
  const H = (window.H = {});
  const params = new URLSearchParams(location.search);
  const cases = [];
  let current = null;

  H.add = function (name, spec) {
    cases.push(Object.assign({ name }, spec));
  };

  /* ------------------------------------------------ fake network */
  H.net = [];
  H.json = (obj, init) =>
    new Response(JSON.stringify(obj), Object.assign({ status: 200, headers: { 'Content-Type': 'application/json' } }, init || {}));
  function fakeFetch(input, init) {
    const url = typeof input === 'string' ? input : input.url;
    const req = { url, method: ((init && init.method) || 'GET').toUpperCase(), body: init && init.body !== undefined ? init.body : null };
    H.net.push(req);
    let res = current && current.respond ? current.respond(req) : null;
    if (!res) res = H.json({ ok: true });
    return Promise.resolve(res);
  }

  /* ------------------------------------------------ fake native bridge */
  H.posts = [];
  const nativeListeners = [];
  H.installNative = function () {
    window.VauNative = {
      onmessage: null,
      postMessage(s) {
        const msg = JSON.parse(s);
        H.posts.push(msg);
        if (current && current.onNative) current.onNative(msg);
      },
      addEventListener(type, cb) {
        if (type === 'message') nativeListeners.push(cb);
      },
    };
  };
  H.nativeSend = function (msg) {
    const ev = { data: JSON.stringify(msg) };
    if (window.VauNative && typeof window.VauNative.onmessage === 'function') window.VauNative.onmessage(ev);
    for (const cb of nativeListeners) cb(ev);
  };
  H.postsOf = (t) => H.posts.filter((m) => m.t === t);

  /* ------------------------------------------------ synthetic DOM (SPEC §5.3 map) */
  H.buildHome = function (opts) {
    const o = opts || {};
    const root = document.createElement('div');
    root.id = 'root';
    root.innerHTML =
      '<div class="App"><div id="layout" class="app-wrapper-mobile monthly-calendar-calendar-list-on-left-hand-side">' +
      '<div class="calendar-home-view-wrapper" style="position:absolute;inset:0;overflow:hidden">' +
      '<div class="calendar-home-view" style="display:flex">' +
      '<div class="side-panel-container" style="width:256px;flex:none"></div>' +
      '<div id="main-calendar-id" style="width:600px;min-width:600px"><div class="rbc-calendar">' +
      '<div class="weekly-tool-bar"><div class="side-bar-menu-icon-weekly-toolbar"></div>' +
      '<div class="weekly-calendar-toolbar-navigation"><span class="clickable-icon"></span><div id="view-accounts-button"></div></div></div>' +
      '<div class="rbc-time-view"><div class="rbc-time-header"></div><div class="rbc-time-content"></div></div>' +
      '</div></div>' +
      '<div id="side-menu-bar-container"' + (o.sideMenuOpen ? ' class="side-menu-bar-on-calendar-home-view"' : '') + '></div>' +
      '<div id="event-panel-wrapper"></div>' +
      '</div></div></div></div>';
    document.body.appendChild(root);
    return root;
  };

  /* ------------------------------------------------ assertions */
  function makeT(checks) {
    const T = {
      ok(cond, msg) {
        checks.push({ ok: !!cond, msg });
      },
      eq(a, b, msg) {
        const ja = JSON.stringify(a);
        const jb = JSON.stringify(b);
        checks.push({ ok: ja === jb, msg: msg + (ja === jb ? '' : ` (got ${ja}, want ${jb})`) });
      },
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      until: async (fn, ms) => {
        const end = Date.now() + (ms || 2000);
        while (Date.now() < end) {
          if (fn()) return true;
          await T.sleep(20);
        }
        return !!fn();
      },
    };
    return T;
  }

  /* ------------------------------------------------ lifecycle */
  H.prepare = function () {
    if (params.has('list')) {
      window.__vauCases = cases.map((c) => c.name);
      return;
    }
    current = cases.find((c) => c.name === params.get('case')) || null;
    if (!current) return;
    localStorage.clear();
    sessionStorage.clear();
    for (const [k, v] of Object.entries(current.storage || {})) localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
    if (current.config) localStorage.setItem('vau:config', JSON.stringify(current.config));
    window.__VAU_BOOT = Object.assign(
      { shellApi: 1, shellVersion: 'test', bundleVersion: 0, bundleSource: 'test', authRelay: null, notificationPermission: 'default' },
      current.boot || {}
    );
    window.fetch = fakeFetch;
    if (current.native !== false) H.installNative();
    if (current.noNotification) {
      Object.defineProperty(window, 'Notification', { value: undefined, writable: true, configurable: true });
    }
    if (current.setup) current.setup();
  };

  H.run = async function () {
    if (!current) return;
    if (document.readyState === 'loading') await new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }));
    const checks = [];
    const T = makeT(checks);
    let error = null;
    try {
      await current.run(T, window.__vau);
    } catch (e) {
      error = String((e && e.stack) || e).slice(0, 500);
    }
    window.__vauCaseResult = { ok: !error && checks.length > 0 && checks.every((c) => c.ok), checks, error };
  };
})();
