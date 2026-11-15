# Noor Prayer — Quality Assurance Report

Date: 15 November 2026 · App: `Noor Prayer` (project root) · Platform: static PWA, no backend

## 1. What was built

The project folder was empty, so Noor Prayer was built from scratch (nothing existing was
replaced or removed). It is a single-page, offline-first PWA:

| Area | Implementation |
| --- | --- |
| Prayer engine | `js/prayer.js` — solar declination + equation of time, hour angles, Asr shadow factor, 20 calculation methods, high-latitude rules |
| Qibla | `js/qibla.js` — great-circle initial bearing to the Kaaba (21.4224779°N, 39.8251832°E), haversine distance |
| Compass | `js/app.js` — real `deviceorientationabsolute` / `deviceorientation` + `webkitCompassHeading`, iOS permission prompt, no simulated motion |
| Notifications | `js/notify.js` + service worker — per-prayer switches, 5/10/15 min reminders, silent profile, 4 generated tones + user-imported Adhan |
| Offline | `sw.js` app-shell cache, `localStorage` settings/month cache, IndexedDB for the adhan file |
| Background alerts | `server/` (VAPID Web Push + 20 s scheduler) + `js/push.js` + service-worker push handler |
| Delivery dashboard | `/admin` (HTTP Basic auth) + `/api/admin/stats`; subscriber counts, scheduler health, upcoming pushes, recent deliveries, per-device test pushes |
| Android app | Capacitor 8 shell (`android/`), on-device scheduling via `@capacitor/local-notifications`, exact alarms, POST_NOTIFICATIONS, 7-day plan re-computed on launch/resume/settings change |
| Languages | English + العربية with full RTL (`js/i18n.js`) |
| Design | Emerald/gold, dark + light + system themes, self-hosted Amiri/Manrope fonts |

## 2. Automated test results

`npm test` → **740 prayer/Qibla checks + 36 native-schedule checks + 107 push checks passed, 0 failed**.

* **102 reference rows** (17 cities × 6 dates across seasons and both DST sides) compared
  against published authority timetables fetched by `tests/fetch-fixtures.mjs`.
  Worst deviation: **9 minutes**, Paris on 21 June (documented grey zone for the 12° UOIF rule).
  Tunisia, Makkah, Egypt, Turkey, ISNA, JAKIM, Indonesia, Karachi, Dubai and MWL methods are
  within **1 minute** on every row.
* **24 governorates × 12 months** — all finite, correctly ordered, physically plausible.
* **Qibla** — 18 cities compared with independent bearings: all within **0.2°**
  (Tunis 112.6657°, Sfax 109.8815°, Sousse 111.5460°).
* **DST/time zones** — Tunisia (no DST), London, New York, Sydney, Kathmandu (+05:45) and the
  London spring-forward day (Dhuhr stays at solar noon).
* **High latitudes** — Reykjavík, Tromsø, Longyearbyen in midsummer and midwinter never return NaN.
* **Formatting, Hijri (Umm al-Qura), month/week schedules, adjustments, madhab, custom angles,
  invalid input handling, asset integrity.**

## 3. Interactive QA (real browser, no mocks)

| # | Area | Result |
| --- | --- | --- |
| 1 | Tunis / Sfax / Sousse calculations | ✅ matches reference tables; city switch recalculates |
| 2 | International cities | ✅ 17 cities, DST handled by IANA zone |
| 3 | GPS detection | ✅ `getCurrentPosition` → nearest city + time zone; denial path explains and keeps the last location |
| 4 | Time zone detection | ✅ device zone via `Intl`, 700 km city mapping, online lookup, UTC-offset fallback |
| 5 | Qibla accuracy | ✅ 109.9° for Sfax, 3,196 km; needle = bearing − heading; north-up fallback = bearing |
| 6 | Sensor permissions | ✅ iOS `requestPermission` flow, denied/unavailable states, Android listeners |
| 7 | Adhan notifications | ✅ permission request, enable/disable, test notification, 5 per-prayer switches, reminders, 4 tones + custom file |
| 8 | Language + RTL | ✅ full switch, `dir=rtl`, mirrored navigation/cards, Amiri typography, no overflow |
| 9 | Mobile responsiveness | ✅ 390 px: bottom tab bar, 2-column prayer grid, no horizontal scroll; desktop: rail, 6-column grid |
| 10 | Offline | ✅ service worker active, reload with all network blocked still renders times and Qibla |

Navigation, theme toggle, schedule (day/week/month + prev/next), every settings control,
location dialog with search, self-test dialog and the Qibla view were exercised in the browser.

## 4a. Background push verification

* 58 checks in `tests/push.test.mjs`: time-zone→epoch conversion (incl. DST), event
  generation, reminder offsets, delivery windows, the scheduler loop with a fake
  clock (sends once, never replays missed prayers, retries transient failures,
  drops 404/410 subscriptions), the JSON store across restarts, VAPID key
  handling (0600 file, reused across restarts), and the HTTP API (validation,
  400/403/404 paths, secrets not publicly served).
* In Chrome: a real FCM subscription was created, stored by the server, and the
  push service accepted a send (`HTTP 201`). The service worker then ran the push
  handler and displayed the notification (`shown: true`) for the prayer payload.
* Verified `permission = default` is handled explicitly (the notification call
  fails cleanly rather than crashing the handler).
* Dashboard checks: anonymous and wrong-password requests get 401 with a Basic
  challenge, the page is served only when authenticated, is `no-store` and
  `noindex`, rejects writes with 405, and `server/admin.html` is not reachable
  through the public static route. Generated credentials are persisted with mode
  0600 and reused across restarts; `ADMIN_PASSWORD` overrides them; stored
  endpoints are masked so a capability URL never reaches the browser.
* Dashboard test pushes: subscriber handles are stable 12-character hashes of the
  endpoint (never reversible, no endpoint in the payload), the action requires
  auth (401), rejects unknown ids (404), missing ids (400) and cross-origin posts
  (403), reports the delivery result, and writes a `test` row to the activity log.
  The broadcast variant returns per-device counts (`total`, `sent`, `failed`,
  `removed`), a duration and id-only results, tolerates an empty subscriber list,
  and is likewise blocked without auth or from another origin.
* Broadcast confirmation (browser): one click arms without any network request,
  Cancel reverts, six idle seconds revert, and only the confirmed second click
  posts to `/api/admin/test-all`.

## 4. Bugs found and fixed during QA

1. **High-latitude guard corrupted Fajr/Isha at normal latitudes** (Cairo December was hours off) —
   the adjustment ran unconditionally; now it only fills angles the sun never reaches.
2. **Night length computed from an undefined Fajr** broke the fallback itself; now derived from
   sunset → sunrise.
3. **Polar day/night returned NaN** — added the nearest-latitude rule (48.5°) with the true solar noon.
4. **Theme toggle threw a `ReferenceError`** (leftover `themeComputed`) and never switched.
5. **Self-hosted fonts 404'd** (`../assets/fonts/` inside `assets/fonts/`) — fixed to `./`.
6. **Arabic font never applied** (`[data-lang='ar'] body` can't match `<body>` itself).
7. **Silent mode defaulted ON**, silently muting the Adhan for every user — now opt-in and relabelled.
8. **Timeline labels overlapped/clipped** on phones and at the card edges — markers clamped to 8–92%,
   labels staggered, per-point times hidden below 560 px.
9. **In-app self-test compared against a different method's table** (Egyptian angles) — corrected to
   the validated Tunisia-method values.
10. **Hero separators wrapped onto their own line** on phones — hidden on small screens.
11. **"in 04:19" read like a clock time** — now "in 4h 20m" (Arabic: بعد 4س 20د).
12. **Duplicate notification** posted for Arabic users — removed.
13. **"Reset settings" button** actually reset only adjustments — relabelled.
14. **Background alerts could hang forever**: the app registered the service worker
    from a `load` listener, so a push subscription started before (or without) that
    event waited on `navigator.serviceWorker.ready` indefinitely. Registration is
    now explicit and awaited, with a bounded timeout and a clear error message.

## 5. Honest limitations

* **Background notifications.** Solved by the included push server: prayer alerts are delivered
  by the device's push service whether or not the app is open. This requires the server (or the
  equivalent) to be running and reachable, and the user to enable "Background alerts" once.
  In-app alerts still cover the no-server case (static hosting).
* **Silent mode.** Browsers expose no ringer/DND state. "Silent alerts" posts silent
  notifications and never forces audio; the OS's own Do Not Disturb always applies.
* **Adhan recordings.** No licensed recitation is bundled. Four tones are synthesised on-device, and
  Settings → “Use my own Adhan recording” plays a real, full Adhan file from the device.
  When the app is closed, Web Push can only use the device's notification sound (no custom-sound
  API on the web); tapping the notification opens the app and plays the full Adhan.
* **Sensors.** Compass accuracy needs a real phone with a magnetometer; the VM browser has none, so
  the sensor path was verified structurally and the fallback visually. Indoor magnetic interference
  can bias any phone compass — hence the calibration card.
* **Autoplay.** Audio requires one prior tap on the page (browser policy); the first tap anywhere unlocks it.
* **Preview-only 403.** The `manifest.webmanifest` request returns 403 through the preview tunnel's
  auth gate (same for every static asset requested unauthenticated). It is served correctly (200)
  by the app server; a real deployment is unaffected.

## 6. Running it

```bash
npm start          # app + push server  → http://localhost:3001
npm test           # 740 prayer/Qibla + 36 native-schedule + 107 push checks
npm run test:calc  # prayer/Qibla only
npm run test:push  # push server only
npm run fixtures   # refresh reference timetables (needs network)
```

Deployment and running costs are documented in `files/PUSH-SETUP.md`.
