# Android app — Capacitor setup

Noor Prayer now ships as an Android app through **Capacitor 8.6.2**, without
changing the web app. The same HTML/CSS/JS runs in the phone's WebView; only the
notification path differs.

```
repo/
  index.html, css/, js/, icons/, assets/   ← the app (unchanged, no build step)
  www/                                     ← generated: what Capacitor copies into the APK
  android/                                 ← generated native project (safe to commit)
  capacitor.config.json                    ← appId, appName, webDir
  src/native-plugins.js                    ← bundled into www/js/native-plugins.js
  js/native.js                             ← bridge: permission, channels, scheduling
  js/native-plan.js                        ← pure planner (tested in Node)
  js/schedule.js                           ← prayer-event maths shared with the push server
```

## What each layer does

| Environment | Alerts | Permission | Delivery |
| --- | --- | --- | --- |
| Website / PWA | Web Push + VAPID, run by `server/` | `Notification.requestPermission()` | Push service (FCM / Apple) |
| Android app | `@capacitor/local-notifications` (Android AlarmManager) | `POST_NOTIFICATIONS` (Android 13+) | OS, offline, no server |

Both paths are driven by `js/schedule.js`, so a prayer fires at the same second
in the app and on the web. `isNativeApp()` (from `js/native.js`) picks the path;
nothing is removed from the browser version.

## How the Android scheduling works

- On launch, on resume and after any settings change, the app plans **the next
  seven local days**: five prayers plus the 5/10/15-minute reminders that are
  enabled, skipping disabled prayers.
- Notification ids are deterministic — `1000 + day × 100 + prayer × 10 + slot` —
  so re-planning replaces the same alarms instead of stacking duplicates. Any
  pending id in that range that is not in the new plan is cancelled first.
- Each notification is scheduled with `allowWhileIdle: true`, which needs the
  **`SCHEDULE_EXACT_ALARM`** permission on Android 12+. If the user has not
  granted it, the app shows “Allow exact alarms” in Settings, which opens the
  system screen (`changeExactNotificationSetting`). Delivery still happens
  without it, but Android may batch it.
- **Reboot**: the plugin registers `LocalNotificationRestoreReceiver` for
  `BOOT_COMPLETED` / `LOCKED_BOOT_COMPLETED`, so pending alarms are restored.
- **Time or time-zone change**: Android re-evaluates alarms itself; the app also
  re-plans on every resume and compares against the current device zone, so late
  or duplicated alerts self-correct.
- **Permission denied**: the toggle stays off and explains why, rather than
  silently scheduling nothing.

## Adhan audio

No recitation is bundled — no licence covers one — so notifications use the
device's own sound. To ship an Adhan you have the rights to distribute:

```bash
cp my-adhan.mp3 android/app/src/main/res/raw/adhan.mp3
npm run cap:sync
```

`scripts/build-web.mjs` detects the file, writes `www/native-config.json` with
`adhanSound: "adhan"`, and the app then creates an **“Adhan & prayer alerts”**
channel carrying that sound. No code change is needed.

Android limits to be aware of: a notification sound is played by the system, so a
multi-minute recitation can be cut short when the notification is dismissed or by
OEM behaviour, and channel sound changes require a fresh install/clear-data
(Android caches channel settings). Playing a full Adhan reliably while the app is
closed needs a foreground service with `AlarmManager` + `MediaPlayer` — a native
addition that must be compiled and tested on a device; it is deliberately not
included here.

## Build it

Requirements (November 2026): **Node 22+**, **Android Studio Otter 2025.2.1+**
(it bundles **JDK 21**), Android SDK platform **36**.

```bash
npm ci
npm run cap:sync          # build www/ + copy into android/
npx cap open android      # opens Android Studio; run on a device or emulator
```

Command-line build without the IDE:

```bash
cd android && ./gradlew assembleDebug
# → android/app/build/outputs/apk/debug/app-debug.apk
```

`npm run build:web` alone refreshes `www/`; `www/` and
`android/app/src/main/assets/public/` are generated and gitignored.

## Signed App Bundle (AAB) for Google Play

**No signing keys are generated in this repository.** Create them yourself and
keep them out of Git (already gitignored: `*.jks`, `*.keystore`, `key.properties`).

1. Create a keystore (keep the file and both passwords safe — losing it means
   you cannot update the app unless Play App Signing holds a copy):

```bash
keytool -genkeypair -v -keystore noor-release.jks -alias noor \
  -keyalg RSA -keysize 4096 -validity 10000
```

2. Put the credentials in `android/key.properties` (never committed):

```properties
storeFile=../../noor-release.jks
storePassword=…
keyAlias=noor
keyPassword=…
```

3. In `android/app/build.gradle`, load that file and add a release signing config:

```gradle
def keystoreProperties = new Properties()
def keystoreFile = rootProject.file("key.properties")
if (keystoreFile.exists()) keystoreProperties.load(new FileInputStream(keystoreFile))

android {
    signingConfigs {
        release {
            if (keystoreFile.exists()) {
                storeFile file(keystoreProperties['storeFile'])
                storePassword keystoreProperties['storePassword']
                keyAlias keystoreProperties['keyAlias']
                keyPassword keystoreProperties['keyPassword']
            }
        }
    }
    buildTypes {
        release {
            signingConfig signingConfigs.release
            minifyEnabled false
        }
    }
}
```

4. Build the bundle:

```bash
cd android && ./gradlew bundleRelease
# → android/app/build/outputs/bundle/release/app-release.aab
```

5. Play Console: create the app (`com.mogtnx.noorprayer`), enable **Play App
   Signing**, upload the AAB to an internal testing track first, then complete
   the listing — privacy policy URL, data-safety form (location is used on-device
   only, no account, no analytics), content rating, screenshots, feature graphic.

`targetSdk` is **36** (Capacitor 8 default), which is what Play has required for
new apps and updates since 31 August 2026.

## Tests and CI

```bash
npm test          # 740 prayer/Qibla + 36 native schedule + 107 push checks
npm run test:native
```

`.github/workflows/tests.yml` runs both suites **and** `npm run cap:sync`, so a
change that breaks the plugin bundle or the Capacitor config fails CI.

## Verified here, and not

Verified in this environment: the platform generates and syncs, the plugin is
wired into Gradle, resources and manifest are well-formed, the planner’s output
matches the push server’s events exactly (including a DST change), and the web
app still behaves as before with no console errors.

Not verified here: **no Java, Gradle or Android SDK is installed in this
environment**, so the app has never been compiled or run on a device. The native
behaviour above follows the Capacitor plugin’s documented API; the first real
check is `./gradlew assembleDebug` on your machine, then a device test of a
scheduled alert with the app closed.
