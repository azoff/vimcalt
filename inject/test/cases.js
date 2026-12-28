/* Bundle self-test cases (SPEC §12.2). Each case runs in a fresh page load. Synthetic data only. */
(function () {
  'use strict';
  const API = 'https://prod.vimcal.com/app/';
  const SETTINGS = API + 'v2/settings';
  const LOGIN = 'https://calendar.vimcal.com/login';
  const DESKTOP_LOGIN = 'https://calendar.vimcal.com/desktop-login';
  const ALL_MODULES = ['bridge', 'route-guard', 'local-settings', 'layout', 'drawers', 'gestures', 'overscroll', 'single-day', 'search', 'time-zone', 'view-switcher', 'menu-extras', 'notifications', 'reminders', 'commit-on-leave', 'auth-relay', 'demo', 'diagnostics'];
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
      for (const m of ['route-guard', 'local-settings', 'layout', 'drawers', 'gestures', 'view-switcher', 'auth-relay', 'diagnostics']) T.eq(VAU.modules[m], 'ok', `${m} still ok`);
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

  /* ---------------------------------------------------------------- reminders */

  const MIN = 60000;
  const minute = (t) => t - (t % MIN);
  const calStore = (cals) => ({ state: { allCalendars: cals }, version: 0 });
  /** A throwaway per-account database shaped like Vimcal's: events keyed by user_event_id. */
  async function withEventsDb(rows, fn) {
    const name = 'test-account@example.com';
    await new Promise((resolve) => {
      const r = indexedDB.deleteDatabase(name);
      r.onsuccess = r.onerror = r.onblocked = () => resolve();
    });
    const db = await new Promise((resolve, reject) => {
      const r = indexedDB.open(name, 1);
      r.onupgradeneeded = () => r.result.createObjectStore('events', { keyPath: 'user_event_id' });
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    await new Promise((resolve) => {
      const tx = db.transaction('events', 'readwrite');
      for (const ev of rows) tx.objectStore('events').put({ user_event_id: ev.user_event_id, calendarId: 'c', event: ev });
      tx.oncomplete = () => resolve();
    });
    db.close();
    try {
      await fn();
    } finally {
      await new Promise((resolve) => {
        const r = indexedDB.deleteDatabase(name);
        r.onsuccess = r.onerror = r.onblocked = () => resolve();
      });
    }
  }

  H.add('reminders: reminder minutes from overrides, calendar defaults and all-day dates', {
    async run(T, VAU) {
      const R = VAU.api.reminders;
      const start = new Date(2031, 4, 6, 9, 30);
      const cals = { gcal: { calendar: { raw_json: { defaultReminders: [{ method: 'popup', minutes: 10 }, { method: 'email', minutes: 60 }] } } }, empty: { calendar: { raw_json: { defaultReminders: [] } } }, outlook: { calendar: { raw_json: {} } } };
      const ev = (o) => Object.assign({ eventStart: start, status: 'confirmed', user_calendar_id: 'gcal' }, o);
      T.eq(R.reminderMinutes(ev({ reminders: { useDefault: true } }), cals), [start.getTime() - 10 * MIN], 'calendar default popup only');
      T.eq(R.reminderMinutes(ev({ reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 5 }, { method: 'email', minutes: 30 }, { method: 'popup', minutes: 0 }] } }), cals), [start.getTime() - 5 * MIN, start.getTime()], 'popup overrides');
      T.eq(R.reminderMinutes(ev({ reminders: { useDefault: false } }), cals), [], 'reminders turned off');
      T.eq(R.reminderMinutes(ev({ reminders: { useDefault: true }, user_calendar_id: 'empty' }), cals), [], 'calendar without defaults');
      T.eq(R.reminderMinutes(ev({ reminders: { useDefault: true }, user_calendar_id: 'outlook' }), cals), [start.getTime() - 15 * MIN], 'Outlook calendar: 15 minutes');
      T.eq(R.reminderMinutes(ev({ reminders: { useDefault: true }, status: 'cancelled' }), cals), [], 'cancelled');
      const own = [{ method: 'popup', minutes: 20 }, { method: 'popup', minutes: 10 }];
      T.eq(R.reminderMinutes(ev({ reminders: { overrides: own } }), cals), [start.getTime() - 20 * MIN, start.getTime() - 10 * MIN], 'overrides without useDefault (a copy Vimcal just wrote)');
      T.eq(R.reminderMinutes(ev({ reminders: { useDefault: true, overrides: own }, user_calendar_id: 'empty' }), cals), [start.getTime() - 20 * MIN, start.getTime() - 10 * MIN], 'useDefault on a calendar without defaults falls back to overrides, as Vimcal does');
      T.eq(R.reminderMinutes(ev({ eventStart: start.toISOString(), reminders: { overrides: own } }), cals)[0], start.getTime() - 20 * MIN, 'start given as an ISO string');
      T.eq(R.reminderMinutes(ev({ eventStart: undefined, raw_json: { start: { dateTime: start.toISOString() }, reminders: { overrides: own } } }), cals)[1], start.getTime() - 10 * MIN, 'start and reminders only in raw_json');
      const allDay = ev({ allDay: true, event_start: { date: '2031-05-06' }, reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 600 }] } });
      T.eq(R.reminderMinutes(allDay, cals), [new Date(2031, 4, 6).getTime() - 600 * MIN], 'all-day: from local midnight');
    },
  });

  H.add('reminders: a write to the events store re-scans and re-sends the schedule', {
    boot: { bgReminders: true, notificationPermission: 'granted' },
    async run(T, VAU) {
      localStorage.setItem('all-calendars-storage', JSON.stringify(calStore({ gcal: { calendar: { raw_json: { defaultReminders: [] } } } })));
      await withEventsDb([], async () => {
        await T.sleep(3500); // let the helper's own writes settle
        const before = H.postsOf('bg.schedule').length;
        const start = new Date(minute(Date.now()) + 40 * MIN);
        const db = await new Promise((resolve) => {
          const r = indexedDB.open('test-account@example.com');
          r.onsuccess = () => resolve(r.result);
        });
        await new Promise((resolve) => {
          const tx = db.transaction('events', 'readwrite');
          tx.objectStore('events').put({ user_event_id: 'ev-new', calendarId: 'c', event: { user_event_id: 'ev-new', user_calendar_id: 'gcal', eventStart: start, status: 'confirmed', reminders: { overrides: [{ method: 'popup', minutes: 15 }] } } });
          tx.oncomplete = () => resolve();
        });
        db.close();
        await T.until(() => H.postsOf('bg.schedule').length > before, 6000);
        const last = H.postsOf('bg.schedule').pop();
        T.eq(last.reason, 'events changed', 'sent because Vimcal wrote events');
        T.ok(last.times.indexOf(start.getTime() - 15 * MIN) >= 0, 'the new reminder minute is queued');
        T.ok(/next 3 h: 1 starting, 1 with reminders/.test(last.diag), 'diagnostic counts the event');
      });
    },
  });

  H.add('reminders: schedule sent to the shell, notifications carry their event, notify.open finds it', {
    noNotification: true,
    boot: { notificationPermission: 'granted' },
    async run(T, VAU) {
      localStorage.setItem('all-calendars-storage', JSON.stringify(calStore({ gcal: { calendar: { raw_json: { defaultReminders: [{ method: 'popup', minutes: 30 }] } } } })));
      const now = Date.now();
      const soon = new Date(minute(now) + 10 * MIN);
      const later = new Date(minute(now) + 3 * 60 * MIN);
      const rows = [
        { user_event_id: 'ev-1', user_calendar_id: 'gcal', eventStart: soon, status: 'confirmed', summaryUpdatedWithVisibility: 'Example sync', reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 10 }] }, conferenceUrl: 'https://meet.example.com/abc', location: 'Example Building, Example City', attendees: ['a@example.com', 'b@example.com'] },
        { user_event_id: 'ev-2', user_calendar_id: 'gcal', eventStart: later, status: 'confirmed', summaryUpdatedWithVisibility: 'Example review', reminders: { useDefault: true } },
        { user_event_id: 'ev-3', user_calendar_id: 'gcal', eventStart: new Date(now - 5 * 60 * MIN), status: 'confirmed', summaryUpdatedWithVisibility: 'Past', reminders: { useDefault: true } },
      ];
      await withEventsDb(rows, async () => {
        const times = await VAU.api.reminders.sendSchedule();
        T.eq(times, [minute(now), minute(later.getTime()) - 30 * MIN], 'one minute per future reminder, sorted');
        T.eq(H.postsOf('bg.schedule').pop().times, times, 'posted as bg.schedule');
        new Notification('Example sync', { body: '10 minutes' });
        await T.until(() => H.postsOf('notify.show').length === 1);
        const ev = H.postsOf('notify.show').pop().event;
        T.eq([ev.key, ev.cal, ev.start, ev.conf, ev.loc, ev.guests], ['ev-1', 'gcal', soon.getTime(), 'https://meet.example.com/abc', 'Example Building, Example City', true], 'notify.show carries the event');
        new Notification('Something else', { body: '' });
        await T.until(() => H.postsOf('notify.show').length === 2);
        T.eq(H.postsOf('notify.show').pop().event.key, 'ev-1', 'the only reminder this minute when the title differs');
        T.eq(await VAU.api.reminders.openEvent('missing', 'gcal'), 'not-found', 'unknown events are not opened');
      });
    },
  });

  H.add('reminders: the start comes from the true timestamp, not Vimcal\'s zone-shifted eventStart', {
    async run(T, VAU) {
      const R = VAU.api.reminders;
      const trueStart = Date.UTC(2031, 0, 15, 21, 24); // 13:24 Pacific
      const shifted = new Date(trueStart - 2 * 60 * MIN); // the same wall clock re-read two zones east
      T.eq(R.startOf({ eventStart: shifted, defaultStartTime: '2031-01-15T13:24:00-08:00' }), trueStart, 'defaultStartTime with offset wins');
      T.eq(R.startOf({ eventStart: shifted, start_time_utc: '2031-01-15T21:24:00Z' }), trueStart, 'then start_time_utc');
      T.eq(R.startOf({ eventStart: shifted, defaultStartTime: '2031-01-15T13:24:00' }), shifted.getTime(), 'a bare local string is not trusted');
      T.eq(R.startOf({ eventStart: shifted }), shifted.getTime(), 'eventStart alone is still used');
    },
  });

  H.add('reminders: a notification for an event the scan has not seen still gets its event and meeting link', {
    noNotification: true,
    boot: { notificationPermission: 'granted' },
    async run(T, VAU) {
      localStorage.setItem('all-calendars-storage', JSON.stringify(calStore({ gcal: { calendar: { raw_json: { defaultReminders: [] } } } })));
      const start = new Date(minute(Date.now()) + 10 * MIN);
      const rows = [
        { user_event_id: 'ev-zoom', user_calendar_id: 'gcal', eventStart: start, status: 'confirmed', summary: 'Example standup',
          description: 'Join Zoom Meeting: https://example.zoom.us/j/123456789?pwd=abc. Meeting ID: 123', attendees: ['a@example.com', 'b@example.com'] },
      ];
      await withEventsDb(rows, async () => {
        new Notification('Example standup', { body: 'in 10 minutes' });
        await T.until(() => H.postsOf('notify.show').length === 1);
        const ev = H.postsOf('notify.show')[0].event;
        T.ok(ev, 'event found by a direct lookup');
        T.eq([ev.key, ev.cal, ev.start, ev.conf, ev.guests], ['ev-zoom', 'gcal', start.getTime(), 'https://example.zoom.us/j/123456789?pwd=abc', true], 'key, start, Zoom link from the description');
        new Notification('No such event', { body: '' });
        await T.until(() => H.postsOf('notify.show').length === 2);
        T.eq(H.postsOf('notify.show')[1].event, null, 'unknown title: shown without an event');
      });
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
      await T.until(() => H.postsOf('notify.show').length === 1);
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
        if (e.key === 'Escape' && e.keyCode === 27) escapes++;
      });
      H.nativeSend({ t: 'back', id: 5 });
      H.nativeSend({ t: 'back', id: 6 });
      const results = H.postsOf('back.result');
      T.eq(results.map((r) => [r.re, r.handled]), [[5, true], [6, false]], 'handled then unhandled');
      T.eq(escapes, 1, 'Escape dispatched once');
    },
  });

  H.add('local-settings: the time-zone write stays on the phone', {
    async run(T, VAU) {
      const res = await patch({ local_time_zone: 'Etc/UTC' });
      T.eq(H.net.length, 0, 'PATCH with only local_time_zone never hits the network');
      T.eq(res.status, 200, 'synthetic 200');
      await patch({ local_time_zone: 'Etc/UTC', dark_mode: true });
      T.eq(JSON.parse(H.net[0].body).settings, { dark_mode: true }, 'stripped from a mixed PATCH');
      T.ok(VAU.api['local-settings'].keys.indexOf('local_time_zone') !== -1, 'listed as phone-local');
    },
  });

  /* ---------------------------------------------------------------- gestures (pure) */

  H.add('gestures: left-edge band matches the native exclusion strip', {
    async run(T, VAU) {
      const G = VAU.gesture;
      T.eq([G.DEFAULTS.edgeWidth, G.DEFAULTS.edgeBandHalf], [24, 100], 'band constants (SPEC §3.1)');
      const vh = 915;
      T.ok(G.inEdgeBand(0, 457, vh), 'x=0 at centre');
      T.ok(G.inEdgeBand(23, 358, vh), 'x=23, just inside the top of the band');
      T.ok(G.inEdgeBand(23, 557, vh), 'just inside the bottom of the band');
      T.ok(!G.inEdgeBand(24, 457, vh), 'x=24 is outside');
      T.ok(!G.inEdgeBand(5, 357, vh), 'above the band');
      T.ok(!G.inEdgeBand(5, 558, vh), 'below the band');
      T.ok(!G.inEdgeBand(5, 40, vh), 'top of the screen stays the system back gesture');
      T.ok(G.inEdgeBand(5, 60, 150), 'a short viewport is covered entirely');
      const vw = 412;
      T.ok(G.inRightEdgeBand(411, 457, vw, vh), 'right: last pixel at centre');
      T.ok(G.inRightEdgeBand(388, 358, vw, vh), 'right: x = width - 24, top of the band');
      T.ok(G.inRightEdgeBand(400, 557, vw, vh), 'right: bottom of the band');
      T.ok(!G.inRightEdgeBand(387, 457, vw, vh), 'right: x = width - 25 is outside');
      T.ok(!G.inRightEdgeBand(412, 457, vw, vh), 'right: x = width is off screen');
      T.ok(!G.inRightEdgeBand(405, 357, vw, vh), 'right: above the band');
      T.ok(!G.inRightEdgeBand(405, 558, vw, vh), 'right: below the band');
      T.eq([G.edgeOf(5, 457, vw, vh), G.edgeOf(405, 457, vw, vh), G.edgeOf(200, 457, vw, vh), G.edgeOf(405, 40, vw, vh)], ['left', 'right', null, null], 'edgeOf');
    },
  });

  H.add('gestures: direction lock and thresholds', {
    async run(T, VAU) {
      const G = VAU.gesture;
      T.eq(G.lock(4, 3, 50), null, 'inside the slop: undecided');
      T.eq(G.lock(0, 0, 400), 'hold', 'resting finger = long-press, left to Vimcal');
      T.eq(G.lock(40, 2, 300), 'hold', 'moving only after a rest is a long-press drag');
      T.eq(G.lock(14, 3, 40), 'h', 'mostly sideways: horizontal');
      T.eq(G.lock(-30, 10, 60), 'h', 'leftwards too');
      T.eq(G.lock(3, 14, 40), 'v', 'mostly up/down: vertical (scroll)');
      T.eq(G.lock(12, 11, 40), 'v', 'diagonal goes to scrolling');
      T.eq(G.swipe(-80, 6, 200), 'left', 'long enough');
      T.eq(G.swipe(90, -10, 600), 'right', 'slow but long');
      T.eq(G.swipe(-40, 2, 60), 'left', 'short flick is fast enough');
      T.eq(G.swipe(-40, 2, 300), null, 'short and slow: nothing');
      T.eq(G.swipe(20, 0, 20), null, 'too short even when fast');
      T.eq(G.swipe(70, 60, 150), null, 'ended diagonally: nothing');
      T.eq(G.swipe(-8, 0, 300), null, 'came back to the start: nothing');
    },
  });

  H.add('gestures: tracker locks once per touch', {
    async run(T, VAU) {
      const tr = VAU.gesture.tracker();
      tr.start(200, 300, 0);
      T.eq(tr.move(203, 301, 16), null, 'undecided');
      T.eq(tr.move(202, 330, 48), 'v', 'locks vertical');
      T.eq(tr.move(120, 332, 96), 'v', 'stays vertical when the finger then goes sideways');
      T.eq(tr.end(100, 332, 120).dir, null, 'no swipe from a scroll');
      tr.start(300, 300, 0);
      tr.move(280, 302, 30);
      T.eq(tr.end(200, 320, 140), { dir: 'left', dx: -100 }, 'horizontal lock survives later drift');
      tr.start(300, 300, 0);
      T.eq(tr.move(300, 300, 400), 'hold', 'long-press');
      T.eq(tr.end(150, 300, 900).dir, null, 'drag after a long-press is not a swipe');
      T.eq(tr.end(0, 0, 0).dir, null, 'end without start');
    },
  });

  H.add('gestures: what a swipe does', {
    async run(T, VAU) {
      const A = VAU.gesture.action;
      const s = (o) => Object.assign({ dir: 'right', edge: null, open: null, onGrid: false }, o);
      T.eq(A(s({ dir: 'left', onGrid: true })), 'next', 'grid, left: next period');
      T.eq(A(s({ onGrid: true })), 'prev', 'grid, right: previous period');
      T.eq(A(s({ dir: 'left' })), null, 'off the grid: nothing');
      T.eq(A(s({ edge: 'left', onGrid: true })), 'menu', 'left edge: the side menu in one swipe');
      T.eq(A(s({ dir: 'left', edge: 'right', onGrid: true })), 'calendars', 'right edge: the calendar list');
      T.eq(A(s({ dir: 'left', edge: 'left', onGrid: true })), 'next', 'left edge, swiping outwards: ordinary grid swipe');
      T.eq(A(s({ edge: 'right', onGrid: true })), 'prev', 'right edge, swiping outwards: ordinary grid swipe');
      T.eq(A(s({ open: 'calendars', onGrid: true })), 'close', 'right closes the calendar list');
      T.eq(A(s({ dir: 'left', open: 'calendars', edge: 'right' })), null, 'nothing further than the calendar list');
      T.eq(A(s({ dir: 'left', open: 'menu' })), 'close', 'left closes the side menu');
      T.eq(A(s({ edge: 'left', open: 'menu' })), null, 'nothing further than the side menu');
      T.eq(A(s({ edge: 'left', open: 'other' })), 'back', 'left edge with a panel open: Back');
      T.eq(A(s({ dir: 'left', edge: 'right', open: 'other' })), null, 'right edge under a panel: nothing');
      T.eq(A(s({ dir: 'left', onGrid: true, open: 'other' })), null, 'no navigation under a panel');
      T.eq(A(s({ dir: null })), null, 'no swipe');
      T.eq(A(s({ dir: 'left', onMonth: true, open: 'calendars' })), 'monthNext', 'mini calendar, left: next month');
      T.eq(A(s({ onMonth: true, open: 'calendars' })), 'monthPrev', 'mini calendar, right: previous month, not close');
      T.eq(A(s({ onMonth: true, open: 'other' })), 'monthPrev', 'date picker in a form: previous month');
      T.eq(A(s({ dir: 'left', onMonth: true, edge: 'right' })), 'calendars', 'edge swipes still win');
    },
  });

  H.add('overscroll: rubber-band math', {
    async run(T, VAU) {
      const R = VAU.rubber;
      T.eq(R.offset(0, 600), 0, 'no pull, no offset');
      T.ok(R.offset(10, 600) > 0 && R.offset(10, 600) < 10, 'follows the finger with resistance');
      T.ok(Math.abs(R.offset(1, 600) - R.DEFAULTS.resistance) < 0.01, 'initial slope = resistance');
      T.eq(R.offset(-80, 600), -R.offset(80, 600), 'symmetric for the bottom end');
      let prev = 0;
      let mono = true;
      for (let x = 10; x <= 3000; x += 10) {
        const y = R.offset(x, 600);
        if (!(y > prev)) mono = false;
        prev = y;
      }
      T.ok(mono, 'monotonic');
      T.ok(R.offset(1e6, 600) <= R.DEFAULTS.maxPx, 'bounded by maxPx');
      T.ok(R.offset(1e6, 200) <= 200 * R.DEFAULTS.maxFrac, 'bounded by a share of a small scroller');
      T.eq(R.offset(NaN, 600), 0, 'junk in, 0 out');
      T.eq(R.ends(0, 1000, 400), { top: true, bottom: false }, 'at the top');
      T.eq(R.ends(600, 1000, 400), { top: false, bottom: true }, 'at the bottom');
      T.eq(R.ends(599.5, 1000, 400), { top: false, bottom: true }, 'fractional scroll offsets count as the bottom');
      T.eq(R.ends(300, 1000, 400), { top: false, bottom: false }, 'in the middle');
      const top = { top: true, bottom: false };
      const mid = { top: false, bottom: false };
      const bottom = { top: false, bottom: true };
      T.eq(R.advance(0, 12, top), 12, 'pulling down at the top starts a pull');
      T.eq(R.advance(0, -12, top), 0, 'pushing up at the top is normal scrolling');
      T.eq(R.advance(0, 12, mid), 0, 'no pull in the middle');
      T.eq(R.advance(0, -9, bottom), -9, 'pushing up at the bottom starts a pull');
      T.eq(R.advance(30, -10, mid), 20, 'moving back shrinks the pull');
      T.eq(R.advance(30, -50, mid), 0, 'and never flips its sign');
      T.eq(R.advance(-30, 50, bottom), 0, 'same at the bottom');
    },
  });

  H.add('overscroll: a pull past the end moves the scroller, release springs back, nothing is cancelled', {
    async run(T, VAU) {
      H.buildHome();
      const sc = document.querySelector('.rbc-time-content');
      sc.style.overflowY = 'auto';
      const tall = document.createElement('div');
      tall.style.height = '2000px';
      sc.appendChild(tall);
      const pt = (x, y) => ({ identifier: 1, target: tall, clientX: x, clientY: y });
      const fire = (type, x, y, t, ended) => {
        const ev = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(ev, 'touches', { value: ended ? [] : [pt(x, y)] });
        Object.defineProperty(ev, 'changedTouches', { value: [pt(x, y)] });
        Object.defineProperty(ev, 'timeStamp', { value: t });
        tall.dispatchEvent(ev);
        return ev.defaultPrevented;
      };
      let cancelled = fire('touchstart', 200, 300, 0);
      for (let i = 1; i <= 6; i++) cancelled = fire('touchmove', 200, 300 + i * 20, i * 16) || cancelled;
      await T.sleep(80);
      const moved = parseFloat((sc.style.translate || '0 0').split(' ')[1]);
      T.ok(moved > 0 && moved < 120, 'pulled down at the top: the scroller follows with resistance');
      T.eq(sc.style.overscrollBehaviorY, 'none', 'the browser effect is switched off for that scroller');
      cancelled = fire('touchend', 200, 420, 120, true) || cancelled;
      T.eq(sc.style.translate, '', 'released: back to rest');
      T.ok(sc.classList.contains('vau-os-settle'), 'with the spring transition');
      T.ok(!cancelled, 'no touch event is cancelled');
      fire('touchstart', 200, 300, 1000);
      for (let i = 1; i <= 6; i++) fire('touchmove', 200 + i * 20, 300, 1000 + i * 16);
      await T.sleep(80);
      T.eq(sc.style.translate, '', 'a sideways swipe never moves it');
      fire('touchend', 320, 300, 1200, true);
      fire('touchstart', 200, 300, 2000);
      for (let i = 1; i <= 6; i++) fire('touchmove', 200, 300 - i * 20, 2000 + i * 16);
      await T.sleep(80);
      T.eq(sc.style.translate, '', 'scrolling into the content is left to the browser');
      fire('touchend', 200, 180, 2200, true);
    },
  });

  H.add('overscroll: a scroller that paints a background (a panel) keeps its frame; its contents move, sticky children stay', {
    async run(T, VAU) {
      H.buildHome();
      const sc = document.querySelector('.rbc-time-content');
      sc.style.overflowY = 'auto';
      sc.style.backgroundColor = 'rgb(39, 40, 51)';
      const tall = document.createElement('div');
      tall.style.height = '2000px';
      const foot = document.createElement('div');
      foot.style.cssText = 'position: sticky; bottom: 0; height: 40px';
      sc.append(tall, foot);
      const pt = (x, y) => ({ identifier: 1, target: tall, clientX: x, clientY: y });
      const fire = (type, x, y, t, ended) => {
        const ev = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(ev, 'touches', { value: ended ? [] : [pt(x, y)] });
        Object.defineProperty(ev, 'changedTouches', { value: [pt(x, y)] });
        Object.defineProperty(ev, 'timeStamp', { value: t });
        tall.dispatchEvent(ev);
      };
      fire('touchstart', 200, 300, 0);
      for (let i = 1; i <= 6; i++) fire('touchmove', 200, 300 + i * 20, i * 16);
      await T.sleep(80);
      T.eq(sc.style.translate, '', 'the panel itself stays put');
      const moved = parseFloat((tall.style.translate || '0 0').split(' ')[1]);
      T.ok(moved > 0 && moved < 120, 'its content follows the pull');
      T.eq(foot.style.translate, '', 'a sticky child stays pinned');
      fire('touchend', 200, 420, 120, true);
      T.eq(tall.style.translate, '', 'released: content back to rest');
      T.ok(tall.classList.contains('vau-os-settle'), 'with the spring transition');
    },
  });

  H.add('demo: text replacement is deterministic and hides what it does not know', {
    async run(T, VAU) {
      const D = VAU.demoText;
      T.eq(D.replace('title', 'Example Event'), D.replace('title', '  example event '.trim()), 'same title, same placeholder (case-insensitive)');
      T.ok(D.TITLES.includes(D.replace('title', 'Example Event')), 'titles come from the fixed list');
      T.ok(D.CALENDARS.includes(D.replace('calendar', 'Some Calendar')), 'calendar names too');
      T.eq(D.replace('calendar', 'user@example.org'), 'you@example.com', 'an account heading becomes the example address');
      T.eq([D.replace('self', 'Some Body'), D.replace('self', 'user@example.org')], ['You', 'you@example.com'], 'own name / address');
      T.eq(D.replace('title', '10:30 – 11:00 AM'), '10:30 – 11:00 AM', 'times are left alone');
      T.ok(D.isTimeish('Tue, Mar 3 · 9:00 – 9:30am PST') && D.isTimeish('') && !D.isTimeish('Lunch with somebody'), 'date/time detection');
      T.eq(D.scrub('mail user@example.org or see https://meet.example.org/abc-def'), 'mail you@example.com or see https://example.com', 'addresses and links');
      T.eq(D.filler('  Somebody Unknown ').length, 19, 'filler keeps the length');
      T.ok(/^  [a-z ]+\S $/.test(D.filler('  Somebody Unknown ')) && !/Somebody|Unknown/.test(D.filler('  Somebody Unknown ')), 'filler keeps outer white space, not the text');
      T.ok(D.isSafe('you@example.com, 9:00 – 9:30am') && D.isSafe('https://example.com') && !D.isSafe('Somebody <you@example.com>'), 'only the fixed examples and times are safe to show');
      T.eq(VAU.api.demo.on, false, 'off by default');
    },
  });

  H.add('demo: on-screen text is anonymised as it renders', {
    config: { demo: true },
    async run(T, VAU) {
      H.buildHome();
      const grid = document.querySelector('.rbc-time-content');
      grid.innerHTML = '<div class="rbc-event" title="Example Event"><div class="rbc-event-content">Example Event</div><div class="rbc-event-label">9:00 – 9:30</div></div>';
      const list = document.createElement('div');
      list.className = 'calendar-list-container';
      list.innerHTML = '<div class="truncate">Some Calendar</div>';
      document.querySelector('.render-agenda-content').append(list);
      const pop = document.createElement('div');
      pop.id = 'POP_UP_CONTAINER_ID';
      pop.innerHTML = '<p class="who">Somebody Unknown</p><p class="mail">user@example.org</p><p class="when">9:00 – 9:30am</p><p class="mixed">Somebody Else (user@example.org)</p>';
      document.body.appendChild(pop);
      // Scheduling assistant (inside the full-page form, a dialog outside the panels).
      const page = document.createElement('div');
      page.id = 'event-form-full-page';
      page.innerHTML =
        '<div class="flex justify-between"><div class="tab">Scheduling Assistant</div></div>' +
        '<div class="scheduling-assistant-wrapper w-full"><div><div class="cell-height truncate label">Mutual availability</div>' +
        '<div class="cell-height"><div><div class="truncate name">Somebody Unknown</div><div class="status">Available</div></div><div class="slot">Thursday 09:00</div></div>' +
        '<div class="cell-height"><div><div class="truncate name2">user@example.org</div></div></div></div></div>' +
        '<div class="other">Somebody Else</div>';
      document.body.appendChild(page);
      await T.sleep(30);
      T.ok(document.documentElement.classList.contains('vau-demo'), 'html.vau-demo');
      T.ok(VAU.demoText.PEOPLE.includes(page.querySelector('.name').textContent) && VAU.demoText.PEOPLE.includes(page.querySelector('.name2').textContent), 'scheduling assistant: people replaced by placeholder names');
      T.eq([page.querySelector('.tab').textContent, page.querySelector('.slot').textContent], ['Scheduling Assistant', 'Thursday 09:00'], 'its tabs and times are kept');
      T.ok(page.querySelector('.other').classList.contains('vau-demo-blur') && page.querySelector('.label').classList.contains('vau-demo-blur'), 'other text in the full-page form is blurred');
      const title = grid.querySelector('.rbc-event-content').textContent;
      T.ok(title !== 'Example Event' && VAU.demoText.TITLES.includes(title), 'event title replaced');
      T.eq(grid.querySelector('.rbc-event-label').textContent, '9:00 – 9:30', 'its time is kept');
      T.ok(!grid.querySelector('[title]'), 'tooltip removed');
      T.ok(VAU.demoText.CALENDARS.includes(list.textContent), 'calendar name replaced');
      T.ok(pop.querySelector('.who').classList.contains('vau-demo-blur'), 'unknown text in an event pop-up is blurred');
      T.ok(pop.querySelector('.mixed').classList.contains('vau-demo-blur'), 'a name next to an address is blurred too');
      T.eq(pop.querySelector('.mail').textContent, 'you@example.com', 'address replaced');
      T.ok(!pop.querySelector('.when').classList.contains('vau-demo-blur'), 'times stay readable');
      grid.querySelector('.rbc-event-content').firstChild.nodeValue = 'Another Example';
      await T.sleep(30);
      T.ok(VAU.demoText.TITLES.includes(grid.querySelector('.rbc-event-content').textContent), 'later text changes are caught');
      T.ok(!/Example Event|Another Example|Some Calendar|Somebody|user@example\.org/.test(document.body.textContent), 'no original text left');
    },
  });

  H.add('menu-extras: Settings and Vimcalt settings in the side menu', {
    boot: { shellVersion: '1.2.3' },
    async run(T, VAU) {
      H.buildHome();
      const menu = document.querySelector('#side-menu-bar-container');
      menu.innerHTML = '<div class="menu-bar"><div class="menu-bar-wrapper"><div class="side-menu-tool-bar-section-wrapper"></div></div></div>';
      await T.until(() => document.getElementById('vau-menu-extras'));
      const M = VAU.api['menu-extras'];
      T.eq(document.querySelector('.menu-bar-wrapper').lastElementChild.id, 'vau-menu-extras', 'last section of the menu');
      T.ok(!document.querySelector('#vau-menu-version'), 'no version line in the app: it lives in Vimcalt settings → About');
      T.eq(document.querySelector('#vau-menu-app-settings').textContent, 'Vimcalt settings', 'app settings entry');
      T.eq([M.versionLabel('', 4), M.versionLabel(undefined, 4), M.versionLabel('v2.0', 5)], ['Vimcalt v4', 'Vimcalt v4', 'Vimcalt v2.0/5'], 'label without a shell version (userscript)');
      let keys = 0;
      document.addEventListener('keydown', (e) => {
        if (e.key === ',' && e.ctrlKey && e.which === 188) {
          keys++;
          const m = document.createElement('div');
          m.id = 'settings_modal-id';
          document.body.appendChild(m);
        }
      });
      document.querySelector('#vau-menu-settings').click();
      await T.until(() => keys > 0);
      T.eq(keys, 1, 'Settings sends Vimcal\'s Ctrl+, hotkey');
      T.eq(await M.openSettings(), 'open', 'and reports an open settings modal');
    },
  });

  H.add('layout: moving the focus to another field (keyboard Next) closes the open date and time pickers', {
    async run(T) {
      H.buildHome();
      const box = document.createElement('div');
      box.innerHTML = '<input id="t-a"><input id="t-b"><div class="event-form-select-date-modal"><input id="t-in"><button class="monthly-modal-close">x</button></div><div class="react-datepicker-popper">list</div>';
      document.body.appendChild(box);
      let closed = 0;
      let outside = 0;
      box.querySelector('.monthly-modal-close').addEventListener('click', () => closed++);
      const onDown = (e) => { if (e.target === document.body) outside++; };
      document.addEventListener('mousedown', onDown);
      // The selftest tab has no window focus, so .focus() fires nothing: send what focus would.
      const focusIn = (id) => document.getElementById(id).dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      focusIn('t-in');
      T.eq([closed, outside], [0, 0], 'focus inside a picker leaves it open');
      focusIn('t-b');
      document.removeEventListener('mousedown', onDown);
      T.eq([closed, outside], [1, 1], 'date picker closed by its X, time list by an outside mousedown');
      box.remove();
    },
  });

  H.add('commit-on-leave: pending Vimcal changes are committed when the app goes to the background', {
    async run(T, VAU) {
      H.buildHome();
      const C = VAU.api['commit-on-leave'];
      let commits = 0;
      const host = { _pendingMutationContext: { tok1: {} }, commitShownPendingMutation() { commits++; this._pendingMutationContext = {}; } };
      T.eq(C.commitPending('test', host), 1, 'one pending change found');
      T.eq(commits, 1, 'committed through Vimcal\'s own method');
      T.eq(C.commitPending('test', host), 0, 'nothing pending: no call');
      T.eq(commits, 1, 'still one');
    },
  });

  H.add('time-zone: the zone sits in the empty gutter corner and a tap sends Vimcal\'s Z shortcut', {
    async run(T, VAU) {
      H.buildHome();
      const view = document.querySelector('.rbc-time-view') || document.querySelector('#layout');
      const gutter = document.createElement('div');
      gutter.className = 'rbc-label rbc-time-header-gutter';
      gutter.innerHTML = '<div class="time-gutter-header"></div>';
      view.prepend(gutter);
      await T.until(() => document.getElementById('vau-time-zone'));
      const Z = VAU.api['time-zone'];
      T.eq(Z.abbreviation('America/Los_Angeles', new Date(Date.UTC(2031, 0, 15))), 'PST', 'abbreviation in winter');
      T.eq(Z.abbreviation('America/Los_Angeles', new Date(Date.UTC(2031, 6, 15))), 'PDT', 'and in summer');
      const btn = document.getElementById('vau-time-zone');
      T.eq(btn.parentNode, gutter.firstChild, 'inside the gutter header');
      T.ok(btn.textContent.length > 0, 'shows a zone');
      const keys = [];
      const onKey = (e) => keys.push(e.type + ':' + e.which);
      document.addEventListener('keydown', onKey);
      btn.click();
      document.removeEventListener('keydown', onKey);
      T.eq(keys, ['keydown:90'], 'Z shortcut sent');
      gutter.remove();
    },
  });

  H.add('menu-extras: shell 1.7+ has the test notification in its own settings, not the side menu', {
    boot: { shellVersion: '1.7' },
    async run(T, VAU) {
      H.buildHome();
      const menu = document.querySelector('#side-menu-bar-container');
      menu.innerHTML = '<div class="menu-bar"><div class="menu-bar-wrapper"><div class="side-menu-tool-bar-section-wrapper"></div></div></div>';
      await T.until(() => document.getElementById('vau-menu-app-settings'));
      T.ok(!document.getElementById('vau-menu-test-notification'), 'no test notification row');
      const M = VAU.api['menu-extras'];
      T.eq([M.shellAtLeast('1.6', 1, 7), M.shellAtLeast('1.7', 1, 7), M.shellAtLeast('1.10', 1, 7), M.shellAtLeast('v2.0', 1, 7), M.shellAtLeast('dev', 1, 7), M.shellAtLeast('', 1, 7)], [false, true, true, true, true, false], 'version compare');
    },
  });

  H.add('menu-extras: test notification goes through the shim, asks first, says what happened', {
    boot: { shellVersion: '1.2.3' },
    noNotification: true,
    onNative(msg) {
      if (msg.t === 'notify.requestPermission') setTimeout(() => H.nativeSend({ t: 'notify.permission', re: msg.id, state: 'granted' }), 10);
    },
    async run(T, VAU) {
      H.buildHome();
      const menu = document.querySelector('#side-menu-bar-container');
      menu.innerHTML = '<div class="menu-bar"><div class="menu-bar-wrapper"><div class="side-menu-tool-bar-section-wrapper"></div></div></div>';
      await T.until(() => document.getElementById('vau-menu-test-notification'));
      const row = document.getElementById('vau-menu-test-notification');
      T.eq(row.textContent, 'Send a test notification', 'row in the side menu');
      row.click();
      await T.until(() => H.postsOf('notify.show').length > 0);
      T.eq(H.postsOf('notify.requestPermission').length, 1, 'asked for permission first');
      const shown = H.postsOf('notify.show')[0];
      T.eq([shown.title, shown.tag], ['Vimcalt test notification', 'vau-test'], 'posted notify.show');
      T.eq(row.textContent, 'Sent: check your notifications', 'row says it was sent');
    },
  });

  H.add('gestures: grid swipes drive the toolbar arrows, scrolls and long-presses do not', {
    async run(T, VAU) {
      H.buildHome();
      const grid = document.querySelector('.rbc-time-content');
      const cy = Math.round(innerHeight / 2);
      const off = cy + 150; // outside the edge bands
      T.ok(!H.swipe(grid, 300, off, 120, off + 6, 120), 'no event is cancelled (scrolling stays native)');
      T.eq(H.nav, ['next'], 'swipe left: next');
      H.swipe(grid, 120, off, 300, off - 5, 120);
      T.eq(H.nav, ['next', 'prev'], 'swipe right: previous');
      H.swipe(grid, 300, off, 305, off + 200, 150);
      H.swipe(grid, 300, off, 120, off, 150, 400);
      H.swipe(grid, 300, off, 285, off, 200);
      H.swipe(document.querySelector('.weekly-tool-bar'), 300, 20, 120, 20, 120);
      T.eq(H.nav.length, 2, 'vertical, long-press drag, tiny move and toolbar swipe do nothing');
      H.swipe(grid, 5, off, 200, off, 120);
      T.eq(H.nav.length, 3, 'left edge outside the band is an ordinary grid swipe');
      T.eq(VAU.api.drawers.state(), null, 'and opens nothing');
      const field = document.createElement('input');
      grid.appendChild(field);
      H.swipe(field, 300, off, 120, off, 120);
      T.eq(H.nav.length, 3, 'touches starting in a text field are left alone');
      T.eq(getComputedStyle(document.querySelector('.rbc-time-view')).touchAction, 'pan-y', 'L12 touch-action');
    },
  });

  H.add('gestures + drawers: left edge opens the side menu, right edge the calendar list; Back and swipes close', {
    async run(T, VAU) {
      H.buildHome();
      const D = VAU.api.drawers;
      const grid = document.querySelector('.rbc-time-content');
      const panel = document.querySelector('.side-panel-container');
      const cy = Math.round(innerHeight / 2);
      const w = innerWidth;
      H.swipe(grid, 5, cy, 150, cy + 4, 120);
      T.eq(D.state(), 'menu', 'one swipe from the left edge: side menu');
      T.eq(getComputedStyle(panel).display, 'none', 'calendar list stays hidden');
      H.swipe(grid, 100, cy, 250, cy, 120);
      T.eq(D.state(), 'menu', 'swiping right does not close the side menu');
      H.swipe(grid, 250, cy, 100, cy, 120);
      T.eq(D.state(), null, 'swipe left closes the side menu');
      H.swipe(grid, w - 5, cy, w - 150, cy + 4, 120);
      T.eq(D.state(), 'calendars', 'swipe from the right edge: calendar list');
      T.eq(getComputedStyle(panel).display, 'block', 'L11 panel shown');
      T.eq(getComputedStyle(panel).position, 'fixed', 'as an overlay');
      T.ok(Math.abs(panel.getBoundingClientRect().right - w) <= 1 || getComputedStyle(panel).right === '0px', 'on the right');
      T.ok(panel.getBoundingClientRect().width <= w, 'fits the screen');
      T.eq(getComputedStyle(panel.querySelector('.render-agenda-content')).overflowY, 'auto', 'its list scrolls');
      H.swipe(grid, 250, cy, 100, cy, 120);
      T.eq(D.state(), 'calendars', 'swiping left does not close the calendar list');
      H.swipe(grid, 100, cy, 250, cy, 120);
      T.eq(D.state(), null, 'swipe right closes the calendar list');
      H.swipe(grid, w - 5, cy, w - 150, cy, 120);
      H.nativeSend({ t: 'back', id: 1 });
      T.eq(D.state(), null, 'Back closes the calendar list');
      H.swipe(grid, 5, cy, 150, cy, 120);
      H.nativeSend({ t: 'back', id: 2 });
      H.nativeSend({ t: 'back', id: 3 });
      T.eq(H.postsOf('back.result').map((r) => r.handled), [true, true, false], 'Back closes the side menu, then is unhandled');
      T.eq(H.nav, [], 'no navigation at any point');
    },
  });

  H.add('gestures: swipes on a month calendar page its months and keep the drawer open', {
    async run(T, VAU) {
      H.buildHome();
      const D = VAU.api.drawers;
      const panel = document.querySelector('.side-panel-container');
      const cal = document.createElement('div');
      cal.className = 'react-calendar monthly-calendar';
      const nav = document.createElement('div');
      nav.className = 'react-calendar__navigation';
      const months = [];
      for (const k of ['prev2', 'prev', 'label', 'next', 'next2']) {
        const b = document.createElement('button');
        b.className = k === 'label' ? 'react-calendar__navigation__label' : 'react-calendar__navigation__arrow react-calendar__navigation__' + k + '-button';
        b.addEventListener('click', () => months.push(k));
        nav.appendChild(b);
      }
      const tile = document.createElement('button');
      tile.className = 'react-calendar__tile';
      cal.append(nav, tile);
      panel.prepend(cal);
      D.openCalendars();
      const r = tile.getBoundingClientRect();
      const y = Math.round(r.top + r.height / 2);
      H.swipe(tile, 300, y, 150, y + 4, 120);
      T.eq(months, ['next'], 'swipe left: next month');
      H.swipe(tile, 150, y, 300, y - 3, 120);
      T.eq(months, ['next', 'prev'], 'swipe right: previous month');
      T.eq(D.state(), 'calendars', 'the drawer stays open');
      H.swipe(tile, 300, y, 305, y + 150, 150);
      T.eq(months.length, 2, 'vertical scrolls do nothing');
      T.eq(H.nav, [], 'the main calendar does not move');
    },
  });

  H.add('drawers: toolbar button, taps behind the drawer only close it', {
    async run(T, VAU) {
      H.buildHome();
      const D = VAU.api.drawers;
      await T.until(() => document.getElementById('vau-cal-button'));
      const button = document.getElementById('vau-cal-button');
      T.ok(button && button.parentNode.matches('.weekly-calendar-toolbar-navigation'), 'button in the toolbar');
      T.eq(button.nextElementSibling && button.nextElementSibling.id, 'view-accounts-button', 'next to the avatar, on the drawer\'s side');
      T.eq(button.getAttribute('aria-label'), 'Calendars', 'labelled');
      button.click();
      T.eq([D.state(), button.getAttribute('aria-expanded')], ['calendars', 'true'], 'button opens the calendar list');
      const grid = document.querySelector('.rbc-time-content');
      let seen = 0;
      for (const type of ['mousedown', 'click']) grid.addEventListener(type, () => seen++);
      for (const type of ['mousedown', 'mouseup', 'click']) grid.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
      T.eq(seen, 0, 'the calendar behind never sees the tap');
      T.eq(D.state(), null, 'and the drawer closes');
      grid.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      T.eq(seen, 1, 'taps work again once it is closed');
      D.openMenu();
      T.eq(D.state(), 'menu', 'openMenu clicks the hamburger');
      D.openCalendars();
      T.eq(D.state(), 'calendars', 'opening the calendar list closes the side menu');
      document.querySelector('.side-panel-container').remove();
      D.closeCalendars();
      T.eq(D.openCalendars(), false, 'without the panel there is nothing to open');
    },
  });

  H.add('layout: the side menu scrolls on touch (no hover needed)', {
    async run(T) {
      H.buildHome({ sideMenuOpen: true });
      const bar = document.createElement('div');
      bar.className = 'menu-bar';
      bar.style.cssText = 'width:200px;height:100px;overflow-y:hidden';
      bar.innerHTML = '<div style="height:400px"></div>';
      document.getElementById('side-menu-bar-container').appendChild(bar);
      T.eq(getComputedStyle(bar).overflowY, 'auto', 'L10 overflow-y: auto');
      bar.scrollTop = 120;
      T.eq(bar.scrollTop, 120, 'content below the fold is reachable');
    },
  });

  H.add('layout: under a banner the side menu ends with its container', {
    async run(T) {
      H.buildHome({ sideMenuOpen: true });
      const root = document.documentElement;
      const before = root.style.getPropertyValue('--vau-inset-top');
      const wrap = document.createElement('div');
      wrap.className = 'calendar-home-view-wrapper';
      wrap.innerHTML = '<div class="top-bar">banner</div><div style="position:relative;height:300px"><div class="menu-bar"></div></div>';
      document.querySelector('#layout').appendChild(wrap);
      const css = document.createElement('style');
      css.textContent = '.app-wrapper-mobile .menu-bar{height:100dvh}'; // Vimcal's own rule
      document.head.insertBefore(css, document.head.firstChild);
      try {
        root.style.setProperty('--vau-inset-top', '52px');
        const menu = wrap.querySelector('.menu-bar');
        T.eq(Math.round(menu.getBoundingClientRect().height), 300, 'fits its container, not 100dvh');
        T.eq(getComputedStyle(menu).paddingTop, '0px', 'the banner has the status bar inset already');
        wrap.querySelector('.top-bar').remove();
        T.eq(getComputedStyle(menu).paddingTop, '52px', 'without a banner the menu takes it');
      } finally {
        if (before) root.style.setProperty('--vau-inset-top', before);
        else root.style.removeProperty('--vau-inset-top');
        css.remove();
        wrap.remove();
      }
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

  /* Synthetic stand-in for a Vimcal ReactModal dialog (EventModalPopup): overlay > content box with
   * Vimcal's inline centring > wrapper with the dialog's pixel width > header (title | close) + body.
   * The harness has none of Vimcal's CSS, so the few utility classes involved are defined here. */
  function buildDialog(o) {
    if (!document.getElementById('test-dialog-css')) {
      const st = document.createElement('style');
      st.id = 'test-dialog-css';
      st.textContent =
        '.flex,.display-flex-flex-direction-row{display:flex}.justify-between{justify-content:space-between}.items-start{align-items:flex-start}' +
        '.margin-left-ten{margin-left:10px}.close-button-wrapper{width:22px;height:22px;display:flex;padding-bottom:5px}' +
        '.button-row{display:flex;justify-content:flex-end;margin-top:50px}.button-row>button{height:34px;padding:0 12px;margin-right:10px}';
      document.head.appendChild(st);
    }
    const portal = document.createElement('div');
    portal.className = 'ReactModalPortal';
    portal.innerHTML =
      '<div class="ReactModal__Overlay" style="position:fixed;top:0;left:0;right:0;bottom:0;z-index:100">' +
      '<div class="ReactModal__Content" style="position:absolute;top:50%;left:50%;right:auto;bottom:auto;margin-right:-50%;transform:translate(-50%,-50%);padding:20px;border:1px solid gray;border-radius:14px;overflow:auto;max-height:90vh;background:white">' +
      '<div style="width:' + o.width + 'px' + (o.height ? ';height:' + o.height + 'px' : '') + '">' +
      '<div class="flex items-start justify-between mb-2.5"><div class="display-flex-flex-direction-row"><div class="title">' + o.title + '</div></div>' +
      '<div class="margin-left-ten"><div><div class="close-button-wrapper"><svg width="20" height="20"></svg></div></div></div></div>' +
      '<div class="body">' + (o.body || '') + '</div></div></div></div>';
    document.body.appendChild(portal);
    return portal.querySelector('.ReactModal__Content');
  }
  const rectOf = (el) => {
    const r = el.getBoundingClientRect();
    return { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) };
  };

  H.add('layout: a small dialog is a centred card with stacked full-width buttons', {
    async run(T, VAU) {
      H.buildHome();
      const L = VAU.mod('layout');
      T.eq([L.modalKind(390, 180, 800), L.modalKind(462, 560, 800), L.modalKind(990, 630, 800), L.modalKind(391, 760, 800), L.modalKind(0, 0, 800)], ['card', 'card', 'page', 'page', 'page'], 'modalKind: small boxes are cards, wide or tall ones pages');
      T.eq([L.modalKind(390, 180, 440), L.modalKind(431, 458, 440)], ['card', 'page'], 'modalKind: with the keyboard up, a card must still fit the screen');
      const modal = buildDialog({
        width: 350,
        title: 'Would you like to send example messages to all of the example guests?',
        body: '<div class="button-row"><button>Cancel</button><button>Not now</button><button class="primary">Send</button></div>',
      });
      T.ok(await T.until(() => modal.getAttribute('data-vau-modal') === 'card'), 'tagged data-vau-modal="card" as it appears');
      const card = rectOf(modal);
      const maxW = Math.min(420, window.innerWidth - 32);
      T.ok(card.width <= maxW && card.width >= Math.min(maxW, 300), 'card width fits the screen with 16 px margins (got ' + card.width + ')');
      T.ok(Math.abs((card.left + card.right) / 2 - window.innerWidth / 2) <= 1 && Math.abs((card.top + card.bottom) / 2 - window.innerHeight / 2) <= 1, 'centred');
      T.ok(card.height < window.innerHeight * 0.8 && card.top >= 16, 'not full-screen');
      const title = rectOf(modal.querySelector('.title'));
      const close = rectOf(modal.querySelector('.close-button-wrapper'));
      T.eq([close.width, close.height], [44, 44], 'close button: 44 px target');
      T.ok(close.left >= title.right && close.top < title.bottom && close.bottom > title.top, 'close button beside the (wrapped) title, not on a line below it');
      T.ok(close.right <= card.right && close.right >= card.right - 24 && close.top >= card.top && close.top <= card.top + 24, 'close button in the top right corner of the card');
      const row = modal.querySelector('.button-row');
      T.ok(row.hasAttribute('data-vau-actions') && L.actionRow(modal) === row, 'button row tagged data-vau-actions');
      const [cancel, notNow, send] = Array.from(row.children).map(rectOf);
      T.ok(send.width === cancel.width && send.width === notNow.width && send.width >= card.width - 44, 'buttons are full-width');
      T.ok(send.left === cancel.left && send.left === notNow.left && send.left >= card.left && send.right <= card.right, 'buttons aligned inside the card');
      T.ok(send.bottom <= notNow.top && notNow.bottom <= cancel.top, 'stacked, primary (last) on top, Cancel at the bottom');
      T.ok(Math.min(send.height, notNow.height, cancel.height) >= 44, 'buttons are 44 px high');
      T.ok(cancel.bottom <= card.bottom, 'nothing below the card');

      // A drop-down opening inside the card must not turn it into a page (nor a change deep inside).
      const menu = document.createElement('div');
      menu.style.cssText = 'position:absolute;height:900px;width:100px';
      modal.querySelector('.body').appendChild(menu);
      await T.sleep(50);
      T.eq(modal.getAttribute('data-vau-modal'), 'card', 'still a card with an absolutely positioned menu inside');
      menu.remove();
      // Vimcal reuses the dialog for the next question: swapped content is measured again.
      const big = document.createElement('div');
      big.style.cssText = 'height:900px';
      modal.firstElementChild.replaceChild(big, modal.querySelector('.body'));
      T.ok(await T.until(() => modal.getAttribute('data-vau-modal') === 'page'), 'content swapped for a long body: now a page');
      T.eq(VAU.mod('layout').openThing(), '.ReactModal__Overlay', 'Back still sees the dialog');
    },
  });

  H.add('layout: a large dialog stays a full-screen page', {
    async run(T) {
      H.buildHome();
      const modal = buildDialog({ width: 908, height: 500, title: 'Example settings', body: '<div class="button-row"><button>Cancel</button><button>Save</button></div>' });
      T.ok(await T.until(() => modal.getAttribute('data-vau-modal') === 'page'), 'tagged data-vau-modal="page"');
      const r = rectOf(modal);
      T.eq([r.left, r.top, r.width, r.height], [0, 0, window.innerWidth, window.innerHeight], 'fills the viewport');
      T.ok(rectOf(modal.firstElementChild).width <= window.innerWidth, 'inner pixel width capped to the screen');
      T.ok(!modal.querySelector('[data-vau-actions]'), 'button row left alone');
      const title = rectOf(modal.querySelector('.title'));
      const close = rectOf(modal.querySelector('.close-button-wrapper'));
      T.ok(close.left >= title.right && close.top < title.bottom && close.right <= window.innerWidth, 'close button top right, on the title line');
      const tall = buildDialog({ width: 350, height: 700, title: 'Example list', body: '' });
      T.ok(await T.until(() => tall.getAttribute('data-vau-modal') === 'page'), 'a narrow but tall dialog is a page too');
    },
  });

  /* Synthetic stand-in for Vimcal's month-grid date picker (.event-form-select-date-modal) with
   * Vimcal's own placement: fixed, left of the 360 px form panel. */
  function buildDatePicker(parent) {
    if (!document.getElementById('test-picker-css')) {
      const st = document.createElement('style');
      st.id = 'test-picker-css';
      st.textContent =
        '.event-form-select-date-modal{position:fixed;top:100px;right:362px;padding:8px;z-index:5;border:1px solid gray;background:white}' +
        '.monthly-modal-close{position:absolute;top:15px;right:20px}.monthly-modal-title{position:absolute;top:15px;left:20px}' +
        '.home-view-monthly-calendar-width{width:345px}.react-calendar__month-view__days{display:flex;flex-wrap:wrap}' +
        '.react-calendar__tile{flex:0 0 14.2857%;height:30px;padding:0;border:0}.layout-over-lay{position:fixed;inset:0}';
      document.head.appendChild(st);
    }
    const host = document.createElement('div');
    let tiles = '';
    for (let i = 1; i <= 35; i++) tiles += '<button class="react-calendar__tile">' + i + '</button>';
    host.innerHTML =
      '<div class="layout-over-lay" style="z-index: 3; left: -10000px;"></div>' +
      '<div class="event-form-start-date event-form-select-date-modal">' +
      '<svg class="clickable-icon monthly-modal-close" width="20" height="20"></svg><div class="monthly-modal-title">Select Start Date</div>' +
      '<div style="margin-top:30px;padding-top:10px"><div class="home-view-monthly-calendar-width">' +
      '<div class="react-calendar"><div class="react-calendar__month-view__days">' + tiles + '</div></div></div></div></div>';
    parent.appendChild(host);
    return host.querySelector('.event-form-select-date-modal');
  }

  H.add('layout: the date picker is a centred card on screen, its click-outside catcher covers the screen', {
    async run(T) {
      H.buildHome();
      const W = window.innerWidth;
      const check = (picker, where) => {
        const r = rectOf(picker);
        T.ok(r.left >= 16 && r.right <= W - 16 && r.top >= 0 && r.bottom <= window.innerHeight, where + ': fully on screen, 16 px clear of the sides (got ' + r.left + '..' + r.right + ' of ' + W + ')');
        T.ok(Math.abs((r.left + r.right) / 2 - W / 2) <= 1 && Math.abs((r.top + r.bottom) / 2 - window.innerHeight / 2) <= 1, where + ': centred');
        T.ok(r.width >= Math.min(300, W - 32), where + ': uses the width (got ' + r.width + ')');
        const tiles = Array.from(picker.querySelectorAll('.react-calendar__tile')).map(rectOf);
        T.ok(tiles.every((t) => t.height >= 44 && t.width >= 36 && t.left >= r.left && t.right <= r.right), where + ': 44 px rows, every day inside the card');
        T.eq(new Set(tiles.map((t) => t.top)).size, 5, where + ': still seven days a row');
        const close = rectOf(picker.querySelector('.monthly-modal-close'));
        T.ok(close.width >= 44 && close.height >= 44 && close.right <= r.right && close.top >= r.top, where + ': close button has a 44 px target inside the card');
        const hit = document.elementFromPoint(Math.round((close.left + close.right) / 2), Math.round((close.top + close.bottom) / 2));
        T.ok(hit === picker.querySelector('.monthly-modal-close'), where + ': close button is on top');
      };
      const form = document.createElement('div');
      form.id = 'event-form';
      document.getElementById('event-panel-wrapper').appendChild(form);
      const inForm = buildDatePicker(form);
      check(inForm, 'event form');
      inForm.parentElement.remove();

      // In the full-page form (a page dialog): same card, and Vimcal's click-outside catcher
      // (left: -10000px to right: 0) keeps covering the screen, so a tap beside the picker
      // closes it instead of landing on the form.
      const modal = buildDialog({ width: 908, height: 500, title: 'Example form', body: '<button class="under" style="width:100%;height:400px">Save</button>' });
      T.ok(await T.until(() => modal.getAttribute('data-vau-modal') === 'page'), 'page dialog');
      const inPage = buildDatePicker(modal.querySelector('.body'));
      check(inPage, 'full-page form');
      const catcher = modal.querySelector('.layout-over-lay');
      const card = rectOf(inPage);
      for (const [x, y] of [[8, 8], [W - 8, 8], [Math.round(W / 2), Math.max(4, card.top - 8)], [8, window.innerHeight - 8]]) {
        T.ok(document.elementFromPoint(x, y) === catcher, 'a tap at ' + x + ',' + y + ' (beside the picker) hits the click-outside catcher');
      }

      // Back closes the picker by taking the focus off its date field and "clicking" its X (in
      // Vimcal the X alone does nothing while the field is focused); no Escape, which would close
      // the form under it as well.
      let escapes = 0;
      let closes = 0;
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') escapes++;
      });
      const field = document.createElement('input');
      modal.querySelector('.body').prepend(field);
      field.focus();
      inPage.querySelector('.monthly-modal-close').addEventListener('click', () => {
        if (document.activeElement !== field) closes++;
        inPage.parentElement.remove();
      });
      H.nativeSend({ t: 'back', id: 7 });
      T.eq([closes, escapes, H.postsOf('back.result').map((r) => r.handled)], [1, 0, [true]], 'Back: focus off the date field, then the picker\'s X; no Escape sent');
      // A time list closes on a press outside it, a drop-down menu when its input loses the focus.
      const pop = document.createElement('div');
      pop.className = 'react-datepicker-popper';
      pop.style.cssText = 'width:100px;height:100px';
      modal.querySelector('.body').appendChild(pop);
      let downs = 0;
      document.addEventListener('mousedown', (e) => {
        if (e.target === document.body) downs++;
        pop.remove();
      });
      H.nativeSend({ t: 'back', id: 8 });
      T.eq([downs, escapes], [1, 0], 'Back: time list closed by a press outside, no Escape');
      const sel = document.createElement('div');
      sel.className = 'css-abc123-container';
      sel.innerHTML = '<div class="css-abc123-control"><input></div><div class="css-abc123-menu" style="height:60px">days</div>';
      modal.querySelector('.body').appendChild(sel);
      sel.querySelector('input').focus();
      T.ok(document.activeElement === sel.querySelector('input'), 'drop-down input focused');
      H.nativeSend({ t: 'back', id: 9 });
      T.ok(escapes === 0 && document.activeElement !== sel.querySelector('input'), 'Back: focus taken off the drop-down (closes its menu), no Escape');
      sel.remove();
      let onDialog = 0;
      modal.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && e.keyCode === 27) onDialog++;
      });
      H.nativeSend({ t: 'back', id: 10 });
      T.eq([escapes, onDialog, document.activeElement === document.body], [1, 1, true], 'Back again: Escape is sent to the dialog box, though the focus is not in it');
    },
  });

  H.add('layout: drop-downs sharing a dialog row keep a readable width (the row wraps), time lists have 44 px rows', {
    async run(T) {
      H.buildHome();
      // Vimcal's "Add notifications" for an all-day event: type | number | unit | "before at" | time,
      // 502 px wide. The drop-downs are flex: 1 1 0 with a clipped value, so they shrink to nothing.
      const st = document.createElement('style');
      st.textContent =
        '.gap-2{gap:8px}.items-center{align-items:center}.css-a-container{position:relative;box-sizing:border-box;flex-grow:1.2;flex-basis:0}' +
        '.css-b-container{position:relative;box-sizing:border-box;flex-grow:1;flex-basis:0}' +
        '.css-x-control{display:flex;min-height:34px;box-sizing:border-box;border:1px solid gray}.css-x-value{flex:1 1 0%;overflow:hidden;white-space:nowrap;padding:2px 8px}' +
        '.css-x-ind{width:30px;flex:none}.css-x-menu{position:absolute;top:100%;width:100%;box-sizing:border-box}.css-x-option{padding:8px 12px;box-sizing:border-box;width:100%}' +
        '.num{width:71px;height:34px;flex:none}.at{white-space:nowrap}.time{width:70px;height:40px}' +
        '.react-datepicker__time-container{width:85px}.react-datepicker__time-container .react-datepicker__time .react-datepicker__time-box{width:85px}' +
        '.react-datepicker__time-container .react-datepicker__time .react-datepicker__time-box ul.react-datepicker__time-list{height:209px;overflow-y:scroll;margin:0;padding:0;list-style:none}' +
        '.react-datepicker__time-container .react-datepicker__time .react-datepicker__time-box ul.react-datepicker__time-list li.react-datepicker__time-list-item{height:30px;padding:5px 10px;white-space:nowrap}';
      document.head.appendChild(st);
      const select = (cls, value, options) =>
        '<div class="' + cls + '"><div class="css-x-control"><div class="css-x-value">' + value + '</div><div class="css-x-ind"></div></div>' +
        '<div class="css-x-menu">' + options.map((o) => '<div class="css-x-option"><span>' + o + '</span></div>').join('') + '</div></div>';
      let times = '';
      for (let h = 0; h < 24; h++) times += '<li class="react-datepicker__time-list-item">' + String(h).padStart(2, '0') + ':00</li>';
      const modal = buildDialog({
        width: 460,
        title: 'Add notifications',
        body:
          '<div class="flex items-center gap-2 row">' + select('css-a-container type', 'Notification', ['Notification', 'Email']) +
          '<div class="num"></div>' + select('css-b-container unit', 'days', ['days', 'weeks']) +
          '<div class="at">before at</div><div class="time"></div></div>' +
          '<div class="react-datepicker react-datepicker--time-only"><div class="react-datepicker__time-container"><div class="react-datepicker__time"><div class="react-datepicker__time-box">' +
          '<ul class="react-datepicker__time-list">' + times + '</ul></div></div></div></div>' +
          '<button style="width:100%;height:44px;margin-top:10px">Add Notification</button>',
      });
      T.ok(await T.until(() => modal.getAttribute('data-vau-modal') === 'card'), 'the dialog is a card');
      const card = rectOf(modal);
      const row = rectOf(modal.querySelector('.row'));
      const kids = Array.from(modal.querySelector('.row').children).map(rectOf);
      const [type, num, unit, at, time] = kids;
      T.ok(kids.every((k) => k.left >= row.left && k.right <= row.right && k.right <= card.right), 'every control inside the card');
      T.ok(type.width >= 120 && unit.width >= 120, 'drop-downs keep a readable width (got ' + type.width + ' and ' + unit.width + ')');
      T.ok(num.width === 71 && time.width === 70, 'number and time fields keep their size');
      T.ok(at.top >= type.bottom && time.top >= type.bottom, 'the row wrapped: "before at <time>" on a second line');
      for (const cls of ['type', 'unit']) {
        const value = modal.querySelector('.' + cls + ' .css-x-value');
        T.ok(value.scrollWidth <= value.clientWidth, cls + ': value not truncated');
        const menu = rectOf(modal.querySelector('.' + cls + ' .css-x-menu'));
        const widest = Math.max.apply(null, Array.from(modal.querySelectorAll('.' + cls + ' .css-x-option span')).map((o) => o.getBoundingClientRect().width + 24));
        T.ok(menu.width >= widest && menu.left >= 0 && menu.right <= window.innerWidth, cls + ': menu as wide as its longest option and on screen');
      }
      const items = Array.from(modal.querySelectorAll('.react-datepicker__time-list-item')).map(rectOf);
      T.ok(items.every((i) => i.height === 44) && items[0].width >= 100, 'time list: 44 px rows, wide enough for a 12-hour time');
      T.ok(rectOf(modal.querySelector('.react-datepicker__time-list')).height <= window.innerHeight * 0.4 + 1, 'time list no taller than 40 % of the screen');
    },
  });

  H.add('layout: event form rows are icon | control, one row per field', {
    async run(T) {
      H.buildHome();
      // Vimcal's own rules for these (mobile mode): centred rows, and a 24 px | 285 px grid whose
      // free/busy row has no icon cell (so every later cell shifts by one column).
      const st = document.createElement('style');
      st.textContent =
        '.event-form-icon-input-grid{align-items:center;display:grid;grid-gap:4px 0;grid-template:max-content max-content 1fr/1.5rem min(285px,100%)}' +
        '.event-form-location-wrapper{display:flex;flex-direction:row;justify-content:space-around}' +
        '.event-form-email-color-section{display:flex;justify-content:space-around}.ctl{height:34px}.location-input{width:160px;margin-left:20px}';
      document.head.appendChild(st);
      const form = document.createElement('div');
      form.id = 'event-form';
      form.style.cssText = 'width:360px';
      const icon = '<svg width="14" height="14"></svg>';
      form.innerHTML =
        '<div class="event-form-location-wrapper loc">' + icon + '<div class="location-input-and-suggestions-container"><input class="location-input"></div></div>' +
        '<div class="event-form-icon-input-grid">' +
        icon + '<div class="event-form-email-color-section ctl"><div style="width:88px"></div><div style="flex-grow:1"></div></div>' +
        '<div id="availability-and-visibility-section"><div class="event-form-location-wrapper event-form-availability-visibility ctl"><div style="width:88px"></div><div style="width:120px"></div></div></div>' +
        icon + '<div class="ctl prio" style="width:144px"></div>' +
        '<div class="tagicon" style="width:13px;height:13px"></div><div class="ctl tags"></div></div>';
      document.getElementById('event-panel-wrapper').appendChild(form);
      const grid = rectOf(form.querySelector('.event-form-icon-input-grid'));
      const kids = Array.from(form.querySelector('.event-form-icon-input-grid').children).map(rectOf);
      const [calIcon, cal, avail, prioIcon, prio, tagIcon, tags] = kids;
      T.eq([calIcon.left, prioIcon.left, tagIcon.left], [grid.left, grid.left, grid.left], 'icons in the left column');
      T.ok(cal.left === prio.left && cal.left === tags.left && cal.left >= calIcon.right, 'controls start in the second column, right of the icons');
      T.eq([cal.right, tags.right], [grid.right, grid.right], 'controls take the rest of the width');
      T.eq([avail.left, avail.right], [grid.left, grid.right], 'free/busy row spans the grid');
      const before = getComputedStyle(form.querySelector('#availability-and-visibility-section'), '::before');
      T.eq([before.width, before.height], ['14px', '14px'], 'free/busy row draws its own 14 px icon');
      T.eq(rectOf(form.querySelector('.event-form-availability-visibility')).left, cal.left, 'free/busy controls line up with the other controls');
      T.ok(cal.bottom <= avail.top && avail.bottom <= prio.top && prio.bottom <= tags.top, 'one row per field, top to bottom');
      T.ok(avail.bottom <= prioIcon.top, 'no icon drawn over the free/busy row');
      T.ok(prio.width === 144 && rectOf(form.querySelector('.event-form-availability-visibility > div + div')).width === 120, 'controls keep their size (none squeezed into the icon column)');
      const loc = rectOf(form.querySelector('.loc'));
      T.eq(rectOf(form.querySelector('.loc > svg')).left, loc.left, 'location icon at the left edge');
      T.eq(rectOf(form.querySelector('.location-input')).right, loc.right, 'location input takes the rest of the row');
      // If Vimcal renders the row's icon itself, the bundle adds nothing.
      form.querySelector('#availability-and-visibility-section').insertAdjacentHTML('beforebegin', icon);
      T.eq(getComputedStyle(form.querySelector('#availability-and-visibility-section'), '::before').content, 'none', 'no second icon when Vimcal renders one');
      T.eq(rectOf(form.querySelector('#availability-and-visibility-section')).left, rectOf(form.querySelector('.event-form-email-color-section')).left, 'and the row sits in the control column');
    },
  });

  H.add('search: results list only; a tap opens the preview as a page, Back returns to the list', {
    async run(T, VAU) {
      const root = H.buildHome();
      const panel = document.createElement('div');
      panel.className = 'search-wrapper search-view-panel';
      panel.style.cssText = 'position:fixed;inset:0;display:flex;background:#fff';
      panel.innerHTML =
        '<div class="search-header-wrapper" style="width:calc(100vw - 360px)">' +
        '<div class="search-render-input"><textarea id="searchTextBox"></textarea></div>' +
        '<div class="search-empty-state-wrapper" style="overflow:auto;max-height:calc(100vh - 65px)"><div>' +
        [0, 1, 2]
          .map(
            () =>
              '<div class="search-result-bar" style="height:70px;padding-left:56px"><div class="search-date">Jan 1</div>' +
              '<div style="display:flex"><div class="search-left-panel-title-max-width" style="max-width:calc(100vw - 480px);overflow:hidden">Example Event</div></div></div>'
          )
          .join('') +
        '</div></div></div>' +
        '<div class="side-panel-container" style="width:360px;min-width:360px"><div id="event-expanded">Example Event</div></div>';
      document.getElementById('layout').appendChild(panel);
      // Stand-ins for Vimcal: hovering a row selects it, a click that reaches the app leaves search,
      // Escape closes search.
      const rows = [...panel.querySelectorAll('.search-result-bar')];
      const pane = panel.querySelector('.side-panel-container');
      const seen = { selected: -1, clicks: 0, escapes: 0 };
      rows.forEach((r, i) => r.addEventListener('mouseover', () => (seen.selected = i)));
      root.addEventListener('click', (e) => {
        if (e.target.closest('.search-result-bar')) seen.clicks++;
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') seen.escapes++;
      });
      const S = VAU.api.search;
      const open = () => document.documentElement.classList.contains('vau-search-detail');
      const vw = document.documentElement.clientWidth;

      T.eq(getComputedStyle(pane).display, 'none', 'L9 preview column hidden although it has content');
      T.eq(Math.round(panel.querySelector('.search-header-wrapper').getBoundingClientRect().width), vw, 'results take the full width');
      T.ok(panel.querySelector('.search-left-panel-title-max-width').getBoundingClientRect().width > 100, 'result titles are not collapsed');
      const list = panel.querySelector('.search-empty-state-wrapper').getBoundingClientRect();
      T.eq(Math.round(list.bottom), Math.round(panel.getBoundingClientRect().bottom), 'the list ends at the bottom of the viewport');

      rows[1].firstChild.click();
      T.ok(open() && S.detailOpen, 'a tap on a result opens its page');
      T.eq([seen.selected, seen.clicks], [1, 0], 'the row is selected; the click never reaches Vimcal');
      const box = pane.getBoundingClientRect();
      T.eq([getComputedStyle(pane).display, Math.round(box.left), Math.round(box.width)], ['block', 0, vw], 'preview is a full-width page');
      T.ok(getComputedStyle(pane).backgroundColor !== 'rgba(0, 0, 0, 0)', 'the page is opaque (nothing of the list shows through)');
      const bar = document.getElementById('vau-search-bar');
      T.ok(bar && getComputedStyle(bar).display === 'flex' && bar.getBoundingClientRect().height >= 44, 'bar with Results / Open in calendar');

      H.nativeSend({ t: 'back', id: 1 });
      T.eq([open(), seen.escapes, !!panel.isConnected], [false, 0, true], 'Back returns to the list without closing search');
      T.eq(getComputedStyle(pane).display, 'none', 'preview hidden again');

      rows[2].click();
      bar.querySelector('[data-vau=results]').click();
      T.eq([open(), seen.clicks], [false, 0], 'Results button closes the page');

      rows[0].click();
      bar.querySelector('[data-vau=calendar] span').click();
      T.eq([open(), seen.clicks, seen.selected], [false, 1, 0], 'Open in calendar passes one click to Vimcal');

      rows[1].click();
      panel.querySelector('#searchTextBox').dispatchEvent(new Event('input', { bubbles: true }));
      T.ok(!open(), 'typing a new query closes the page');

      H.nativeSend({ t: 'back', id: 2 });
      T.eq(seen.escapes, 1, 'Back on the list closes search (Escape)');
      T.eq(H.postsOf('back.result').map((r) => r.handled), [true, true], 'both handled');

      rows[1].click();
      panel.remove();
      await new Promise((r) => setTimeout(r, 30));
      T.ok(!open(), 'state dropped when the search view goes away');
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
