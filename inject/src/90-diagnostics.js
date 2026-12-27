/* 90-diagnostics: structural self-checks, the `ready` health ping, and the "Vimcal changed"
 * banner (SPEC §5.8, §5.9). Reports structure only: never text, storage values or URLs. */
VAU.define('diagnostics', function () {
  const MOUNT_TIMEOUT_MS = 15000;
  const SETTLE_MS = 3000;
  const DISMISS_KEY = 'vau:bannerDismissed';
  const bridge = VAU.mod('bridge');
  let lastChecks = null;
  let readySent = false;
  let banner = null;

  function runChecks() {
    const checks = {};
    const layout = document.getElementById('layout');
    const onHome = location.pathname === '/home';
    checks.layout = layout ? 'ok' : 'warn';
    if (window.innerWidth <= 600) {
      checks.mobileMode = layout && layout.classList.contains('app-wrapper-mobile') ? 'ok' : 'warn';
    }
    if (onHome) {
      checks.calendarGrid = document.querySelector('.rbc-time-content, .rbc-month-view') ? 'ok' : 'warn';
    }
    const raw = (() => {
      try {
        return localStorage.getItem('master-account-storage');
      } catch (e) {
        return null;
      }
    })();
    if (raw != null) {
      try {
        const p = JSON.parse(raw);
        checks.masterAccountStorage = p && p.state && 'masterAccount' in p.state ? 'ok' : 'warn';
      } catch (e) {
        checks.masterAccountStorage = 'warn';
      }
    } else if (onHome) {
      checks.masterAccountStorage = 'warn';
    }
    checks.fetchHook = VAU.fetchHook && VAU.fetchHook.isActive() ? 'ok' : 'warn';
    for (const [name, status] of Object.entries(VAU.modules)) if (status === 'error') checks['module:' + name] = 'warn';
    lastChecks = checks;
    return checks;
  }

  function report() {
    const checks = lastChecks || runChecks();
    return {
      bundleVersion: VAU.version,
      bundleSource: VAU.boot.bundleSource || null,
      shellApi: VAU.boot.shellApi || null,
      route: location.pathname,
      viewport: { w: window.innerWidth, h: window.innerHeight },
      modules: Object.assign({}, VAU.modules),
      checks,
      warnings: VAU.warnings.map((w) => w.source + ':' + w.code),
    };
  }

  function showBanner() {
    if (banner || !document.body) return;
    try {
      if (localStorage.getItem(DISMISS_KEY) === String(VAU.version)) return;
    } catch (e) {
      /* ignore */
    }
    banner = document.createElement('div');
    banner.id = 'vau-banner';
    banner.setAttribute('role', 'status');
    banner.style.cssText =
      'position:fixed;left:8px;right:8px;bottom:calc(12px + var(--vau-inset-bottom, env(safe-area-inset-bottom)));z-index:2147483001;' +
      'display:flex;align-items:center;gap:8px;padding:10px 12px;border-radius:10px;background:#3b2f0b;color:#fff3cd;' +
      'font:13px/1.3 system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.3)';
    const text = document.createElement('span');
    text.style.flex = '1';
    text.textContent = 'Vimcal changed; some phone fixes are off. Check for an update.';
    const check = document.createElement('button');
    check.type = 'button';
    check.textContent = 'Check';
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '✕';
    close.setAttribute('aria-label', 'Dismiss');
    for (const b of [check, close]) {
      b.style.cssText = 'min-height:36px;min-width:36px;border:0;border-radius:6px;background:rgba(255,255,255,.15);color:inherit;font:inherit;padding:0 10px';
    }
    check.addEventListener('click', () => {
      if (bridge) bridge.post('update.check', {});
      dismiss();
    });
    close.addEventListener('click', dismiss);
    banner.append(text, check, close);
    document.body.appendChild(banner);
  }

  function dismiss() {
    try {
      localStorage.setItem(DISMISS_KEY, String(VAU.version));
    } catch (e) {
      /* ignore */
    }
    if (banner) banner.remove();
    banner = null;
  }

  function hasWarnings(checks) {
    return VAU.warnings.length > 0 || Object.values(checks).some((s) => s === 'warn');
  }

  function evaluate() {
    const checks = runChecks();
    if (!readySent && bridge) {
      readySent = true;
      bridge.post('ready', { bundleVersion: VAU.version, modules: Object.assign({}, VAU.modules), checks });
    }
    if (hasWarnings(checks)) showBanner();
  }

  VAU.waitFor('#layout', MOUNT_TIMEOUT_MS).then((el) => setTimeout(evaluate, el ? SETTLE_MS : 0));
  VAU.onWarn(() => {
    if (readySent) VAU.onDomReady(showBanner);
  });

  return { runChecks, report, dismiss };
});
