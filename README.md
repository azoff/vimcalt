# Vimcalt

An unofficial Android app for [Vimcal](https://www.vimcal.com). **Not affiliated with,
endorsed by, or supported by Vimcal.** Vimcalt is a small native shell around the Vimcal web
app (`https://calendar.vimcal.com`) plus a script that makes that web app usable on a phone.
It talks to no server other than Vimcal's own (through the page) and GitHub (for updates).

https://github.com/user-attachments/assets/7ba01309-25ce-419a-9a0a-f897f69d4991

<sub>Placeholder data (demo mode). <a href="docs/media/demo.mp4">Download the video</a>.</sub>

The full design is in [SPEC.md](SPEC.md).

## Install

1. Open the [Releases](https://github.com/azoff/vimcalt/releases) page and download the latest
   `vimcalt-<version>.apk` on your phone.
2. Open it and allow your browser to install apps when Android asks.

Requires Android 12 or newer and an up-to-date Android System WebView. Portrait phones only.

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
- The calendar's time zone above the hour labels, as on desktop; tap it for Time Travel.
- Edge to edge: the header colour runs under the status bar and the page reaches the bottom of the screen.
- View settings you change on the phone stay on the phone; your desktop Vimcal keeps its own.
- Vimcal's reminders show up as Android notifications; tapping one opens the event, with
  Join (opens Meet, Zoom…), Directions and Email guests (Vimcal's "running late" e-mail) buttons.
  "Send a test notification" in Vimcalt settings → Reminders checks that they get through.
- Optional background reminders: Vimcalt wakes Vimcal briefly before each reminder, so they
  arrive while the app is closed (Vimcalt settings → Reminders).
- Back closes the open panel or menu before leaving the app.
- Swipe in from the middle of the left edge to open menus; the rest of the left edge is still
  Android's back gesture.
- Swipe left or right on the mini calendar, or on a date picker, to change the month.
- Links (meetings, maps, e-mail) open in their own apps.

## Screenshots

Taken in demo mode: every title, calendar, name and address is a placeholder.

| | |
|:-:|:-:|
| <img src="docs/media/day.png" width="260" alt="Day view on a phone: one full-width day column with the toolbar, view button and floating action buttons"> | <img src="docs/media/swipe.png" width="520" alt="Two day views side by side, Thursday and the following Friday: before and after a swipe to the next day"> |
| **Day view.** One day fills the screen as a single column. | **Swipe between days.** Swipe left or right on the grid for the next or previous day. |
| <img src="docs/media/calendars.png" width="260" alt="Calendar list drawer open on the right: mini month, Meet With and calendars grouped by account, over the dimmed day view"> | <img src="docs/media/menu.png" width="260" alt="Side menu open on the left, scrolled to the end: Settings and Vimcalt settings"> |
| **Calendar list.** Swipe in from the right edge, or tap the list button. Swipe the mini month to change months. | **Side menu.** Swipe in from the left edge; Settings and Vimcalt settings sit at the end. |
| <img src="docs/media/event.png" width="260" alt="Event details filling the whole screen: title, date and time, with the remaining fields blurred by demo mode"> | <img src="docs/media/settings.png" width="260" alt="Vimcal settings filling the whole screen, with the section list stacked above the General settings"> |
| **Event details.** Open full screen; Back closes them. | **Full-screen dialogs.** Vimcal's settings stack to fit a phone. |
| <img src="docs/media/view-switcher.png" width="260" alt="View switcher sheet at the bottom of the screen: Day (ticked), 4 days, Week, Month"> | <img src="docs/media/overscroll.png" width="260" alt="Day grid pulled down past its top by a finger, leaving a gap under the header before it springs back"> |
| **View switcher.** Day, 4 days, Week or Month from the toolbar button. | **Overscroll.** Lists stretch past their ends and spring back. |
| <img src="docs/media/search.png" width="260" alt="Search for the letter a: a full-width list of results, each with its date and time and a blurred title, past events marked"> | <img src="docs/media/search-result.png" width="260" alt="A search result opened as a full-screen page: a bar with Results on the left and Open in calendar on the right, above the event's details"> |
| **Search.** Results fill the width as a single list. | **Search result.** Tap a result to read it as a page; Results goes back to the list, Open in calendar shows it in the grid. |
| <img src="docs/media/event-form.png" width="260" alt="New event form filling the screen: title, date and time rows with an All day switch, location, guests, calendar and notification rows, and the create button at the bottom"> | <img src="docs/media/date-picker.png" width="260" alt="Select Start Date card centred over the dimmed event form: a month grid for December 2026 with a close button"> |
| **Event form.** Each field gets its own row; the create button stays at the bottom. | **Date picker.** A centred card with a month grid sized for fingers. |
| <img src="docs/media/notifications.png" width="260" alt="Add notifications card centred over the dimmed event form: three pickers in a row and a full-width Add Notification button"> | <img src="docs/media/confirm.png" width="260" alt="Discard unsaved changes? card centred over the dimmed event form, with full-width Discard and Cancel buttons stacked"> |
| **Notifications.** Small forms open as centred cards. | **Confirmations.** Small dialogs become cards with stacked, full-width buttons. |

## Known limits

- **Without background reminders, reminders only fire while the app is open** (or for a short,
  unpredictable time after you leave it): Android stops the page's timers once the app is in the
  background. Vimcalt offers background reminders once when you first open it (or turn them on in
  Vimcalt settings → Reminders), and asks you to allow it to run without battery
  restrictions. That setting is under App info → App battery usage, not under Permissions. It then wakes Vimcal 45 seconds before each reminder and every 5 to
  30 minutes (your choice) to pick up new events. Each wake shows a silent "Checking for
  reminders" notification for about a minute. An event added elsewhere less than one interval
  before its reminder can still be missed.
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
