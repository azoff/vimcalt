/* 55-reminders: background reminders and event-aware notifications (SPEC §7.2, §5.5a). [fragile]
 *
 * 1. Reminder times. Vimcal fires a reminder only during its exact minute (event start minus a
 *    popup reminder's minutes, from the event's overrides or its calendar's defaults). This
 *    module reads the same data (the per-account IndexedDB "events" tables and the calendars in
 *    localStorage "all-calendars-storage") and sends the shell the minutes that have a reminder in
 *    the next 26 hours: `bg.schedule {times}` (epoch ms only). The shell wakes the page just before
 *    each. Extra minutes cost a wake; missing ones cost a reminder, so it errs on the side of more.
 * 2. Which event a notification is for. When Vimcal shows a reminder, the shim asks
 *    VAU.notifyExtras(title) for the event: its id and calendar, start, conference link,
 *    location and whether it has guests. The shell uses them for the tap (open this event) and
 *    the Join / Directions / Email guests actions.
 * 3. Opening an event. `notify.open {key, cal, action}` from the shell finds the event and opens
 *    it the way Vimcal's own notification click does (its onClickNotification); action "email"
 *    then opens Vimcal's "Email guests" in its running-late form (showEmailModal). */
VAU.define('reminders', function () {
  const bridge = VAU.mod('bridge');
  const MIN = 60000;
  const HORIZON = 26 * 60 * MIN;
  const OUTLOOK_DEFAULT_MIN = 15; // Outlook calendars keep their default outside the calendar list
  const SCAN_EVERY = 5 * MIN;
  let byMinute = new Map(); // minute start -> [{ ev, cal }]
  let lastTimes = [];
  let wanted = !!VAU.boot.bgReminders;
  let timer = null;

  function minuteStart(t) {
    return t - (((t % MIN) + MIN) % MIN);
  }

  function calendars() {
    const store = VAU.readJSON('all-calendars-storage', null);
    return (store && store.state && store.state.allCalendars) || {};
  }

  /** Popup minutes from a calendar's defaults; null when the calendar does not say. */
  function defaultMinutes(cal) {
    const c = cal && cal.calendar;
    if (!c) return null;
    const list = c.default_reminders || (c.raw_json && c.raw_json.defaultReminders) || c.defaultReminders;
    if (!Array.isArray(list)) return null;
    return list.filter((r) => r && r.method === 'popup' && typeof r.minutes === 'number').map((r) => r.minutes);
  }

  /** Start instant the way Vimcal's check uses it: midnight of the day for all-day events. */
  function startOf(ev) {
    const day = ev.event_start && ev.event_start.date;
    if ((ev.allDay || ev.all_day) && typeof day === 'string') {
      const p = day.split('-').map(Number);
      if (p.length === 3) return new Date(p[0], p[1] - 1, p[2]).getTime();
    }
    // The true instant first. `eventStart` is Vimcal's display copy: convertToTimeZone(trueStart,
    // {timeZone: Vimcal's zone}), the wall-clock time in that zone re-read in the device's zone, so
    // it is hours off whenever the phone's zone differs from Vimcal's (travel). Strings count only
    // with an explicit offset or Z; a bare local time would be read in the device's zone too.
    const raw = ev.raw_json && ev.raw_json.start;
    const absolute = [ev.trueStartTime, ev.defaultStartTime, ev.start_time_utc, ev.event_start && ev.event_start.date_time, ev.event_start && ev.event_start.dateTime, raw && raw.dateTime];
    for (const c of absolute) {
      const t = c instanceof Date ? c.getTime() : typeof c === 'number' ? c : typeof c === 'string' && /T\d\d:\d\d.*(Z|[+-]\d\d:?\d\d)$/i.test(c) ? Date.parse(c) : NaN;
      if (!isNaN(t)) return t;
    }
    const c = ev.eventStart;
    const t = c instanceof Date ? c.getTime() : typeof c === 'number' ? c : typeof c === 'string' && c.indexOf('T') > 0 ? Date.parse(c) : NaN;
    return isNaN(t) ? null : t;
  }

  /**
   * Every minute a popup reminder of [ev] falls in, by Vimcal's own rule (createNotificationsList):
   * the calendar's popup defaults when the event uses defaults and the calendar has some, otherwise
   * the event's popup overrides, whatever `useDefault` says (an event Vimcal has just created or
   * edited on this device can carry its overrides without `useDefault: false`).
   */
  function reminderMinutes(ev, cals) {
    // Vimcal's own check ignores is_reminder_on, so this does too (a copy edited on the device may carry false).
    if (!ev || ev.status === 'cancelled') return [];
    const start = startOf(ev);
    if (start == null) return [];
    const rem = ev.reminders || (ev.raw_json && ev.raw_json.reminders);
    const overrides = (rem && Array.isArray(rem.overrides) ? rem.overrides : [])
      .filter((r) => r && r.method === 'popup')
      .map((r) => Number(r.minutes));
    let mins = [];
    if (rem && rem.useDefault) {
      const d = defaultMinutes(cals[ev.user_calendar_id]);
      if (d == null) mins = [OUTLOOK_DEFAULT_MIN].concat(overrides);
      else mins = d.length ? d : overrides;
    } else if (rem) {
      mins = overrides;
    } else if (ev.is_reminder_on) {
      mins = [OUTLOOK_DEFAULT_MIN];
    }
    return Array.from(new Set(mins.filter((m) => isFinite(m) && m >= 0).map((m) => minuteStart(start - m * MIN))));
  }

  function openDb(name) {
    return new Promise((resolve) => {
      const r = indexedDB.open(name);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => resolve(null);
      r.onupgradeneeded = () => {
        // Not one of Vimcal's databases (it would have the store already): leave it alone.
        try {
          r.transaction.abort();
        } catch (e) {
          /* ignore */
        }
      };
    });
  }

  /** Vimcal keeps one database per signed-in account, named by its e-mail address. */
  async function accountDbs() {
    if (!indexedDB.databases) return [];
    const names = (await indexedDB.databases()).map((d) => d.name).filter((n) => typeof n === 'string' && n.indexOf('@') > 0);
    const dbs = await Promise.all(names.map(openDb));
    return dbs.filter((db) => db && db.objectStoreNames.contains('events'));
  }

  function eachEvent(db, cb) {
    return new Promise((resolve) => {
      let tx;
      try {
        tx = db.transaction('events');
      } catch (e) {
        return resolve();
      }
      const req = tx.objectStore('events').openCursor();
      req.onsuccess = () => {
        const c = req.result;
        if (!c) return resolve();
        if (c.value && c.value.event) cb(c.value.event);
        c.continue();
      };
      req.onerror = () => resolve();
    });
  }

  /** Field names (never values) of an event's reminder data, for the shell's log. */
  function shape(ev) {
    const rem = ev.reminders || (ev.raw_json && ev.raw_json.reminders);
    const ov = rem && Array.isArray(rem.overrides) ? rem.overrides : [];
    const st = ev.eventStart instanceof Date ? 'date' : typeof ev.eventStart;
    return 'rem=' + (rem ? Object.keys(rem).join('+') || 'empty' : 'none') + (rem ? ' useDefault=' + rem.useDefault : '') +
      ' overrides=' + ov.length + '/' + ov.filter((r) => r && r.method === 'popup').length + 'popup start=' + st +
      (ev.status ? ' status=' + ev.status : '') + (ev.is_reminder_on !== undefined ? ' reminderOn=' + ev.is_reminder_on : '');
  }

  let lastDiag = '';
  let lastReason = '';

  async function scan() {
    const now = Date.now();
    const cals = calendars();
    const next = new Map();
    const dbs = await accountDbs();
    const diag = { dbs: dbs.length, events: 0, soon: 0, soonWith: 0, without: [] };
    for (const db of dbs) {
      await eachEvent(db, (ev) => {
        diag.events++;
        const start = startOf(ev);
        if (start == null || start < now - 2 * 24 * 60 * MIN || start > now + HORIZON + 7 * 24 * 60 * MIN) return;
        if (start > now && start <= now + 3 * 60 * MIN) {
          diag.soon++;
          if (reminderMinutes(ev, cals).length) diag.soonWith++;
          else if (diag.without.length < 3) diag.without.push(shape(ev));
        }
        for (const m of reminderMinutes(ev, cals)) {
          if (m + MIN <= now || m > now + HORIZON) continue;
          if (!next.has(m)) next.set(m, []);
          next.get(m).push({ ev, cal: ev.user_calendar_id });
        }
      });
      db.close();
    }
    byMinute = next;
    lastDiag = diag.dbs + ' db, ' + diag.events + ' events; next 3 h: ' + diag.soon + ' starting, ' + diag.soonWith + ' with reminders' +
      (diag.without.length ? '; without: ' + diag.without.join(' | ') : '');
    lastTimes = Array.from(next.keys()).sort((a, b) => a - b).slice(0, 200);
    return lastTimes;
  }

  async function sendSchedule() {
    try {
      const times = await scan();
      if (bridge) bridge.post('bg.schedule', { times, diag: lastDiag, reason: lastReason });
      lastReason = '';
      return times;
    } catch (e) {
      VAU.log('warn', 'reminders: scan failed', e && e.message);
      return null;
    }
  }

  /**
   * Re-scan whenever Vimcal writes to an account's `events` store (sync, its own edits, a refresh):
   * IDBObjectStore put/add/delete/clear are wrapped (Dexie's bulkPut goes through them), and a
   * scan runs a few seconds after the last write, so new reminders are queued as they arrive.
   */
  const WRITE_SETTLE_MS = 3000;
  let writeTimer = null;
  let writes = 0;
  function hookWrites() {
    const P = window.IDBObjectStore && IDBObjectStore.prototype;
    if (!P || P.__vauHooked) return;
    P.__vauHooked = true;
    for (const name of ['put', 'add', 'delete', 'clear']) {
      const orig = P[name];
      if (typeof orig !== 'function') continue;
      P[name] = function () {
        try {
          if (wanted && this.name === 'events' && this.transaction && this.transaction.db && String(this.transaction.db.name).indexOf('@') > 0) {
            writes++;
            clearTimeout(writeTimer);
            writeTimer = setTimeout(() => {
              lastReason = 'events changed';
              sendSchedule();
            }, WRITE_SETTLE_MS);
          }
        } catch (e) {
          /* never get in Vimcal's way */
        }
        return orig.apply(this, arguments);
      };
    }
  }
  hookWrites();

  function startScanning() {
    wanted = true;
    if (timer) return;
    // After Vimcal's first sync, then every few minutes while the page runs.
    setTimeout(sendSchedule, VAU.boot.background ? 15000 : 20000);
    setTimeout(sendSchedule, VAU.boot.background ? 40000 : 90000);
    timer = setInterval(sendSchedule, SCAN_EVERY);
  }

  function title(ev) {
    return ev.summaryUpdatedWithVisibility || ev.title || ev.summary || (ev.raw_json && ev.raw_json.summary) || '';
  }

  const MEETING_URL = /https:\/\/[^\s"'<>]*(zoom\.us\/(j|my|w)\/|meet\.google\.com\/|teams\.microsoft\.com\/l\/meetup-join|teams\.live\.com\/meet|webex\.com\/(meet|join))[^\s"'<>]*/i;

  /** The event's meeting link: Vimcal's own field, Google's conference data, else one in the location or description. */
  function meetingUrl(ev) {
    const raw = ev.raw_json || {};
    const entry = ((raw.conferenceData || ev.conferenceData || {}).entryPoints || []).find((p) => p && p.entryPointType === 'video');
    for (const u of [ev.conferenceUrl, ev.conference_url, ev.hangoutLink, raw.hangoutLink, entry && entry.uri]) {
      if (safeUrl(u)) return u;
    }
    for (const text of [ev.location, raw.location, ev.description, raw.description]) {
      const m = typeof text === 'string' ? MEETING_URL.exec(text.replace(/&amp;/g, '&')) : null;
      if (m) return m[0].replace(/[).,;]+$/, '');
    }
    return null;
  }

  function safeUrl(u) {
    return typeof u === 'string' && /^https:\/\//i.test(u) ? u : null;
  }

  /** The event a reminder notification titled [t] is for, from the minutes around now. */
  function lookup(t) {
    const now = minuteStart(Date.now());
    const near = [].concat(byMinute.get(now) || [], byMinute.get(now - MIN) || [], byMinute.get(now + MIN) || []);
    const hit = near.find((x) => title(x.ev) === t) || (near.length === 1 ? near[0] : null);
    return hit;
  }

  function extras(hit) {
    const ev = hit.ev;
    const loc = typeof ev.location === 'string' ? ev.location.trim() : '';
    return {
      key: ev.user_event_id,
      cal: hit.cal || ev.user_calendar_id || '',
      start: startOf(ev),
      conf: meetingUrl(ev),
      loc: loc && !/^https?:\/\//i.test(loc) ? loc.slice(0, 300) : '',
      guests: Array.isArray(ev.attendees) && ev.attendees.length > 1,
    };
  }

  VAU.notifyExtras = function (t) {
    const hit = lookup(String(t || ''));
    return hit ? extras(hit) : null;
  };

  /**
   * Same, but when the scan has not seen the event: read Vimcal's events directly (it has just
   * read them itself to fire this reminder) and take the event with this title starting nearest
   * to now, from 30 minutes ago to the next 26 hours.
   */
  VAU.notifyExtrasAsync = async function (t) {
    const quick = VAU.notifyExtras(t);
    if (quick) return quick;
    const want = String(t || '');
    if (!want) return null;
    const now = Date.now();
    let best = null;
    for (const db of await accountDbs()) {
      await eachEvent(db, (ev) => {
        if (title(ev) !== want || ev.status === 'cancelled') return;
        const s = startOf(ev);
        if (s == null || s < now - 30 * MIN || s > now + HORIZON) return;
        if (!best || Math.abs(s - now) < Math.abs(best.s - now)) best = { s, ev };
      });
      db.close();
    }
    return best ? extras({ ev: best.ev, cal: best.ev.user_calendar_id }) : null;
  };

  /* ---------------- opening an event */

  /** A mounted class component that has method [name], searched from React's root. */
  function findComponent(name) {
    const root = document.getElementById('root');
    const key = root && Object.keys(root).find((k) => k.indexOf('__reactContainer$') === 0);
    let fiber = key ? root[key] : null;
    const stack = fiber ? [fiber] : [];
    for (let n = 0; stack.length && n < 50000; n++) {
      fiber = stack.pop();
      const s = fiber.stateNode;
      if (s && typeof s === 'object' && typeof s[name] === 'function' && s._isMounted !== false && !(s instanceof Node)) return s;
      if (fiber.sibling) stack.push(fiber.sibling);
      if (fiber.child) stack.push(fiber.child);
    }
    return null;
  }

  async function findEvent(key) {
    for (const db of await accountDbs()) {
      const row = await new Promise((resolve) => {
        try {
          const req = db.transaction('events').objectStore('events').get(key);
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => resolve(null);
        } catch (e) {
          resolve(null);
        }
      });
      db.close();
      if (row && row.event) return row.event;
    }
    return null;
  }

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  /** Opens event [key]; with action "email", then Vimcal's running-late e-mail to its guests. */
  async function openEvent(key, cal, action) {
    if (!key) return 'no-key';
    // Events are stored, so they are there from the start (a short retry covers a busy database);
    // Vimcal's components may still be mounting after a cold start.
    let ev = null;
    for (let i = 0; i < 4 && !ev; i++) {
      ev = await findEvent(key);
      if (!ev) await wait(250);
    }
    if (!ev) return 'not-found';
    let agenda = null;
    for (let i = 0; i < 40 && !agenda; i++) {
      agenda = findComponent('onClickNotification');
      if (!agenda) await wait(500);
    }
    if (!agenda) {
      VAU.warn('reminders', 'open-component-missing');
      return 'no-component';
    }
    const drawers = VAU.mod('drawers');
    if (drawers) drawers.close();
    agenda.onClickNotification(ev, cal || ev.user_calendar_id);
    if (action !== 'email') return 'opened';
    const layout = findComponent('showEmailModal');
    if (!layout) return 'opened-no-email';
    let preview = null;
    for (let i = 0; i < 20 && !preview; i++) {
      await wait(150);
      preview = layout.props && (layout.props.currentPreviewedEvent || layout.props.popupEvent);
    }
    if (!preview) return 'opened-no-preview';
    await layout.showEmailModal(preview, true);
    return 'email';
  }

  if (bridge) {
    bridge.on('notify.open', (msg) => {
      openEvent(msg.key, msg.cal, msg.action).then((how) => VAU.log('info', 'reminders: open ->', how));
    });
    bridge.on('bg.request', () => {
      startScanning();
      sendSchedule();
    });
  }
  if (wanted) VAU.onDomReady(startScanning);

  return {
    scan,
    sendSchedule,
    openEvent,
    findComponent,
    reminderMinutes,
    startOf,
    get times() {
      return lastTimes.slice();
    },
    get scanning() {
      return wanted;
    },
  };
});
