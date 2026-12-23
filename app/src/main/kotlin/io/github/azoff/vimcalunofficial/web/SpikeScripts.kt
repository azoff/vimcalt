package io.github.azoff.vimcalunofficial.web

/**
 * M0 sign-in spike (SPEC §13): hard-coded, minimal inline versions of `route-guard` (§5.1)
 * and `auth-relay` (§5.6), plus a debug-only environment probe for experiment E7.
 *
 * These exist so the sign-in methods can be proven on a device before the real inject
 * bundle exists. They are included when the build packages the placeholder bundle (or with
 * -Pvau.spike=true) and are superseded by the bundle's own modules afterwards.
 */
object SpikeScripts {

    /** E7: innerWidth, typeof Notification, and whether this ran before any page script. */
    val ENV_PROBE = """
        (function () {
          if (window.top !== window || location.origin !== 'https://calendar.vimcal.com') return;
          var scriptsAtStart = document.getElementsByTagName('script').length;
          var state = document.readyState;
          function report(when) {
            var msg = 'E7 probe (' + when + '): innerWidth=' + window.innerWidth +
              ' typeof Notification=' + typeof window.Notification +
              ' scriptsAtDocStart=' + scriptsAtStart + ' readyStateAtDocStart=' + state;
            try {
              if (window.VauNative) { window.VauNative.postMessage(JSON.stringify({ t: 'log', level: 'info', msg: msg })); return true; }
            } catch (e) {}
            return false;
          }
          if (!report('document-start')) document.addEventListener('DOMContentLoaded', function () { report('DOMContentLoaded'); });
        })();
    """.trimIndent()

    val ROUTE_GUARD_AND_AUTH_RELAY = """
        (function () {
          'use strict';
          if (window.__vauSpike || window.top !== window || location.origin !== 'https://calendar.vimcal.com') return;
          window.__vauSpike = true;
          var boot = window.__VAU_BOOT || {};
          function log(msg) {
            try { if (window.VauNative) window.VauNative.postMessage(JSON.stringify({ t: 'log', level: 'info', msg: 'spike: ' + msg })); } catch (e) {}
          }

          // --- route-guard (minimal): /mobile-download -> /home, at most 3 times per 10 s.
          var corrections = [];
          function guard() {
            if (location.pathname !== '/mobile-download') return;
            var now = Date.now();
            corrections = corrections.filter(function (t) { return now - t < 10000; });
            if (corrections.length >= 3) { log('route-guard loop limit reached'); return; }
            corrections.push(now);
            history.replaceState(null, '', '/home');
            window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
            log('route-guard: /mobile-download -> /home');
          }
          function guardSoon() { setTimeout(function () { try { guard(); } catch (e) {} }, 0); }
          ['pushState', 'replaceState'].forEach(function (name) {
            var orig = history[name];
            history[name] = function () {
              var result = orig.apply(this, arguments);
              guardSoon();
              return result;
            };
          });
          window.addEventListener('popstate', guardSoon);
          guardSoon();

          // --- fetch hook: sign-up email stub + auth-relay (only with authRelay === 'desktop').
          var relayLeft = boot.authRelay === 'desktop' ? 2 : 0;
          var origFetch = window.fetch;
          if (typeof origFetch !== 'function') return;
          window.fetch = function (input, init) {
            try {
              var url = new URL(typeof input === 'string' ? input : (input && input.url) || String(input), location.href).href;
              var method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
              if (method === 'POST' && url.indexOf('https://prod.vimcal.com/app/') === 0) {
                if (url.indexOf('/app/v2/users/send_post_sign_up_email') !== -1) {
                  log('stubbed send_post_sign_up_email');
                  return Promise.resolve(new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
                }
                if (relayLeft > 0 && init && typeof init.body === 'string' && init.body.indexOf('redirect_uri') !== -1) {
                  var body = JSON.parse(init.body);
                  if (body && body.redirect_uri === 'https://calendar.vimcal.com/login') {
                    body.redirect_uri = 'https://calendar.vimcal.com/desktop-login';
                    relayLeft--;
                    log('auth-relay: redirect_uri rewritten (' + relayLeft + ' left)');
                    return origFetch.call(window, input, Object.assign({}, init, { body: JSON.stringify(body) }));
                  }
                }
              }
            } catch (e) { /* fail soft: fall through to the untouched request */ }
            return origFetch.apply(window, arguments);
          };
        })();
    """.trimIndent()
}
