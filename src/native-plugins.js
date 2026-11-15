/**
 * Entry point for the Capacitor plugin bundle used inside the Android app.
 *
 * The website has no bundler, so bare imports of npm packages cannot work
 * there. scripts/build-web.mjs bundles this file with esbuild into
 * `www/js/native-plugins.js`, which js/native.js imports only when running
 * inside the native shell. The browser never downloads it.
 */
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';

globalThis.NoorNative = { Capacitor, LocalNotifications };
