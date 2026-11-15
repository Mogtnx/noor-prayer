# Noor Prayer — background alerts (Web Push)

Prayer notifications now arrive when the app is **fully closed**. The app is still
offline-first and still needs no account: the push server stores only a browser
endpoint plus the prayer settings you already had on the device.

## How it works

```
phone/browser                          your server                    push service
─────────────                          ───────────                    ────────────
Settings → Background alerts  ──POST /api/push/subscribe──►  subscription
                                                             + schedule
                                                             (lat, lng, tz,
                                                              method, prefs)

every 20 s                                         scheduler tick
                                                   recomputes today's times
                                                   for each subscriber  ──VAPID──►  FCM / Apple
                                                                                       │
notification appears  ◄───────── push event ────────────── service worker ◄───────────┘
(at any time, app closed)
```

* `server/index.mjs` — static app + API + scheduler (20 s ticks)
* `server/schedule.mjs` — pure prayer-event maths (reuses `js/prayer.js`)
* `server/runner.mjs` — one scheduler pass (fake-clock testable)
* `server/store.mjs` — JSON store, atomic writes
* `server/push.mjs` — VAPID keys + `web-push` delivery
* `js/push.js` + `sw.js` — subscription, push handler, notification

## Run it

```bash
npm install
npm start                 # http://localhost:3001  (app + push server)
```

First start generates `server/data/vapid.json` (mode 0600) and the subscription
store. **Never commit `server/data/`** — it holds the VAPID private key.

Environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3001` | HTTP port |
| `HOST` | `0.0.0.0` | bind address |
| `DATA_DIR` | `server/data` | keys + subscriptions |
| `VAPID_SUBJECT` | `mailto:admin@example.com` | contact address push services can use (set this) |
| `NOOR_SCHEDULER` | — | `off` disables sending (static-only hosting) |
| `ADMIN_USER` | `admin` | dashboard sign-in name |
| `ADMIN_PASSWORD` | generated once | dashboard password (otherwise stored in `DATA_DIR/admin.json`, mode 0600) |

Then in the app: Settings → **Background alerts** → switch on → "Send a background test".

API: `GET /api/push/vapid-public-key`, `POST /api/push/subscribe`,
`POST /api/push/unsubscribe`, `POST /api/push/test`, `GET /api/push/status`,
`GET /api/health`. Mutating routes reject cross-origin requests; `/server/` and
`/data/` are never served.

## Delivery dashboard (`/admin`)

Open `http://your-host:3001/admin`; the browser asks for the dashboard
username and password. On the first start the server generates a password,
saves it in `server/data/admin.json` (mode 0600) and prints it once in the log:

```
[noor] admin   → /admin (user "admin")
[noor] admin   → generated password: …
```

If you forget it, delete `server/data/admin.json` and restart, or set
`ADMIN_PASSWORD`. The page is read-only, sends `Cache-Control: no-store` and is
never served by the public static handler, so it cannot be indexed or cached.

It shows:

* **Counters** — active subscribers, pushes delivered, failed and removed.
* **Scheduler health** — Running / Starting / Stalled / Paused, last check age,
  tick interval, next push within six hours, uptime.
* **Next pushes** — the next six prayer alerts across all subscribers (one row
  per city and event, and how many were merged).
* **Recent deliveries** — the last 40 attempts since the server started, with
  the prayer, the result (Delivered / Failed with status code / Expired) and the
  failure reason. Subscriber endpoints are masked; the full capability URL is
  never sent to the browser.
* **Subscribers** — one row per device (place, time zone, language, enabled
  prayer count, reminders, last delivery) with a **Send test** button that
  delivers a notification immediately through the normal push path and reports
  the result. Devices are addressed by a short hash (`POST /api/admin/test-push`
  with `{ "id": "…" }`), so the page never holds a usable endpoint: an anonymous
  request gets 401, an unknown id 404, and cross-origin posts are rejected.

The activity list is kept in memory (200 entries) and resets on restart; the
totals and subscriptions persist.

## Costs (November 2026)

**Push delivery is free.** The app posts to the browser vendor's push service
(FCM for Chrome/Android, Apple Push for iOS 16.4+ home-screen apps) with a VAPID
signature. There is no per-notification fee and no message cap.

The only real cost is an **always-on host**, because a sleeping free tier stops
the scheduler:

| Option | Monthly | Notes |
| --- | --- | --- |
| Fly.io smallest machine | ≈ $2.19 | cheapest always-on container |
| Railway Hobby | $5 minimum | usage-based, includes $5 |
| Render paid instance | $7 | free tier **spins down after 15 min** — unusable for scheduling |
| Small VPS (Hetzner etc.) | ≈ $4–6 | you manage it |
| Existing VPS / Raspberry Pi | $0 extra | fine for a few hundred users |

Bandwidth and storage are negligible: a push is ~400 bytes, so 1 user ≈ 6 kB/day
(2 MB/year); 1,000 users ≈ 150–250 MB/month at most, and the subscription file
stays in the low hundreds of kB.

Vendor alternatives, for comparison: OneSignal free up to 1,000 monthly active
users, then from $19/mo; Pusher Beams free to 1,000 subscribers then $29/mo;
Knock/Courier 10,000 messages free then per-message. All of them still need the
same prayer-time scheduler on your side, which is the part this server provides.

**Typical bill:** €0–5/month for the first few hundred subscribers, plus about
€10/year if you want a custom domain (HTTPS is required for service workers).

## Platform limits worth knowing

* **Notification sound.** When the app is closed the notification uses your
  device's notification sound; the web platform has no API for a custom sound on
  a push notification, so the bundled Adhan recording cannot play at that moment.
  Tapping the notification opens the app, plays the Adhan and shows the prayer.
* **iOS** requires iOS 16.4+ and the app added to the Home Screen; the toggle
  explains this instead of failing silently.
* **Battery savers** (Android Doze, Xiaomi/Huawei aggressive managers) can delay
  delivery by minutes. TTL is 10 minutes, so a late push is still delivered.
* **Rotated subscriptions** are re-registered automatically
  (`pushsubscriptionchange` → app re-subscribes).
* **Expired subscriptions** (404/410 from the push service) are removed on the
  next tick.

## Verification performed

* 58 automated checks (`npm run test:push`): local-time conversion incl. DST,
  event generation, delivery windows, scheduler loop with a fake clock (sends
  once, retries failures, drops 410s), storage, VAPID keys, full HTTP API.
* Real browser: Chrome created an FCM subscription, the server stored it, the
  push service accepted a send (HTTP 201), and the service worker ran the push
  handler and displayed the notification (`shown: true`).
