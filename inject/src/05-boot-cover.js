/* 05-boot-cover: hide the page while it settles on boot (the /mobile-download bypass, the phone's
 * own view replacing the account's) and fade it in once the calendar has stopped changing. */
VAU.define('boot-cover', function () {
  const QUIET_MS = 350; // the calendar must be still this long
  const MAX_MS = 8000; // never hide longer than this (a sign-in round trip included)
  const FADE_MS = 180;
  const ROOT_CLASS = 'vau-booting';

  // Only the calendar home settles like this; login, onboarding etc. show at once.
  if (!/^\/(home|mobile-download|login|)$/.test(location.pathname)) return;

  // At document start the <html> element may not exist yet.
  function withRoot(cb) {
    if (document.documentElement) return cb(document.documentElement);
    const mo = new MutationObserver(() => {
      if (!document.documentElement) return;
      mo.disconnect();
      cb(document.documentElement);
    });
    mo.observe(document, { childList: true });
  }
  withRoot((root) => {
    if (!done) root.classList.add(ROOT_CLASS);
  });
  VAU.addStyle(
    `html.${ROOT_CLASS} body{opacity:0!important}` +
      `html.vau-reveal body{transition:opacity ${FADE_MS}ms ease-out}`,
    'vau-boot-cover'
  );

  let done = false;
  let quiet = null;
  let observer = null;

  function reveal(why) {
    if (done) return;
    done = true;
    clearTimeout(quiet);
    if (observer) observer.disconnect();
    withRoot((root) => {
      root.classList.add('vau-reveal');
      root.classList.remove(ROOT_CLASS);
      setTimeout(() => root.classList.remove('vau-reveal'), FADE_MS + 50);
    });
    VAU.log('info', 'boot-cover: revealed', why);
  }

  // Returning from Google/Microsoft: /login?code=… finishes the sign-in, then goes on to /home.
  const signingIn = location.pathname === '/login' && /[?&](code|outlook)=/.test(location.search);
  const SETTLING = ['/', '/home', '/mobile-download'].concat(signingIn ? ['/login'] : []);

  // Off the calendar page (e.g. signed out, sent to /login): show it straight away.
  VAU.onRoute((path) => {
    if (!done && SETTLING.indexOf(path) === -1) reveal('route ' + path);
  });

  function settle() {
    clearTimeout(quiet);
    quiet = setTimeout(() => {
      if (location.pathname === '/home' && document.querySelector('.rbc-calendar')) reveal('settled');
    }, QUIET_MS);
  }

  VAU.onDomReady(() => {
    observer = new MutationObserver(settle);
    observer.observe(document.body, { childList: true, subtree: true });
    settle();
  });

  setTimeout(() => reveal('timeout'), MAX_MS);
});
