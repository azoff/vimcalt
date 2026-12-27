/* 30-layout: phone layout CSS (layout.css, inlined by tools/build-bundle.sh as VAU.css.layout),
 * card-or-page sizing of dialogs, and the Android back button. [fragile] */
VAU.define('layout', function () {
  VAU.addStyle(VAU.css.layout, 'vau-layout');

  // Note: Vimcal now always renders its calendar-list panel (calendar_list_on_left is hard-wired
  // on in getSettingValue), so the panel and the 256 px offsets it causes are handled in CSS
  // (L1, L9); 35-drawers shows the same panel as an overlay drawer (L11). The device-local
  // settings-storage.isLeftPanelHidden flag only adds a class and does not stop the panel from
  // rendering, so it is left alone.

  // ---- ReactModal dialogs: card or page (layout.css L13 / L13b) ----
  // A dialog is a card when Vimcal itself draws it small (and it fits the screen): confirmations,
  // alerts, pickers, short forms. Nothing here depends on which dialog it is. It is measured in Vimcal's own layout
  // (data-vau-modal="measure" switches the bundle's dialog CSS off for the moment; all of this
  // happens before the frame is painted), by its box, not its scrollHeight, so an open drop-down
  // inside a card (absolutely positioned) does not turn it into a page. Tags are attributes:
  // React rewrites className.
  const MODAL_ATTR = 'data-vau-modal';
  const ACTIONS_ATTR = 'data-vau-actions';
  const CARD_MAX_WIDTH = 560; // px, Vimcal's own size of the dialog box; anything larger is a page
  const CARD_MAX_HEIGHT = 600;
  const modals = document.getElementsByClassName('ReactModal__Content'); // live

  function isPhone() {
    return !!document.querySelector('#layout.app-wrapper-mobile');
  }

  function isTextButton(el) {
    const btn = el.matches('button, [role="button"], input[type="button"], input[type="submit"], .custom-button-box')
      ? el
      : el.children.length === 1 && el.firstElementChild.matches('button, [role="button"], .custom-button-box')
        ? el.firstElementChild
        : null;
    return !!btn && (btn.value || btn.textContent || '').trim().length > 0;
  }

  /** The dialog's row of 2 to 4 labelled buttons (Cancel | … | OK), the last one if several. */
  function actionRow(modal) {
    let found = null;
    for (const el of modal.querySelectorAll('div, footer, section, form')) {
      const n = el.children.length;
      if (n >= 2 && n <= 4 && Array.prototype.every.call(el.children, isTextButton)) found = el;
    }
    return found;
  }

  /** "card" or "page" for a dialog box of this size (Vimcal's own layout, CSS px) on a screen
   * `viewportHeight` high: a card is small and fits the screen with its 16 px margins. */
  function modalKind(width, height, viewportHeight) {
    const fits = width > 0 && height > 0 && width <= CARD_MAX_WIDTH && height <= CARD_MAX_HEIGHT;
    return fits && height <= viewportHeight - 32 ? 'card' : 'page';
  }

  function tagActions(modal) {
    const row = modal.getAttribute(MODAL_ATTR) === 'card' ? actionRow(modal) : null;
    for (const el of modal.querySelectorAll('[' + ACTIONS_ATTR + ']')) if (el !== row) el.removeAttribute(ACTIONS_ATTR);
    if (row && !row.hasAttribute(ACTIONS_ATTR)) row.setAttribute(ACTIONS_ATTR, '');
  }

  /** Tag one dialog "card" or "page" (and a card's button row). Returns the tag. */
  function sizeModal(modal) {
    let kind = 'page';
    try {
      modal.setAttribute(MODAL_ATTR, 'measure');
      kind = modalKind(modal.offsetWidth, modal.offsetHeight, window.innerHeight);
    } catch (e) {
      kind = 'page';
    }
    modal.setAttribute(MODAL_ATTR, kind);
    tagActions(modal);
    return kind;
  }

  // A dialog is measured when it appears and again only when its content is swapped (the children
  // of the dialog box or of its wrapper change: Vimcal reuses one dialog for a chain of
  // questions) or the screen width changes. Not on other changes inside it and not when the
  // viewport height changes: the keyboard must not flip a dialog between card and page.
  let lastWidth = window.innerWidth;
  function sizeModals(records) {
    if (!modals.length || !isPhone()) return;
    for (const modal of Array.from(modals)) {
      const kind = modal.getAttribute(MODAL_ATTR);
      const swapped = !records || (kind !== 'card' && kind !== 'page') || records.some((r) => r.target === modal || r.target === modal.firstElementChild);
      if (swapped) sizeModal(modal);
      else if (records.some((r) => modal.contains(r.target))) tagActions(modal);
    }
  }

  // Runs before the frame is painted, so a dialog never shows in the wrong shape first.
  VAU.onDomReady(() => {
    new MutationObserver(sizeModals).observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', () => {
      if (window.innerWidth === lastWidth) return;
      lastWidth = window.innerWidth;
      sizeModals(null);
    });
    sizeModals(null);
  });

  // Things the back button should close (each closes on Escape), most specific first.
  // [selector, needsVisibleBox]: the side menu slides with a CSS transition, so trust its class.
  const SIDE_MENU = '#side-menu-bar-container.side-menu-bar-on-calendar-home-view';
  const SEARCH = '.search-wrapper.search-view-panel';
  const CLOSABLE = [
    ['.ReactModal__Overlay', true],
    ['.command-center-wrapper', true],
    ['#POP_UP_CONTAINER_ID', true],
    [SEARCH, true],
    ['#event-panel-wrapper.event-panel-on', true],
    [SIDE_MENU, false],
  ];

  function visible(el) {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function openThing() {
    for (const [sel, needsBox] of CLOSABLE) {
      for (const el of document.querySelectorAll(sel)) if (!needsBox || visible(el)) return sel;
    }
    return null;
  }

  // Pickers that open over a form or dialog (layout.css L19). Escape would close the dialog under
  // them as well (and the full-page form then asks whether to discard), so each is closed its own
  // way: the date picker by taking the focus off its field and then its X (the X alone does
  // nothing while the field has the focus), a time list by a press outside it, a drop-down menu by
  // taking the focus off its input.
  const DATE_PICKER = '.event-form-select-date-modal';
  const TIME_PICKER = '.react-datepicker-popper';
  const SELECT_MENU = '[class*="css-"][class$="-menu"]';

  function firstVisible(sel) {
    for (const el of document.querySelectorAll(sel)) if (visible(el)) return el;
    return null;
  }

  /** Close an open date picker, time list or drop-down menu. Returns true if there was one. */
  function closePicker() {
    const active = document.activeElement;
    const focused = !!active && active !== document.body;
    const date = firstVisible(DATE_PICKER);
    if (date) {
      const x = date.querySelector('.monthly-modal-close');
      if (!x && !focused) return false;
      if (focused) active.blur();
      if (x) x.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
      return true;
    }
    if (firstVisible(TIME_PICKER)) {
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
      return true;
    }
    const menu = firstVisible(SELECT_MENU);
    if (menu && focused && menu.parentElement && menu.parentElement.contains(active)) {
      active.blur();
      return true;
    }
    return false;
  }

  /**
   * The keyboard's Next moves the focus to the next field with no key event, and Vimcal closes
   * its date and time pickers on Tab or a tap outside, so they piled up (one per field). When the
   * focus enters a field outside the open pickers, close them first; this runs in the capture
   * phase on document, before React's own focus handler opens the new field's picker.
   */
  function closePickersOnFocusMove(e) {
    const to = e.target;
    if (!(to instanceof Element) || to.closest(DATE_PICKER + ', ' + TIME_PICKER)) return;
    const vis = (sel) => [...document.querySelectorAll(sel)].filter((el) => el.getClientRects().length);
    const dates = vis(DATE_PICKER);
    const times = vis(TIME_PICKER);
    if (!dates.length && !times.length) return;
    for (const d of dates) {
      const x = d.querySelector('.monthly-modal-close');
      if (x) x.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
    }
    if (times.length) document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
  }
  document.addEventListener('focusin', closePickersOnFocusMove, true);

  /** Close the top-most panel/modal/menu. Returns true if something was open. */
  function back() {
    const vs = VAU.api['view-switcher'];
    if (vs && vs.sheetOpen) {
      vs.closeSheet();
      return true;
    }
    if (closePicker()) return true;
    const sel = openThing();
    // An opened search result is a page over the results: back returns to the list.
    const search = VAU.mod('search');
    if (sel === SEARCH && search && search.closeDetail()) return true;
    const drawers = VAU.mod('drawers');
    // Anything above the calendar-list drawer goes first, then the drawer, then the side menu.
    if (drawers && drawers.calendarsOpen && (!sel || sel === SIDE_MENU)) {
      drawers.closeCalendars();
      return true;
    }
    if (!sel) return false;
    // A dialog listens for Escape on its own box: if the focus is elsewhere (e.g. after a picker
    // inside it was closed), send it there.
    const top = sel === '.ReactModal__Overlay' ? modals[modals.length - 1] : null;
    VAU.pressEscape(top && !top.contains(document.activeElement) ? top : undefined);
    return true;
  }

  // Edge to edge (shell 1.6+): the system-bar sizes come with the boot config and on every change.
  VAU.setInsets(VAU.boot.insets);
  const bridge = VAU.mod('bridge');
  if (bridge) bridge.on('insets', (msg) => VAU.setInsets(msg));

  // The page now sits under the system bars: tell the shell whether their icons go on a dark page.
  let lastDark = null;
  function reportBars() {
    try {
      const m = getComputedStyle(document.body).backgroundColor.match(/\d+(\.\d+)?/g);
      if (!m || m.length < 3 || (m.length > 3 && Number(m[3]) === 0)) return;
      const dark = 0.299 * m[0] + 0.587 * m[1] + 0.114 * m[2] < 128;
      if (dark !== lastDark && bridge) {
        lastDark = dark;
        bridge.post('bars', { dark });
      }
    } catch (e) {
      /* no body yet */
    }
  }
  if (bridge && VAU.boot.shellVersion) {
    VAU.onDomReady(reportBars);
    setInterval(reportBars, 2000);
  }
  if (bridge) {
    bridge.on('back', (msg) => {
      let handled = false;
      try {
        handled = back();
      } catch (e) {
        handled = false;
      }
      bridge.post('back.result', { re: msg.id, handled });
    });
  }

  return { back, openThing, closePicker, SIDE_MENU, sizeModal, sizeModals, modalKind, actionRow };
});
