/* 30-layout: phone layout CSS (layout.css, inlined by tools/build-bundle.sh as VAU.css.layout)
 * and the Android back button. [fragile] */
VAU.define('layout', function () {
  VAU.addStyle(VAU.css.layout, 'vau-layout');

  // Note: Vimcal now always renders its calendar-list panel (calendar_list_on_left is hard-wired
  // on in getSettingValue), so the panel and the 256 px offsets it causes are handled in CSS
  // (L1, L9). The device-local settings-storage.isLeftPanelHidden flag only adds a class and
  // does not stop the panel from rendering, so it is left alone.

  // Things the back button should close (each closes on Escape), most specific first.
  // [selector, needsVisibleBox]: the side menu slides with a CSS transition, so trust its class.
  const CLOSABLE = [
    ['.ReactModal__Overlay', true],
    ['#POP_UP_CONTAINER_ID', true],
    ['.search-wrapper.search-view-panel', true],
    ['#event-panel-wrapper.event-panel-on', true],
    ['#side-menu-bar-container.side-menu-bar-on-calendar-home-view', false],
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

  function pressEscape() {
    const init = { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true, composed: true };
    const target = document.activeElement && document.activeElement !== document.body ? document.activeElement : document;
    for (const type of ['keydown', 'keyup']) {
      const ev = new KeyboardEvent(type, init);
      for (const [k, v] of [['keyCode', 27], ['which', 27]]) {
        if (ev[k] !== v) Object.defineProperty(ev, k, { get: () => v });
      }
      target.dispatchEvent(ev);
    }
  }

  /** Close the top-most panel/modal/menu. Returns true if something was open. */
  function back() {
    const vs = VAU.api['view-switcher'];
    if (vs && vs.sheetOpen) {
      vs.closeSheet();
      return true;
    }
    const sel = openThing();
    if (!sel) return false;
    pressEscape();
    return true;
  }

  const bridge = VAU.mod('bridge');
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

  return { back, openThing };
});
