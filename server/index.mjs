/**
 * Noor Prayer push server.
 *
 * Serves the PWA and runs a scheduler that sends a Web Push notification for
 * every subscriber's prayers — whether or not the app is open.
 *
 *   node server/index.mjs
 *
 * Environment:
 *   PORT                (default 3001)
 *   HOST                (default 0.0.0.0)
 *   DATA_DIR            (default server/data)
 *   VAPID_SUBJECT       mailto: address for VAPID (default mailto:admin@example.com)
 *   NOOR_SCHEDULER=off  disable the scheduler (useful for static hosting)
 *   ADMIN_USER          dashboard user (default "admin")
 *   ADMIN_PASSWORD      dashboard password (generated once into DATA_DIR/admin.json if unset)
 *
 * The dashboard is at /admin (HTTP Basic auth) and reads /api/admin/stats.
 */
import http from 'node:http';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createStaticHandler } from './static.mjs';
import { SubscriptionStore } from './store.mjs';
import { getPublicKey, initPush, sendPush, subscriptionIsGone } from './push.mjs';
import { runTick as processTick } from './runner.mjs';
import { recentActivity, recordActivity } from './activity.mjs';
import { isAuthorized, resolveAdminAuth, unauthorized } from './auth.mjs';
import { eventsBetween } from './schedule.mjs';
import { subscriberId } from './ids.mjs';
import { METHODS, isValidTimeZone } from '../js/prayer.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PORT = Number(process.env.PORT || 3001);
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'server', 'data');
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'mailto:admin@example.com';
const SCHEDULER_ENABLED = process.env.NOOR_SCHEDULER !== 'off';
const TICK_INTERVAL_MS = 20000;
const STARTED_AT = Date.now();

const MAX_BODY_BYTES = 64 * 1024;

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

class BadRequest extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
  }
}

const isFiniteNumber = (value, min, max) => {
  const n = Number(value);
  return Number.isFinite(n) && n >= min && n <= max;
};

function normalizeSubscription(body) {
  if (!body || typeof body !== 'object') throw new BadRequest('Body must be JSON');

  const sub = body.subscription;
  if (!sub || typeof sub.endpoint !== 'string' || !sub.endpoint.startsWith('https://')) {
    throw new BadRequest('subscription.endpoint must be an https URL');
  }
  if (sub.endpoint.length > 2000) throw new BadRequest('subscription.endpoint too long');
  if (!sub.keys || typeof sub.keys.p256dh !== 'string' || typeof sub.keys.auth !== 'string') {
    throw new BadRequest('subscription.keys.p256dh and auth are required');
  }

  const schedule = body.schedule;
  if (!schedule || typeof schedule !== 'object') throw new BadRequest('schedule is required');
  if (!isFiniteNumber(schedule.lat, -90, 90)) throw new BadRequest('schedule.lat out of range');
  if (!isFiniteNumber(schedule.lng, -180, 180)) throw new BadRequest('schedule.lng out of range');
  if (typeof schedule.tz !== 'string' || !isValidTimeZone(schedule.tz)) {
    throw new BadRequest('schedule.tz must be a valid IANA time zone');
  }
  if (!Object.prototype.hasOwnProperty.call(METHODS, schedule.method)) {
    throw new BadRequest('schedule.method is unknown');
  }

  const adjustments = {};
  for (const key of ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha']) {
    const value = Number(schedule.adjustments?.[key] ?? 0);
    adjustments[key] = Number.isFinite(value) ? Math.max(-60, Math.min(60, Math.round(value))) : 0;
  }

  const prefs = body.prefs || {};
  const prayers = {};
  for (const key of ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha']) {
    prayers[key] = prefs.prayers?.[key] !== false;
  }
  const reminders = Array.isArray(prefs.reminders)
    ? [...new Set(prefs.reminders.map(Number).filter((n) => [5, 10, 15].includes(n)))].sort((a, b) => a - b)
    : [];

  return {
    endpoint: sub.endpoint,
    keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
    schedule: {
      lat: Number(schedule.lat),
      lng: Number(schedule.lng),
      tz: schedule.tz,
      method: schedule.method,
      school: schedule.school === 'hanafi' ? 'hanafi' : 'standard',
      adjustments,
      customFajr: isFiniteNumber(schedule.customFajr, 10, 25) ? Number(schedule.customFajr) : 18,
      customIsha: isFiniteNumber(schedule.customIsha, 10, 25) ? Number(schedule.customIsha) : 17,
      label: typeof schedule.label === 'string' ? schedule.label.slice(0, 80) : '',
    },
    prefs: { prayers, reminders, silent: Boolean(prefs.silent) },
    lang: body.lang === 'ar' ? 'ar' : 'en',
  };
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const json = (res, status, data) => {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
};

/** Payload for a manual test notification, in the subscriber's language. */
function testPayload(record) {
  return {
    title: 'Noor Prayer',
    body:
      record.lang === 'ar'
        ? 'إشعار تجريبي — التنبيهات في الخلفية تعمل.'
        : 'Test push — background alerts are working.',
    tag: 'noor-test',
    silent: false,
    kind: 'test',
  };
}

const readJson = (req) =>
  new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new BadRequest('Body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new BadRequest('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // native clients / curl
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Scheduler                                                           */
/* ------------------------------------------------------------------ */

let stats = { ticks: 0, sent: 0, failed: 0, dropped: 0, lastTickAt: null };

async function tick(store) {
  const now = Date.now();
  stats.ticks += 1;
  stats.lastTickAt = new Date(now).toISOString();

  const result = await processTick({
    store,
    now,
    send: sendPush,
    onSent: (record, event) => {
      stats.sent += 1;
      recordActivity({
        endpoint: record.endpoint,
        label: record.schedule?.label || record.schedule?.tz || '',
        prayer: event.prayer,
        kind: event.kind,
        lead: event.lead,
        time: event.time,
        result: 'sent',
        statusCode: 201,
      });
      console.log(`[noor] sent ${event.id} → …${record.endpoint.slice(-10)}`);
    },
    onDropped: (record, event, outcome) => {
      stats.dropped += 1;
      recordActivity({
        endpoint: record.endpoint,
        label: record.schedule?.label || record.schedule?.tz || '',
        prayer: event.prayer,
        kind: event.kind,
        lead: event.lead,
        time: event.time,
        result: 'dropped',
        statusCode: outcome?.statusCode,
        reason: outcome?.reason,
      });
      console.log(`[noor] dropped expired subscription …${record.endpoint.slice(-10)}`);
    },
    onFailed: (record, event, outcome) => {
      stats.failed += 1;
      recordActivity({
        endpoint: record.endpoint,
        label: record.schedule?.label || record.schedule?.tz || '',
        prayer: event.prayer,
        kind: event.kind,
        lead: event.lead,
        time: event.time,
        result: 'failed',
        statusCode: outcome?.statusCode,
        reason: outcome?.reason,
      });
      console.warn(`[noor] push failed ${event.id}: ${outcome.statusCode || ''} ${outcome.reason}`);
    },
    onError: (record, error) => {
      recordActivity({
        endpoint: record.endpoint,
        label: record.schedule?.label || record.schedule?.tz || '',
        result: 'error',
        reason: error.message,
      });
      console.error('[noor] schedule error', record.endpoint.slice(-12), error.message);
    },
  });
  return result;
}

/* ------------------------------------------------------------------ */
/* Server                                                              */
/* ------------------------------------------------------------------ */

async function main() {
  const { publicKey } = await initPush({ dataDir: DATA_DIR, subject: VAPID_SUBJECT });
  const store = new SubscriptionStore(path.join(DATA_DIR, 'subscriptions.json'));
  await store.load();

  const adminAuth = await resolveAdminAuth({
    dataDir: DATA_DIR,
    log: ({ user, password }) => {
      console.log(`[noor] admin   → /admin (user "${user}")`);
      console.log(`[noor] admin   → generated password: ${password}`);
      console.log(`[noor] admin   → stored in ${path.join(DATA_DIR, 'admin.json')} (mode 0600)`);
    },
  });
  const adminPage = await fs.readFile(path.join(HERE, 'admin.html'), 'utf8');

  /** Send one manual test and record the outcome. Used by both test actions. */
  async function deliverTest(record) {
    const result = await sendPush(record, testPayload(record));
    recordActivity({
      endpoint: record.endpoint,
      label: record.schedule?.label || record.schedule?.tz || '',
      kind: 'test',
      result: result.ok ? 'sent' : 'failed',
      statusCode: result.statusCode,
      reason: result.ok ? undefined : result.reason,
    });
    if (result.ok) await store.upsert({ ...record, lastSentAt: new Date().toISOString() });
    const dropped = !result.ok && subscriptionIsGone(result);
    if (dropped) await store.remove(record.endpoint);
    return { ok: result.ok, statusCode: result.statusCode, reason: result.reason, dropped };
  }

  const adminStats = () => {
    const now = Date.now();
    const upcoming = [];
    for (const record of store.list().slice(0, 500)) {
      try {
        const clock = new Intl.DateTimeFormat('en-GB', {
          timeZone: record.schedule.tz,
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        });
        for (const event of eventsBetween(record, now, now + 6 * 3600 * 1000)) {
          upcoming.push({
            at: event.at,
            pushTime: clock.format(new Date(event.at)),
            prayer: event.prayer,
            kind: event.kind,
            lead: event.lead,
            time: event.time,
            label: record.schedule?.label || record.schedule?.tz || '',
          });
        }
      } catch {
        /* one broken record must not break the dashboard */
      }
    }
    upcoming.sort((a, b) => a.at - b.at);
    // Several devices in one city share a prayer time: show it once, count them all.
    const seen = new Set();
    const uniqueUpcoming = upcoming.filter((event) => {
      const key = `${event.at}|${event.prayer}|${event.kind}|${event.lead || 0}|${event.label}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const tickAgeSec = stats.lastTickAt
      ? Math.max(0, Math.round((now - Date.parse(stats.lastTickAt)) / 1000))
      : null;
    const health = !SCHEDULER_ENABLED
      ? 'paused'
      : tickAgeSec === null
        ? 'starting'
        : tickAgeSec > (TICK_INTERVAL_MS / 1000) * 3
          ? 'stalled'
          : 'running';

    return {
      now: new Date(now).toISOString(),
      startedAt: new Date(STARTED_AT).toISOString(),
      uptimeSec: Math.round((now - STARTED_AT) / 1000),
      scheduler: {
        enabled: SCHEDULER_ENABLED,
        intervalSec: TICK_INTERVAL_MS / 1000,
        health,
        tickAgeSec,
        ...stats,
      },
      subscribers: {
        active: store.count(),
        nextEvents: upcoming.length,
        list: store
          .list()
          .slice(0, 200)
          .map((record) => ({
            id: subscriberId(record.endpoint),
            label: record.schedule?.label || record.schedule?.tz || 'Unknown place',
            tz: record.schedule?.tz || '',
            lang: record.lang === 'ar' ? 'ar' : 'en',
            prayers: Object.values(record.prefs?.prayers || {}).filter(Boolean).length,
            reminders: record.prefs?.reminders || [],
            updatedAt: record.updatedAt || null,
            lastSentAt: record.lastSentAt || null,
          }))
          .sort((a, b) => a.label.localeCompare(b.label)),
      },
      upcoming: uniqueUpcoming.slice(0, 6),
      recent: recentActivity(40),
    };
  };

  const serveStatic = createStaticHandler(ROOT);

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    try {
      if (pathname === '/admin' || pathname === '/admin/') {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          return json(res, 405, { error: 'method not allowed' });
        }
        if (!isAuthorized(req, adminAuth)) return unauthorized(res);
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Robots-Tag': 'noindex, nofollow',
        });
        return res.end(adminPage);
      }

      if (pathname.startsWith('/api/')) {
        if (req.method !== 'GET' && !sameOrigin(req)) {
          return json(res, 403, { error: 'cross-origin request blocked' });
        }

        if (pathname === '/api/health' && req.method === 'GET') {
          return json(res, 200, {
            ok: true,
            subscriptions: store.count(),
            scheduler: SCHEDULER_ENABLED,
            ...stats,
          });
        }

        if (pathname === '/api/admin/stats' && req.method === 'GET') {
          if (!isAuthorized(req, adminAuth)) return unauthorized(res);
          return json(res, 200, adminStats());
        }

        if (pathname === '/api/admin/test-push' && req.method === 'POST') {
          if (!isAuthorized(req, adminAuth)) return unauthorized(res);
          const body = await readJson(req);
          if (typeof body.id !== 'string' || !body.id) throw new BadRequest('id is required');
          const record = store.list().find((entry) => subscriberId(entry.endpoint) === body.id);
          if (!record) return json(res, 404, { ok: false, error: 'subscriber not found' });

          const outcome = await deliverTest(record);
          return json(res, outcome.ok ? 200 : 502, { ...outcome, id: body.id });
        }

        if (pathname === '/api/admin/test-all' && req.method === 'POST') {
          if (!isAuthorized(req, adminAuth)) return unauthorized(res);
          const startedAt = Date.now();
          const targets = store.list().slice(0, 500);
          const results = [];
          let sent = 0;
          let failed = 0;
          let removed = 0;

          for (const record of targets) {
            const outcome = await deliverTest(record);
            if (outcome.ok) sent += 1;
            else failed += 1;
            if (outcome.dropped) removed += 1;
            results.push({
              id: subscriberId(record.endpoint),
              label: record.schedule?.label || record.schedule?.tz || '',
              ...outcome,
            });
          }

          console.log(`[noor] test push to all: ${sent}/${targets.length} accepted, ${failed} failed, ${removed} removed`);
          return json(res, 200, {
            ok: true,
            total: targets.length,
            sent,
            failed,
            removed,
            tookMs: Date.now() - startedAt,
            // Keep the response small: the activity log holds every attempt.
            results: results.slice(0, 100),
          });
        }

        if (pathname === '/api/push/vapid-public-key' && req.method === 'GET') {
          return json(res, 200, { publicKey, scheduler: SCHEDULER_ENABLED });
        }

        if (pathname === '/api/push/subscribe' && req.method === 'POST') {
          const body = await readJson(req);
          const record = normalizeSubscription(body);
          const previous = typeof body.previousEndpoint === 'string' ? body.previousEndpoint : null;
          if (previous && previous !== record.endpoint) await store.remove(previous);
          const saved = await store.upsert(record);
          return json(res, 200, {
            ok: true,
            subscribed: true,
            savedAt: saved.updatedAt,
            schedule: { tz: saved.schedule.tz, method: saved.schedule.method },
          });
        }

        if (pathname === '/api/push/unsubscribe' && req.method === 'POST') {
          const body = await readJson(req);
          if (typeof body.endpoint !== 'string') throw new BadRequest('endpoint is required');
          const removed = await store.remove(body.endpoint);
          return json(res, 200, { ok: true, removed });
        }

        if (pathname === '/api/push/test' && req.method === 'POST') {
          const body = await readJson(req);
          if (typeof body.endpoint !== 'string') throw new BadRequest('endpoint is required');
          const record = store.get(body.endpoint);
          if (!record) return json(res, 404, { ok: false, error: 'subscription not found' });
          const result = await sendPush(record, testPayload(record));
          recordActivity({
            endpoint: record.endpoint,
            label: record.schedule?.label || record.schedule?.tz || '',
            kind: 'test',
            result: result.ok ? 'sent' : 'failed',
            statusCode: result.statusCode,
            reason: result.ok ? undefined : result.reason,
          });
          if (!result.ok && subscriptionIsGone(result)) await store.remove(record.endpoint);
          return json(res, result.ok ? 200 : 502, {
            ok: result.ok,
            statusCode: result.statusCode,
            reason: result.reason,
          });
        }

        if (pathname === '/api/push/status' && req.method === 'GET') {
          const endpoint = url.searchParams.get('endpoint');
          if (!endpoint) throw new BadRequest('endpoint is required');
          const record = store.get(endpoint);
          return json(res, 200, {
            subscribed: Boolean(record),
            updatedAt: record?.updatedAt || null,
            lastSentAt: record?.lastSentAt || null,
          });
        }

        return json(res, 404, { error: 'unknown endpoint' });
      }

      const handled = await serveStatic(req, res);
      if (!handled) res.writeHead(404).end('Not found');
    } catch (error) {
      const status = error.status || 500;
      if (status === 500) console.error('[noor] request error', error);
      if (!res.headersSent) json(res, status, { error: error.message || 'server error' });
    }
  });

  server.listen(PORT, HOST, () => {
    console.log(`[noor] app     → http://${HOST}:${PORT}`);
    console.log(`[noor] data    → ${DATA_DIR}`);
    console.log(`[noor] push    → VAPID key ready${SCHEDULER_ENABLED ? ', scheduler running' : ', scheduler disabled'}`);
    console.log(`[noor] admin   → http://${HOST}:${PORT}/admin`);
  });

  if (SCHEDULER_ENABLED) {
    setInterval(() => tick(store).catch((error) => console.error('[noor] tick failed', error)), TICK_INTERVAL_MS);
    setTimeout(() => tick(store).catch(() => {}), 1500);
  }
}

main().catch((error) => {
  console.error('[noor] failed to start', error);
  process.exit(1);
});
