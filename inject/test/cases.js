/* Bundle self-test cases (SPEC §12.2). Each case runs in a fresh page load. Synthetic data only. */
(function () {
  'use strict';
  const API = 'https://prod.vimcal.com/app/';
  const SETTINGS = API + 'v2/settings';
  const LOGIN = 'https://calendar.vimcal.com/login';
  const DESKTOP_LOGIN = 'https://calendar.vimcal.com/desktop-login';
  const ALL_MODULES = ['bridge', 'route-guard', 'local-settings', 'layout', 'view-switcher', 'notifications', 'auth-relay', 'diagnostics'];
  const masterStore = (settings) => ({ state: { masterAccount: { email: 'user@example.com', settings } }, version: 0 });
  const patch = (settings, extra) =>
    fetch(SETTINGS, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ settings }, extra || {})) });

  /* ---------------------------------------------------------------- core */

  H.add('core: modules start, fetch hook installed', {
    async run(T, VAU) {
      T.ok(VAU && VAU.version >= 1, 'bundle ran (window.__vau)');
      for (const m of ALL_MODULES) T.eq(VAU.modules[m], 'ok', `module ${m} ok`);
      T.ok(window.fetch.__vau === true, 'window.fetch is the hook');
    },
  });

  H.add('core: a throwing module does not stop the others', {
    noNotification: true,
    config: { modules: { bridge: false } }, // notifications needs the bridge and throws without it
    async run(T, VAU) {
      T.eq(VAU.modules.bridge, 'off', 'bridge off by kill switch');
      T.eq(VAU.modules.notifications, 'error', 'notifications failed');
      for (const m of ['route-guard', 'local-settings', 'layout', 'view-switcher', 'auth-relay', 'diagnostics']) T.eq(VAU.modules[m], 'ok', `${m} still ok`);
    },
  });

  H.add('core: kill switches turn every module off', {
    config: { modules: Object.fromEntries(ALL_MODULES.map((m) => [m, false])) },
    async run(T, VAU) {
      for (const m of ALL_MODULES) T.eq(VAU.modules[m], 'off', `${m} off`);
      T.ok(!document.getElementById('vau-layout'), 'no layout CSS');
      await patch({ calendar_view: 'week' });
      T.eq(H.net.length, 1, 'settings PATCH reaches the network untouched');
      T.eq(JSON.parse(H.net[0].body).settings, { calendar_view: 'week' }, 'body unchanged');
    },
  });

  /* ---------------------------------------------------------------- local-settings */

  H.add('local-settings: first run defaults + boot patch of page store', {
    storage: { 'master-account-storage': masterStore({ calendar_view: '4_day', calendar_list_on_left: true, hide_weekends: true, dark_mode: true }) },
    async run(T, VAU) {
      const st = JSON.parse(localStorage.getItem('vau:localSettings'));
      T.eq(st.overrides, { calendar_list_on_left: false, calendar_view: 'day' }, 'first-run overrides (day view)');
      const s = JSON.parse(localStorage.getItem('master-account-storage')).state.masterAccount.settings;
      T.eq(s.calendar_view, 'day', 'stored calendar_view patched before first render');
      T.eq(s.calendar_list_on_left, false, 'calendar_list_on_left patched');
      T.eq(s.hide_weekends, true, 'keys without override inherit the account');
      T.eq(s.dark_mode, true, 'other settings untouched');
    },
  });

  H.add('local-settings: PATCH with only local keys never hits the network', {
    async run(T, VAU) {
      const res = await patch({ calendar_view: 'week' }, { isUpdatingExecutiveProfile: false });
      T.eq(H.net.length, 0, 'no network call');
      T.eq(res.status, 200, 'synthetic 200');
      T.eq(await res.json(), {}, 'synthetic {} body');
      T.eq(VAU.api['local-settings'].overrides.calendar_view, 'week', 'override captured');
      T.eq(JSON.parse(localStorage.getItem('vau:localSettings')).overrides.calendar_view, 'week', 'override persisted');
    },
  });

  H.add('local-settings: mixed PATCH sends the reduced body', {
    async run(T) {
      await patch({ calendar_view: 'month', zoomed_in_percent: 'percent_50', dark_mode: true }, { isUpdatingExecutiveProfile: false });
      T.eq(H.net.length, 1, 'one network call');
      const body = JSON.parse(H.net[0].body);
      T.eq(body.settings, { dark_mode: true }, 'local keys stripped');
      T.eq(body.isUpdatingExecutiveProfile, false, 'other fields kept');
      T.ok(!/calendar_view/.test(H.net[0].body), 'no calendar_view on the wire');
    },
  });

  H.add('local-settings: other endpoints carrying settings are stripped too', {
    async run(T) {
      await fetch(API + 'v1/example', { method: 'POST', body: JSON.stringify({ settings: { hide_weekends: true, other: 1 } }) });
      T.eq(JSON.parse(H.net[0].body).settings, { other: 1 }, 'hide_weekends stripped, request still sent');
    },
  });

  H.add('local-settings: responses get the phone values overlaid', {
    storage: { 'vau:localSettings': { overrides: { calendar_view: 'day', hide_weekends: false }, account: {} } },
    respond(req) {
      if (req.url.endsWith('master_account')) return H.json({ master_account: { email: 'user@example.com', settings: { calendar_view: '4_day', hide_weekends: true, layout: 'google', dark_mode: true } } });
      if (req.url.endsWith('settings_echo')) return H.json({ master_account_settings: { calendar_view: 'week', dark_mode: false }, settings: {} });
      if (req.url.endsWith('nested')) return H.json({ data: { master_account: { settings: { calendar_view: 'month' } } } });
      return null;
    },
    async run(T, VAU) {
      const a = await (await fetch(API + 'v2/users/master_account')).json();
      T.eq(a.master_account.settings.calendar_view, 'day', 'master_account.settings overlaid');
      T.eq(a.master_account.settings.hide_weekends, false, 'second override applied');
      T.eq(a.master_account.settings.layout, 'google', 'key without override untouched');
      T.eq(a.master_account.settings.dark_mode, true, 'non-local key untouched');
      T.eq(a.master_account.email, 'user@example.com', 'rest of payload intact');
      const b = await (await fetch(API + 'v2/settings_echo', { method: 'POST', body: '{}' })).json();
      T.eq(b.master_account_settings.calendar_view, 'day', 'master_account_settings overlaid');
      const c = await (await fetch(API + 'v2/nested')).json();
      T.eq(c.data.master_account.settings.calendar_view, 'day', 'one level of nesting overlaid');
      T.eq(VAU.api['local-settings'].account.calendar_view, 'month', 'server value recorded as account');
    },
  });

  H.add('local-settings: unrelated responses are the same object, unparsed', {
    respond(req) {
      const r = H.json({ events: [{ title: 'Example Event' }] });
      H.lastResponse = r;
      return r;
    },
    async run(T) {
      const parse = JSON.parse;
      let parses = 0;
      JSON.parse = function () {
        parses++;
        return parse.apply(this, arguments);
      };
      const res = await fetch(API + 'v2/calendars/events', { method: 'POST', body: '{}' });
      JSON.parse = parse;
      T.ok(res === H.lastResponse, 'API response returned as the same object');
      T.eq(parses, 0, 'response not parsed');
      const other = await fetch('https://example.com/x');
      T.ok(other === H.lastResponse, 'non-API response returned as the same object');
    },
  });

  H.add('local-settings: transformer exceptions fall through', {
    respond(req) {
      if (req.url.endsWith('broken')) {
        H.broken = new Response('{"master_account": nope', { headers: { 'Content-Type': 'application/json' } });
        return H.broken;
      }
      return null;
    },
    async run(T) {
      await fetch(SETTINGS, { method: 'PATCH', body: '{"settings": not json' });
      T.eq(H.net.length, 1, 'request with unparsable body still sent');
      T.eq(H.net[0].body, '{"settings": not json', 'body untouched');
      const res = await fetch(API + 'v2/broken');
      T.ok(res === H.broken, 'unparsable response passed through as is');
    },
  });

  /* ---------------------------------------------------------------- route-guard */

  H.add('route-guard: /mobile-download goes to /home with popstate', {
    async run(T) {
      let pops = 0;
      window.addEventListener('popstate', () => pops++);
      history.pushState(null, '', '/mobile-download');
      await T.until(() => location.pathname === '/home');
      T.eq(location.pathname, '/home', 'replaced with /home');
      T.ok(pops >= 1, 'popstate dispatched');
    },
  });

  H.add('route-guard: loop limit then warning', {
    async run(T, VAU) {
      for (let i = 0; i < 5; i++) {
        history.pushState(null, '', '/mobile-download');
        await T.sleep(30);
      }
      T.eq(VAU.api['route-guard'].corrections, 3, 'at most 3 corrections in 10 s');
      T.ok(VAU.api['route-guard'].gaveUp, 'gave up');
      T.ok(VAU.warnings.some((w) => w.source === 'route-guard'), 'diagnostics warning raised');
      T.eq(location.pathname, '/mobile-download', 'left alone after the limit');
    },
  });

  H.add('route-guard: sign-up e-mail call is stubbed', {
    async run(T) {
      const res = await fetch(API + 'v2/users/send_post_sign_up_email', { method: 'POST', body: '{}' });
      T.eq(H.net.length, 0, 'no network call');
      T.eq(res.status, 200, 'synthetic 200');
      T.eq(await res.json(), {}, 'synthetic {}');
    },
  });

  /* ---------------------------------------------------------------- notifications */

  H.add('notifications: not installed when Notification exists', {
    async run(T, VAU) {
      T.eq(VAU.api.notifications.installed, false, 'shim not installed');
    },
  });

  H.add('notifications: permission + requestPermission (promise and callback)', {
    noNotification: true,
    onNative(msg) {
      if (msg.t === 'notify.requestPermission') setTimeout(() => H.nativeSend({ t: 'notify.permission', re: msg.id, state: 'granted' }), 10);
    },
    async run(T) {
      T.eq(typeof window.Notification, 'function', 'shim installed');
      T.eq(Notification.permission, 'default', 'permission from boot config');
      T.eq(Notification.maxActions, 0, 'maxActions = 0');
      let cbState = null;
      const p = Notification.requestPermission((s) => (cbState = s));
      T.ok(p instanceof Promise, 'returns a Promise');
      T.eq(await p, 'granted', 'promise resolves with native answer');
      T.eq(cbState, 'granted', 'legacy callback called');
      T.eq(Notification.permission, 'granted', 'permission updated');
      T.eq(H.postsOf('notify.requestPermission').length, 1, 'asked native once');
    },
  });

  H.add('notifications: show, click (onclick + listener), close', {
    noNotification: true,
    boot: { notificationPermission: 'granted' },
    async run(T) {
      let shown = 0;
      let onclick = 0;
      let listener = 0;
      let closed = 0;
      const n = new Notification('Example Event', { body: 'In 10 minutes', tag: 'example-1', requireInteraction: true, data: { id: 1 } });
      n.onshow = () => shown++;
      n.onclick = () => onclick++;
      n.addEventListener('click', () => listener++);
      n.onclose = () => closed++;
      T.eq(n.title, 'Example Event', 'title');
      T.eq(n.body, 'In 10 minutes', 'body');
      T.eq(n.tag, 'example-1', 'tag');
      T.eq(n.data, { id: 1 }, 'data');
      const show = H.postsOf('notify.show');
      T.eq(show.length, 1, 'notify.show posted');
      T.eq([show[0].title, show[0].body, show[0].tag, typeof show[0].nid], ['Example Event', 'In 10 minutes', 'example-1', 'number'], 'payload');
      await T.sleep(10);
      T.eq(shown, 1, 'show fired asynchronously');
      H.nativeSend({ t: 'notify.click', nid: show[0].nid });
      T.eq([onclick, listener], [1, 1], 'onclick and click listener both fire');
      H.nativeSend({ t: 'notify.click', nid: 9999 });
      T.eq(onclick, 1, 'clicks for unknown nid ignored');
      n.close();
      T.eq(H.postsOf('notify.close').map((m) => m.nid), [show[0].nid], 'notify.close posted');
      await T.sleep(10);
      T.eq(closed, 1, 'close fired');
    },
  });

  /* ---------------------------------------------------------------- auth-relay */

  const authPost = (redirect) =>
    fetch(API + 'v1/google/authenticate', { method: 'POST', body: JSON.stringify({ code: 'TEST', redirect_uri: redirect, extra: 'x' }) });

  H.add('auth-relay: inactive without the boot flag', {
    async run(T, VAU) {
      T.eq(VAU.api['auth-relay'].active, false, 'inactive');
      await authPost(LOGIN);
      T.eq(JSON.parse(H.net[0].body).redirect_uri, LOGIN, 'body unchanged');
    },
  });

  H.add('auth-relay: rewrites matching bodies, at most twice', {
    boot: { authRelay: 'desktop' },
    async run(T) {
      await authPost('https://calendar.vimcal.com/welcome');
      await fetch(API + 'v1/google/authenticate', { method: 'GET' });
      await authPost(LOGIN);
      await authPost(LOGIN);
      await authPost(LOGIN);
      const bodies = H.net.filter((r) => r.body).map((r) => JSON.parse(r.body));
      T.eq(bodies[0].redirect_uri, 'https://calendar.vimcal.com/welcome', 'non-matching redirect left alone');
      T.eq(bodies[1].redirect_uri, DESKTOP_LOGIN, 'first match rewritten');
      T.eq(bodies[2].redirect_uri, DESKTOP_LOGIN, 'second match rewritten');
      T.eq(bodies[3].redirect_uri, LOGIN, 'third match untouched');
      T.eq([bodies[1].code, bodies[1].extra], ['TEST', 'x'], 'other fields preserved');
    },
  });

  /* ---------------------------------------------------------------- bridge, layout, view-switcher */

  H.add('bridge + layout: back closes what is open, else reports unhandled', {
    async run(T) {
      H.buildHome({ sideMenuOpen: true });
      let escapes = 0;
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && e.keyCode === 27) {
          escapes++;
          document.getElementById('side-menu-bar-container').className = '';
        }
      });
      H.nativeSend({ t: 'back', id: 5 });
      H.nativeSend({ t: 'back', id: 6 });
      const results = H.postsOf('back.result');
      T.eq(results.map((r) => [r.re, r.handled]), [[5, true], [6, false]], 'handled then unhandled');
      T.eq(escapes, 1, 'Escape dispatched once');
    },
  });

  H.add('layout: CSS fixes the synthetic home view', {
    async run(T) {
      H.buildHome();
      T.ok(document.getElementById('vau-layout'), 'style injected');
      T.eq(getComputedStyle(document.querySelector('.side-panel-container')).display, 'none', 'L1 side panel hidden');
      const main = document.getElementById('main-calendar-id').getBoundingClientRect();
      T.eq([Math.round(main.left), Math.round(main.width)], [0, Math.round(document.querySelector('.calendar-home-view').getBoundingClientRect().width)], 'L2 grid fills the width');
      T.eq(getComputedStyle(document.querySelector('.rbc-time-content')).overscrollBehaviorY, 'contain', 'L3 scroller contained');
    },
  });

  H.add('view-switcher: button, sheet, hotkey path captured locally', {
    async run(T, VAU) {
      H.buildHome();
      // Stand-in for Vimcal's Mousetrap binding: "w" keypress -> settings PATCH.
      document.addEventListener('keypress', (e) => {
        if (e.which === 119) patch({ calendar_view: 'week' }, { isUpdatingExecutiveProfile: false });
      });
      T.ok(await T.until(() => document.querySelector('.weekly-calendar-toolbar-navigation > #vau-view-button')), 'button inserted in toolbar');
      T.eq(document.querySelector('#vau-view-button').textContent, 'Day', 'label shows phone view');
      document.getElementById('vau-view-button').click();
      const items = [...document.querySelectorAll('#vau-view-sheet button')];
      T.eq(items.map((b) => b.textContent), ['Day', '4 days', 'Week', 'Month'], 'sheet items');
      items[2].click();
      T.ok(!document.getElementById('vau-view-sheet'), 'sheet closed');
      await T.until(() => VAU.api['local-settings'].overrides.calendar_view === 'week');
      T.eq(VAU.api['local-settings'].overrides.calendar_view, 'week', 'choice captured as phone override');
      T.eq(H.net.length, 0, 'nothing sent to the server');
      await T.until(() => document.querySelector('#vau-view-button').textContent === 'Wk');
      T.eq(document.querySelector('#vau-view-button').textContent, 'Wk', 'label updated');
      // Toolbar re-render: button comes back.
      const nav = document.querySelector('.weekly-calendar-toolbar-navigation');
      nav.replaceWith(nav.cloneNode(false));
      T.ok(await T.until(() => document.querySelector('.weekly-calendar-toolbar-navigation > #vau-view-button')), 're-inserted after re-render');
    },
  });

  /* ---------------------------------------------------------------- diagnostics */

  H.add('diagnostics: ready ping with module statuses; banner on warning', {
    async run(T, VAU) {
      H.buildHome();
      T.ok(await T.until(() => H.postsOf('ready').length === 1, 6000), 'ready posted once');
      const r = H.postsOf('ready')[0];
      T.eq(r.bundleVersion, VAU.version, 'bundleVersion');
      T.eq(r.modules['local-settings'], 'ok', 'module statuses included');
      T.eq(r.checks.layout, 'ok', '#layout check');
      T.eq(r.checks.fetchHook, 'ok', 'fetch hook check');
      T.ok(!document.getElementById('vau-banner'), 'no banner when healthy');
      VAU.warn('test', 'synthetic');
      await T.until(() => document.getElementById('vau-banner'));
      T.ok(document.getElementById('vau-banner'), 'banner shown on warning');
      document.querySelector('#vau-banner button').click();
      T.eq(H.postsOf('update.check').length, 1, 'banner asks native for an update check');
      T.ok(!document.getElementById('vau-banner'), 'banner dismissed');
    },
  });
})();
