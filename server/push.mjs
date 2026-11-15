/**
 * Web Push (VAPID) transport.
 *
 * Keys are generated once and stored outside version control in server/data/.
 * Delivery uses the standard Push API protocol: the browser's own push service
 * (FCM on Android/Chrome, Apple Push on iOS 16.4+ home-screen apps) does the
 * actual delivery, so there is no per-message vendor bill.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import webpush from 'web-push';

let currentKeys = null;

export async function initPush({ dataDir, subject = 'mailto:admin@example.com' }) {
  const keyFile = path.join(dataDir, 'vapid.json');
  let keys;
  try {
    keys = JSON.parse(await fs.readFile(keyFile, 'utf8'));
  } catch {
    keys = webpush.generateVAPIDKeys();
    await fs.mkdir(dataDir, { recursive: true });
    await fs.writeFile(keyFile, JSON.stringify(keys, null, 2), { mode: 0o600 });
  }
  webpush.setVapidDetails(subject, keys.publicKey, keys.privateKey);
  currentKeys = keys;
  return { publicKey: keys.publicKey, keyFile };
}

export function getPublicKey() {
  return currentKeys?.publicKey || null;
}

/**
 * Send one notification. Never throws: delivery failures are returned so the
 * scheduler can log them and drop subscriptions the push service says are gone.
 */
export async function sendPush(subscription, payload, { ttl = 600 } = {}) {
  if (!currentKeys) return { ok: false, reason: 'push-not-initialised' };
  const pushSubscription = {
    endpoint: subscription.endpoint,
    keys: subscription.keys || {},
  };
  try {
    const response = await webpush.sendNotification(pushSubscription, JSON.stringify(payload), {
      TTL: ttl,
      urgency: 'high',
    });
    return { ok: true, statusCode: response?.statusCode ?? 201 };
  } catch (error) {
    return {
      ok: false,
      statusCode: error?.statusCode,
      reason: error?.body || error?.message || 'send-failed',
    };
  }
}

/** 404/410 mean the browser subscription is gone for good. */
export function subscriptionIsGone(result) {
  return result?.statusCode === 404 || result?.statusCode === 410;
}
