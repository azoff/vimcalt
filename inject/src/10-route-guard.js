/* 10-route-guard: keep the phone out of Vimcal's "/mobile-download" page and stop the
 * "download our app" e-mail that Vimcal sends when it sees a phone-width sign-in. [fragile] */
VAU.define('route-guard', function () {
  const BLOCKED_PATH = '/mobile-download';
  const MAX_CORRECTIONS = 3;
  const WINDOW_MS = 10000;
  const corrections = [];
  let gaveUp = false;

  function escape(path) {
    if (gaveUp || path !== BLOCKED_PATH) return;
    const now = Date.now();
    while (corrections.length && now - corrections[0] > WINDOW_MS) corrections.shift();
    if (corrections.length >= MAX_CORRECTIONS) {
      gaveUp = true;
      VAU.warn('route-guard', 'redirect-loop');
      return;
    }
    corrections.push(now);
    history.replaceState(null, '', '/home');
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
  }

  VAU.onRoute(escape);

  VAU.fetchHook.onRequest(
    'route-guard',
    (req) => req.method === 'POST' && /^https:\/\/prod\.vimcal\.com\/app\/v2\/users\/send_post_sign_up_email(?:[?#]|$)/.test(req.url),
    () => ({ response: VAU.fetchHook.jsonResponse({}) })
  );

  return {
    get corrections() {
      return corrections.length;
    },
    get gaveUp() {
      return gaveUp;
    },
  };
});
