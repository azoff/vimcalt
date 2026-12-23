/* 40-view-switcher: Vimcal hides its view selector in mobile mode; add a compact button to the
 * toolbar that opens a Day / 4 days / Week / Month sheet. [fragile]
 *
 * A choice is applied with the page's own hotkey (Mousetrap binds d / 4 / w / m on document),
 * so Vimcal runs its normal view-change path; the resulting settings PATCH is captured by
 * local-settings and never leaves the phone. If no capture is seen (hotkeys changed), fall back
 * to writing the phone override and reloading. */
VAU.define('view-switcher', function () {
  const VIEWS = [
    { value: 'day', label: 'Day', short: 'Day', key: 'd', code: 'KeyD', keyCode: 68 },
    { value: '4_day', label: '4 days', short: '4D', key: '4', code: 'Digit4', keyCode: 52 },
    { value: 'week', label: 'Week', short: 'Wk', key: 'w', code: 'KeyW', keyCode: 87 },
    { value: 'month', label: 'Month', short: 'Mo', key: 'm', code: 'KeyM', keyCode: 77 },
  ];
  const HOST_SELECTOR = '#layout.app-wrapper-mobile .weekly-calendar-toolbar-navigation';
  const CONFIRM_MS = 1500;

  VAU.addStyle(
    [
      '#vau-view-button{display:inline-flex;align-items:center;justify-content:center;gap:2px;min-width:44px;height:44px;',
      'margin:0;padding:0 2px;border:0;background:transparent;color:inherit;font:inherit;font-size:13px;',
      'font-weight:500;cursor:pointer;-webkit-tap-highlight-color:transparent;flex:none;white-space:nowrap}',
      '#vau-view-button>span{border:1px solid currentColor;border-radius:6px;padding:3px 6px;opacity:.85}',
      '#vau-view-sheet{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:flex-end;',
      'background:rgba(0,0,0,.35);-webkit-tap-highlight-color:transparent}',
      '#vau-view-sheet>div{width:100%;padding:8px 0 calc(8px + env(safe-area-inset-bottom));border-radius:14px 14px 0 0;',
      'background:#fff;color:#111;box-shadow:0 -4px 24px rgba(0,0,0,.25);font:15px/1.2 system-ui,sans-serif}',
      '#vau-view-sheet button{display:flex;width:100%;align-items:center;justify-content:space-between;min-height:52px;',
      'padding:0 24px;border:0;background:transparent;color:inherit;font:inherit;text-align:left}',
      '#vau-view-sheet button[aria-checked=true]{font-weight:600}',
      '#vau-view-sheet button[aria-checked=true]::after{content:"\\2713"}',
      '@media (prefers-color-scheme: dark){#vau-view-sheet>div{background:#26262b;color:#eee}}',
      'html.vau-dark #vau-view-sheet>div{background:#26262b;color:#eee}',
      'html.vau-light #vau-view-sheet>div{background:#fff;color:#111}',
    ].join(''),
    'vau-view-style'
  );

  function currentView() {
    const ls = VAU.mod('local-settings');
    if (ls && ls.overrides.calendar_view) return ls.overrides.calendar_view;
    const store = VAU.readJSON('master-account-storage', null);
    const s = store && store.state && store.state.masterAccount && store.state.masterAccount.settings;
    return (s && s.calendar_view) || null;
  }

  function viewInfo(value) {
    return VIEWS.find((v) => v.value === value) || null;
  }

  function pressKey(v) {
    const target = document.body || document.documentElement;
    const base = { key: v.key, code: v.code, bubbles: true, cancelable: true, composed: true };
    const charCode = v.key.charCodeAt(0);
    const seq = [
      ['keydown', v.keyCode, 0],
      ['keypress', charCode, charCode],
      ['keyup', v.keyCode, 0],
    ];
    for (const [type, code, cc] of seq) {
      const ev = new KeyboardEvent(type, Object.assign({ keyCode: code, which: code, charCode: cc }, base));
      // Older engines ignore legacy fields in the init dict; Mousetrap reads `which`.
      for (const [k, val] of [['keyCode', code], ['which', code], ['charCode', cc]]) {
        if (ev[k] !== val) Object.defineProperty(ev, k, { get: () => val });
      }
      target.dispatchEvent(ev);
    }
  }

  /** Switch the calendar to `value` ("day" | "4_day" | "week" | "month"). Resolves with how. */
  function setView(value) {
    const v = viewInfo(value);
    if (!v) return Promise.resolve('invalid');
    if (currentView() === value && document.querySelector('#main-calendar-id')) return Promise.resolve('unchanged');
    const ls = VAU.mod('local-settings');
    return new Promise((resolve) => {
      let done = false;
      let unsubscribe = null;
      const finish = (how) => {
        if (done) return;
        done = true;
        if (unsubscribe) unsubscribe();
        resolve(how);
      };
      if (ls) {
        unsubscribe = ls.onCapture((keys) => {
          if (keys.indexOf('calendar_view') !== -1) finish('hotkey');
        });
      }
      pressKey(v);
      setTimeout(() => {
        if (done) return;
        if (ls && ls.overrides.calendar_view === value) return finish('hotkey');
        // Fallback: persist the choice locally and reload.
        if (ls) ls.set('calendar_view', value);
        VAU.log('info', 'view hotkey not observed; reloading with local override');
        finish('reload');
        location.reload();
      }, CONFIRM_MS);
    });
  }

  /* ---------------- UI */

  let sheet = null;
  function closeSheet() {
    if (sheet) sheet.remove();
    sheet = null;
  }
  function openSheet() {
    closeSheet();
    const dark = isDark();
    document.documentElement.classList.toggle('vau-dark', dark === true);
    document.documentElement.classList.toggle('vau-light', dark === false);
    const cur = currentView();
    sheet = document.createElement('div');
    sheet.id = 'vau-view-sheet';
    sheet.setAttribute('role', 'dialog');
    const panel = document.createElement('div');
    panel.setAttribute('role', 'radiogroup');
    for (const v of VIEWS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(v.value === cur));
      b.textContent = v.label;
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        closeSheet();
        setView(v.value).then(refreshButton);
      });
      panel.appendChild(b);
    }
    sheet.appendChild(panel);
    sheet.addEventListener('click', closeSheet);
    // Swallow keys so Vimcal's hotkeys don't fire under the sheet.
    sheet.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeSheet();
      e.stopPropagation();
    });
    document.body.appendChild(sheet);
  }

  function isDark() {
    try {
      const bg = getComputedStyle(document.querySelector('#layout') || document.body).backgroundColor;
      const m = bg.match(/\d+(\.\d+)?/g);
      if (!m || m.length < 3 || (m.length > 3 && Number(m[3]) === 0)) return null;
      return 0.299 * m[0] + 0.587 * m[1] + 0.114 * m[2] < 128;
    } catch (e) {
      return null;
    }
  }

  const button = document.createElement('button');
  button.id = 'vau-view-button';
  button.type = 'button';
  button.setAttribute('aria-label', 'Calendar view');
  const label = document.createElement('span');
  button.appendChild(label);
  button.addEventListener('click', (e) => {
    e.stopPropagation();
    e.preventDefault();
    openSheet();
  });

  function refreshButton() {
    const v = viewInfo(currentView());
    label.textContent = v ? v.short : 'View';
  }

  function ensureButton() {
    const host = document.querySelector(HOST_SELECTOR);
    if (!host) return;
    if (button.parentNode !== host) {
      refreshButton();
      host.insertBefore(button, host.firstChild);
    }
  }

  let scheduled = false;
  VAU.onDomReady(() => {
    ensureButton();
    // Belt and braces for missed mutations (cheap: one querySelector every 2 s).
    setInterval(() => {
      if (!button.isConnected) ensureButton();
    }, 2000);
    new MutationObserver(() => {
      if (scheduled || (button.isConnected && button.parentNode && button.parentNode.matches(HOST_SELECTOR))) return;
      scheduled = true;
      // setTimeout, not requestAnimationFrame: rAF stalls while the WebView is hidden.
      setTimeout(() => {
        scheduled = false;
        ensureButton();
      }, 50);
    }).observe(document.body, { childList: true, subtree: true });
  });

  const ls = VAU.mod('local-settings');
  if (ls) ls.onCapture(() => setTimeout(refreshButton, 0));

  const bridge = VAU.mod('bridge');
  if (bridge) bridge.on('view.set', (msg) => setView(msg.view).then(refreshButton));

  return { setView, currentView, closeSheet, get sheetOpen() { return !!sheet; } };
});
