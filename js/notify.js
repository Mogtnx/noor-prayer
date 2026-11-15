/**
 * Noor Prayer — notifications.
 *
 * Uses the service worker's showNotification when available (required on
 * Android), with a plain Notification fallback, and reports permission states
 * honestly so the UI can explain what is missing.
 */

export function notificationSupport() {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function permissionState() {
  if (!notificationSupport()) return 'unsupported';
  return Notification.permission; // 'default' | 'granted' | 'denied'
}

export async function requestPermission() {
  if (!notificationSupport()) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  if (Notification.permission === 'denied') return 'denied';
  try {
    return await Notification.requestPermission();
  } catch {
    return 'denied';
  }
}

async function getRegistration() {
  if (!('serviceWorker' in navigator)) return null;
  try {
    return await navigator.serviceWorker.ready;
  } catch {
    return null;
  }
}

/**
 * Show a notification. Returns true when something was actually displayed.
 * `silent` is passed through so the OS can honour silent mode.
 */
export async function showNotification({ title, body, tag, silent = false, requireInteraction = false, data = {} }) {
  if (!notificationSupport() || Notification.permission !== 'granted') return false;

  const options = {
    body,
    tag,
    silent,
    requireInteraction,
    dir: document.documentElement.dir || 'ltr',
    lang: document.documentElement.lang || 'en',
    icon: 'icons/icon-192.png',
    badge: 'icons/icon-192.png',
    vibrate: silent ? [0] : [180, 90, 180],
    data,
  };

  const registration = await getRegistration();
  if (registration) {
    try {
      await registration.showNotification(title, options);
      return true;
    } catch {
      /* fall through */
    }
  }
  try {
    new Notification(title, options);
    return true;
  } catch {
    return false;
  }
}

export function vibrate(pattern) {
  try {
    if ('vibrate' in navigator) navigator.vibrate(pattern);
  } catch {}
}
