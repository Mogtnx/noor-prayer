/**
 * Android alerts bridge (Capacitor 8 + @capacitor/local-notifications).
 *
 * The native plugin is loaded from a generated bundle (`native-plugins.js`)
 * rather than a bare import, because the website has no bundler and must keep
 * working unchanged. Everything here is a no-op in a browser: `isNativeApp()`
 * is false, so the existing Web Push path stays in charge.
 *
 * Prayer alerts in the app are scheduled with the OS (AlarmManager through the
 * plugin), computed locally with js/schedule.js — no network, no server.
 */
import { planSchedule, planSummary, staleIds } from './native-plan.js';

const ADHAN_CHANNEL = 'noor-prayers-adhan';
const DEFAULT_CHANNEL = 'noor-prayers';
const DEFAULT_DAYS = 7;

let bridgePromise = null;
let configPromise = null;

/** True only inside the Capacitor Android shell. */
export function isNativeApp() {
  return Boolean(globalThis.Capacitor?.isNativePlatform?.());
}

function platform() {
  try {
    return globalThis.Capacitor?.getPlatform?.() || 'web';
  } catch {
    return 'web';
  }
}

/** Optional build-time config (currently: whether an Adhan file was bundled). */
export async function nativeBuildConfig() {
  if (!configPromise) {
    configPromise = fetch('native-config.json', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : {}))
      .catch(() => ({}));
  }
  return configPromise;
}

async function plugins() {
  if (!isNativeApp()) return null;
  if (!bridgePromise) {
    bridgePromise = (async () => {
      try {
        await import('./native-plugins.js');
      } catch {
        return null;
      }
      return globalThis.NoorNative?.LocalNotifications || null;
    })();
  }
  return bridgePromise;
}

/* ------------------------------------------------------------------ */
/* Permission and exact alarms                                         */
/* ------------------------------------------------------------------ */

/**
 * `{ permission, exactAlarm }` where each is 'granted' | 'denied' |
 * 'prompt' | 'unsupported'.
 */
export async function nativeAlertStatus() {
  const LN = await plugins();
  if (!LN) return { permission: 'unsupported', exactAlarm: 'unsupported' };

  let permission = 'prompt';
  try {
    const status = await LN.checkPermissions();
    permission = status.display === 'granted' ? 'granted' : status.display === 'denied' ? 'denied' : 'prompt';
  } catch {
    permission = 'denied';
  }

  let exactAlarm = 'unsupported';
  try {
    if (typeof LN.checkExactNotificationSetting === 'function') {
      const result = await LN.checkExactNotificationSetting();
      exactAlarm = result?.exact_alarm === 'granted' ? 'granted' : 'denied';
    }
  } catch {
    exactAlarm = 'unsupported';
  }

  return { permission, exactAlarm };
}

/** Ask for notification permission (Android 13+ shows the system dialog). */
export async function requestNativePermission() {
  const LN = await plugins();
  if (!LN) return 'unsupported';
  try {
    const status = await LN.checkPermissions();
    if (status.display === 'granted') return 'granted';
    const asked = await LN.requestPermissions();
    return asked.display === 'granted' ? 'granted' : 'denied';
  } catch {
    return 'denied';
  }
}

/** Open the system screen that lets the user allow exact alarms. */
export async function openExactAlarmSettings() {
  const LN = await plugins();
  if (!LN || typeof LN.changeExactNotificationSetting !== 'function') return false;
  try {
    await LN.changeExactNotificationSetting();
    return true;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Channels                                                           */
/* ------------------------------------------------------------------ */

async function ensureChannels(LN, adhanSound) {
  const base = {
    importance: 5,
    visibility: 1,
    vibration: true,
    lights: true,
    lightColor: '#1f6f54',
  };
  try {
    if (adhanSound) {
      await LN.createChannel({ id: ADHAN_CHANNEL, name: 'Adhan & prayer alerts', description: 'Full adhan and prayer reminders', sound: adhanSound, ...base });
    }
    await LN.createChannel({ id: DEFAULT_CHANNEL, name: 'Prayer alerts', description: 'Prayer reminders and notifications', ...base });
  } catch {
    /* channel creation is best-effort: scheduling still works with the default channel */
  }
}

/* ------------------------------------------------------------------ */
/* Scheduling                                                         */
/* ------------------------------------------------------------------ */

function toRecord(payload) {
  return {
    schedule: payload.schedule,
    prefs: payload.prefs || {},
    lang: payload.lang === 'ar' ? 'ar' : 'en',
  };
}

async function replaceSchedule(LN, record, { days = DEFAULT_DAYS, adhanSound = null, now = Date.now() } = {}) {
  const channelId = adhanSound ? ADHAN_CHANNEL : DEFAULT_CHANNEL;
  const plan = planSchedule({ record, now, days, adhanSound, channelId });

  // Drop our previous slots that are no longer part of the plan.
  try {
    const pending = await LN.getPending();
    const drop = staleIds(pending?.notifications || [], plan);
    if (drop.length) await LN.cancel({ notifications: drop.map((id) => ({ id })) });
  } catch {
    /* ignore: duplicates are still replaced by identical ids */
  }

  if (plan.length) {
    await LN.schedule({
      notifications: plan.map((item) => ({
        id: item.id,
        title: item.title,
        body: item.body,
        channelId: item.channelId,
        ...(item.sound ? { sound: item.sound } : {}),
        smallIcon: 'ic_stat_noor',
        iconColor: '#1f6f54',
        autoCancel: true,
        schedule: { at: new Date(item.at), allowWhileIdle: true },
        extra: { prayer: item.prayer, kind: item.kind, date: item.date, time: item.time },
      })),
    });
  }

  const summary = planSummary(plan, now);
  lastSchedule = { count: summary.count, nextAt: summary.next ? summary.next.at : null, next: summary.next };
  return lastSchedule;
}

let lastSchedule = { count: 0, nextAt: null, next: null };

export function lastNativeSchedule() {
  return lastSchedule;
}

/** Turn alerts on: permission, channels, then the first schedule. */
export async function enableNativeAlerts(payload) {
  const LN = await plugins();
  if (!LN) return { ok: false, reason: 'unsupported' };

  const permission = await requestNativePermission();
  if (permission !== 'granted') return { ok: false, reason: 'permission' };

  const config = await nativeBuildConfig();
  const adhanSound = config.adhanSound || null;
  await ensureChannels(LN, adhanSound);

  try {
    await replaceSchedule(LN, toRecord(payload), { adhanSound });
  } catch (error) {
    return { ok: false, reason: 'schedule', error: String(error?.message || error) };
  }
  return { ok: true, ...lastSchedule };
}

/** Re-plan silently: on launch, on resume, after a settings change. */
export async function refreshNativeAlerts(payload) {
  const LN = await plugins();
  if (!LN) return { ok: false, reason: 'unsupported' };
  const { permission } = await nativeAlertStatus();
  if (permission !== 'granted') return { ok: false, reason: 'permission' };

  const config = await nativeBuildConfig();
  const adhanSound = config.adhanSound || null;
  await ensureChannels(LN, adhanSound);
  try {
    await replaceSchedule(LN, toRecord(payload), { adhanSound });
    return { ok: true, ...lastSchedule };
  } catch (error) {
    return { ok: false, reason: 'schedule', error: String(error?.message || error) };
  }
}

/** Remove every scheduled alert (our ids only). */
export async function disableNativeAlerts() {
  const LN = await plugins();
  if (!LN) return false;
  try {
    const pending = await LN.getPending();
    const mine = (pending?.notifications || []).map((item) => item.id).filter((id) => id >= 1000);
    if (mine.length) await LN.cancel({ notifications: mine.map((id) => ({ id })) });
  } catch {
    /* nothing scheduled */
  }
  lastSchedule = { count: 0, nextAt: null, next: null };
  return true;
}

/** Immediate test notification, using the same channel as a real prayer. */
export async function sendNativeTest(payload) {
  const LN = await plugins();
  if (!LN) return { ok: false, reason: 'unsupported' };
  const permission = await requestNativePermission();
  if (permission !== 'granted') return { ok: false, reason: 'permission' };

  const config = await nativeBuildConfig();
  const adhanSound = config.adhanSound || null;
  await ensureChannels(LN, adhanSound);
  const arabic = payload.lang === 'ar';

  try {
    await LN.schedule({
      notifications: [
        {
          id: 999,
          title: 'Noor Prayer',
          body: arabic ? 'إشعار تجريبي — التنبيهات تعمل.' : 'Test alert — prayer notifications are working.',
          channelId: adhanSound ? ADHAN_CHANNEL : DEFAULT_CHANNEL,
          ...(adhanSound ? { sound: adhanSound } : {}),
          smallIcon: 'ic_stat_noor',
          iconColor: '#1f6f54',
          autoCancel: true,
          schedule: { at: new Date(Date.now() + 1500), allowWhileIdle: true },
        },
      ],
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: 'schedule', error: String(error?.message || error) };
  }
}

/** Diagnostic string for logs and the self-test. */
export function nativeDebugInfo() {
  return { native: isNativeApp(), platform: platform() };
}
