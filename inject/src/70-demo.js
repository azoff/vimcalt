/* 70-demo: demo mode for screenshots. Off unless localStorage["vau:config"].demo === true
 * (or the shell sends `demo.set {on}`). [fragile]
 *
 * Everything personal that is visible is replaced on render, before paint (a MutationObserver
 * runs before the frame is drawn): event titles, calendar names, people, e-mail addresses,
 * links, avatars. In event panels (the full-page form and its scheduling assistant included),
 * search and the agenda, text that is not recognised as a
 * date/time is overwritten with filler of the same length and blurred, so a screenshot holds
 * nothing to read back out of the blur. Field values are blurred. Display only: nothing is
 * sent anywhere and the account is never touched.
 *
 * VAU.demoText holds the pure text functions (tested in inject/test/cases.js). */
VAU.demoText = (function () {
  const TITLES = ['Standup', 'Focus time', 'Lunch', '1:1', 'Design review', 'Gym', 'Planning', 'Team sync', 'Coffee chat', 'Project check-in', 'Deep work', 'Demo', 'Retro', 'Workshop', 'Office hours', 'Commute'];
  const CALENDARS = ['Work', 'Personal', 'Family', 'Holidays', 'Birthdays', 'Travel', 'Fitness', 'Side project'];
  const PEOPLE = ['Alex Example', 'Sam Sample', 'Jo Placeholder', 'Kim Demo', 'Pat Test', 'Robin Mock'];
  const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
  const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"']+/gi;
  const EXAMPLE_URL = 'https://example.com';
  const EXAMPLE_EMAIL = 'you@example.com';
  const FILLER = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor ';
  const TIME_WORDS = /^(?:am|pm|a|p|to|at|on|in|and|all|day|today|tomorrow|yesterday|now|min|mins|minute|minutes|hr|hrs|hour|hours|h|m|d|days|week|weeks|wk|month|year|every|daily|weekly|monthly|until|from|next|last|up|no|events?|gmt|utc|[a-z]{2,4}t|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday|jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december|st|nd|rd|th)$/;

  /** Stable 32-bit FNV-1a hash of a string. */
  function hash(s) {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
  }

  /** The same input always maps to the same entry of `list`. */
  function pick(list, original) {
    return list[hash(String(original).trim().toLowerCase()) % list.length];
  }

  /** True if `text` has no letters, or only date/time words (safe to leave on screen). */
  function isTimeish(text) {
    const words = String(text).toLowerCase().match(/\p{L}+/gu);
    if (!words) return true;
    return words.every((w) => TIME_WORDS.test(w));
  }

  /** E-mail addresses and links replaced by fixed examples. */
  function scrub(text) {
    return String(text).replace(URL_RE, EXAMPLE_URL).replace(EMAIL, EXAMPLE_EMAIL);
  }

  /** True if scrubbed text holds only the fixed examples and date/time words (safe to show). */
  function isSafe(text) {
    return isTimeish(String(text).split(EXAMPLE_URL).join(' ').split(EXAMPLE_EMAIL).join(' '));
  }

  /** Meaningless text as long as `text` (outer white space kept): what sits under the blur. */
  function filler(text) {
    const t = String(text);
    const lead = t.match(/^\s*/)[0];
    const core = t.slice(lead.length).replace(/\s+$/, '');
    const trail = t.slice(lead.length + core.length);
    let out = '';
    while (out.length < core.length) out += FILLER;
    return lead + out.slice(0, core.length).replace(/ $/, 'm') + trail;
  }

  /** Replacement for a text of the given kind: "title" | "calendar" | "person" | "self". */
  function replace(kind, original) {
    const t = String(original);
    if (!/\S/.test(t) || isTimeish(t)) return t;
    const lead = t.match(/^\s*/)[0];
    const trail = t.match(/\s*$/)[0];
    let out;
    if (kind === 'title') out = pick(TITLES, t);
    else if (kind === 'calendar') out = EMAIL.test(t) ? 'you@example.com' : pick(CALENDARS, t);
    else if (kind === 'person') out = pick(PEOPLE, t);
    else out = t.indexOf('@') !== -1 ? 'you@example.com' : 'You';
    EMAIL.lastIndex = 0;
    return lead + out + trail;
  }

  return { TITLES, CALENDARS, PEOPLE, hash, pick, isTimeish, isSafe, scrub, filler, replace };
})();

VAU.define('demo', function () {
  const T = VAU.demoText;
  const ROOT_CLASS = 'vau-demo';
  const BLUR_CLASS = 'vau-demo-blur';
  // First match wins (closest() from the text node's parent). kind "opaque": filler + blur for what is not a date/time.
  const RULES = [
    ['[id^="vau-"]', 'keep'],
    ['.rbc-event, .rbc-show-more, .agenda-next-event-summary, .expanded-event-header-has-title', 'title'],
    // The "Starts in N mins" pop-up at the bottom names the next event.
    ['.left-position-center-hover-upcoming-events', 'title'],
    ['.truncate-resource-title, .rbc-row-resource', 'person'],
    ['.side-menu-calendar-calendar-text, .react-calendar, .up-next-section, .monthly-modal-title', 'keep'],
    // Scheduling assistant: the people column (one name or address per row).
    ['.scheduling-assistant-wrapper .cell-height .truncate', 'person'],
    ['.calendar-list-container', 'calendar'],
    ['.side-menu-contacts-wrapper, #view-accounts-button', 'self'],
    ['#settings_modal-id img + span, #settings_modal-id .truncate', 'self'],
    // "Email guests" / "Send reminder": the From line names the account owner.
    ['.email-from-line, .send-reminder__from-line', 'self'],
    ['.expanded-event-main-pane > .flex.justify-end, .event-form-section-header, #vau-search-bar', 'keep'],
    // The full-page form's tabs (Event | Scheduling Assistant).
    ['#event-form-full-page > .flex.justify-between', 'keep'],
    ['#POP_UP_CONTAINER_ID, #event-panel-wrapper, #event-form-full-page, .scheduling-assistant-wrapper, .search-view-panel, .render-agenda-content, .command-center-wrapper [class*="event"]', 'opaque'],
  ];
  const AVATAR =
    "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 40 40'%3E%3Ccircle cx='20' cy='20' r='20' fill='%236b7a99'/%3E%3Ctext x='20' y='26' font-family='sans-serif' font-size='17' fill='white' text-anchor='middle'%3EA%3C/text%3E%3C/svg%3E\")";
  const done = new WeakMap(); // text node -> the replacement we wrote
  const stats = { replaced: 0, blurred: 0 };
  let observer = null;
  let on = false;

  function kindOf(el) {
    for (const [sel, kind] of RULES) if (el.closest(sel)) return kind;
    return null;
  }

  function fixText(node) {
    const el = node.parentElement;
    if (!el || /^(SCRIPT|STYLE|NOSCRIPT|TEXTAREA)$/.test(el.tagName)) return;
    const text = node.nodeValue;
    if (!text || !/\S/.test(text) || done.get(node) === text) return;
    const kind = kindOf(el);
    let out = text;
    if (kind === 'keep') return;
    if (kind === 'opaque') {
      out = T.scrub(text);
      if (!T.isSafe(out)) {
        out = T.filler(out);
        if (!el.classList.contains(BLUR_CLASS)) {
          el.classList.add(BLUR_CLASS);
          stats.blurred++;
        }
      }
    } else if (kind) out = T.replace(kind, text);
    else out = T.scrub(text);
    if (out !== text) {
      done.set(node, out);
      node.nodeValue = out;
      stats.replaced++;
    } else done.set(node, text);
  }

  function sweep(root) {
    if (!root) return;
    if (root.nodeType === 3) return fixText(root);
    if (root.nodeType !== 1 && root.nodeType !== 9) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) fixText(n);
    if (root.nodeType === 1) {
      for (const e of root.querySelectorAll('.rbc-event[title], .rbc-event [title]')) e.removeAttribute('title');
    }
  }

  function start() {
    if (on) return;
    on = true;
    const attach = () => {
      const root = document.documentElement;
      if (!root) return false;
      root.classList.add(ROOT_CLASS);
      return true;
    };
    VAU.addStyle(
      [
        `html.${ROOT_CLASS} .${BLUR_CLASS}{filter:blur(5px)!important;user-select:none}`,
        `html.${ROOT_CLASS} input:not([type=checkbox]):not([type=radio]),html.${ROOT_CLASS} textarea,html.${ROOT_CLASS} [contenteditable=true],`,
        `html.${ROOT_CLASS} [class*="singleValue"],html.${ROOT_CLASS} [class*="multiValue"],html.${ROOT_CLASS} [class*="multi-value"],html.${ROOT_CLASS} [class*="single-value"]`,
        '{color:transparent!important;text-shadow:0 0 9px rgba(128,128,128,.9)!important;caret-color:transparent}',
        // Every picture that is not part of Vimcal's own app shell is somebody's avatar or attachment.
        `html.${ROOT_CLASS} img:not([src^="/"]):not([src^="data:image/svg"]):not([src^="https://calendar.vimcal.com/"]),`,
        `html.${ROOT_CLASS} img.profile-picture-circle{content:${AVATAR}!important}`,
        `html.${ROOT_CLASS} [style*="background-image"]:not([id^="vau-"]){background-image:none!important}`,
      ].join(''),
      'vau-demo-style'
    );
    observer = new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === 'characterData') fixText(r.target);
        else for (const n of r.addedNodes) sweep(n);
      }
    });
    observer.observe(document, { childList: true, subtree: true, characterData: true });
    if (!attach()) VAU.onDomReady(attach);
    sweep(document);
    VAU.onDomReady(() => sweep(document));
  }

  /** Turn demo mode on (live) or off (reloads: the original texts are not kept anywhere). */
  function set(value) {
    const want = !!value;
    VAU.setConfig({ demo: want });
    if (want) start();
    else if (on) location.reload();
    return want;
  }

  if (VAU.config.demo === true) start();
  const bridge = VAU.mod('bridge');
  if (bridge) bridge.on('demo.set', (msg) => set(!!msg.on));

  return {
    set,
    stats,
    sweep: () => sweep(document),
    get on() {
      return on;
    },
  };
});
