# Vimcalt

An unofficial Android app for [Vimcal](https://www.vimcal.com). **Not affiliated with,
endorsed by, or supported by Vimcal.** Vimcalt is a small native shell around the Vimcal web
app (`https://calendar.vimcal.com`) plus a script that makes that web app usable on a phone.
It talks to no server other than Vimcal's own (through the page) and GitHub (for updates).

The full design is in [SPEC.md](SPEC.md).

## Install

1. Open the [Releases](https://github.com/azoff/vimcalt/releases) page and download the latest
   `vimcalt-<version>.apk` on your phone.
2. Open it and allow your browser to install apps when Android asks.

Requires Android 12 or newer and an up-to-date Android System WebView. Portrait phones only.

If you installed an earlier build named "Vimcal Unofficial" (`io.github.azoff.vimcalunofficial`),
uninstall it first: Vimcalt is a different app id, so the two would sit side by side.

## Sign in

Google does not allow signing in inside an embedded web view, so Vimcalt signs in through your
real browser:

1. Tap Vimcal's own **Sign in with Google** (or Microsoft) button.
2. A browser tab opens; sign in there as usual.
3. The browser hands you back to Vimcalt (if it asks whether to open Vimcalt, allow it), and
   you land on your calendar.

This uses the same hand-off Vimcal's desktop app uses (`vimcal-production://` links), so Vimcalt
registers that link type. If Vimcal ever ships its own Android app, Android may ask which app
should open those links. An alternate method (Android "Open by default" link approval for
`calendar.vimcal.com`) can be picked in Settings. Vimcalt never sees your password, cookies or
tokens: the browser shows the sign-in page and Vimcal's own page finishes it.

Settings: long-press the launcher icon and choose **Settings**.

## What it fixes on a phone

- No more "Download Vimcal" page after signing in, and no "download our app" e-mail.
- The calendar fills the screen and scrolls; the left calendar list no longer pushes it off-screen.
- A Day / 4 days / Week / Month switcher (Vimcal hides its own on narrow screens).
- View settings you change on the phone stay on the phone; your desktop Vimcal keeps its own.
- Vimcal's reminders show up as Android notifications; tapping one opens the event.
- Back closes the open panel or menu before leaving the app.
- Swipe in from the middle of the left edge to open menus; the rest of the left edge is still
  Android's back gesture.
- Links (meetings, maps, e-mail) open in their own apps.

## Known limits

- **Reminders only fire while the app is open** (or for a short, unpredictable time after you
  leave it). Android stops the page's timers once the app is in the background. Keep your
  Google or Outlook calendar app's notifications on if you need reminders when Vimcalt is closed.
- No widget, no background sync, no offline editing beyond what Vimcal's web app does itself.
- Tablets and landscape are not supported (Vimcal switches to its desktop layout there).
- Vimcalt depends on details of Vimcal's web app. When Vimcal changes them, some fixes may
  switch themselves off and the app shows a banner; it stays usable as plain Vimcal until an
  update arrives.
- The phone-local view settings rewrite Vimcal's settings requests in the page. If Vimcal starts
  syncing settings another way, phone and desktop views may influence each other again.

## Updates and security

For now, update by installing a newer APK from Releases over the old one. In-app updates of the
phone script (without reinstalling) are planned (SPEC.md §8).

The phone script runs inside your signed-in Vimcal page, so whoever can publish it could act as
you. Script updates will therefore be accepted only over HTTPS from this repository's releases,
only when signed with the same key as the installed app, and only after you agree. There is no
other remote configuration.

## Build

Requirements: JDK 17 and the Android SDK command-line tools (platform and build tools for the
`compileSdk` in `app/build.gradle.kts`). No Android Studio, Node or npm needed.

```sh
export JAVA_HOME=/path/to/jdk-17
export ANDROID_HOME=$HOME/Android/Sdk
./gradlew :app:testDebugUnitTest :app:lintDebug :app:assembleDebug
```

The debug APK is written to `app/build/outputs/apk/debug/`. The build runs
`tools/build-bundle.sh` to produce the phone script (`dist/inject.js`) and packages it in the
APK. For working on the script in a desktop browser, see SPEC.md §9.

Release builds are made by CI from a `v<shell>.<bundle>` tag and signed with a key held in
GitHub secrets (SPEC.md §10.2).

## Licence

MIT, see [LICENSE](LICENSE). "Vimcal" and its logo belong to Vimcal; the launcher icon is a
recoloured adaptation of Vimcal's mark, used only to show what the app connects to.
