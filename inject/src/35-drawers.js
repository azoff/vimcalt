/* 35-drawers: the two side menus on a phone: Vimcal's side menu on the left, the calendar list
 * on the right. [fragile]
 *
 *   calendars  Vimcal's calendar-list panel (mini month, agenda, calendar list). It is always
 *              rendered but hidden by layout.css L1; html.vau-cal-open shows it as an overlay
 *              drawer on the right (L11). Opened by the toolbar button added here or a
 *              swipe in from the right edge.
 *   menu       Vimcal's own side menu (#side-menu-bar-container), opened by "clicking" its
 *              hamburger (or a swipe in from the left edge) and closed with Escape, so
 *              Vimcal's state stays in charge.
 * Only one is open at a time. */
VAU.define('drawers', function () {
  const PANEL = '#layout.app-wrapper-mobile .calendar-home-view > .side-panel-container';
  const MENU_OPEN = '#side-menu-bar-container.side-menu-bar-on-calendar-home-view';
  const HAMBURGER = '#layout.app-wrapper-mobile .side-bar-menu-icon-weekly-toolbar';
  const HOST = '#layout.app-wrapper-mobile .weekly-calendar-toolbar-navigation';
  const OPEN_CLASS = 'vau-cal-open';

  VAU.addStyle(
    [
      '#vau-cal-button{display:inline-flex;align-items:center;justify-content:center;min-width:34px;height:44px;',
      'margin:0;padding:0;border:0;background:transparent;color:inherit;cursor:pointer;flex:none;opacity:.85;',
      '-webkit-tap-highlight-color:transparent}',
    ].join(''),
    'vau-drawers-style'
  );

  function panel() {
    return document.querySelector(PANEL);
  }

  // <html> does not exist yet when the bundle runs at document start; look it up when needed.
  function root() {
    return document.documentElement;
  }

  function calendarsOpen() {
    return !!root() && root().classList.contains(OPEN_CLASS);
  }

  function menuOpen() {
    return !!document.querySelector(MENU_OPEN);
  }

  /** Which drawer is open: "calendars" | "menu" | null. */
  function state() {
    if (calendarsOpen()) return 'calendars';
    return menuOpen() ? 'menu' : null;
  }

  function closeCalendars() {
    if (root()) root().classList.remove(OPEN_CLASS);
    button.setAttribute('aria-expanded', 'false');
  }

  function closeMenu() {
    if (menuOpen()) VAU.pressEscape();
  }

  /** Show the calendar list. False if Vimcal did not render the panel (nothing to show). */
  function openCalendars() {
    if (!panel()) return false;
    closeMenu();
    root().classList.add(OPEN_CLASS);
    button.setAttribute('aria-expanded', 'true');
    return true;
  }

  /** Open Vimcal's side menu through its own hamburger. False if the hamburger is missing. */
  function openMenu() {
    closeCalendars();
    if (menuOpen()) return true;
    const host = document.querySelector(HAMBURGER);
    if (!host) return false;
    // The click handler sits on an inner wrapper; click the deepest node so it bubbles through.
    (host.querySelector('svg') || host.firstElementChild || host).dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, view: window })
    );
    return true;
  }

  function close() {
    const s = state();
    if (s === 'calendars') closeCalendars();
    else if (s === 'menu') closeMenu();
    return !!s;
  }

  /* While the drawer is open the calendar behind it must not react: a tap there only closes
   * the drawer. Window capture runs before React's and react-big-calendar's own listeners. */
  function outside(target) {
    if (!calendarsOpen() || !(target instanceof Element)) return false;
    const p = panel();
    if (!p) {
      closeCalendars(); // the panel went away under us
      return false;
    }
    return !p.contains(target) && !!target.closest('.calendar-home-view');
  }
  for (const type of ['touchstart', 'pointerdown', 'mousedown', 'mouseup', 'click']) {
    window.addEventListener(
      type,
      (e) => {
        if (!outside(e.target)) return;
        e.stopPropagation();
        if (type !== 'click') return;
        e.preventDefault();
        closeCalendars();
      },
      { capture: true, passive: type !== 'click' }
    );
  }
  // A tap inside the drawer that jumps to a date or opens something: get out of its way.
  window.addEventListener(
    'click',
    (e) => {
      if (!calendarsOpen() || !(e.target instanceof Element)) return;
      const p = panel();
      if (!p || !p.contains(e.target)) return;
      if (e.target.closest('.react-calendar__tile')) return void setTimeout(closeCalendars, 0);
      setTimeout(() => {
        const layout = VAU.mod('layout');
        const open = layout && layout.openThing();
        if (open && open !== layout.SIDE_MENU) closeCalendars();
      }, 300);
    },
    true
  );
  VAU.onRoute((path) => {
    if (path !== '/home') closeCalendars();
  });

  /* ---------------- toolbar button */

  const button = document.createElement('button');
  button.id = 'vau-cal-button';
  button.type = 'button';
  button.setAttribute('aria-label', 'Calendars');
  button.setAttribute('aria-expanded', 'false');
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  for (const [k, v] of [['width', '20'], ['height', '20'], ['viewBox', '0 0 20 20'], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '1.6'], ['stroke-linecap', 'round'], ['aria-hidden', 'true']]) svg.setAttribute(k, v);
  const path = document.createElementNS(NS, 'path');
  // Three rows of "check box + label": a calendar list.
  path.setAttribute('d', 'M3 4.5h2v2H3zM3 9h2v2H3zM3 13.5h2v2H3zM8.5 5.5H17M8.5 10H17M8.5 14.5H17');
  svg.appendChild(path);
  button.appendChild(svg);
  button.addEventListener('click', (e) => {
    e.stopPropagation();
    e.preventDefault();
    if (calendarsOpen()) closeCalendars();
    else openCalendars();
  });
  // Last but one, next to the avatar: the drawer it opens comes in from that side.
  VAU.keepIn(button, HOST, (host, el) => {
    const avatar = host.querySelector(':scope > #view-accounts-button');
    host.insertBefore(el, avatar || null);
  });

  return {
    state,
    openCalendars,
    closeCalendars,
    openMenu,
    closeMenu,
    close,
    get calendarsOpen() {
      return calendarsOpen();
    },
    get menuOpen() {
      return menuOpen();
    },
  };
});
