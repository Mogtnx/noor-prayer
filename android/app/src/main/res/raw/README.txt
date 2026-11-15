Adhan audio for Android notifications
=====================================

No recitation is bundled with this project (no licence covers one), so the app
falls back to the device's notification sound.

To use an Adhan you have the rights to distribute, drop the file here as
adhan.mp3 (or adhan.ogg / adhan.m4a). The next `npm run cap:sync` detects it,
creates the "Adhan & prayer alerts" notification channel with that sound, and
schedules every prayer on it. No code change is needed.

Both files are ignored by Git: keep a licensed recording out of the repository
unless its licence allows redistribution.
