/**
 * Noor Prayer — background alerts (Web Push).
 *
 * The browser subscribes to its own push service (FCM / Apple Push) and hands
 * us an endpoint. Our server stores the endpoint with the subscriber's prayer
 * settings and posts a signed, encrypted message at each prayer time, so the
 * notification arrives even when the app is closed.
 */

const API = '/api/push';

export function pushSupported() {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export function isStandalone() {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    window.navigator.standalone === true
  );
}

function isIOS() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) output[i] = raw.charCodeAt(i);
  return output;
}

/**
 * A usable (active) service worker registration. `navigator.serviceWorker.ready`
 * can wait forever when nothing was registered, so register explicitly and bound
 * the wait — background alerts must fail with a clear message, not hang.
 */
async function ensureServiceWorker({ timeoutMs = 12000 } = {}) {
  if (!('serviceWorker' in navigator)) throw new Error('service-worker-unsupported');
  let reg = await navigator.serviceWorker.getRegistration();
  if (!reg) reg = await navigator.serviceWorker.register('sw.js');
  if (reg.active) return reg;

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      clearInterval(poll);
      reject(new Error('service-worker-timeout'));
    }, timeoutMs);
    const done = () => {
      clearTimeout(timer);
      clearInterval(poll);
      resolve();
    };
    const poll = setInterval(() => {
      if (reg.active) done();
    }, 250);
    reg.addEventListener('updatefound', () => {
      const worker = reg.installing;
      if (worker) worker.addEventListener('statechange', () => {
        if (worker.state === 'activated') done();
      });
    });
    if (reg.waiting) reg.waiting.postMessage({ type: 'skip-waiting' });
  });
  return reg;
}

async function registration() {
  return ensureServiceWorker();
}

async function fetchConfig() {
  const res = await fetch(`${API}/vapid-public-key`, { cache: 'no-store' });
  if (!res.ok) throw new Error('push-server-unavailable');
  return res.json();
}

export async function serverAvailable() {
  try {
    const config = await fetchConfig();
    return Boolean(config && config.publicKey);
  } catch {
    return false;
  }
}

export async function currentSubscription() {
  if (!pushSupported()) return null;
  try {
    const reg = await registration();
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

/** Ask the browser for a push subscription (permission + endpoint). */
async function ensureSubscription(publicKey) {
  const reg = await registration();
  const existing = await reg.pushManager.getSubscription();
  if (existing) return existing;
  return reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(publicKey),
  });
}

async function post(path, body) {
  const res = await fetch(`${API}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { ok: res.ok, status: res.status, data };
}

/**
 * Turn on background alerts.
 * @returns {{ok:boolean, reason?:string, detail?:string}}
 */
export async function enablePush(scheduleInfo) {
  if (!pushSupported()) return { ok: false, reason: 'unsupported' };
  if (isIOS() && !isStandalone()) return { ok: false, reason: 'needs-install' };

  const permission =
    Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (permission !== 'granted') return { ok: false, reason: 'permission' };

  let config;
  try {
    config = await fetchConfig();
  } catch {
    return { ok: false, reason: 'server' };
  }
  if (!config?.publicKey) return { ok: false, reason: 'server' };

  let subscription;
  try {
    subscription = await ensureSubscription(config.publicKey);
  } catch (error) {
    return { ok: false, reason: 'subscribe', detail: String(error?.message || error) };
  }

  const result = await post('/subscribe', { subscription: subscription.toJSON(), ...scheduleInfo });
  if (!result.ok) return { ok: false, reason: 'server', detail: result.data?.error };
  return { ok: true, subscription };
}

/** Push the latest settings (location, method, prayers, reminders) to the server. */
export async function syncPush(scheduleInfo) {
  const subscription = await currentSubscription();
  if (!subscription) return { ok: false, reason: 'no-subscription' };
  const result = await post('/subscribe', { subscription: subscription.toJSON(), ...scheduleInfo });
  return { ok: result.ok, reason: result.ok ? undefined : 'server', detail: result.data?.error };
}

export async function disablePush() {
  const subscription = await currentSubscription();
  if (!subscription) return { ok: true };
  await post('/unsubscribe', { endpoint: subscription.endpoint }).catch(() => {});
  await subscription.unsubscribe().catch(() => {});
  return { ok: true };
}

export async function sendTestPush() {
  const subscription = await currentSubscription();
  if (!subscription) return { ok: false, reason: 'no-subscription' };
  const result = await post('/test', { endpoint: subscription.endpoint });
  return { ok: result.ok && result.data?.ok !== false, reason: result.data?.reason };
}

export async function remoteStatus() {
  const subscription = await currentSubscription();
  if (!subscription) return { subscribed: false };
  try {
    const res = await fetch(`${API}/status?endpoint=${encodeURIComponent(subscription.endpoint)}`, {
      cache: 'no-store',
    });
    if (!res.ok) return { subscribed: false };
    return res.json();
  } catch {
    return { subscribed: false };
  }
}
