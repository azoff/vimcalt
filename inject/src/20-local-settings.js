/* 20-local-settings: view settings chosen on the phone stay on the phone. [fragile]
 *
 * Vimcal keeps the calendar view, zoom, hide-weekends, ... as account settings on the server
 * (PATCH https://prod.vimcal.com/app/v2/settings). This module
 *   1. strips the phone-local keys out of outgoing settings writes (answering locally when
 *      nothing is left to send),
 *   2. overlays the phone's values onto every API response that carries the account settings,
 *   3. patches the page's persisted copy before the first render.
 * State: localStorage["vau:localSettings"] = {overrides: {key: value}, account: {key: value}}. */
VAU.define('local-settings', function () {
  const STATE_KEY = 'vau:localSettings';
  // local_time_zone: Vimcal PATCHes the browser's zone on every load; the phone must not move the account's.
  const DEFAULT_KEYS = ['calendar_view', 'calendar_list_on_left', 'hide_weekends', 'zoomed_in_percent', 'layout', 'local_time_zone'];
  // Owner decision (SPEC §14.3): the phone starts in day view.
  const FIRST_RUN_OVERRIDES = { calendar_list_on_left: false, calendar_view: 'day' };
  const API = /^https:\/\/prod\.vimcal\.com\/app\//;
  const SETTINGS_PATCH = /^https:\/\/prod\.vimcal\.com\/app\/v2\/settings(?:[?#]|$)/;
  // Persisted page stores that hold a copy of the account settings: [key, path to settings].
  const PAGE_STORES = [
    ['master-account-storage', ['state', 'masterAccount', 'settings']],
    ['account_info', ['settings']],
  ];

  const keys = Array.isArray(VAU.config.localSettingsKeys) ? VAU.config.localSettingsKeys.slice() : DEFAULT_KEYS;
  let state = VAU.readJSON(STATE_KEY, null);
  if (!state || typeof state !== 'object' || typeof state.overrides !== 'object') {
    state = { overrides: Object.assign({}, FIRST_RUN_OVERRIDES), account: {} };
    VAU.writeJSON(STATE_KEY, state);
  }
  if (!state.account || typeof state.account !== 'object') state.account = {};

  const stats = { stripped: 0, answeredLocally: 0, overlaid: 0, overlayPaths: {} };
  const captureListeners = [];

  function save() {
    VAU.writeJSON(STATE_KEY, state);
  }

  function isLocal(key) {
    return keys.indexOf(key) !== -1;
  }

  /** Apply overrides to a settings object in place; returns true if anything changed. */
  function overlay(settings, recordAccount) {
    if (!settings || typeof settings !== 'object') return false;
    let changed = false;
    for (const key of keys) {
      if (!(key in settings)) continue;
      if (recordAccount) state.account[key] = settings[key];
      if (key in state.overrides && settings[key] !== state.overrides[key]) {
        settings[key] = state.overrides[key];
        changed = true;
      }
    }
    return changed;
  }

  function patchPageStores() {
    for (const [storeKey, path] of PAGE_STORES) {
      try {
        const root = VAU.readJSON(storeKey, null);
        if (!root) continue;
        let settings = root;
        for (const p of path) settings = settings && settings[p];
        if (settings && typeof settings === 'object' && overlay(settings, false)) VAU.writeJSON(storeKey, root);
      } catch (e) {
        /* leave the store alone */
      }
    }
  }

  // 3. Boot: before any page script runs.
  patchPageStores();

  // 1 + 4. Outgoing writes.
  VAU.fetchHook.onRequest(
    'local-settings',
    (req) => req.method !== 'GET' && API.test(req.url) && typeof req.body === 'string' && req.body.indexOf('"settings"') !== -1,
    (req) => {
      const body = JSON.parse(req.body);
      const s = body && body.settings;
      if (!s || typeof s !== 'object' || Array.isArray(s)) return null;
      const captured = [];
      for (const key of Object.keys(s)) {
        if (!isLocal(key)) continue;
        state.overrides[key] = s[key];
        delete s[key];
        captured.push(key);
      }
      if (!captured.length) return null;
      save();
      stats.stripped++;
      for (const cb of captureListeners.slice()) {
        try {
          cb(captured.slice());
        } catch (e) {
          /* ignore */
        }
      }
      if (Object.keys(s).length === 0 && SETTINGS_PATCH.test(req.url)) {
        stats.answeredLocally++;
        // The page has already applied the change optimistically; "{}" is a no-op for it.
        return { response: VAU.fetchHook.jsonResponse({}) };
      }
      return { body: JSON.stringify(body) };
    }
  );

  // 2. Incoming responses carrying account settings.
  VAU.fetchHook.onResponse(
    'local-settings',
    (req, res) => API.test(req.url) && res && !res.bodyUsed && /json/i.test(res.headers.get('content-type') || ''),
    async (res, req) => {
      const text = await res.clone().text();
      if (text.indexOf('"master_account') === -1) return null; // cheap pre-filter; unparsed
      const obj = JSON.parse(text);
      if (!obj || typeof obj !== 'object') return null;
      let changed = false;
      let seen = false;
      const visit = (o) => {
        if (!o || typeof o !== 'object') return;
        if (o.master_account && typeof o.master_account === 'object' && o.master_account.settings) {
          seen = true;
          changed = overlay(o.master_account.settings, true) || changed;
        }
        if (o.master_account_settings && typeof o.master_account_settings === 'object') {
          seen = true;
          changed = overlay(o.master_account_settings, true) || changed;
        }
      };
      visit(obj);
      for (const k of Object.keys(obj)) if (obj[k] && typeof obj[k] === 'object') visit(obj[k]);
      if (seen) save();
      if (!changed) return null;
      stats.overlaid++;
      try {
        const path = new URL(req.url).pathname;
        stats.overlayPaths[path] = (stats.overlayPaths[path] || 0) + 1;
      } catch (e) {
        /* ignore */
      }
      const headers = new Headers(res.headers);
      headers.delete('content-length');
      headers.delete('content-encoding');
      const out = new Response(JSON.stringify(obj), { status: res.status, statusText: res.statusText, headers });
      try {
        Object.defineProperty(out, 'url', { value: res.url });
      } catch (e) {
        /* Response.url is lost; harmless for Vimcal */
      }
      return out;
    }
  );

  return {
    keys,
    stats,
    get overrides() {
      return Object.assign({}, state.overrides);
    },
    get account() {
      return Object.assign({}, state.account);
    },
    /** Set a phone-local value and patch the page's persisted copy (takes effect on reload). */
    set(key, value) {
      state.overrides[key] = value;
      save();
      patchPageStores();
    },
    /** Called with the list of keys whenever an outgoing write was captured. */
    onCapture(cb) {
      captureListeners.push(cb);
      return () => {
        const i = captureListeners.indexOf(cb);
        if (i !== -1) captureListeners.splice(i, 1);
      };
    },
    /** Forget phone-local values; the next load starts from first-run defaults. */
    reset() {
      try {
        localStorage.removeItem(STATE_KEY);
      } catch (e) {
        /* ignore */
      }
    },
  };
});
