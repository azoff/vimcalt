/* 60-auth-relay: active for exactly one page load after a relayed sign-in (SPEC §6.2).
 *
 * The authorization code was issued for redirect_uri=/desktop-login (Vimcal's desktop-app
 * path), but the WebView's /login page sends redirect_uri=/login in the exchange body. Rewrite
 * it so the backend's token exchange matches. Never logs bodies. [fragile] */
VAU.define('auth-relay', function () {
  if (VAU.boot.authRelay !== 'desktop') return { active: false };
  const FROM = 'https://calendar.vimcal.com/login';
  const TO = 'https://calendar.vimcal.com/desktop-login';
  const MAX = 2;
  let used = 0;

  VAU.fetchHook.onRequest(
    'auth-relay',
    (req) =>
      used < MAX &&
      req.method === 'POST' &&
      /^https:\/\/prod\.vimcal\.com\/app\//.test(req.url) &&
      typeof req.body === 'string' &&
      req.body.indexOf('redirect_uri') !== -1,
    (req) => {
      const body = JSON.parse(req.body);
      if (!body || body.redirect_uri !== FROM) return null;
      body.redirect_uri = TO;
      used++;
      VAU.log('info', 'auth-relay: rewrote redirect_uri', used + '/' + MAX);
      return { body: JSON.stringify(body) };
    }
  );

  return {
    active: true,
    get used() {
      return used;
    },
  };
});
