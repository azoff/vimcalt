# Vimcalt — an unofficial Android app for Vimcal — Specification

Status: draft v1, written for implementers. Project name: **Vimcalt** (repo
`https://github.com/azoff/vimcalt`, formerly `azoff/vimcal-android-unofficial`).

This project is **not affiliated with, endorsed by, or supported by Vimcal**. It is a thin
Android shell around the public Vimcal web app (`https://calendar.vimcal.com`) plus a
client-side script that makes the web app usable on a phone. It ships no Vimcal code and
talks to no server other than Vimcal's own (through the page) and the
GitHub Releases API (for updates).

Conventions used below:

- **[verified]** — observed directly (static analysis of Vimcal's public bundle, or the
  structural DOM probe in a desktop test browser at phone width).
- **[fragile]** — depends on Vimcal internals (class names, endpoints, storage keys) that can
  change in any Vimcal deploy. Every fragile dependency must fail soft (see §5.9).
- **[device]** — cannot be known without running on a real phone; an experiment is defined in §6.6.

Repository rule: this repo is public. No personal data anywhere — no real emails, names,
calendar contents, tokens, account ids, or screenshots of a real calendar. Fixtures use
`user@example.com`, `Example Event`, and synthetic ids. CI enforces a basic check (§10.3).

---

## 1. Goals and non-goals

### Goals

1. A small native Android app (Kotlin, Android System WebView) that shows Vimcal full screen.
2. An **inject bundle** (one JS file, CSS embedded) that fixes the phone problems:
   layout/scrolling, sidebar, the "download our mobile app" redirect, and view settings
   leaking to the account.
3. Sign-in with Google (and Microsoft) despite Google blocking OAuth in embedded WebViews.
4. Vimcal's web notifications relayed to Android notifications.
5. Self-update: JS-only updates applied in-app; APK updates offered as a download.
6. Works offline-from-GitHub with the bundle it shipped with.
7. CI builds a signed APK + inject bundle on every tagged release.

### Non-goals (v1)

- No background sync, no widget, no reimplementation of Vimcal features.
- No Play Store distribution.
- No Electron (cannot run on Android). No Capacitor/Cordova: they wrap *local* web assets,
  add a Node toolchain, and use the same System WebView, so they inherit the Google sign-in
  block without solving it. No GeckoView (tens of MB, and does not remove the block).
- No Trusted Web Activity: a TWA cannot inject script/CSS, which is the whole point.
- Tablets/landscape: Vimcal switches to its desktop layout above 600 CSS px (§3.2). v1 locks
  phones to portrait and does not restyle the desktop layout.

---

## 2. Findings about Vimcal (research summary)

All from Vimcal's public production bundle (`/assets/index-*.js`, ~12 MB, and
`/assets/index-*.css`), fetched unauthenticated, plus a structural probe (tags, ids, class
names, box sizes — no text content) of the signed-in app in a 451 px wide desktop window.
Bundle hashes change on every Vimcal deploy; identifiers below are unminified string
constants and are more stable than minified symbol names, but all are **[fragile]**.

### 2.1 App shape

- Vite-built React SPA, react-router, Redux plus many zustand `persist` stores in
  `localStorage`, Dexie (IndexedDB) for events. Calendar grid is `react-big-calendar`
  (`rbc-*` classes). Scripts are deferred through Cloudflare Rocket Loader.
- API base: `https://prod.vimcal.com/app/v1/…` and `/app/v2/…`. Realtime: ActionCable at
  `wss://prod.vimcal.com/cable`.
- Requests use `fetch` with `credentials: "include"` and headers `X-VIMCAL-USER-EMAIL`,
  `X-VIMCAL-USER-CLIENT: web`. No `Authorization` header; the bundle never reads
  `document.cookie`. [verified]
- The bundle has an Electron mode (`navigator.userAgent` contains `" electron/"`) with a
  ~60-method `window.vimcal` preload bridge. We do **not** emulate it (§6.3, option D).

### 2.2 Sign-in [verified]

- Google: the page navigates the **same window** (`window.open(url, "_self")`) to
  `https://accounts.google.com/o/oauth2/auth?…` with `response_type=code`,
  `access_type=offline`, `prompt=consent select_account`,
  `redirect_uri=https://calendar.vimcal.com/login`.
  `state` = `google_login[_account_type_start_<T>_account_type_end][_confirmed_enterprise]_nonce_<32 hex>`.
- Microsoft: `https://login.microsoftonline.com/common/oauth2/v2.0/authorize`, same shape,
  state prefix `outlook_login`.
- Registered redirect paths on `https://calendar.vimcal.com`: `/login` (web),
  `/welcome` (onboarding), `/magic-link`, and **`/desktop-login`** (used by Vimcal's
  desktop app).
- On `/login?code=…&state=…` the page's own JS POSTs
  `https://prod.vimcal.com/app/v1/google/authenticate` with JSON
  `{code, redirect_uri, …}` and `credentials: "include"`. The **`redirect_uri` is sent in
  the request body** and the backend uses it for the token exchange.
- The response sets the session cookie **on `prod.vimcal.com`**: `jwt` — HttpOnly, Secure,
  SameSite=None, ~1 year. (`_session_id` has also been seen on that host.) The cookie is set
  by the API response, not by JS, so whichever browser context makes that POST owns the session.
  User/profile data then lands in `localStorage` and IndexedDB on `calendar.vimcal.com`.
- `state` validation: the nonce is stored in the **initiating page's `localStorage`** under
  `oauthNonce_<32 hex>` (value = timestamp, 1 h expiry). It is only enforced when a user is
  already signed in (adding another account); a first sign-in from a signed-out state is not
  blocked by a missing nonce. Consequence: OAuth must be *started from the WebView* so the
  nonce lives in the WebView's storage. Our design does that.
- Desktop-app flow: with `redirect_uri=…/desktop-login`, the `/desktop-login` page (running
  in the user's normal browser) does not exchange the code. It navigates to a custom scheme:
  `vimcal-production://code=<code>&accountType=<T>&confirmedEnterprise=true&oauthNonce=<hex>`
  (Microsoft: `outlook=<code>` instead of `code=`; SSO: `sso_login_token=<token>`).
  Absent parts are omitted. The desktop app then performs the same `google/authenticate`
  POST with `redirect_uri=https://calendar.vimcal.com/desktop-login`.

### 2.3 "Mobile" detection and why the phone layout looks broken [verified]

- Vimcal ships almost no small-screen CSS. The stylesheet has ~70 `@media` rules; nearly all
  are `min-width`/`min-height` desktop refinements (600–2400 px). The only narrow ones are
  for third-party widgets (date picker, rich-text editor `pointer: coarse`).
- Mobile vs desktop is decided **in JavaScript**: `isMobile()` ⇔ `window.innerWidth <= 600`
  (width only; user agent is not consulted). It sets Redux `isMobileView`, re-evaluated on
  `resize`. A second threshold, 1128 px, picks "one-panel" vs "two-panel".
- When `isMobileView` is true: `#layout` gets class `app-wrapper-mobile` (else
  `app-wrapper-desktop`, which carries `min-width: 900px`), the right-hand panel is not
  rendered, the view selector dropdown is not rendered, hover previews are disabled, and the
  event panel `#event-panel-wrapper` is full-width.
- **The mobile redirect:** after sign-in, and whenever a signed-in user hits `/login`, if
  `isMobile()` the router pushes **`/mobile-download`** ("Download Vimcal" page). The login
  handler also POSTs `app/v2/users/send_post_sign_up_email` when `isMobile()`. `/home` itself
  does not redirect; once there, the app stays.
  Verified bypass: `history.replaceState(null, "", "/home")` followed by dispatching a
  `popstate` event makes the router render `/home`, and it stays there.
- **The stuck sidebar:** if the account setting `calendar_list_on_left` is on, `#layout` gets
  class `monthly-calendar-calendar-list-on-left-hand-side` and a 256 px
  `.side-panel-container` is rendered even in mobile mode. The calendar `#main-calendar-id`
  is then laid out to the right of it and extends past the viewport, clipped by
  `.calendar-home-view-wrapper { overflow: hidden }`. That clipping, not scrolling proper, is
  what reads as "the frame doesn't scroll". In the probe the only real scroll container on
  `/home` was `.rbc-time-content` (both axes `auto`); `body` is `overflow: hidden`.
  Verified fix: hiding that side panel and forcing `#main-calendar-id` to `width: 100%`
  makes the calendar fill the viewport exactly.
- Vimcal has a local-only "left panel hidden" flag (`settings-storage` →
  `state.isLeftPanelHidden`, toggled by the `]` hotkey), and a local-only right-panel flag
  (`hide-right-hand-side-storage` → `state.shouldHideRightHandSide`).

### 2.4 Where view settings live [verified]

- Calendar view (day / 4-day / week / month / rolling 7), hide weekends, zoom, layout and
  `calendar_list_on_left` are **account settings on the server**: `master_account.settings`
  with keys `calendar_view` (`"day" | "4_day" | "week" | "month" | "rolling_7_day"`),
  `hide_weekends`, `zoomed_in_percent`, `layout`, `calendar_list_on_left`, and ~50 others.
- Every change is written with `PATCH https://prod.vimcal.com/app/v2/settings`, body
  `{"settings": {<changed keys only>}, "isUpdatingExecutiveProfile": …}`; response
  `{master_account_settings, settings}`. The UI is updated optimistically before the request.
- The page gets settings from API responses that contain a `master_account` object (sign-in,
  `app/v2/users/master_account`) or `master_account_settings`, and caches them in
  `localStorage["master-account-storage"]` (zustand persist: `{state:{masterAccount:{settings}}, version}`).
- No settings push over ActionCable was found in the channels inspected (calendar, billing,
  group links). Not exhaustive — treat as "probably fetch-only", verify in M2.
- View changes are reachable by hotkey even when the selector is hidden: `D` day, `4` 4-day,
  `W` week, `M` month, `7` rolling.

### 2.5 Notifications [verified]

- Reminders are computed in the page (timer → query Dexie for events in a window → compare
  popup reminder minutes to "now" to the minute) and shown with Push.js:
  `Push.create(title, {body, icon, requireInteraction: true, onClick})`.
- Push.js uses `new Notification(…)` when `window.Notification` exists, and only falls back
  to a service worker + `showNotification` when it does not. Vimcal checks
  `Push.Permission` (i.e. `Notification.permission`) and calls `Notification.requestPermission`.
- Reminders are also gated on a "tab id" match (`localStorage` `tabID` vs in-memory id), so
  only one live page fires them. A single WebView satisfies this.
- Events are in IndexedDB, one Dexie database per signed-in account, table `events`
  (`user_event_id, calendarId, date, …, event`).

---

## 3. Architecture

```
┌──────────────────────── Android app (Kotlin, single Activity) ─────────────────────────┐
│  MainActivity                                                                           │
│   ├─ WebView (System WebView) ── loads https://calendar.vimcal.com/home                 │
│   │     ├─ document-start script = boot config + active inject bundle                   │
│   │     └─ WebMessageListener "VauNative"  (origin-locked JSON bridge)                  │
│   ├─ NavigationPolicy   (what stays in WebView / goes to auth / goes external)          │
│   ├─ AuthController     (Custom Tab launch, deep-link capture, resume into WebView)     │
│   ├─ NotificationBridge (Notification shim ⇄ NotificationManager)                       │
│   ├─ BundleStore        (embedded asset ⇄ verified cached bundle, rollback)             │
│   └─ UpdateChecker      (GitHub Releases → manifest → verify → offer)                   │
└─────────────────────────────────────────────────────────────────────────────────────────┘
        inject bundle (plain JS, one file): core · bridge · route-guard · local-settings ·
        layout · view-switcher · notifications · auth-relay · diagnostics
```

### 3.1 Native shell

- Kotlin, Android Views (no Compose — smaller, nothing to render natively but a WebView and
  two dialogs). `minSdk 31` (Android 12), `targetSdk` = latest stable at build time.
- Dependencies: `androidx.core`, `androidx.appcompat` (or plain platform Activity if it
  suffices), `androidx.webkit`, `androidx.browser`. No networking, JSON, DI or analytics
  libraries: `HttpURLConnection` + `org.json` are enough.
- Application id and Kotlin package: `io.github.azoff.vimcalt`. Launcher label: `Vimcalt`
  (§14). (Renamed from `io.github.azoff.vimcalunofficial`; Android treats that as a different
  app, so an old install must be uninstalled.) The bridge name `VauNative`, the `vau.*` intent
  extras and the `Vau` log tag keep their old names on purpose: the bundle depends on them.
  The shell accepts a bundle whose first line starts with either `/* vimcalt inject bundle v<N>`
  or the older `/* vimcal-android-unofficial inject bundle v<N>` (§5), so the bundle header can
  be renamed independently.
- One process, one Activity (`launchMode="singleTask"`, portrait-locked when smallest width
  < 600 dp), `android:windowSoftInputMode="adjustResize"`.

WebView configuration:

| Setting | Value | Why |
|---|---|---|
| `javaScriptEnabled` | true | SPA |
| `domStorageEnabled`, `databaseEnabled` | true | localStorage + IndexedDB hold the app state |
| Cookies | `setAcceptCookie(true)`, `setAcceptThirdPartyCookies(webView, true)`, `flush()` in `onPause` | session cookie lives on `prod.vimcal.com`, set by a cross-origin (same-site) fetch |
| `setSupportMultipleWindows` | true + `onCreateWindow` | catch `window.open(_blank)` and route externally |
| `mediaPlaybackRequiresUserGesture` | default | |
| Algorithmic darkening | off | the page has its own dark theme |
| User agent | default WebView UA + ` Vimcalt/<versionName>` | honest identification; must never contain `" electron/"` |
| Safe browsing | default (on) | |
| File chooser | implement `onShowFileChooser` | attachments |
| Debugging | `setWebContentsDebuggingEnabled(BuildConfig.DEBUG)` | `chrome://inspect` in dev |

Script injection: `WebViewCompat.addDocumentStartJavaScript(webView, script, setOf("https://calendar.vimcal.com"))`
(requires `WebViewFeature.DOCUMENT_START_SCRIPT`; if unsupported, show a blocking "update
Android System WebView" screen rather than racing with `onPageStarted`). The script is
`bootConfig + "\n" + bundleSource`. The returned `ScriptHandler` is removed and re-added
whenever the boot config or active bundle changes, before the next `loadUrl`/reload.

Boot config (synchronous, available before any page script):

```js
window.__VAU_BOOT = {
  shellApi: 1,               // integer bridge API level of this APK
  shellVersion: "1.0",
  bundleVersion: 8,
  bundleSource: "embedded",  // or "cached"
  authRelay: null,           // or "desktop" for exactly one page load (§6.2)
  notificationPermission: "default" // "granted" | "denied"
};
```

Bridge: `WebViewCompat.addWebMessageListener(webView, "VauNative", setOf("https://calendar.vimcal.com"), listener)`.
Do **not** use `addJavascriptInterface` (it is exposed to every frame and origin).
Messages are JSON strings in both directions:

```
JS → native:  VauNative.postMessage(JSON.stringify({ t: "<type>", id: <n?>, ...payload }))
native → JS:  replyProxy.postMessage(JSON.stringify({ t: "<type>", re: <n?>, ...payload }))
```

Bridge message types (shell API 1):

| `t` (JS → native) | Payload | Reply |
|---|---|---|
| `ready` | `{bundleVersion, modules: {name: "ok" \| "off" \| "error"}}` | — (health ping, §8.5) |
| `notify.show` | `{nid, title, body, tag}` | — |
| `notify.close` | `{nid}` | — |
| `notify.requestPermission` | `{}` | `notify.permission {state}` |
| `open.external` | `{url}` | — |
| `log` | `{level, msg}` | — (debug builds only) |

| `t` (native → JS) | Payload |
|---|---|
| `notify.click` | `{nid}` |
| `notify.permission` | `{state}` |
| `back` | `{}` → JS answers `back.result {handled: bool}` |
| `view.set` | `{view}` (from the native overflow menu, optional) |
| `demo.set` | `{on}` demo mode for screenshots (§5.4g; optional, not sent by shell API 1) |

Navigation policy (`shouldOverrideUrlLoading`, main frame):

| Target | Action |
|---|---|
| `https://calendar.vimcal.com/*` | load in WebView |
| `https://accounts.google.com/*`, `https://login.microsoftonline.com/*` | hand to `AuthController` (§6) |
| `vimcal-production:` scheme (if it ever appears in-WebView) | hand to `AuthController` |
| anything else (`https`, `mailto:`, `tel:`, `geo:`, meeting links) | `ACTION_VIEW` externally; never load in WebView |
| `onCreateWindow` (target `_blank`) | resolve the URL, apply the same table (default: external) |

Back button: send `back` to JS; if not handled (no panel/modal to close), `moveTaskToBack(true)`.
Do not walk WebView history (the SPA's history contains login/redirect entries).

Edge swipe bands: the bundle opens the side menu with a swipe in from the left edge and the
calendar list with a swipe in from the right edge, which is also where Android's back gesture
starts. The shell takes one strip of each edge away from the system with
`View.setSystemGestureExclusionRects` on the WebView (`web/EdgeSwipeZone.kt`, re-applied whenever
the WebView changes size). Android honours at most 200 dp of excluded height per edge, so each
band is:

| Constant (`EdgeSwipeZone`) | Value | Meaning |
|---|---|---|
| edge width | 24 dp | from the WebView's left edge, and mirrored from its right edge (CSS px = dp in the WebView) |
| edge height | 200 dp | the system maximum |
| position | vertically centred in the WebView | top = (WebView height − 200 dp) / 2; full height if the WebView is shorter |

The JS swipe detector must start only inside the same bands (in CSS px: `x < 24` or
`x >= innerWidth − 24`, and `|y − innerHeight/2| < 100`); outside them the edges stay the system
back gesture. If either side changes a band, change both and this table.

Native UI beyond the WebView: an overflow entry point (long-press on the system back gesture
is not available; use a small "⋮" item injected into Vimcal's side menu by the bundle, which
posts `open.settings`, **or** a launcher shortcut — pick whichever is simpler, default: app
shortcut "Settings") opening the settings screen. Since shell 1.5 that is `SettingsActivity`, a
stock AndroidX Preference screen (AppCompat DayNight in the phone's Material You colours): a main
page with sections (General: Reminders ›, Sign-in ›; App: Updates ›, Clear site data; About ›)
and one nested screen each. Reminders: background switch, check interval, notification and
battery permissions, reminder log. Sign-in: method (§6), link approval. Updates: check, reset
bundle to embedded. About: app and bundle versions, source code, remote debugging (opt-in
`WebView.setWebContentsDebuggingEnabled`, for chrome://inspect over adb). Actions that need the
page (clear site data, reset bundle) return to MainActivity as a result. Check for updates (1.8+)
runs in the settings page itself (its own `UpdateFlow` with a `status` callback): a spinner on the
row and the outcome as its summary; offers and downloads use the usual dialogs there, and a
downloaded bundle is reported back (`bundleInstalled`, plus action `reload` for Reload now) so
MainActivity installs it.

### 3.2 Mobile mode invariant

The phone must stay in Vimcal's own mobile mode (`innerWidth <= 600`): it is the closest thing
to a phone layout Vimcal has. Pixel-class phones report ~412–450 CSS px in portrait.
The bundle's layout CSS is scoped to `#layout.app-wrapper-mobile` so it is inert otherwise.

---

## 4. Repository layout

```
/
├─ SPEC.md
├─ README.md                     unofficial disclaimer, install, security notes
├─ LICENSE                       (owner picks; MIT suggested)
├─ app/                          Android application module
│  ├─ build.gradle.kts
│  └─ src/main/
│     ├─ AndroidManifest.xml
│     ├─ assets/inject.js        generated at build time from /inject (git-ignored)
│     ├─ kotlin/…/MainActivity.kt
│     ├─ kotlin/…/web/{VimcalWebView,NavigationPolicy,Bridge}.kt
│     ├─ kotlin/…/auth/AuthController.kt
│     ├─ kotlin/…/notify/NotificationBridge.kt
│     ├─ kotlin/…/update/{BundleStore,UpdateChecker,ReleaseManifest}.kt
│     └─ res/                    adaptive icon (vector), strings, themes
│  └─ src/test/                  JVM unit tests (manifest parsing, version compare, deep-link parsing, URL rewrite)
├─ inject/
│  ├─ VERSION                    integer bundle version
│  ├─ MIN_SHELL_API              integer
│  ├─ src/00-core.js … 90-diagnostics.js   one module per file (§5)
│  ├─ src/layout.css             inlined into the bundle as a string
│  ├─ dev/mock-native.js         desktop stand-in for the bridge
│  └─ test/                      fixtures + browser-run assertions
├─ tools/
│  ├─ build-bundle.sh            concatenates modules → dist/inject.js (+ .user.js)
│  ├─ make-manifest.sh           writes dist/manifest.json (+ signature)
│  ├─ dev-inject.py              pushes dist/inject.js into a Chrome via CDP (stdlib only)
│  ├─ scroll-audit.js            paste-able structural DOM/scroller probe (no text content)
│  └─ check-no-pii.sh
├─ version.properties            shellVersionName=1.0, shellApi=1
├─ gradle/, gradlew, settings.gradle.kts, build.gradle.kts
└─ .github/workflows/{ci.yml,release.yml}
```

No Node/npm in the repo. The inject bundle is plain ES2020 (the WebView is evergreen
Chromium) concatenated by a shell script.

---

## 5. Inject bundle

One file, `inject.js`, wrapped in an IIFE, idempotent (`if (window.__vau) return;`), runs at
document start in the top frame of `https://calendar.vimcal.com` only. Layout:

```js
/* vimcalt inject bundle v<N> (minShellApi <M>) */
(function () {
  'use strict';
  if (window.__vau || location.origin !== 'https://calendar.vimcal.com' || window.top !== window) return;
  const VAU = window.__vau = { version: N, modules: {}, boot: window.__VAU_BOOT || {} };
  /* 00-core … 90-diagnostics, each: VAU.define('name', function (ctx) { … }) */
  VAU.start();
})();
```

`00-core` provides: `define/start` with per-module `try/catch` (one module failing never
stops the others; status is reported in `ready`), a tiny settings store
(`localStorage["vau:config"]`, JSON), `onDomReady`, `onRoute(cb)` (wraps
`history.pushState/replaceState` and listens to `popstate`), `waitFor(selector, timeoutMs)`
(MutationObserver), `addStyle(css)`, and the single shared **fetch hook** (wraps
`window.fetch` once; modules register request/response transformers keyed by URL predicate).

Every module has a kill switch `vau:config.modules.<name> = false` and must be safe to load
on a desktop browser (feature-detect the bridge; `01-bridge` falls back to `inject/dev/mock-native.js`
behaviour when `window.VauNative` is absent: log to console, use the real `Notification`).

### 5.1 `route-guard` — escape `/mobile-download` [fragile]

- On every route change and at start: if `location.pathname === "/mobile-download"` →
  `history.replaceState(null, "", "/home")` then
  `window.dispatchEvent(new PopStateEvent("popstate", {state: null}))`. [verified]
- Loop protection: at most 3 corrections per 10 s; after that, stop and show the diagnostics
  banner (§5.9).
- Fetch hook: short-circuit `POST …/app/v2/users/send_post_sign_up_email` with a synthetic
  `200 {}` so signing in on the phone does not trigger Vimcal's "download the desktop app" email.
- Native side cold-starts at `https://calendar.vimcal.com/home`. If signed out, Vimcal itself
  redirects to `/login`.

### 5.2 `local-settings` — phone-local view settings [fragile]

Goal: view choices made on the phone never reach the account, and the account's desktop
choices never override the phone's.

State: `localStorage["vau:localSettings"] = { overrides: {key: value}, account: {key: value} }`.

Local-only keys (configurable list, default):
`calendar_view`, `calendar_list_on_left`, `hide_weekends`, `zoomed_in_percent`, `layout`,
`local_time_zone` (Vimcal PATCHes the browser's time zone on every load; from the phone that
must not change the account).

Default overrides on first run: `{ calendar_list_on_left: false }` only. Other keys inherit
the account value until the user changes them on the phone (owner may prefer a default
`calendar_view`, §14).

Mechanics, all through the core fetch hook, matching `https://prod.vimcal.com/app/`:

1. **Outgoing** `PATCH …/app/v2/settings` with a JSON body containing `settings`:
   - Move every local-only key from `body.settings` into `overrides`.
   - If `body.settings` is now empty: do not send; resolve with a synthetic
     `new Response("{}", {status: 200, headers: {"Content-Type": "application/json"}})`.
     (The page treats a response without `master_account_settings`/`settings` as a no-op; its
     optimistic UI update has already happened.) [verified by reading the handler]
   - Otherwise send the reduced body.
2. **Incoming** JSON responses: cheap pre-filter (body text contains `"master_account"` or
   `"master_account_settings"`), then parse and, for `obj.master_account.settings` and
   `obj.master_account_settings` (top level and one level of nesting): record the server's
   values of local-only keys into `account`, overwrite them with `overrides`, and return a
   new `Response` with the same status/headers. Leave every other response untouched and
   unparsed (event payloads are large).
3. **Boot**: before page scripts run, patch `localStorage["master-account-storage"]`
   (`state.masterAccount.settings`) with `overrides`, so the very first render uses them.
4. Any other request whose JSON body carries a `settings` object with local-only keys gets
   the same stripping (defensive; none known).

Known limits (document in README): a response rewritten this way loses `Response.url`
(harmless here); if Vimcal starts pushing settings over the websocket, a `WebSocket` message
filter must be added (hook point reserved, not implemented in v1); "Reset phone view
settings" in the settings dialog clears `overrides` and reloads.

Acceptance: with the module on, changing the view on the phone produces **zero** network
requests containing `calendar_view`; the desktop app's view is unchanged after reload; the
phone keeps its view across restarts and after the desktop changes its own.

### 5.3 `layout` — phone layout CSS [fragile]

`layout.css`, injected as a `<style id="vau-layout">` at document start. Everything is scoped
to `#layout.app-wrapper-mobile`. Starting rules (first two verified in the test browser):

```css
/* L1: left calendar-list panel must not push the grid off-screen */
#layout.app-wrapper-mobile .calendar-home-view > .side-panel-container { display: none !important; }

/* L2: the calendar grid fills the viewport */
#layout.app-wrapper-mobile #main-calendar-id {
  width: 100% !important; min-width: 0 !important; max-width: 100vw !important;
}

/* L3: one scroller, no rubber-banding of the page frame */
html, body { overscroll-behavior: none; }
#layout.app-wrapper-mobile .rbc-time-content {
  overscroll-behavior: contain; -webkit-overflow-scrolling: touch;
}

/* L4: keyboard-shortcut hint pill is useless on touch */
#layout.app-wrapper-mobile div:has(> .short-cut-tile) { display: none !important; }

/* L5: touch targets in the toolbar */
#layout.app-wrapper-mobile .weekly-tool-bar .clickable-icon,
#layout.app-wrapper-mobile .side-bar-menu-icon-weekly-toolbar { min-width: 44px; min-height: 44px; }
```

Structural map the rules rely on (mobile mode, `/home`):

```
#root > .App > #layout.app-wrapper-mobile[.monthly-calendar-calendar-list-on-left-hand-side]
  .calendar-home-view-wrapper            position:absolute; 100dvh; overflow:hidden
    .calendar-home-view                  flex row
      .side-panel-container              256px left panel (only when calendar_list_on_left)
      #main-calendar-id                  the calendar
        .rbc-calendar(.four-day-view | …) 
          .weekly-tool-bar               65px header
            .side-bar-menu-icon-weekly-toolbar   hamburger → opens #side-menu-bar-container
            .weekly-toolbar-header, .weekly-calendar-toolbar-navigation, #view-accounts-button
          .rbc-time-view > .rbc-time-header, .rbc-time-content   ← the only scroller
      #side-menu-bar-container           off-canvas menu (left:-100vw; slides in by transform)
      #event-panel-wrapper(.event-panel-on)  full-width event/details panel
```

Later rules (see `inject/src/layout.css` for all of them): L6 toolbar fit with a 12 px inset
(plus safe area) on both sides, L7 event pop-up,
L8 toasts, L9 search view, **L10** containers that Vimcal only lets scroll on `:hover` (side
menu `.menu-bar`, event form, …) always scroll, **L11** the calendar-list panel as an overlay
drawer under `html.vau-cal-open` (§5.4a), **L12** `touch-action: pan-y` on the grid (§5.4b),
**L13–L16** dialogs as cards or full-screen pages, and the event form (§5.4f), **L17** overscroll spring (§5.4c),
**L18** edge to edge (shell 1.6+: the toolbar and side menu pad for the system bars, the toolbar
shrunk to hug its 44 px buttons and tucked 4 px into the status bar's lower edge; the right-hand
event panel pads for both bars as a whole; the floating + / compose buttons, the "Starts in…"
pop-up and the undo/notice toasts are lifted by the bottom inset (the pop-up is hidden while the side
menu is open); the side menu's sticky logo footer takes the navigation bar's strip, so its list ends
above the bar; every
`env(safe-area-inset-*)` in the bundle is rewritten by `VAU.addStyle` to
`var(--vau-inset-*, env(…))`, which the shell fills from the boot config's `insets` and the
`insets` bridge message, in CSS px, because WebView leaves the env() values at 0 (the boot config
carries the last run's insets, saved in ShellPrefs, and is rebuilt when the window's first insets
arrive before the page starts, so a cold start does not paint unpadded and then jump); the page
posts `bars {dark}` so the shell picks light or dark system-bar icons),
**L18** no hover hints, **L19** date and time pickers (§5.4f).

Notes for the implementer:

- L1 is belt-and-braces: with `local-settings` forcing `calendar_list_on_left: false`, Vimcal
  does not render that panel or the `…on-left-hand-side` class at all. Keep both.
- Remaining layout work is to be found by prototyping at phone size (§9.2), not guessed here:
  the event panel and event form (`.app-wrapper-mobile` only adjusts three widths), the side
  menu, modals with fixed pixel widths (e.g. 728 px), toasts positioned for the left panel,
  the all-day row, and any nested scrollers inside panels. Use `tools/scroll-audit.js` to list
  elements with `overflow: auto|scroll` that actually overflow, and fix each by rule.
- Viewport: leave Vimcal's `<meta name="viewport" content="width=device-width, initial-scale=1">`
  alone. Never spoof `innerWidth` (that would flip Vimcal into desktop mode).
- Back handling: on `back` from native, if `#event-panel-wrapper.event-panel-on`, a modal, or
  the open side menu exists, dispatch an `Escape` keydown on `document` and report
  `handled: true`; otherwise `handled: false`. An open date picker, time list or drop-down menu
  is closed first, without Escape (§5.4f).

### 5.4 `view-switcher` — replace the hidden view selector [fragile]

Vimcal hides its view dropdown in mobile mode. Add a compact control (a button in
`.weekly-calendar-toolbar-navigation` opening a 4-item sheet: Day / 4 days / Week / Month).

Applying a choice, in order of preference:

1. Dispatch the page's own hotkey (`d`, `4`, `w`, `m`) as a synthetic `keydown` on `document`
   (with `key`, `code`, and legacy `keyCode`/`which` defined). The page then runs its normal
   view-change path, whose PATCH is captured by `local-settings`. To be confirmed in M2.
2. Fallback: write `overrides.calendar_view`, patch `master-account-storage`, `location.reload()`.

Swipe navigation is in §5.4b.

### 5.4a `drawers` — side menu (left) and calendar list (right) [fragile]

- **Side menu** (left): Vimcal's own `#side-menu-bar-container`. Opened by the hamburger or one
  swipe in from the left edge (a dispatched click on the hamburger's inner node; the handler is
  on `.side-bar-menu-icon-weekly-toolbar > div`), closed with Escape. L10 makes it scroll.
- **Calendar list** (right): Vimcal's `.calendar-home-view > .side-panel-container` (mini month,
  agenda, calendar list). It is always rendered; L1 hides it. While `html.vau-cal-open` is set,
  L11 shows it as a fixed overlay drawer on the right (256 px wide, full height, own scrolling,
  a box-shadow scrim, slides in from the right). Opened by the toolbar button `#vau-cal-button`
  (in `.weekly-calendar-toolbar-navigation`, just before the avatar) or a swipe in from the
  right edge. While it is open, taps on the calendar behind it are stopped in a window capture
  listener and only close the drawer. It also closes on a mini-month date tap, when a tap
  inside it opens a panel/pop-up, and on leaving `/home`.
- Only one is open at a time. Back closes: panels/modals/command menu first, then the calendar
  list, then the side menu.

### 5.4b `gestures` — swipes [fragile]

| Where | Swipe | Result |
|---|---|---|
| calendar grid (`.rbc-time-view`, `.rbc-month-view`), nothing open | left / right | next / previous period: a click on Vimcal's toolbar arrows (`.main-calendar-tool-bar-navigation-wrapper > button`, [0] = previous, [1] = next), so it follows whatever view is showing |
| a month calendar (`.react-calendar` with its own arrows: the mini calendar in the calendar list, date pickers), not an edge band | left / right | next / previous month: a click on its `.react-calendar__navigation__next-button` / `prev-button`; wins over closing the drawer or a panel it sits in |
| left-edge band, nothing open | right | side menu |
| right-edge band, nothing open | left | calendar list |
| anywhere, side menu open | left | close it |
| anywhere, calendar list open | right | close it |
| left-edge band, a panel/pop-up/modal/sheet open | right | Back |

The edge bands are the strips the shell excludes from Android's back gesture (§3.1): a touch
starts an edge swipe only if `x < 24` (left) or `x >= innerWidth − 24` (right), and
`|y − innerHeight/2| < 100` (CSS px). Edge touches outside the bands that reach the page
(3-button navigation, desktop) are ordinary grid swipes.

Recognition (pure functions in `VAU.gesture`, constants in `VAU.gesture.DEFAULTS`,
overridable through `vau:config.gestures`): one finger only; the direction is locked once,
after 10 px of travel — horizontal if `|dx| ≥ 1.5·|dy|`, else vertical and ignored; if no
direction shows within 220 ms of touch-down the touch is ignored (long-press: Vimcal's
create/drag/resize); at lift-off a horizontal touch counts if `|dx| ≥ 56 px`, or
`≥ 28 px` at `≥ 0.5 px/ms`, and still `|dx| ≥ 1.5·|dy|`. Touches starting in a text field or
in a sideways-scrolling element are ignored. All listeners are passive and nothing is ever
cancelled; L12 (`touch-action: pan-y` on the grid) leaves vertical panning to the browser.

### 5.4c `overscroll` — elastic ends for inner scrollers

Android's stretch overscroll is drawn for the WebView's root scroller. Vimcal's page never
scrolls at the root (every list is its own `overflow` container, and L3 turns the page frame's
overscroll off), so nothing stretches on the phone; CSS (`overscroll-behavior`) can only
switch effects off or stop chaining, not add one to an inner scroller. [inferred from Chromium
behaviour and the owner's report; not measurable on desktop]

So `37-overscroll` adds a rubber band in JS: on a vertically locked one-finger touch (same
lock rule as §5.4b, so sideways swipes and long-press drags never take part) it picks the
innermost scroller under the finger that can still scroll in the pull direction (else the
innermost); while the finger pulls past that scroller's top or bottom, the scroller is moved
with the independent CSS `translate` property (does not clobber `transform`), one style write
per frame (rAF with a timer fallback), and released with a CSS transition (L17, 320 ms). The
scroller gets `overscroll-behavior-y: none` so no native effect doubles it. A scroller that
paints its own background is a panel (the side menu, `.menu-bar`, is its own scroller): moving
it would lift the whole drawer off the screen edge, so its in-flow children move instead and
sticky or fixed children (the menu's pinned footer) stay put. Pure math in
`VAU.rubber`: `offset(over, height)` = `(1 − 1/(over·0.55/d + 1))·d`, `d = min(height/2, 220)`;
`ends()`; `advance()`. Passive listeners only. Not covered: a fling that runs into the end
(no finger down, so no bounce).

### 5.4d `single-day` — one column in day view [fragile]

Vimcal's calendar component draws the 1-day view as a "split view" (react-big-calendar
`resources`, one column per account/calendar owner) whenever more than one owner has something
to show: `isInSplitView()` is `month ? false : appSettings.isSplitView ? true : isDayView`, and
`shouldDisplayResources()` is that plus `resourceMap.length > 1`. There is no setting behind the
day-view case, so local-settings cannot override it. `38-single-day` finds the mounted component
through the React fiber of `#main-calendar-id .rbc-calendar` (the first `stateNode` with an
`isInSplitView` method) and patches its prototype: `isInSplitView` honours only the explicit
"Split view" toggle (device-local `settings-storage.isSplitView`), and `mergeSameEvents` drops an
explicit `inputView` (which would force per-owner merging for 1) unless that toggle is on. Then
`resetEvents()` rebuilds the events. Nothing is hidden in the DOM; nothing is written anywhere.
If the page is React but the component is not found, it warns (`single-day:component-not-found`).

### 5.4d2 `time-zone` — the zone above the hour labels [fragile]

Vimcal renders the time-gutter header (`.rbc-time-header-gutter .time-gutter-header`, the corner
above the hour labels) empty when `isMobileView`; on desktop it holds the current zone's
abbreviation, which opens Time Travel. `41-time-zone` puts a button there with the abbreviation
(`Intl` short name) of the gutter component's own `currentTimeZone` prop (found through the React
fiber; the phone's zone as fallback), re-read every 30 s. A tap sends Vimcal's Time Travel
shortcut `Z` (keydown/keypress/keyup on `document.body`, `which` forced for Mousetrap), which
opens the same "Time Travel" zone picker as on desktop. While Time Travel is on, Vimcal's banner
(`.calendar-home-view-wrapper > .top-bar`, "…displayed in EST. Press ESC to return to PST") takes
the status bar's inset (the toolbar below stops padding for it), is at least 44 px tall, and a tap
anywhere on it clicks its `.text-link-top-bar` (ESC is only a keyboard hint). The full-height panels
under it (side menu, event panel) drop their own top inset and are as tall as their
container: Vimcal gives the menu 100dvh, which would run a banner's height off the bottom.

### 5.4e0 `commit-on-leave` — pending changes survive closing the app [fragile]

Vimcal saves a new, moved or deleted event as a deferred mutation: the server holds it until the
page confirms it, which the undo pop-up does when its timer (`UNDO_WINDOW_SECONDS`) ends
(`COMMIT_PENDING_MUTATION_NOW`). Swiping the app away inside that window lost the change. On the
shell's `app.background` (1.8+, every onPause, before recents can end the process), on
`bg.request` (older shells with background reminders on), and on `visibilitychange` → hidden or
`pagehide`, `57-commit-on-leave` finds the mounted component holding `_pendingMutationContext`
(React fiber walk from `#root`) and calls its own `commitShownPendingMutation()`, as Vimcal does
before the next change. The undo window ends early in exchange.

### 5.4e `menu-extras` — Settings and version in the side menu [fragile]

Appended as the last section of `.menu-bar .menu-bar-wrapper` (Vimcal's own section/item
classes): **Settings** opens Vimcal's settings modal with its desktop hotkey (`Ctrl+,`, then
`Cmd+,`; Mousetrap on `document`), falling back to calling `openSettingsModal()` on the layout
component found through the fiber of `#layout`; success = `#settings_modal-id` exists. Without
a native shell (userscript) it is followed by **`Vimcalt v<bundle>`**, which posts `open.external {url: "https://github.com/azoff/vimcalt"}` (the shell opens
it with `ACTION_VIEW`; desktop fallback `window.open`).

With a native shell, **Vimcalt settings** posts `open.settings` (the native settings screen,
§3.1, whose About page carries the versions). Shells before 1.7 also get **Send a test
notification** here (1.7+ has it in Vimcalt settings → Reminders, posted natively), which sends `new Notification("Vimcalt test notification", {tag: "vau-test"})` through
`window.Notification` (the shim on the phone, so the same path as Vimcal's reminders), asking
for permission first when it is `default`. The row's label says what happened for 6 s: sent,
notifications off (allow them in Android settings), or not shown.

### 5.4f Modals on the phone (layout.css L7, L13–L16, L19; `30-layout`) [fragile]

Vimcal's dialogs are ReactModal instances (`.ReactModal__Overlay > .ReactModal__Content`,
portalled to `<body>`, hence `body:has(#layout.app-wrapper-mobile)`), almost all through one
component: content box with inline centring (`top/left: 50%`, `translate(-50%, -50%)`,
`max-height: 90vh`) > a wrapper `div` with the dialog's pixel width > header row
(`.flex.items-start.justify-between`: title, then `.margin-left-ten` > `.close-button-wrapper`)
> the body. Confirmations end in a row of labelled buttons, primary last.

Up to bundle v7 L13 made **every** dialog a full-screen page and wrapped every flex row. A
three-button confirmation became a page with the question top left, the close button wrapped onto
its own line and the buttons in a corner above an empty screen.

- **Card or page (`30-layout`)**. Each dialog is measured as it appears, before paint, in
  Vimcal's own layout: `data-vau-modal="measure"` switches the bundle's dialog rules off (and
  lifts the 90vh cap), `offsetWidth × offsetHeight` is read, and the dialog is tagged
  `data-vau-modal="card"` if the box is at most 560 × 600 px **and** fits the viewport height
  with 16 px margins, else `"page"`. Nothing depends on which dialog it is. The tags are
  attributes (React rewrites `className`). A dialog is measured again only when its content is
  swapped (child list of the content box or of the wrapper changes: Vimcal reuses one dialog for
  a chain of questions) or the viewport **width** changes; not on changes deeper inside and not
  on height changes, so neither an open drop-down nor the keyboard flips a dialog between the
  two. In a card, the last element whose 2–4 children are all labelled buttons is tagged
  `data-vau-actions`.
- **L13 page** (`"page"`, and any dialog not tagged yet): fixed, `inset: 0`, 100vw × 100dvh,
  safe-area padding, own scroller, no transform.
- **L13b card**: Vimcal's own box (border, background, radius) centred, width
  `min(420px, 100vw − 32px)`, `max-height: 100dvh − 32px` with its own scroller (the viewport
  shrinks with the keyboard, §3). The `data-vau-actions` row is a full-width column, 44 px
  buttons, in reverse order: primary on top, Cancel at the bottom.
- **Both**: inline pixel widths inside are capped (`max-width: 100%`), `.flex` rows wrap, except
  the header row, which never wraps (a long title wraps its text; the close button stays in the
  top right corner, 44 px target growing outwards).
- **L14** settings (`#settings_modal-id`, a page): the section list sits above the settings as a
  two-column, 148 px scroller instead of a 210 px side column.
- Scheduling assistant (`.scheduling-assistant-wrapper`, a page): its people column | timeline row
  does not wrap, day columns keep their width, the timeline scrolls sideways.
- **L15** command menu (`.command-center-wrapper`, not a ReactModal): full-screen column, the
  result list takes the remaining height. Back closes it.
- **L7** event details pop-up (`#POP_UP_CONTAINER_ID.event-pop-up`): full screen, 40 px toolbar targets.
- **L16** event form (`#event-form`, a side panel) and availability panel (`#availability-panel`):
  fixed 332 / 360 px columns dropped, the form scroller ends above the sticky Save bar (the panel
  is `100dvh`, so the bar stays above the keyboard), Save fits the width.
- **L16 form rows**. Vimcal's mobile mode has two defects of its own in the form:
  `.event-form-location-wrapper` is `justify-content: space-around` (reset only under
  `.app-wrapper-desktop`), which centres the location row and the free/busy row; and the
  free/busy row's icon cell is not rendered in mobile mode, although the card is a two-column
  grid (`.event-form-icon-input-grid`, `1.5rem min(285px, 100%)`) filled in document order, so
  every later cell lands in the other column: the free/busy and visibility selects squeezed into
  the 24 px icon column, the priority and tag icons drawn over them. The bundle starts the rows
  at the left, makes the grid `30px minmax(0, 1fr)` and lets `#availability-and-visibility-section`
  span both columns with its own 14 px icon (`::before`, CSS mask), unless an `<svg>` cell
  directly precedes it (Vimcal rendering the icon again). The grid rules use `body:has()`: the
  same grid is in the full-page form.
- Full-page event form ("More options", `#event-form-full-page`, a ReactModal page): one column
  (its second column follows the first), cards as wide as the scroller, 38 px targets for
  collapse and close (padding on the `<svg>`, which carries the click handler).
- **L10** applies inside dialogs too (`body:has()`): the full-page form's content scroller is one
  of Vimcal's hover-only scrollers.
- **Drop-downs sharing a row** (L13). Vimcal's react-select containers in a row are
  `flex: 1 1 0` and clip their value, so in a row that no longer fits they shrink to the arrow
  instead of wrapping, and their menu (as wide as the control) clips its options. Seen in "Add
  notifications" for an all-day event: type | number | unit | "before at" | time is 502 px wide
  in Vimcal, 338 px in the card. Any react-select container (`[class*="-container"]` with a
  `[class*="-control"]` child) that is a child of a `.flex` row in a dialog gets
  `min-width: 120px`: the row wraps (type | number | unit, then "before at" | time), values and
  menu options are not cut.
- **Click-outside catcher** (L13). A picker opened inside a dialog comes with
  `.layout-over-lay` (fixed, inline `left: -10000px`, `right: 0`), which closes it on a tap
  beside it. The cap on widths inside dialogs (`max-width: 100%`) made it one screen wide at
  −10000 px, so taps landed on the form instead. It is exempt (`max-width: none`), as are
  react-datepicker poppers (a time list was as narrow as its field).
- **L19 date picker** (`.event-form-select-date-modal`: title, close X, month grid; used by the
  event form, the full-page form, the scheduling assistant and the multi-event editor). Vimcal
  places it `position: fixed; top: 100px; right: 362px`, i.e. left of the 360 px desktop form
  panel: on a 412 px screen only its right 50 px were visible. On the phone it is a centred
  card, `min(380px, 100vw − 32px)` wide, never taller than the viewport (own scroller), over a
  scrim (`box-shadow: 0 0 0 100vmax`), with 44 px day rows and 44 px targets for the X and the
  month arrows. Taps beside it hit Vimcal's `.layout-over-lay` and close it. Month grids shown
  inside a dialog (custom repeat: "ends on") get the same 44 px rows.
- **L19 time lists** (react-datepicker, `.react-datepicker--time-only`: 85 px wide, 30 px rows,
  under the field): 124 px wide, 44 px rows, height `min(264px, 40dvh)` (176 px inside a card,
  so the list stays within it).
- **Next and pickers** (`30-layout`). The keyboard's Next moves the focus with no key event, and
  Vimcal closes its pickers only on Tab or a tap outside, so one stayed open per field. A
  capture-phase `focusin` on document, when the focus enters an element outside the open pickers,
  closes every visible date picker (its `.monthly-modal-close`) and time list (`mousedown` on
  `<body>`) before React's handler opens the new field's own.
- **Back and pickers** (`layout.closePicker()`, called first by `layout.back()`). Escape with a
  picker open also reaches the dialog under it: the "Add notifications" card closes with its
  menu, the full-page form asks whether to discard. So Back closes a visible date picker by
  blurring its field and then "clicking" its X (Vimcal ignores the X while the field has the
  focus), a time list (`.react-datepicker-popper`) by a `mousedown` on `<body>`
  (react-datepicker's click-outside), a react-select menu (`[class*="css-"][class$="-menu"]`
  with the focus in its container) by blurring its input. The next Back sends Escape; when the
  focus is not inside the top-most dialog, it is dispatched on that dialog's box (ReactModal
  listens there, not on `document`).
- Search view: L9 and §5.4h.

Selectors that are utility classes rather than names (`.absolute.top-5.right-5`, `.flex.justify-end`,
`.flex.justify-between`, `.margin-left-ten`, `.overflow-y-auto`, `.width-1px`) are the fragile ones.

### 5.4h `search` — search view on the phone (layout.css L9) [fragile]

Vimcal's search view (`.search-wrapper.search-view-panel`, route `/search`) is a flex row:
`.search-header-wrapper` (input `.search-render-input`, close button, results scroller
`.search-empty-state-wrapper` with one `.search-result-bar` per hit, not virtualised) and a 360 px
`.side-panel-container` that always previews the selected hit (`#event-expanded`). The selection
follows the mouse (`onMouseEnter`) and a hit is selected as soon as results arrive, so the preview
is never empty; a click on a hit leaves search and opens the event pop-up on `/home`. Up to bundle
v6 L9 laid the non-empty preview over the list without a background: list and preview were drawn
on top of each other.

- **L9**: one column. The header wrapper is a flex column filling the panel (`100dvh`, which
  shrinks with the keyboard, §3: `adjustResize`); the results scroller takes the rest
  (`max-height: none`, `overscroll-behavior: contain`), result titles get the row width (Vimcal's
  cap is `100vw - 480px`, i.e. zero on a phone), the close button has a 44 px target. The preview
  column is `display: none` unless `html.vau-search-detail` is set; then it is an opaque
  (`background-color: inherit` from the panel), full-screen, self-scrolling page above the list.
- **`39-search`**: a capture-phase `click` listener on `document`. A click on a
  `.search-result-bar` inside the phone search view is stopped before React sees it; the row gets
  a synthetic `mouseover` (selects it, so the preview shows that hit), the input is blurred
  (keyboard down) and `html.vau-search-detail` is set. A bar `#vau-search-bar` (appended to the
  search panel, 48 px + safe area) offers **Results** (back to the list; query and scroll position
  untouched) and **Open in calendar** (replays Vimcal's own click on that row: search closes, the
  event pop-up opens, L7). The page also closes when the query is edited or the search view goes
  away (MutationObserver on `#root`).
- Back (`layout.back()`): an open result page closes first, then the search view (Escape).
- Kill switch off: L9 still hides the preview; a tap is Vimcal's click (straight to the pop-up).

### 5.4g `demo` — demo mode for screenshots [fragile]

Off unless `vau:config.demo === true` (or bridge message `demo.set {on}`; turning it off
reloads). Replaces on render, before paint (MutationObserver on `document`, child list +
character data): event titles (`.rbc-event`, agenda summary, pop-up title) → a fixed list
("Standup", "Focus time", …) chosen by a hash of the original, so the same event always gets
the same title; calendar-list names → "Work", "Personal", …; split-view owners → "Alex Example",
…; account name/address → "You" / "you@example.com"; every e-mail address and link anywhere →
`you@example.com` / `https://example.com`. In the event pop-up, event/availability panel,
search view and agenda, any other text that is not a date/time is overwritten with same-length
filler and blurred (`.vau-demo-blur`), so nothing real sits under the blur.
The full-page event form (`#event-form-full-page`, a dialog outside the panels) is treated the
same way, its tab row excepted; in its scheduling assistant the people column
(`.scheduling-assistant-wrapper .cell-height .truncate`) gets placeholder names. The date
picker's title (`.monthly-modal-title`) is a fixed label and stays readable.
Field values and select values are blurred by CSS; every image that is not part of Vimcal's
own shell is drawn as a generic initial avatar. Display only. Pure text functions in
`VAU.demoText`.

### 5.5 `notifications` — Notification API shim

Install only when `typeof window.Notification === "undefined"` (true in Android WebView
**[device]**, E5) or when `vau:config.forceNotificationShim` is set (for desktop testing).

- `window.Notification`: a class extending `EventTarget`; constructor `(title, options)`;
  properties `title`, `body`, `tag`, `data`, `onclick`, `onclose`, `onerror`, `onshow`;
  `close()`; static `permission` (getter backed by boot config and updated by
  `notify.permission`), static `requestPermission(cb)` returning a Promise and also calling
  the legacy callback (Push.js uses both forms), static `maxActions = 0`.
- `new Notification(...)` assigns `nid` (incrementing integer), posts `notify.show`, fires
  `show` asynchronously. `notify.click` from native fires a `click` event / `onclick` on the
  matching live instance (Vimcal's handler navigates to the event and opens its preview).
- Do not define `ServiceWorkerRegistration.prototype.showNotification`; with a constructible
  `Notification` Push.js never takes the service-worker path.
- `requireInteraction: true` maps to a normal, non-auto-dismissed Android notification.

### 5.6 `auth-relay` — only active for one page load after a relayed sign-in

See §6.2. When `__VAU_BOOT.authRelay === "desktop"`: fetch-hook transformer for `POST` to
`https://prod.vimcal.com/app/` whose JSON body has
`redirect_uri === "https://calendar.vimcal.com/login"` → replace with
`"https://calendar.vimcal.com/desktop-login"`. Applies to at most the first 2 matching
requests, then disables itself. Never logs bodies.

### 5.7 `bridge`

Wraps `VauNative` (§3.1), JSON encode/decode, request/reply correlation, and the desktop mock.

### 5.8 `diagnostics`

After the app has mounted (or 15 s), post `ready` with module statuses. Self-checks, each
yielding `ok`/`warn`: `#layout` exists; mobile mode class present; `.rbc-time-content` exists;
`master-account-storage` parses; fetch hook still installed (`window.fetch` is ours or wraps ours).

### 5.9 Failing soft

Vimcal will change under us. Rules:

- A selector that matches nothing must do nothing (CSS already behaves this way; JS must
  time out quietly).
- A fetch transformer that throws must fall through to the untouched request/response.
- When a self-check warns, show a small dismissible banner ("Vimcal changed; some phone
  fixes are off. Check for an update.") that triggers the update check. The app must remain
  usable as plain Vimcal-in-a-WebView.

---

## 6. Sign-in design

### 6.1 The constraint

Google rejects OAuth in embedded WebViews (`disallowed_useragent`) by user-agent detection.
The sign-in must happen in a real browser (Chrome Custom Tab), yet the session cookie must
end up in the **WebView's** cookie jar, and Vimcal's redirect URIs are `https` URLs on a
domain we do not own. Because the cookie is set by the `…/google/authenticate` API response
(§2.2), the trick is to get the authorization **code** back into the WebView and let the
WebView perform the exchange. No cookie or token is ever copied by our code.

Common first half (all methods except C): the user taps Vimcal's own "Sign in with Google"
button in the WebView; the page builds the OAuth URL (creating its nonce in WebView
`localStorage`) and navigates to it; `NavigationPolicy` intercepts the navigation and gives
the URL to `AuthController` instead of loading it.

### 6.2 Method A — desktop-login relay (primary)

Uses the redirect path and custom scheme Vimcal's own desktop app uses.

1. `AuthController` rewrites the query parameter `redirect_uri` from
   `https://calendar.vimcal.com/login` to `https://calendar.vimcal.com/desktop-login`
   (only if it is exactly the former; `/welcome` and `/magic-link` are left alone and fall
   back to method B behaviour) and opens the URL in a Chrome Custom Tab. It records
   `pending = {provider, state, startedAt}` in memory + `SharedPreferences` (state string
   only; expires after 15 min).
2. The user signs in with Google in the Custom Tab. Google redirects to
   `https://calendar.vimcal.com/desktop-login?code=…&state=…`, which runs Vimcal's page **in
   Chrome**; that page navigates to `vimcal-production://code=…&accountType=…&oauthNonce=…`.
3. The app declares an intent filter for scheme `vimcal-production`
   (`ACTION_VIEW`, `BROWSABLE`, `DEFAULT`) on `MainActivity`. The URI is not well-formed
   (the parameters sit where the host would be): parse `intent.dataString` by stripping the
   `vimcal-production://` prefix and splitting on `&`/`=`. Accept `code=` (Google) or
   `outlook=` (Microsoft); ignore anything else in v1 (`sso_login_token=` is out of scope).
4. `AuthController` validates there is a non-expired `pending`, then builds
   `https://calendar.vimcal.com/login?code=<code>&state=<pending.state>` (URL-encoded;
   reuse the original `state` so the provider prefix, account type and nonce are intact),
   re-installs the document-start script with `authRelay: "desktop"`, and loads that URL in
   the WebView. It then clears `pending` and, after that page load, resets `authRelay` to `null`.
5. Vimcal's `/login` page sees `code`+`state`, and POSTs `…/google/authenticate`. The
   `auth-relay` module (§5.6) rewrites `redirect_uri` in the body to the `/desktop-login`
   value so it matches what Google issued the code for. The response sets `jwt` in the
   WebView cookie jar. Vimcal routes to `/mobile-download`; `route-guard` sends it to `/home`.

Properties: no user setup; no cookie handling; the provider only ever sees a real browser.
Costs/risks:

- **[device]** Chrome may refuse a script-initiated navigation to a custom scheme without a
  fresh user gesture. Vimcal's page appears to offer a retry UI when the hand-off does not
  complete; whether that is tappable in a phone-width Custom Tab is unknown → E1.
- Depends on three Vimcal internals: the `/desktop-login` redirect being registered, the
  `vimcal-production://` format, and `redirect_uri` being a body field. **[fragile]**
- We register a URI scheme that belongs to Vimcal's product. If Vimcal ever ships an Android
  app using it, Android will show a chooser. Acceptable for an unofficial app; say so in the README.

### 6.3 Method B — user-approved link capture (fallback, selectable in settings)

No rewriting at all; relies on Android routing `https://calendar.vimcal.com/login` to our app.

1. Manifest intent filter: `https` / `calendar.vimcal.com` / `pathPrefix="/login"`,
   **without** `autoVerify` (we cannot host `assetlinks.json` on a domain we do not own, so
   verification can never succeed).
2. One-time user step (Android 12+): Settings → Apps → *this app* → Open by default → Add
   link → tick `calendar.vimcal.com`. The settings dialog deep-links there with
   `Settings.ACTION_APP_OPEN_BY_DEFAULT_SETTINGS` and shows whether approval is in place
   (`DomainVerificationManager.getDomainVerificationUserState`).
3. OAuth URL opens unmodified in a Custom Tab. Google redirects to
   `https://calendar.vimcal.com/login?code=…&state=…`; Android delivers it to `MainActivity`;
   load **that exact URL** in the WebView. Vimcal's own JS does everything else.

Properties: zero dependence on Vimcal internals beyond the public redirect. Costs/risks:

- A manual settings step, and it also captures ordinary `calendar.vimcal.com/login` links.
- **[device]** Whether Chrome hands a server redirect inside a Custom Tab to a
  user-approved (unverified) handler, rather than just loading the page, is not guaranteed → E3.
  If Chrome keeps the page, Chrome's copy of Vimcal consumes the code and the attempt is lost.

### 6.4 Method C — in-WebView sign-in with a browser-like user agent (REJECTED by the owner, §14; kept for the record only)

Strip `; wv` and `Version/4.0` from the user agent so Google does not classify the WebView as
embedded, and let the whole flow run in the WebView.

Honest evaluation: it is the simplest and often works, but it deliberately defeats Google's
embedded-browser policy, can stop working at any time, can trigger "suspicious sign-in"
friction on the account, and means the Google password is typed into an app-controlled
WebView — exactly what the policy exists to prevent. It is included only behind an explicit
settings toggle with that warning, never as a silent fallback, and only if E1 and E3 both fail.
Microsoft sign-in generally works in a WebView without this (tenant policy permitting).

### 6.5 Rejected alternatives

- **D. Emulate Vimcal's Electron shell** (UA containing ` Electron/` + a fake `window.vimcal`):
  would unlock the desktop login listener and a native notification hook, but flips ~70
  `isElectron()` branches and requires faking ~60 bridge methods. Far too much surface.
- **E. Copy cookies from Chrome**: impossible (HttpOnly, different app sandbox).
- **F. Own OAuth client**: Vimcal's backend only accepts codes issued to its client id.
- **G. Magic link / SSO token flows**: exist in the bundle (`/magic-link`, `sso_login_token`)
  but are account-type specific and unexplored; possible later addition.

### 6.6 Experiments (run in M0 on the device, in this order)

Use a throwaway debug build; record only pass/fail and error strings — never codes, cookies
or account identifiers.

| # | Question | Procedure | Pass criterion |
|---|---|---|---|
| E0 | Baseline | Load Vimcal in a default-UA WebView, tap Google sign-in without interception | Expect Google's `disallowed_useragent` page (confirms the premise) |
| E1 | Does the desktop relay reach the app? | Method A steps 1–3 | `MainActivity` receives a `vimcal-production://` intent containing `code=`; note whether it was automatic or needed a tap |
| E2 | Does the WebView exchange succeed? | Method A steps 4–5 | WebView ends on `/home` signed in; `CookieManager.getCookie("https://prod.vimcal.com")` is non-empty (check presence only); still signed in after force-stop + relaunch |
| E3 | Does a user-approved link capture the redirect? | Method B | `MainActivity` receives the `https://calendar.vimcal.com/login?code=…` intent |
| E4 | Add a second account while signed in | Method that passed | Account added (exercises the nonce check) |
| E5 | Microsoft | Same as E1/E2 with the Microsoft button | Signed in (also record whether plain in-WebView works) |
| E6 | Method C | Only if E1 and E3 fail | Record result |
| E7 | Environment facts | Log `innerWidth`, `typeof Notification`, document-start script ran before app scripts | `innerWidth <= 600`; `undefined`; yes |

Decision rule: A passes E1+E2 → A is default, B is the alternate. A fails, B passes → B is
default with the guided setup screen. Both fail → stop and re-plan with the owner before
enabling C.

### 6.7 Session lifetime and sign-out

The `jwt` cookie lasts about a year and Vimcal's local state persists in WebView storage;
`CookieManager.flush()` on pause. Sign-out uses Vimcal's own menu. "Clear site data" in the
settings dialog clears cookies for `vimcal.com` hosts and WebView storage, then reloads.

---

## 7. Notification bridge (native side)

- Channel `reminders` (importance HIGH), created on first run. `POST_NOTIFICATIONS` runtime
  permission (Android 13+) requested when the page calls `Notification.requestPermission`
  (Vimcal does so once signed in). The result is reported as `notify.permission` and in boot config.
- `notify.show {nid, title, body, tag}` → `NotificationCompat` with small icon = the app's
  monochrome glyph, title/body as given, `setAutoCancel(true)`, category `REMINDER`.
  Android notification id = stable hash of `tag` if present, else `nid`.
- Tap → `PendingIntent` to `MainActivity` with `nid` → bring to front → if the page instance
  that created `nid` is still alive, send `notify.click {nid}`; otherwise just show the app.
- `notify.close` → cancel.
- Notification text is displayed and discarded; never persisted or logged.

### 7.1 What happens in the background (be explicit in the README)

Reminders are computed by page timers. They fire only while the WebView's JavaScript is
running: reliably while the app is on screen, for a short and unpredictable time after it is
backgrounded (Android freezes cached apps), and not at all after the process is killed.
The shell does not call `WebView.pauseTimers()` and does not call `WebView.onPause()` on
`Activity.onPause` (so timers keep running as long as the OS allows), but that is best effort.

Options considered:

| Option | Verdict |
|---|---|
| Foreground service keeping the WebView alive | Works, but a permanent notification and battery cost for a calendar. Not in v1; could be an opt-in later. |
| Pre-scheduled alarms: while the page is open, a module reads upcoming events from the page's IndexedDB, computes the next 48 h of popup reminders, and hands `{fireAt, title, body}` to native `AlarmManager` exact alarms | Feasible and light at runtime, but re-implements Vimcal's reminder logic against a private schema, goes stale when events change while the app is closed, and stores event titles in app storage. Stretch milestone M7, opt-in. |
| Rely on the phone's calendar provider | The same events exist in Google/Outlook calendars, whose own apps already deliver reminders. Recommended default advice. |

### 7.2 Background reminders (opt-in, shell 1.2)

A hybrid of the first two options above that leaves the decision to Vimcal's own code: the
alarms only decide *when the page runs*, never what it shows.

- **Switch.** Vimcalt settings → "Background reminders": Off (default) or On with a refresh
  interval of 5 / 10 / 15 / 30 minutes (default 10). Turning it on asks for notifications and
  for the battery-optimisation exemption (without it Android delays the wakes and cuts the page
  off the network in Doze). Exact alarms come from `USE_EXACT_ALARM` (a calendar app's core job;
  `SCHEDULE_EXACT_ALARM` on Android 12). Boot config gets `bgReminders: true`. The first time
  the calendar is open (shell 1.3+) a dialog offers the same switch once ("Turn on" / "Not
  now"); either answer is final, settings keep the switch. Android lists none of this under App
  info → Permissions: exact alarms are granted with the install and the exemption is App info →
  App battery usage → Unrestricted.
- **Reminder times** (`55-reminders`). Vimcal's check (`checkForNotification`, run each minute
  by its wake-up worker) fires a reminder only in its exact minute: event start (local midnight
  for all-day events) minus a popup reminder's minutes, by Vimcal's own rule
  (`createNotificationsList`): the calendar's popup `defaultReminders` when the event has
  `useDefault` and the calendar has some (Outlook calendars: 15 minutes), otherwise the event's
  popup `reminders.overrides`, whatever `useDefault` says. A copy Vimcal has just written for an
  event created or edited on the device can carry overrides without `useDefault: false`, or its
  start as a string (handled since bundle 14). The
  module reads the same data (per-account IndexedDB `events`, localStorage
  `all-calendars-storage`) and posts `bg.schedule {times}`: the reminder minutes of the next 26 h,
  epoch ms only. While MainActivity's page sends it, the shell counts it as a refresh (so no
  wake re-checks what the open page just read). It also re-scans 3 s after Vimcal writes to an
  account's `events` store (IndexedDB put/add/delete/clear are wrapped at document start, so a
  sync, an edit made on the device or a refresh queues its reminders at once; bundle 16), and
  each schedule carries a `diag` line (counts and reminder field names only) for the log. The
  shell also sends `bg.request` whenever the
  app comes to the front or leaves it (shell 1.4), so an event created just before closing the
  app is queued, and opening the app is a manual way to re-queue. It does so 20 s and 90 s after load (15 s / 40 s in a background page), every
  5 minutes while running, and on `bg.request`. Extra minutes cost a wake; it errs that way.
- **Wakes** (`WakePlan`, `BackgroundReminders`). One chained exact alarm
  (`setExactAndAllowWhileIdle`): the earlier of the next refresh (interval after the last run,
  at the start of a minute) and 45 s before the next reminder minute (at once if that lead has already passed but the
  minute is still due, e.g. the app closed seconds before it). Re-armed on boot, app
  update and exact-alarm permission change.
- **A run** (`BackgroundPageService`). A short foreground service (type `shortService`, a silent
  min-importance "Checking for reminders" notification on a channel that never badges the
  launcher icon) with a partial wake lock, until 60 s after
  the start of the last reminder minute it covers (reminders within the window chain), at most
  170 s. If MainActivity's page is alive the service only keeps the process unfrozen. Otherwise it
  loads Vimcal in a headless WebView with the same bundle (`background: true`), handles
  `notify.show`/`notify.close`/`bg.schedule`/`log`, lets nothing navigate off the app origin, and
  is dropped as soon as the activity starts (one page at a time: Vimcal's tab-id check).

- **Log** (shell 1.4). Vimcalt settings → "Background reminder log": the next wake and the last
  60 steps (alarm fired, page loaded / ready, scan counts, notification shown or blocked, page
  closed, re-arms), times and counts only, kept on the phone.

### 7.3 Event-aware reminders

- When the shim shows a notification, `VAU.notifyExtrasAsync(title)` (55-reminders) matches it to
  the reminder minutes around now (by title, or the only candidate); when the scan has not seen
  the event it reads Vimcal's events store directly and takes the event with that title starting
  nearest to now (−30 min to +26 h). Starts come from the true instant (`trueStartTime`,
  `defaultStartTime` / `start_time_utc` / raw times with an offset) before `eventStart`, which is
  Vimcal's display copy (`convertToTimeZone(trueStart, {timeZone})`) and is hours off when the
  phone's zone differs from Vimcal's. The post waits for this up to 5 s, then goes without. It
  carries `match {how: scan|direct|none|timeout|error, ms}`, and the shell logs one line per
  notification in the background reminder log: how it matched, how long, which buttons (no titles).
  `conf` is `conferenceUrl`, else Google's hangout/conference data, else a Zoom/Meet/Teams/Webex
  link in the location or description. `notify.show` carries
  `event: {key, cal, start, conf, loc, guests}` (`conf` https only; `loc` free text).
- Native: id = hash of `key@start` (a second page replaces, never stacks); category `EVENT`,
  `when` = event start; actions **Join** (`ACTION_VIEW` on `conf`, so Meet/Zoom open it; Join and
  Directions go through the invisible `NotificationLinkActivity`, which cancels the notification
  first, since Android auto-cancels only for a tap on the body),
  **Directions** (Google Maps directions link for `loc`) and **Email guests** (when there are
  other attendees). Event data lives only in the notification's intents.
- Tap / Email guests → MainActivity → `notify.open {key, cal, action?}` once the page is
  `ready`. The bundle finds the event in IndexedDB and calls Vimcal's
  `onClickNotification(event, userCalendarId)` (React class component found from the root
  fiber): it navigates to the day, opens the preview and selects the calendar if needed. With
  `action: "email"` it then calls the layout's `showEmailModal(previewedEvent, true)`: Vimcal's
  "Email guests" in its running-late form.
- Read state is local: notification ids only, unread until tapped, acted on (Email guests) or
  swiped away (delete intent → `NotificationReadReceiver`). The unread count is each
  notification's number; the launcher dot follows the reminders in the shade.

---

## 8. Update protocol

### 8.1 Versions

- **Shell version** `MAJOR.MINOR` in `version.properties`; `versionCode = MAJOR*1000 + MINOR`;
  `versionName = "MAJOR.MINOR"`. Bump when anything under `app/` changes.
- **Shell API** (integer, `version.properties`): bump when the bridge contract changes.
- **Bundle version**: integer in `inject/VERSION`, monotonically increasing, never reset.
  `inject/MIN_SHELL_API` is the lowest shell API that bundle needs.
- **Release tag**: `v<MAJOR>.<MINOR>.<BUNDLE>` (e.g. `v1.2.17` = shell 1.2, bundle 17).
  CI fails if the tag disagrees with the files.

### 8.2 Release assets (every release has all four)

| Asset | Content |
|---|---|
| `vimcalt-<MAJOR>.<MINOR>.apk` | signed release APK (embeds this release's bundle) |
| `inject.js` | the inject bundle |
| `manifest.json` | see below |
| `manifest.json.sig` | base64 RSA-SHA256 signature of the exact `manifest.json` bytes, made with the APK signing key |

```json
{
  "schema": 1,
  "tag": "v1.2.17",
  "apk":    { "versionCode": 1002, "versionName": "1.2", "shellApi": 1,
              "asset": "vimcalt-1.2.apk", "size": 1234567, "sha256": "<hex>" },
  "bundle": { "version": 17, "minShellApi": 1,
              "asset": "inject.js", "size": 23456, "sha256": "<hex>" }
}
```

### 8.3 Check

- When: on cold start if the last successful check is older than 6 h, and on "Check for
  updates" (settings, or the diagnostics banner's `update.check`). Never blocks startup; failures are silent (logged in debug).
- `GET https://api.github.com/repos/azoff/vimcalt/releases/latest` with
  `Accept: application/vnd.github+json`, a generic `User-Agent`, and `If-None-Match` with the
  stored ETag (a 304 does not count against the unauthenticated rate limit). No token.
- From the release JSON take `html_url` and the `browser_download_url` of `manifest.json` and
  `manifest.json.sig`; download both (size cap 64 KiB).
- **Verify the signature** before trusting anything: public key = the app's own signing
  certificate (`PackageManager.GET_SIGNING_CERTIFICATES`), `Signature("SHA256withRSA")`.
  On failure: ignore the release entirely.

### 8.4 Decide

```
if manifest.apk.versionCode > installed versionCode:
    offer "New app version <versionName>" → [Download and install]: download the APK asset to
    cacheDir/updates/, check size + sha256 against the signed manifest, hand it to the system
    installer (FileProvider URI + ACTION_VIEW; REQUEST_INSTALL_PACKAGES — if not yet allowed,
    send the user to "Install unknown apps" for Vimcalt and continue on return)
    (also offer the JS-only update below if applicable, so fixes are not held hostage)
if manifest.bundle.version > active bundle version
   and manifest.bundle.minShellApi <= this shell's API:
    offer "Phone fixes update (v<bundle.version>)" → [Update]
```

JS-only update on accept: download `inject.js` (cap 1 MiB) to a temp file in `filesDir`,
check `size` and `sha256` against the signed manifest, check the first line carries the
expected version header, atomically rename to `filesDir/bundle/inject-<version>.js`, write
`bundle/active.json {version, sha256}`, re-install the document-start script, reload the WebView.
Never auto-apply without the prompt. "Skip this version" is remembered per version.

### 8.5 Selection, offline and rollback

- Active bundle = the higher version of (embedded asset, cached verified file whose sha256
  still matches `active.json` and whose `minShellApi` is satisfied). After an APK update the
  embedded bundle usually wins and stale cache files are deleted.
- With no network, or GitHub unreachable, the app runs with the active bundle; nothing in the
  startup path waits on the network.
- Health: a cached bundle is "confirmed" once its `ready` message arrives. If two consecutive
  cold starts with an unconfirmed cached bundle produce no `ready` within 20 s of page load,
  delete it, fall back to embedded, and tell the user. "Reset bundle to embedded" is always
  available in settings.

### 8.6 Trust model (state it in the README)

The inject bundle runs inside the user's signed-in Vimcal page; whoever can publish a bundle
can act as the user. Hence: HTTPS to GitHub only, signature tied to the APK signing key
(a compromised GitHub token alone cannot ship a bundle), explicit user consent per update,
and no remote configuration of any other kind.

---

## 9. Local development

### 9.1 Machine setup (Linux; nothing but `adb` is assumed present)

- JDK 17 (e.g. distro package `openjdk-17-jdk-headless`).
- Android command-line tools unpacked to `$HOME/Android/Sdk/cmdline-tools/latest`;
  `export ANDROID_HOME=$HOME/Android/Sdk`; then
  `sdkmanager "platform-tools" "platforms;android-<target>" "build-tools;<latest>"` and accept licences.
- Gradle via the committed wrapper (`./gradlew`); the first implementer generates the wrapper
  once (any Gradle ≥ the AGP requirement) and commits it.
- No Android Studio, emulator, Node or npm required. Phone: USB debugging on; `adb devices`.
- Python 3 (stdlib only) for `tools/dev-inject.py`; `sha256sum`, `openssl` for manifests.

### 9.2 Inject bundle loop (desktop first)

Target: a desktop Chromium window sized to the phone (about 412×915 CSS px; any width ≤ 600
keeps Vimcal in mobile mode), signed in to Vimcal, started with `--remote-debugging-port`.

- `tools/build-bundle.sh` → `dist/inject.js` and `dist/vimcalt.user.js` (same code
  with a userscript header: `@match https://calendar.vimcal.com/*`, `@run-at document-start`).
- `tools/dev-inject.py --port <p>`: finds the Vimcal tab over CDP, calls
  `Page.addScriptToEvaluateOnNewDocument` with mock boot config + `inject/dev/mock-native.js`
  + `dist/inject.js`, reloads. `--watch` rebuilds and re-injects on file change. This mirrors
  the APK's document-start injection exactly.
- `--guard` (use it on any real account): every request that is not GET/HEAD/OPTIONS is failed at
  the network layer, on every host, except an allowlist of Vimcal's read-style POSTs
  (`GUARD_READ_POSTS`: event listing, busy times, search, sync, metrics). Creating an event is a
  POST and can e-mail guests, so the default is to block. It prints method and path only.
- Alternatively install the `.user.js` in a userscript manager.
- On desktop the mock bridge prints messages to the console and maps `notify.show` to the
  browser's real `Notification`; set `vau:config.forceNotificationShim` to exercise the shim.
- Never paste real page text, storage values or screenshots into issues/commits. The audit
  script reports structure only.

### 9.3 App loop

- `./gradlew :app:installDebug` (runs `tools/build-bundle.sh` first and copies the result to
  `app/src/main/assets/inject.js`), then `adb shell am start -n <appId>/.MainActivity`.
- Inspect the WebView from desktop Chrome at `chrome://inspect` (debug builds).
- Debug-only bundle override: `adb push dist/inject.js /sdcard/Android/data/<appId>/files/dev-inject.js`
  — a debug build prefers that file when present (release builds ignore it).
- Simulate the auth deep link:
  `adb shell am start -a android.intent.action.VIEW -d 'vimcal-production://code=TEST&oauthNonce=0123456789abcdef0123456789abcdef'`.

---

## 10. CI (GitHub Actions)

Pin third-party actions by commit SHA. Workflows need no secrets except in `release.yml`.

### 10.1 `ci.yml` — push and pull request

1. Checkout; JDK 17 (Temurin); Gradle cache.
2. `tools/check-no-pii.sh`.
3. `tools/build-bundle.sh`; syntax-check the output (`node --check dist/inject.js` — Node is
   preinstalled on hosted runners; it is not a project dependency).
4. `./gradlew :app:testDebugUnitTest :app:lintDebug :app:assembleDebug`.
5. Upload the debug APK and `inject.js` as workflow artifacts.

### 10.2 `release.yml` — on tag `v*.*.*` (`permissions: contents: write`)

1. Checkout; JDK 17; verify tag == `v<shellVersionName>.<inject/VERSION>`.
2. Build bundle; decode the keystore: `echo "$SIGNING_KEYSTORE_BASE64" | base64 -d > "$RUNNER_TEMP/release.jks"`.
3. `./gradlew :app:assembleRelease` with signing config from env
   (`SIGNING_KEYSTORE_PASSWORD`, `SIGNING_KEY_ALIAS`, `SIGNING_KEY_PASSWORD`); R8 on.
4. `apksigner verify --print-certs`; rename to `vimcalt-<ver>.apk`.
5. `tools/make-manifest.sh` → `manifest.json`; `tools/sign-manifest.sh` signs it with the same
   key (keytool → temp PKCS12 → PEM, `openssl dgst -sha256 -sign`, base64) → `manifest.json.sig`,
   verifies the signature, checks the APK signer certificate is the keystore certificate, and
   shreds temp key material. RSA keys give SHA256withRSA; EC keys SHA256withECDSA (the app accepts both).
6. `gh release create "$TAG" --generate-notes` with the four assets (§8.2).

Secrets: `SIGNING_KEYSTORE_BASE64`, `SIGNING_KEYSTORE_PASSWORD`, `SIGNING_KEY_ALIAS`,
`SIGNING_KEY_PASSWORD`. One-time creation by the owner (self-signed, RSA so the manifest
signature scheme works):

```
keytool -genkeypair -v -keystore release.jks -alias release -keyalg RSA -keysize 4096 \
  -validity 10000 -dname "CN=vimcalt"
base64 -w0 release.jks   # → SIGNING_KEYSTORE_BASE64
```

Keep an offline backup: losing the key means every user must uninstall to upgrade, and
existing installs will reject future bundle manifests.

### 10.3 `tools/check-no-pii.sh`

Fails the build if tracked files contain: an email address whose domain is not
`example.com`/`example.org`/`users.noreply.github.com`; a JWT-shaped string
(`eyJ…\.…\.…`); a `code=4/` Google auth code; or image files outside `app/src/main/res` and
`docs/` (to keep screenshots out by default).

---

## 11. Launcher icon and naming

- Owner decision (revised): the icon is based on Vimcal's own three-wave mark, taken from the
  vector shapes in Vimcal's public web bundle, with liberties that keep it obviously different
  from the official icon: the waves are recoloured in Android's green family (`#3DDC84`,
  light mint to deeper green) instead of Vimcal's pink/magenta gradient, on Android's navy
  (`#073042`) instead of Vimcal's near-black circle. No wordmark.
- Delivered as an adaptive icon in vector drawables: `ic_launcher_background.xml` (flat navy),
  `ic_launcher_foreground.xml` (the waves with a linear gradient, inside the 66 dp safe zone of
  the 108 dp canvas) and `ic_launcher_monochrome.xml` (flat glyph for themed icons). The same
  glyph, flat white, is the notification small icon (`ic_notification.xml`). No rasters.
- Wording everywhere (label, README, About): "Vimcalt" / "an unofficial Android app for
  Vimcal — not affiliated with Vimcal". The word Vimcal is used only to say what the app
  connects to.

---

## 12. Test plan

### 12.1 JVM unit tests (`app/src/test`)

- Deep-link parser: `code=`, `outlook=`, extra/missing parts, junk, wrong scheme.
- OAuth URL rewrite: only exact `/login` redirect is rewritten; other params preserved byte-for-byte.
- Resume URL builder: encoding of `code` and `state`.
- Manifest parsing, signature verification (test key), version decision table (§8.4),
  bundle selection and rollback state machine (§8.5).
- Navigation policy table (§3.1).

### 12.2 Inject bundle tests (run in a browser page via `tools/dev-inject.py --selftest`, no Vimcal needed)

A static harness page (`inject/test/harness.html`, synthetic DOM mirroring §5.3's map, fake
`fetch`) asserting:

- `local-settings`: PATCH with only local keys → no network call, synthetic 200; mixed keys →
  reduced body sent; response overlay rewrites `master_account.settings` and
  `master_account_settings`; unrelated responses are returned as the same object, unparsed;
  transformer exception → passthrough.
- `route-guard`: `/mobile-download` → `/home` + `popstate`; loop limit; sign-up email call stubbed.
- `gestures` (pure): left and right edge bands, direction lock, thresholds, tracker, swipe →
  action table. With the synthetic DOM and synthetic touch events: grid swipes click the toolbar
  arrows; vertical moves, long-press drags and text fields do not; left edge → side menu, right
  edge → calendar list; swipes towards the drawer's edge and Back close; no touch event is ever
  cancelled.
- `drawers`: toolbar button (next to the avatar); taps behind the open calendar list never reach
  the calendar.
- `overscroll` (pure): rubber-band offset (resistance, monotonic, bounded, symmetric), ends,
  pull bookkeeping. DOM: a pull past the top moves the scroller and release resets it; sideways
  and inward moves do nothing; nothing is cancelled.
- `layout`: a small synthetic dialog becomes a centred card (close button beside the wrapped
  title in the top right corner, buttons stacked full-width, primary on top), stays a card with a
  drop-down inside, becomes a page when its content is swapped for a long one; a wide or tall
  dialog is a full-screen page; `modalKind` (pure). Event form: with Vimcal's grid and its missing
  icon cell, every control sits in the control column, one row per field, nothing overlaps.
  Date picker: with Vimcal's placement (`right: 362px`) it is a centred card fully on screen in
  the form and in a page dialog, seven days a row, 44 px rows and close target; the
  click-outside catcher covers the screen inside a dialog; Back closes it (focus off the field,
  then its X), a time list (press outside) and a drop-down menu (blur) without Escape, and the
  next Escape goes to the dialog box. "Add notifications" row: drop-downs keep ≥ 120 px, the row
  wraps inside the card, values and menus are not cut; time lists have 44 px rows.
- `menu-extras`: section placement, version label, `open.external`, the settings hotkey.
- `demo` (pure): deterministic placeholders, date/time detection, address/link scrubbing. DOM:
  titles, calendar names, addresses replaced as they render; unknown pop-up text blurred;
  scheduling-assistant people replaced, other full-page form text blurred.
- `notifications`: `permission`, both `requestPermission` forms, `onclick` and
  `addEventListener("click")` both fire on `notify.click`, `close()`.
- `auth-relay`: rewrites only with boot flag, only matching bodies, at most twice.
- Core: a throwing module does not stop the others; kill switches work.

### 12.3 Manual checks against real Vimcal (desktop at phone width, then device)

Checklist (record pass/fail only):

1. Signed-out cold start shows Vimcal's login page.
2. Sign-in completes and lands on `/home`, not `/mobile-download`; no "download" email arrives.
3. Calendar grid spans the full width; vertical scroll is smooth; the page frame does not
   move or bounce; no horizontal clipping in day, 4-day, week, month.
4. No left panel on start, even if the account has the calendar list on the left.
5. Open an event → panel is full screen; Back closes it; Back again backgrounds the app.
6. Create and edit an event with the on-screen keyboard; fields stay visible.
7. Side menu opens/closes from the hamburger.
8. View switcher changes the view; DevTools network shows no request body containing
   `calendar_view`; desktop Vimcal's view is unchanged after its reload; phone view survives restart.
9. Change the view on desktop; phone view is unchanged after reload.
10. "Test notification" (Vimcal's command) produces an Android notification; tapping it
    foregrounds the app. A real reminder fires while the app is on screen.
11. External links (meeting URLs, maps, mailto) open outside the app.
12. Airplane mode cold start: app opens, bundle active, Vimcal shows its own offline state.
13. Update flows against a test release: JS-only update applies after consent; tampered
    `inject.js` (hash mismatch) and tampered manifest (bad signature) are rejected; newer APK
    offers the download; broken bundle rolls back after two starts.
14. Force-stop and relaunch: still signed in.
15. Disable each module by kill switch: app still works as plain Vimcal.

---

## 13. Milestones (riskiest first)

| # | Deliverable | Exit criterion |
|---|---|---|
| **M0** | **Sign-in spike**: minimal debug APK — WebView, navigation interception, Custom Tab, both intent filters, hard-coded inline versions of `route-guard` and `auth-relay`. Run E0–E7. | A sign-in method is proven on the device (decision rule §6.6), or the project stops for a re-plan. Findings written into this spec. |
| M1 | Project skeleton: Gradle, repo layout, `build-bundle.sh`, core + bridge + mock, `dev-inject.py`, `ci.yml`, PII check. Proper `AuthController` for the chosen method (+ settings toggle for the alternate). | CI green; desktop loop works; device sign-in works from a clean install. |
| M2 | `route-guard`, `local-settings`, `layout` L1–L5, `view-switcher`, prototyped on desktop then on device. Websocket-settings question answered. | Checklist items 2–9. |
| M3 | Notification shim + native bridge + permission flow. | Checklist item 10. |
| M4 | Icon, naming, settings dialog, back handling, external links, file chooser, diagnostics banner. | Checklist items 5, 11, 15. |
| M5 | Release pipeline: keystore secrets, `release.yml`, manifest + signature, first tagged release. | A signed APK and bundle are attached to a GitHub Release by CI. |
| M6 | Update checker, JS-only updates, rollback. | Checklist items 12–13 against a second test release. |
| M7 (stretch) | Remaining layout polish found in use; optional pre-scheduled reminders (§7.1); swipe navigation. | Owner's call. |

---

## 14. Owner decisions

1. Label and id: `Vimcalt`, `io.github.azoff.vimcalt` (renamed from `Vimcal Unofficial`,
   `io.github.azoff.vimcalunofficial`); repo `github.com/azoff/vimcalt`.
2. Licence: MIT.
3. Default phone view: **day view** on first run; later changes on the phone stay on the phone.
4. Phone-local settings: the keys listed in §5.2 (the original five plus `local_time_zone`);
   revisit (e.g. dark mode) in use.
5. **Method C is out.** Do not build it; skip experiment E6. If methods A and B both fail on the
   device, stop and re-plan with the owner.
6. Background reminders: rely on the Google/Outlook calendar app when this app is closed for v1;
   pre-scheduling stays an M7 stretch.
7. User agent: append ` Vimcalt/<version>`.
10. Launcher icon: Vimcal's wave mark recoloured Android green on Android navy (§11).
8. Method A (catching `vimcal-production://`) is approved as the primary sign-in.
9. Vimcal's terms of service: the owner reviews them.
