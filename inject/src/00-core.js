/* 00-core: module registry, config store, DOM/route helpers and the shared fetch hook. */

const LOG_PREFIX = '[vau]';
const CONFIG_KEY = 'vau:config';
const order = [];
const warnings = [];
const warnListeners = [];

function log(level, ...args) {
  try {
    (console[level] || console.log).call(console, LOG_PREFIX, ...args);
  } catch (e) {
    /* console may be unavailable */
  }
}

function readJSON(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw == null) return fallback;
    const v = JSON.parse(raw);
    return v == null ? fallback : v;
  } catch (e) {
    return fallback;
  }
}

function writeJSON(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (e) {
    return false;
  }
}

VAU.log = log;
VAU.readJSON = readJSON;
VAU.writeJSON = writeJSON;
VAU.config = readJSON(CONFIG_KEY, {});
if (typeof VAU.config !== 'object' || Array.isArray(VAU.config)) VAU.config = {};

/** Merge `patch` into localStorage["vau:config"] (takes effect on next load for most keys). */
VAU.setConfig = function (patch) {
  VAU.config = Object.assign({}, readJSON(CONFIG_KEY, {}), patch);
  writeJSON(CONFIG_KEY, VAU.config);
  return VAU.config;
};

VAU.isEnabled = function (name) {
  const m = VAU.config.modules;
  return !(m && m[name] === false);
};

/* ------------------------------------------------------------------ modules */

VAU.define = function (name, fn) {
  order.push({ name, fn });
};

VAU.api = {};

/** Public API object of a started module, or null if it is off, failed or unknown. */
VAU.mod = function (name) {
  return VAU.modules[name] === 'ok' ? VAU.api[name] || null : null;
};

VAU.start = function () {
  for (const { name, fn } of order) {
    if (!VAU.isEnabled(name)) {
      VAU.modules[name] = 'off';
      continue;
    }
    try {
      VAU.api[name] = fn(VAU) || {};
      VAU.modules[name] = 'ok';
    } catch (e) {
      VAU.modules[name] = 'error';
      log('warn', 'module failed:', name, e && e.message);
    }
  }
  VAU.started = true;
};

/** Record that a phone fix is degraded (drives the diagnostics banner). */
VAU.warn = function (source, code) {
  const w = { source, code: String(code), at: Date.now() };
  warnings.push(w);
  log('warn', 'degraded:', source, code);
  for (const cb of warnListeners) {
    try {
      cb(w);
    } catch (e) {
      /* ignore */
    }
  }
};
VAU.warnings = warnings;
VAU.onWarn = function (cb) {
  warnListeners.push(cb);
};

/* ------------------------------------------------------------------ DOM helpers */

VAU.onDomReady = function (cb) {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => cb(), { once: true });
  } else {
    setTimeout(cb, 0);
  }
};

/** Resolve with the first element matching `selector`, or null after `timeoutMs` (never rejects). */
VAU.waitFor = function (selector, timeoutMs) {
  return new Promise((resolve) => {
    const found = document.querySelector(selector);
    if (found) return resolve(found);
    let done = false;
    let timer = null;
    const finish = (el) => {
      if (done) return;
      done = true;
      obs.disconnect();
      if (timer) clearTimeout(timer);
      resolve(el);
    };
    const obs = new MutationObserver(() => {
      const el = document.querySelector(selector);
      if (el) finish(el);
    });
    obs.observe(document, { childList: true, subtree: true });
    if (timeoutMs) timer = setTimeout(() => finish(null), timeoutMs);
  });
};

/** Inject a <style>; it is re-appended to the end of <head> once the DOM is ready so it wins ties. */
/**
 * The app draws edge to edge and reports the system bars as --vau-inset-* (CSS px; see
 * VAU.setInsets), because Android's WebView does not fill env(safe-area-inset-*) for them.
 * Every safe-area rule in the bundle's CSS goes through these variables, with env() behind.
 */
VAU.insetCss = function (css) {
  return String(css).replace(/env\(safe-area-inset-(top|right|bottom|left)\)/g, 'var(--vau-inset-$1, env(safe-area-inset-$1))');
};

/** {top, right, bottom, left} in CSS px from the shell; unknown sides are left to env(). */
VAU.setInsets = function (insets) {
  const root = document.documentElement;
  if (!root || !insets) return;
  for (const side of ['top', 'right', 'bottom', 'left']) {
    const v = Number(insets[side]);
    if (isFinite(v) && v >= 0) root.style.setProperty('--vau-inset-' + side, v + 'px');
  }
};

VAU.addStyle = function (css, id) {
  const style = document.createElement('style');
  if (id) style.id = id;
  style.textContent = VAU.insetCss(css);
  const place = () => {
    const parent = document.head || document.documentElement;
    if (parent) {
      parent.appendChild(style);
      return true;
    }
    return false;
  };
  if (!place()) {
    const obs = new MutationObserver(() => {
      if (place()) obs.disconnect();
    });
    obs.observe(document, { childList: true });
  }
  VAU.onDomReady(() => {
    if (document.head && style.parentNode !== document.head) document.head.appendChild(style);
    else if (document.head && document.head.lastElementChild !== style) document.head.appendChild(style);
  });
  return style;
};

/** Keep our element `el` inside the first element matching `hostSelector` (React re-renders drop
 * foreign nodes); `place(host, el)` inserts it. Cheap: one observer plus a 2 s safety poll. */
VAU.keepIn = function (el, hostSelector, place) {
  const ensure = () => {
    const host = document.querySelector(hostSelector);
    if (host && el.parentNode !== host) place(host, el);
  };
  let scheduled = false;
  VAU.onDomReady(() => {
    ensure();
    setInterval(() => {
      if (!el.isConnected) ensure();
    }, 2000);
    new MutationObserver(() => {
      if (scheduled || (el.isConnected && el.parentNode && el.parentNode.matches(hostSelector))) return;
      scheduled = true;
      // setTimeout, not requestAnimationFrame: rAF stalls while the WebView is hidden.
      setTimeout(() => {
        scheduled = false;
        ensure();
      }, 50);
    }).observe(document.body, { childList: true, subtree: true });
  });
};

/** Send Escape to the page (Vimcal closes its top-most panel/modal/menu on it): to `to` if
 * given, else to the focused element, else to the document. */
VAU.pressEscape = function (to) {
  const init = { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true, composed: true };
  const target = to || (document.activeElement && document.activeElement !== document.body ? document.activeElement : document);
  for (const type of ['keydown', 'keyup']) {
    const ev = new KeyboardEvent(type, init);
    for (const [k, v] of [['keyCode', 27], ['which', 27]]) {
      if (ev[k] !== v) Object.defineProperty(ev, k, { get: () => v });
    }
    target.dispatchEvent(ev);
  }
};

/* ------------------------------------------------------------------ routes */

const routeListeners = [];
let lastPath = null;
function notifyRoute() {
  const path = location.pathname;
  for (const cb of routeListeners.slice()) {
    try {
      cb(path, lastPath);
    } catch (e) {
      log('warn', 'route listener failed', e && e.message);
    }
  }
  lastPath = path;
}
function scheduleRoute() {
  // After the router has handled its own history call.
  setTimeout(notifyRoute, 0);
}
for (const method of ['pushState', 'replaceState']) {
  const orig = history[method];
  if (typeof orig === 'function') {
    history[method] = function () {
      const r = orig.apply(this, arguments);
      scheduleRoute();
      return r;
    };
  }
}
window.addEventListener('popstate', scheduleRoute);

/** Call `cb(pathname, previousPathname)` at start and after every route change. */
VAU.onRoute = function (cb) {
  routeListeners.push(cb);
  setTimeout(() => {
    try {
      cb(location.pathname, null);
    } catch (e) {
      log('warn', 'route listener failed', e && e.message);
    }
  }, 0);
};

/* ------------------------------------------------------------------ fetch hook */

const requestTransformers = [];
const responseTransformers = [];
const nativeFetch = window.fetch;

function urlOf(input) {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  if (input && typeof input.url === 'string') return input.url;
  return String(input);
}

function jsonResponse(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

const hook = {
  calls: 0,
  /**
   * Register a request transformer. `fn(req)` gets {url, method, body} (body is the string
   * body or null) and may return {body: "<new string>"} to replace the body or
   * {response: Response} to answer without touching the network. Anything else = no change.
   */
  onRequest(name, match, fn) {
    requestTransformers.push({ name, match, fn });
  },
  /**
   * Register a response transformer. `fn(response, req)` may return (or resolve to) a new
   * Response; returning nothing keeps the original object.
   */
  onResponse(name, match, fn) {
    responseTransformers.push({ name, match, fn });
  },
  jsonResponse,
  native: nativeFetch,
};
VAU.fetchHook = hook;

async function vauFetch(input, init) {
  hook.calls++;
  let req;
  try {
    const method = String((init && init.method) || (input && typeof input === 'object' && input.method) || 'GET').toUpperCase();
    req = { url: urlOf(input), method, body: init && typeof init.body === 'string' ? init.body : null };
  } catch (e) {
    return nativeFetch.apply(window, arguments);
  }
  const originalBody = req.body;
  for (const t of requestTransformers) {
    let r;
    try {
      if (!t.match(req)) continue;
      r = t.fn(req);
    } catch (e) {
      log('warn', 'request transformer failed:', t.name, e && e.message);
      continue;
    }
    if (!r) continue;
    if (r.response instanceof Response) return r.response;
    if (typeof r.body === 'string') req.body = r.body;
  }
  let args = arguments;
  if (req.body !== originalBody) args = [input, Object.assign({}, init, { body: req.body })];
  const res = await nativeFetch.apply(window, args);
  let out = res;
  for (const t of responseTransformers) {
    try {
      if (!t.match(req, out)) continue;
      const next = await t.fn(out, req);
      if (next instanceof Response) out = next;
    } catch (e) {
      log('warn', 'response transformer failed:', t.name, e && e.message);
    }
  }
  return out;
}
vauFetch.__vau = true;

if (typeof nativeFetch === 'function') {
  window.fetch = vauFetch;
  hook.installed = vauFetch;
}

/** True if window.fetch is ours, or something that wraps ours has already routed calls through it. */
hook.isActive = function () {
  return window.fetch === vauFetch || (window.fetch && window.fetch.__vau) || hook.calls > 0;
};
