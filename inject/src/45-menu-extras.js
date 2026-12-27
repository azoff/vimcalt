/* 45-menu-extras: "Settings", Vimcalt's settings, a test notification and the Vimcalt version line
 * at the bottom of Vimcal's side menu. [fragile]
 *
 * Settings opens Vimcal's own settings modal the way the desktop does: its Ctrl+, hotkey
 * (Mousetrap on document; Cmd+, on a Mac). If no modal shows up, the open method is called on the
 * page's layout component (found through React's fiber).
 * The version line opens the project page in the external browser (bridge `open.external`). */
VAU.define('menu-extras', function () {
  const HOST = '#side-menu-bar-container .menu-bar .menu-bar-wrapper';
  const SETTINGS_MODAL = '#settings_modal-id';
  const REPO_URL = 'https://github.com/azoff/vimcalt';

  VAU.addStyle(
    [
      '#vau-menu-extras{padding-bottom:8px}',
      '#vau-menu-extras .side-menu-toolbar-list-item{min-height:40px;align-items:center;cursor:pointer;-webkit-tap-highlight-color:transparent}',
      '#vau-menu-version .side-menu-description-text{font-size:11px;opacity:.6}',
    ].join(''),
    'vau-menu-extras-style'
  );

  /** "Vimcalt v<shell>/<bundle>", or "Vimcalt v<bundle>" without a native shell version. */
  function versionLabel(shellVersion, bundleVersion) {
    const shell = typeof shellVersion === 'string' ? shellVersion.trim().replace(/^v/i, '') : '';
    return 'Vimcalt v' + (shell ? shell + '/' : '') + bundleVersion;
  }

  function comma(mods) {
    const target = document.body || document.documentElement;
    for (const type of ['keydown', 'keyup']) {
      const ev = new KeyboardEvent(type, Object.assign({ key: ',', code: 'Comma', keyCode: 188, which: 188, bubbles: true, cancelable: true, composed: true }, mods));
      for (const k of ['keyCode', 'which']) if (ev[k] !== 188) Object.defineProperty(ev, k, { get: () => 188 });
      target.dispatchEvent(ev);
    }
  }

  function settingsOpen() {
    return !!document.querySelector(SETTINGS_MODAL);
  }

  function openViaComponent() {
    const start = document.getElementById('layout');
    const key = start && Object.keys(start).find((k) => k.indexOf('__reactFiber$') === 0);
    let fiber = key ? start[key] : null;
    for (let i = 0; fiber && i < 60; i++, fiber = fiber.return) {
      const node = fiber.stateNode;
      if (node && typeof node === 'object' && typeof node.openSettingsModal === 'function') {
        node.openSettingsModal();
        return true;
      }
    }
    return false;
  }

  /** Open Vimcal's settings. Resolves with how: "open" | "hotkey" | "component" | "failed". */
  function openSettings() {
    if (settingsOpen()) return Promise.resolve('open');
    const drawers = VAU.mod('drawers');
    if (drawers) drawers.close();
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    // After the side menu's Escape has been handled.
    return wait(60)
      .then(() => {
        comma({ ctrlKey: true });
        return wait(350);
      })
      .then(() => {
        if (settingsOpen()) return 'hotkey';
        comma({ metaKey: true });
        return wait(350).then(() => {
          if (settingsOpen()) return 'hotkey';
          let ok = false;
          try {
            ok = openViaComponent();
          } catch (e) {
            ok = false;
          }
          if (!ok) VAU.warn('menu-extras', 'settings-not-opened');
          return ok ? 'component' : 'failed';
        });
      });
  }

  function openRepo() {
    const bridge = VAU.mod('bridge');
    if (bridge) bridge.post('open.external', { url: REPO_URL });
    else window.open(REPO_URL, '_blank', 'noopener');
  }

  // Vimcalt's own settings (updates, sign-in method, reset): a native dialog.
  function openAppSettings() {
    const bridge = VAU.mod('bridge');
    if (bridge) bridge.post('open.settings', {});
  }

  /* Send a notification through window.Notification, the same path Vimcal's reminders take
   * (Push.js -> Notification shim -> notify.show -> Android). The row's label says what happened. */
  const TEST_LABEL = 'Send a test notification';
  function testNotification(row) {
    const label = row.querySelector('.side-menu-description-text');
    const say = (text) => {
      label.textContent = text;
      clearTimeout(row._vauReset);
      row._vauReset = setTimeout(() => (label.textContent = TEST_LABEL), 6000);
    };
    const N = window.Notification;
    if (typeof N !== 'function') return say('Notifications are not available here');
    const ask = N.permission === 'default' ? Promise.resolve(N.requestPermission()) : Promise.resolve(N.permission);
    ask
      .then((state) => {
        if (state !== 'granted') return say('Notifications are off: allow them for Vimcalt in Android settings');
        const body = VAU.boot.bgReminders
          ? 'Reminders reach you like this, even while Vimcalt is closed.'
          : 'Reminders reach you like this while Vimcalt is open. Turn on background reminders in Vimcalt settings for when it is closed.';
        const n = new N('Vimcalt test notification', { body, tag: 'vau-test' });
        n.onerror = () => say('The notification could not be shown');
        say('Sent: check your notifications');
      })
      .catch(() => say('The notification could not be shown'));
  }

  /** Whether a shell version like "1.7" or "v2.0" is at least major.minor ("dev" counts as newest). */
  function shellAtLeast(version, major, minor) {
    const m = /^v?(\d+)\.(\d+)/.exec(String(version || ''));
    if (!m) return version === 'dev';
    return Number(m[1]) > major || (Number(m[1]) === major && Number(m[2]) >= minor);
  }

  function item(id, text, onTap) {
    const row = document.createElement('div');
    row.id = id;
    row.className = 'side-menu-toolbar-list-item';
    row.setAttribute('role', 'button');
    row.tabIndex = 0;
    const label = document.createElement('div');
    label.className = 'side-menu-description-text';
    label.textContent = text;
    row.appendChild(label);
    row.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      onTap(row);
    });
    return row;
  }

  // Vimcal's own classes, so the section looks like its neighbours.
  const section = document.createElement('div');
  section.id = 'vau-menu-extras';
  section.className = 'side-menu-tool-bar-section-wrapper';
  const label = versionLabel(VAU.boot.shellVersion, VAU.version);
  section.append(item('vau-menu-settings', 'Settings', openSettings));
  if (VAU.boot.shellVersion) {
    section.append(item('vau-menu-app-settings', 'Vimcalt settings', openAppSettings));
    // Shell 1.7+ has "Send a test notification" in Vimcalt settings → Reminders instead.
    if (!shellAtLeast(VAU.boot.shellVersion, 1, 7)) section.append(item('vau-menu-test-notification', TEST_LABEL, testNotification));
  } else {
    // In the app, versions live in Vimcalt settings → About; a plain browser has no such screen.
    section.append(item('vau-menu-version', label, openRepo));
  }
  VAU.keepIn(section, HOST, (host, el) => host.appendChild(el));

  return { openSettings, openAppSettings, openRepo, testNotification, versionLabel, shellAtLeast, label, REPO_URL };
});
