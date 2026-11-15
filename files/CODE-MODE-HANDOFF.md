# Noor Prayer — handoff to Code mode and Android (Capacitor)

This document covers three things: what the app actually is, how to move it out of
this chat into Code mode, and what has to change to ship it as an Android app
without removing anything that exists today.

---

## 1. What exists today

A complete, working, offline-first prayer app. Every feature below is implemented
and tested — nothing is a mock.

| Area | Implementation |
| --- | --- |
| Prayers | 5 daily prayers, **20 calculation methods** incl. Tunisia 18°/18°, Hanafi/Standard Asr, per-prayer minute adjustments, high-latitude and polar fallbacks, IANA time zones, night times (Isha/imsak), Hijri date |
| Places | Built-in city list + search, plus live geolocation; "Tunis" and all Tunisian cities included with the country's official method |
| Qibla | Real great-circle bearing, live compass from device orientation, graceful "no sensor" fallback |
| Adhan | Four synthesised tones, volume, silent mode, and "use my own recording" (file stays on the device, stored in IndexedDB) |
| Notifications | In-app alerts while open; **background Web Push** (VAPID + scheduler) so alerts arrive when the app is closed |
| UI | Arabic RTL and English, light/dark, desktop + mobile layouts, self-hosted fonts (no CDN) |
| Offline | Service worker app-shell cache, settings and month tables in `localStorage`, works with no network |
| Admin | `/admin` dashboard: subscribers, scheduler health, upcoming pushes, recent deliveries, per-device and broadcast test pushes |

### Stack

- **No framework, no build step.** Plain ES modules (`js/*.js`), one HTML file, one
  CSS file. Nothing is transpiled or bundled, so the app runs from any static host.
- **Server:** Node.js (`server/*.mjs`), one HTTP process that serves the app and runs
  the push scheduler.
- **Dependencies:** exactly one runtime package — `web-push@3.6.x`. No dev
  dependencies, no bundler, no test framework (`tests/*.mjs` use `node:assert`).
- **Database:** none. A JSON file (`server/data/subscriptions.json`) written
  atomically; `server/data/vapid.json` holds the push key pair, `admin.json` the
  dashboard password. All three are gitignored and are **not** in the export.
- **External services:** only the browsers' own push services (FCM for Chrome and
  Android, Apple Push for iOS home-screen PWAs). No accounts, no analytics, no
  third-party API at runtime — Aladhan is used only by `scripts/fixtures` to
  validate the maths offline, never by the app.

### Tests

```
npm test        # 740 prayer/Qibla checks + 107 push checks, all passing
```

`.github/workflows/tests.yml` runs both suites on every push and pull request
(Node 22, `npm ci`), so a regression in the app or the push server fails the
check before it merges.

---

## 2. Moving it into Code mode

Code mode works on a **folder on your computer** or a **GitHub repository**. This
chat's files live in a sandbox, not on your machine, so the transfer is a copy in
one of three ways.

### Route A — download the archive (simplest)

1. Open the Files panel (top right) and download **`noor-prayer-source-v1.zip`**.
2. Unzip it anywhere, e.g. `~/Projects/noor-prayer`.
3. Switch to **Code** mode (toggle, top left) and open that folder.
4. In Code mode's terminal:

```bash
npm ci        # installs web-push from the lockfile
npm start     # app + push server on http://localhost:3001
npm test      # should print 740 + 107 checks passing
```

The archive contains the full source (58 files, ~545 KB) and **no secrets**: VAPID
keys, the admin password and subscriber data are regenerated on first start.

### Route B — GitHub (done)

The project is published as a **private** repository:
<https://github.com/Mogtnx/noor-prayer> (default branch `main`, 64 files, no
secrets). Open it in Code mode by connecting GitHub, or clone it:

```bash
gh repo clone Mogtnx/noor-prayer
cd noor-prayer
npm ci && npm test
```

### Route C — same machine, different agent

If you already have the folder locally from an earlier export, simply open it in
Code mode. Nothing in the project depends on the path it sits in.

**What Code mode gives you that this chat cannot:** a real terminal on your own
machine, Android Studio, an emulator or USB device, and the Android SDK. Those are
required for everything in section 4.

---

## 3. Capacitor compatibility — what works, what must change

Capacitor wraps the existing web app in a native Android shell. The web code stays
as it is; a thin native layer replaces the browser-only capabilities.

### Works unchanged

- All HTML/CSS/JS, the prayer engine, time zones, Hijri, city list, RTL, themes.
- Local storage and IndexedDB (the custom Adhan file).
- GPS via the WebView's geolocation (Capacitor maps it to Android permissions).
- Qibla compass — `deviceorientationabsolute` is supported by the Android WebView.
  Add `<uses-feature android:name="android.hardware.sensor.compass" android:required="false" />`
  so devices without a magnetometer can still install.

### Does not work inside the native shell

| Browser feature | Status in Capacitor | Replacement |
| --- | --- | --- |
| **Web Push** (`pushManager`) | **Unavailable** in the Android WebView — the current background-alert path cannot run in the app | `@capacitor/local-notifications`, scheduled on-device |
| Notification permission | Different model | `LocalNotifications.requestPermissions()` |
| Service worker | Not needed; assets ship inside the APK | Keep `sw.js` untouched for the browser/PWA build |
| Exact timing | Android defers work when idle | `allowWhileIdle: true` + exact-alarm permission |

**Recommended architecture:** keep the web app exactly as it is, and branch on
`Capacitor.isNativePlatform()`. In the browser it keeps using Web Push and the
Node server (nothing removed). In the app it schedules the next 7 days of prayers
locally with `@capacitor/local-notifications` — which is *better* for a native
prayer app: no server, no battery-hungry socket, works in airplane mode, and fires
on time.

An optional second path is `@capacitor/push-notifications` (FCM) for
server-originated messages, which needs a Firebase project and `google-services.json`.
That is only worth it if you later want remote announcements; daily prayers do not
need it.

### Known Android limits, stated plainly

- A notification's sound must be a file bundled in the app (`res/raw`). The
  user-picked Adhan recording cannot play while the app is closed; tapping the
  notification opens the app and plays it. Android also truncates long notification
  sounds on some OEM builds.
- Android 12+ requires the `SCHEDULE_EXACT_ALARM` permission (and a user-facing
  prompt) for minute-accurate alarms; without it the system may batch them.
- Aggressive battery managers (Xiaomi, Huawei, Samsung) can delay alarms; offer a
  "disable battery optimisation" button using `@capacitor/app` / an intent.
- iOS is not part of this plan but the same Capacitor project supports it later
  (needs a Mac and an Apple developer account).

---

## 4. Plan for the conversion (no rewrite, nothing removed)

1. **Baseline** — `npm ci && npm test` in Code mode; confirm 740 + 107 passing.
2. **Add the shell** — `npm i @capacitor/core @capacitor/cli @capacitor/android`,
   `npx cap init`, `npx cap add android`, point `webDir` at the project root (the app
   has no build step) or at a copied `www/` if you prefer a clean separation.
3. **Notifications** — `npm i @capacitor/local-notifications`; add a small
   `js/native-notifications.mjs` that schedules the next 7 days from the existing
   `js/prayer.js` output, re-scheduling on app start and after a time-zone change.
   Gate it with `Capacitor.isNativePlatform()`; the web path is untouched.
4. **Permissions & manifest** — notifications, exact alarms, location, compass
   (optional), and a `networkSecurityConfig` only if you keep talking to a dev server.
5. **Sound** — bundle the Adhan tone(s) in `android/app/src/main/res/raw` and use a
   notification channel that references it.
6. **Polish** — splash screen and adaptive icon from `icons/` (already 192/512/
   maskable), status bar colour, back-button handling, offline start (no network
   calls exist, so it already works).
7. **Verify on a device** — scheduled notifications fire with the app killed,
   compass works, RTL layout, adhan audio, battery-saver scenarios.
8. **Release** — signed AAB, `targetSdk 36`, Play Console listing, privacy policy,
   data-safety form, content rating, screenshots, feature graphic.

### Toolchain (as of November 2026)

- **Capacitor 8** — `minSdk 24`, `compileSdk`/`targetSdk 36`, AGP 8.13, Gradle 8.14.3.
- Android Studio **Otter (2025.2.1)** or newer; it bundles **JDK 21**.
- **Node 22+** for the Capacitor CLI.
- Google Play has required **targetSdk 36** for new apps and updates since
  31 August 2026 (extensions ended 1 November 2026), so Capacitor 8's default is the
  only workable choice — Capacitor 7 (API 35) would be rejected.

---

## 5. What I need from you to continue

1. Confirm the **application id**, e.g. `tn.noorprayer.app` (cannot be changed after
   the first Play upload).
2. Confirm the **display name** ("Noor Prayer") and whether Arabic should be the
   default language in the app.
3. **Notifications in the app:** on-device scheduling only (recommended, free, works
   offline) or also remote push through Firebase?
4. A **Google Play developer account** (one-time $25) if you do not have one — needed
   for publication, not for building.
5. Whether the Node push server should stay in the repository (for the website/PWA)
   or be archived once the app ships.

After that, the work in Code mode is: add the Capacitor shell, implement
on-device scheduling behind a native check, build a debug APK, test it on your
phone, then set up signing and the Play listing.
