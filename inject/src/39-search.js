/* 39-search: the search view on a phone. [fragile]
 *
 * Vimcal's search is two columns: the results list and a preview of the selected result (the
 * selection follows the mouse, and the first load selects a result by itself). A click on a
 * result leaves search and opens the event in the calendar. On a phone there is room for one
 * column, so layout.css (L9) shows the list only, and this module turns a tap on a result into
 * "show its preview as a full-screen page": the row is selected the way a mouse would (a
 * mouseover, which is what React derives onMouseEnter from), html.vau-search-detail shows the
 * preview column over the list, and a bar offers "Results" (back to the untouched list) and
 * "Open in calendar" (Vimcal's own click). Back closes the page first, then the search. */
VAU.define('search', function () {
  const PANEL = '#layout.app-wrapper-mobile .search-view-panel';
  const ROW = '.search-result-bar';
  const DETAIL_CLASS = 'vau-search-detail';
  const BAR_ID = 'vau-search-bar';
  let row = null; // the result whose preview is open
  let passThrough = false;

  VAU.addStyle(
    [
      `#${BAR_ID}{display:none;position:absolute;top:0;left:0;right:0;z-index:3;box-sizing:border-box;align-items:center;justify-content:space-between;`,
      'height:calc(48px + env(safe-area-inset-top));padding:env(safe-area-inset-top) calc(4px + env(safe-area-inset-right)) 0 calc(4px + env(safe-area-inset-left))}',
      `html.${DETAIL_CLASS} #${BAR_ID}{display:flex}`,
      `#${BAR_ID} button{display:inline-flex;align-items:center;gap:6px;min-width:44px;min-height:44px;margin:0;padding:0 12px;border:0;border-radius:8px;`,
      'background:transparent;color:inherit;font:inherit;font-size:14px;font-weight:400;cursor:pointer;-webkit-tap-highlight-color:transparent}',
      `#${BAR_ID} button:active{background:rgba(128,128,128,.2)}`,
      `#${BAR_ID} svg{flex:none}`,
    ].join(''),
    'vau-search-style'
  );

  function panel() {
    return document.querySelector(PANEL);
  }

  function bar(host) {
    let el = host.querySelector('#' + BAR_ID);
    if (el) return el;
    el = document.createElement('div');
    el.id = BAR_ID;
    el.innerHTML =
      '<button type="button" data-vau="results"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg><span>Results</span></button>' +
      '<button type="button" data-vau="calendar"><span>Open in calendar</span></button>';
    host.appendChild(el);
    return el;
  }

  function isOpen() {
    return document.documentElement.classList.contains(DETAIL_CLASS);
  }

  /** Show the preview of `el` (a result row) as a full-screen page. */
  function openDetail(el) {
    const host = panel();
    if (!host || !el || !host.contains(el)) return false;
    row = el;
    // Select it the way a pointer would; relatedTarget outside the row makes React fire onMouseEnter.
    el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true, relatedTarget: document.body }));
    const active = document.activeElement;
    if (active && host.contains(active) && typeof active.blur === 'function') active.blur(); // keyboard down
    bar(host);
    document.documentElement.classList.add(DETAIL_CLASS);
    const pane = host.querySelector(':scope > .side-panel-container');
    if (pane) pane.scrollTop = 0;
    return true;
  }

  /** Back to the results list (scroll position and query untouched). Returns true if a page was open. */
  function closeDetail() {
    row = null;
    if (!isOpen()) return false;
    document.documentElement.classList.remove(DETAIL_CLASS);
    return true;
  }

  /** Vimcal's own click on the open result: leaves search and shows the event in the calendar. */
  function openInCalendar() {
    const el = row;
    closeDetail();
    if (!el || !el.isConnected) return false;
    passThrough = true;
    try {
      el.click();
    } finally {
      passThrough = false;
    }
    return true;
  }

  document.addEventListener(
    'click',
    (e) => {
      if (passThrough || !(e.target instanceof Element)) return;
      const host = panel();
      if (!host || !host.contains(e.target)) return;
      const button = e.target.closest('#' + BAR_ID + ' button');
      if (button) {
        e.preventDefault();
        e.stopPropagation();
        if (button.getAttribute('data-vau') === 'calendar') openInCalendar();
        else closeDetail();
        return;
      }
      const hit = e.target.closest(ROW);
      if (!hit) return;
      e.preventDefault();
      e.stopPropagation(); // before React's root listener: Vimcal's click would leave search
      openDetail(hit);
    },
    true
  );

  // A new query means a new list; the open page (if any) no longer belongs to it.
  document.addEventListener(
    'input',
    (e) => {
      if (isOpen() && e.target instanceof Element && e.target.closest(PANEL)) closeDetail();
    },
    true
  );

  // Leaving search by any route (Escape, close button, Vimcal's own navigation) drops the state.
  VAU.onDomReady(() => {
    new MutationObserver(() => {
      if (isOpen() && !panel()) closeDetail();
    }).observe(document.getElementById('root') || document.body, { childList: true, subtree: true });
  });

  return {
    openDetail,
    closeDetail,
    openInCalendar,
    get detailOpen() {
      return isOpen();
    },
  };
});
