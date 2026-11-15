#!/usr/bin/env node
/**
 * Push server tests: scheduling maths, storage, VAPID keys and the HTTP API.
 * Run: npm run test:push
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildPayload,
  epochForLocal,
  eventsBetween,
  eventsForDate,
  localDateISO,
} from '../server/schedule.mjs';
import { SubscriptionStore } from '../server/store.mjs';
import { runTick } from '../server/runner.mjs';
import { clearActivity, maskEndpoint, recentActivity, recordActivity } from '../server/activity.mjs';
import { isAuthorized, resolveAdminAuth } from '../server/auth.mjs';
import { subscriberId } from '../server/ids.mjs';
import { getPublicKey, initPush, sendPush } from '../server/push.mjs';
import { NOTIFIABLE, formatMinutes, prayerTimes } from '../js/prayer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

let passed = 0;
const failures = [];
let section = '';

function start(name) {
  section = name;
  console.log(`\n\u25c6 ${name}`);
}

function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    if (process.env.VERBOSE) console.log(`  \u2713 ${name}`);
  } else {
    failures.push(`${section} \u203a ${name}${detail ? ` — ${detail}` : ''}`);
    console.log(`  \u2717 ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const record = {
  endpoint: 'https://push.example.invalid/abc123',
  keys: { p256dh: 'BExampleKey', auth: 'authExample' },
  schedule: {
    lat: 36.8065,
    lng: 10.1815,
    tz: 'Africa/Tunis',
    method: 'TUNISIA',
    school: 'standard',
    adjustments: { fajr: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 },
    label: 'Tunis',
  },
  prefs: {
    prayers: { fajr: true, dhuhr: true, asr: true, maghrib: true, isha: true },
    reminders: [10],
    silent: false,
  },
  lang: 'en',
};

/* ------------------------------------------------------------------ */
start('Local time → epoch conversion');
/* ------------------------------------------------------------------ */

check(
  'Tunis 05:28 local is 04:28 UTC',
  epochForLocal('2026-11-15', 5 * 60 + 28, 'Africa/Tunis') === Date.UTC(2026, 10, 15, 4, 28),
  new Date(epochForLocal('2026-11-15', 5 * 60 + 28, 'Africa/Tunis')).toISOString(),
);
check(
  'London summer time honours BST',
  epochForLocal('2026-06-15', 13 * 60, 'Europe/London') === Date.UTC(2026, 5, 15, 12, 0),
);
check(
  'London winter time honours GMT',
  epochForLocal('2026-01-15', 13 * 60, 'Europe/London') === Date.UTC(2026, 0, 15, 13, 0),
);
check(
  'New York summer time honours EDT',
  epochForLocal('2026-07-15', 12 * 60, 'America/New_York') === Date.UTC(2026, 6, 15, 16, 0),
);
check('localDateISO rolls over at local midnight', localDateISO(Date.UTC(2026, 10, 14, 23, 30), 'Africa/Tunis') === '2026-11-15');

/* ------------------------------------------------------------------ */
start('Event generation');
/* ------------------------------------------------------------------ */

const events = eventsForDate(record, '2026-11-15');
const prayers = events.filter((e) => e.kind === 'prayer');
const reminders = events.filter((e) => e.kind === 'reminder');
check('5 prayers + 5 reminders for reminders:[10]', prayers.length === 5 && reminders.length === 5, `${prayers.length}/${reminders.length}`);
check('one prayer per NOTIFIABLE key', NOTIFIABLE.every((k) => prayers.some((e) => e.prayer === k)));
check('unique event ids', new Set(events.map((e) => e.id)).size === events.length);
check(
  'reminder fires exactly 10 minutes before its prayer',
  reminders.every((r) => prayers.find((p) => p.prayer === r.prayer).at - r.at === 10 * 60000),
);
const times = prayerTimes('2026-11-15', record.schedule.lat, record.schedule.lng, record.schedule.tz, { method: 'TUNISIA' });
check(
  'event times equal the engine output',
  prayers.every((p) => p.time === times.times[p.prayer]),
  prayers.map((p) => `${p.prayer} ${p.time}`).join(', '),
);
check('event ids carry the date', events.every((e) => e.id.includes('2026-11-15')));

const noReminders = eventsForDate({ ...record, prefs: { ...record.prefs, reminders: [7] } }, '2026-11-15');
check('invalid reminder offsets are ignored', noReminders.every((e) => e.kind === 'prayer'));

const mutedFajr = eventsForDate(
  { ...record, prefs: { ...record.prefs, prayers: { ...record.prefs.prayers, fajr: false } } },
  '2026-11-15',
);
check('per-prayer opt-out removes Fajr + its reminder', !mutedFajr.some((e) => e.prayer === 'fajr'));

const arReminders = eventsForDate({ ...record, lang: 'ar', prefs: { ...record.prefs, reminders: [5, 10, 15] } }, '2026-11-15');
check('multiple reminder offsets produce 15 extra events', arReminders.filter((e) => e.kind === 'reminder').length === 15);

/* ------------------------------------------------------------------ */
start('Delivery window');
/* ------------------------------------------------------------------ */

const fajr = prayers.find((e) => e.prayer === 'fajr');
check(
  'event inside the window is selected',
  eventsBetween(record, fajr.at - 1000, fajr.at + 1000).some((e) => e.id === fajr.id),
);
check('event outside the window is skipped', eventsBetween(record, fajr.at + 120000, fajr.at + 180000).length === 0);
check(
  'window crossing local midnight still finds the event',
  eventsBetween(record, prayers.find((e) => e.prayer === 'isha').at - 1000, prayers.find((e) => e.prayer === 'isha').at + 1000).length >= 1,
);
check(
  'a missed prayer is not re-sent hours later',
  eventsBetween(record, fajr.at + 60 * 60000, fajr.at + 61 * 60000).length === 0,
);

/* ------------------------------------------------------------------ */
start('Notification payload');
/* ------------------------------------------------------------------ */

const payloadEn = buildPayload(record, fajr);
check('English payload title', payloadEn.title === `Fajr · ${fajr.time}`, payloadEn.title);
check('English payload body mentions the place', payloadEn.body.includes('Tunis'), payloadEn.body);
const payloadAr = buildPayload({ ...record, lang: 'ar' }, fajr);
check('Arabic payload uses Arabic name', payloadAr.title.includes('الفجر'), payloadAr.title);
check('payload tag is stable and dated', payloadEn.tag === `noor-prayer-fajr-2026-11-15`, payloadEn.tag);
const reminderPayload = buildPayload(record, reminders[0]);
check('reminder payload says "in 10 minutes"', /in 10 minutes/.test(reminderPayload.title), reminderPayload.title);
const silentPayload = buildPayload({ ...record, prefs: { ...record.prefs, silent: true } }, fajr);
check('silent preference is forwarded', silentPayload.silent === true);

/* ------------------------------------------------------------------ */
start('Subscription store');
/* ------------------------------------------------------------------ */

const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'noor-test-'));
const storeFile = path.join(tmpDir, 'subscriptions.json');
const store = new SubscriptionStore(storeFile);
await store.load();
await store.upsert(record);
check('subscription stored', store.count() === 1);
await store.upsert({ ...record, lang: 'ar' });
check('upsert merges instead of duplicating', store.count() === 1 && store.get(record.endpoint).lang === 'ar');
await store.markSent(record.endpoint, 'prayer:fajr:2026-11-15');
check('sent log recorded', Boolean(store.get(record.endpoint).sent['prayer:fajr:2026-11-15']));

const reloaded = new SubscriptionStore(storeFile);
await reloaded.load();
check('store survives a restart', reloaded.count() === 1 && reloaded.get(record.endpoint).lang === 'ar');
check('sent log survives a restart', Boolean(reloaded.get(record.endpoint).sent['prayer:fajr:2026-11-15']));
await reloaded.remove(record.endpoint);
check('unsubscribe removes the record', reloaded.count() === 0);

const persisted = JSON.parse(fs.readFileSync(storeFile, 'utf8'));
check('store file is valid JSON with a version', persisted.version === 1 && Array.isArray(persisted.subscriptions));

/* ------------------------------------------------------------------ */
start('VAPID keys & delivery errors');
/* ------------------------------------------------------------------ */

const pushInit = await initPush({ dataDir: tmpDir, subject: 'mailto:test@example.com' });
check('VAPID public key generated', typeof pushInit.publicKey === 'string' && pushInit.publicKey.length > 80, String(pushInit.publicKey?.length));
check('public key exposed', getPublicKey() === pushInit.publicKey);
const keyFile = path.join(tmpDir, 'vapid.json');
const mode = fs.statSync(keyFile).mode & 0o777;
check('private key file is owner-only (0600)', mode === 0o600, mode.toString(8));
const secondInit = await initPush({ dataDir: tmpDir, subject: 'mailto:test@example.com' });
check('keys are reused across restarts', secondInit.publicKey === pushInit.publicKey);

const failed = await sendPush(
  { endpoint: 'https://127.0.0.1:9/no-such-push-service', keys: { p256dh: 'x', auth: 'y' } },
  { title: 'test' },
);
check('unreachable endpoint fails gracefully', failed.ok === false && Boolean(failed.reason), JSON.stringify(failed));

/* ------------------------------------------------------------------ */
start('Scheduler loop (fake clock, fake sender)');
/* ------------------------------------------------------------------ */

const loopDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'noor-loop-'));
const loopStore = new SubscriptionStore(path.join(loopDir, 'subs.json'));
await loopStore.load();

const quietRecord = {
  ...record,
  endpoint: 'https://push.example.invalid/loop',
  prefs: { ...record.prefs, reminders: [] },
};
await loopStore.upsert(quietRecord);

const fajrEvent = eventsForDate(quietRecord, '2026-11-15').find((e) => e.id === 'prayer:fajr:2026-11-15');
const firstPayloads = [];
const firstTick = await runTick({
  store: loopStore,
  now: fajrEvent.at,
  send: async (rec, payload) => {
    firstPayloads.push(payload);
    return { ok: true, statusCode: 201 };
  },
});
check('scheduler sends the due prayer exactly once', firstTick.sent === 1 && firstPayloads.length === 1, JSON.stringify(firstTick));
check('scheduler payload matches the engine', firstPayloads[0]?.title === `Fajr · ${fajrEvent.time}`, firstPayloads[0]?.title);
check('scheduler marks the event as sent', Boolean(loopStore.get(quietRecord.endpoint).sent[fajrEvent.id]));

const repeatTick = await runTick({
  store: loopStore,
  now: fajrEvent.at + 2000,
  send: async () => {
    throw new Error('should not send twice');
  },
});
check('a second tick does not resend', repeatTick.sent === 0 && repeatTick.considered === 0, JSON.stringify(repeatTick));

const lateTick = await runTick({
  store: loopStore,
  now: fajrEvent.at + 5 * 60000,
  send: async () => ({ ok: true }),
});
check('missed prayers are not replayed hours later', lateTick.sent === 0);

// A transient failure is reported and retried on the next tick.
const flakyEndpoint = 'https://push.example.invalid/flaky';
const flakyStore = new SubscriptionStore(path.join(loopDir, 'flaky.json'));
await flakyStore.load();
await flakyStore.upsert({ ...quietRecord, endpoint: flakyEndpoint });
const failing = await runTick({
  store: flakyStore,
  now: fajrEvent.at,
  send: async () => ({ ok: false, statusCode: 500, reason: 'server error' }),
});
check('failed push reported and not marked sent', failing.failed === 1 && !flakyStore.get(flakyEndpoint)?.sent?.[fajrEvent.id], JSON.stringify(failing));
const retried = await runTick({
  store: flakyStore,
  now: fajrEvent.at,
  send: async () => ({ ok: true, statusCode: 201 }),
});
check('retry after a transient failure succeeds', retried.sent === 1, JSON.stringify(retried));

// A 410 means the browser dropped the subscription.
const goneStore = new SubscriptionStore(path.join(loopDir, 'gone.json'));
await goneStore.load();
await goneStore.upsert({ ...quietRecord, endpoint: 'https://push.example.invalid/gone' });
const goneTick = await runTick({
  store: goneStore,
  now: fajrEvent.at,
  send: async () => ({ ok: false, statusCode: 410, reason: 'gone' }),
});
check('410 removes the dead subscription', goneTick.dropped === 1 && goneStore.count() === 0, JSON.stringify(goneTick));

await fsp.rm(loopDir, { recursive: true, force: true });

/* ------------------------------------------------------------------ */
start('Admin activity log');
/* ------------------------------------------------------------------ */

recordActivity({ endpoint: 'https://fcm.googleapis.com/fcm/send/secret-capability-token', prayer: 'fajr', kind: 'prayer', result: 'sent', statusCode: 201 });
const newest = recentActivity(1)[0];
check('activity records the newest entry first', newest.prayer === 'fajr' && typeof newest.at === 'string', JSON.stringify(newest));
check('activity masks capability URLs', newest.endpoint === 'fcm.googleapis.com/…n' || !newest.endpoint.includes('secret-capability-token'), newest.endpoint);
check('masked endpoint keeps host and a short tail', maskEndpoint('https://wns2.example.com/x/abcdef123456') === 'wns2.example.com/…123456', maskEndpoint('https://wns2.example.com/x/abcdef123456'));
check('masking never throws on junk', typeof maskEndpoint(null) === 'string' && typeof maskEndpoint('nope') === 'string');

for (let i = 0; i < 260; i += 1) recordActivity({ result: 'sent', n: i });
check('activity ring buffer stays bounded', recentActivity(999).length === 200, String(recentActivity(999).length));
clearActivity();
check('activity can be cleared', recentActivity(10).length === 0);

/* ------------------------------------------------------------------ */
start('Subscriber identifiers');
/* ------------------------------------------------------------------ */

const idA = subscriberId('https://push.example.invalid/device-a');
const idB = subscriberId('https://push.example.invalid/device-b');
check('subscriber ids are short hex handles', /^[0-9a-f]{12}$/.test(idA), idA);
check('same endpoint always yields the same id', subscriberId('https://push.example.invalid/device-a') === idA);
check('different endpoints yield different ids', idA !== idB);
check('ids never contain the endpoint itself', !idA.includes('example') && !idA.includes('device'));
check('missing endpoints still produce an id', /^[0-9a-f]{12}$/.test(subscriberId(undefined)));

/* ------------------------------------------------------------------ */
start('Admin credentials');
/* ------------------------------------------------------------------ */

const authDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'noor-auth-'));
const generated = await resolveAdminAuth({ dataDir: authDir, env: {} });
check('password is generated when unset', generated.generated === true && generated.password.length >= 12, generated.password?.length);
const generatedAgain = await resolveAdminAuth({ dataDir: authDir, env: {} });
check('generated password persists across restarts', generatedAgain.password === generated.password && generatedAgain.generated === false);
check(
  'credentials file is private (0600)',
  (fs.statSync(path.join(authDir, 'admin.json')).mode & 0o777) === 0o600,
  (fs.statSync(path.join(authDir, 'admin.json')).mode & 0o777).toString(8),
);

const fromEnv = await resolveAdminAuth({ dataDir: authDir, env: { ADMIN_PASSWORD: 'from-environment' } });
check('ADMIN_PASSWORD overrides the stored password', fromEnv.password === 'from-environment' && fromEnv.user === 'admin');
const header = (value) => ({ headers: { authorization: `Basic ${Buffer.from(value).toString('base64')}` } });
check('basic auth accepts correct credentials', isAuthorized(header('admin:from-environment'), fromEnv) === true);
check('basic auth rejects a wrong password', isAuthorized(header('admin:wrong'), fromEnv) === false);
check('basic auth rejects a missing header', isAuthorized({ headers: {} }, fromEnv) === false);
check('basic auth rejects malformed headers', isAuthorized({ headers: { authorization: 'Basic ???' } }, fromEnv) === false);
await fsp.rm(authDir, { recursive: true, force: true });

/* ------------------------------------------------------------------ */
start('HTTP API (real server process)');
/* ------------------------------------------------------------------ */

const port = 3900 + Math.floor(Math.random() * 80);
const child = spawn(process.execPath, ['server/index.mjs'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(port),
    DATA_DIR: tmpDir,
    NOOR_SCHEDULER: 'off',
    HOST: '127.0.0.1',
    ADMIN_USER: 'admin',
    ADMIN_PASSWORD: 'test-admin-pass',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const base = `http://127.0.0.1:${port}`;
let serverLog = '';
child.stdout.on('data', (d) => (serverLog += d));
child.stderr.on('data', (d) => (serverLog += d));

async function waitForServer() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return true;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
}

try {
  check('server starts', await waitForServer(), serverLog.slice(-300));

  const health = await (await fetch(`${base}/api/health`)).json();
  check('health endpoint reports state', health.ok === true && health.scheduler === false, JSON.stringify(health));

  const keyRes = await fetch(`${base}/api/push/vapid-public-key`);
  const keyJson = await keyRes.json();
  check('vapid public key served', keyRes.ok && keyJson.publicKey === pushInit.publicKey);

  const validBody = {
    subscription: { endpoint: 'https://push.example.invalid/xyz', keys: { p256dh: 'BPubKey', auth: 'auth' } },
    schedule: record.schedule,
    prefs: record.prefs,
    lang: 'ar',
  };
  const subRes = await fetch(`${base}/api/push/subscribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(validBody),
  });
  const subJson = await subRes.json();
  check('subscribe accepted', subRes.ok && subJson.subscribed === true, JSON.stringify(subJson));

  const status = await (
    await fetch(`${base}/api/push/status?endpoint=${encodeURIComponent(validBody.subscription.endpoint)}`)
  ).json();
  check('status reports the subscription', status.subscribed === true && status.updatedAt);
  check('subscription stored on disk', fs.existsSync(path.join(tmpDir, 'subscriptions.json')));

  const badRes = await fetch(`${base}/api/push/subscribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...validBody, schedule: { ...record.schedule, lat: 999 } }),
  });
  check('invalid latitude rejected with 400', badRes.status === 400, String(badRes.status));

  const badTz = await fetch(`${base}/api/push/subscribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...validBody, schedule: { ...record.schedule, tz: 'Mars/Olympus' } }),
  });
  check('invalid time zone rejected', badTz.status === 400);

  const crossOrigin = await fetch(`${base}/api/push/subscribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
    body: JSON.stringify(validBody),
  });
  check('cross-origin POST blocked', crossOrigin.status === 403, String(crossOrigin.status));

  const testRes = await fetch(`${base}/api/push/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint: 'https://nobody.invalid/x' }),
  });
  check('test endpoint 404s unknown subscriptions', testRes.status === 404);

  const unsubRes = await fetch(`${base}/api/push/unsubscribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint: validBody.subscription.endpoint }),
  });
  const unsubJson = await unsubRes.json();
  check('unsubscribe works', unsubRes.ok && unsubJson.removed === true);

  const staticRes = await fetch(`${base}/index.html`);
  check('app is served by the push server', staticRes.ok && (await staticRes.text()).includes('Noor Prayer'));

  const secretRes = await fetch(`${base}/server/data/vapid.json`);
  check('server data is not publicly served', secretRes.status === 404, String(secretRes.status));

  const apiFail = await fetch(`${base}/api/nope`);
  check('unknown API route 404s', apiFail.status === 404);

  // Dashboard: password protected, read-only, never cached.
  const adminHeaders = { Authorization: `Basic ${Buffer.from('admin:test-admin-pass').toString('base64')}` };
  const adminAnon = await fetch(`${base}/admin`);
  check('admin page requires a password', adminAnon.status === 401, String(adminAnon.status));
  check('admin page advertises basic auth', /^Basic /.test(adminAnon.headers.get('www-authenticate') || ''), adminAnon.headers.get('www-authenticate'));
  const adminWrong = await fetch(`${base}/admin`, {
    headers: { Authorization: `Basic ${Buffer.from('admin:not-the-password').toString('base64')}` },
  });
  check('admin page rejects a wrong password', adminWrong.status === 401);
  const adminOk = await fetch(`${base}/admin`, { headers: adminHeaders });
  const adminHtml = await adminOk.text();
  check('admin page served when authenticated', adminOk.ok && adminHtml.includes('Delivery admin'), String(adminOk.status));
  check('admin page is not cached', adminOk.headers.get('cache-control') === 'no-store', adminOk.headers.get('cache-control'));
  check('admin page is not indexable', (adminOk.headers.get('x-robots-tag') || '').includes('noindex'));
  check(
    'admin page file is not served publicly',
    (await fetch(`${base}/server/admin.html`)).status === 404,
  );
  check('admin page rejects writes', (await fetch(`${base}/admin`, { method: 'POST', headers: adminHeaders })).status === 405);

  const statsAnon = await fetch(`${base}/api/admin/stats`);
  check('admin stats require a password', statsAnon.status === 401, String(statsAnon.status));
  const statsRes = await fetch(`${base}/api/admin/stats`, { headers: adminHeaders });
  const adminStats = await statsRes.json();
  check('admin stats are served when authenticated', statsRes.ok && typeof adminStats.now === 'string', String(statsRes.status));
  check(
    'admin stats report the scheduler',
    adminStats.scheduler?.enabled === false && adminStats.scheduler?.health === 'paused' && adminStats.scheduler?.intervalSec === 20,
    JSON.stringify(adminStats.scheduler),
  );
  check('admin stats report subscriber counts', adminStats.subscribers?.active === 0, JSON.stringify(adminStats.subscribers));
  check('admin stats include recent activity and upcoming lists', Array.isArray(adminStats.recent) && Array.isArray(adminStats.upcoming));
  check(
    'admin stats never expose full push endpoints',
    adminStats.recent.every((entry) => !String(entry.endpoint || '').startsWith('https://')),
    JSON.stringify(adminStats.recent.slice(0, 2)),
  );

  // Manual test pushes from the dashboard.
  await fetch(`${base}/api/push/subscribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(validBody),
  });
  const withSub = await (await fetch(`${base}/api/admin/stats`, { headers: adminHeaders })).json();
  const listed = withSub.subscribers.list?.[0];
  check('admin stats list subscribers with a handle', withSub.subscribers.active === 1 && listed?.id === subscriberId(validBody.subscription.endpoint), JSON.stringify(listed));
  check('subscriber list omits the push endpoint', listed && !('endpoint' in listed) && !JSON.stringify(listed).includes('https://'), JSON.stringify(listed));
  check('subscriber list describes the device', listed?.label === 'Tunis' && listed?.tz === 'Africa/Tunis' && listed?.prayers === 5, JSON.stringify(listed));

  const testAnon = await fetch(`${base}/api/admin/test-push`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: listed.id }),
  });
  check('dashboard test push requires a password', testAnon.status === 401, String(testAnon.status));

  const testBadId = await fetch(`${base}/api/admin/test-push`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...adminHeaders },
    body: JSON.stringify({ id: 'does-not-exist' }),
  });
  check('unknown subscriber 404s', testBadId.status === 404, String(testBadId.status));

  const testNoId = await fetch(`${base}/api/admin/test-push`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...adminHeaders },
    body: JSON.stringify({}),
  });
  check('missing subscriber id is a 400', testNoId.status === 400, String(testNoId.status));

  const testCrossOrigin = await fetch(`${base}/api/admin/test-push`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...adminHeaders, Origin: 'https://evil.example' },
    body: JSON.stringify({ id: listed.id }),
  });
  check('cross-origin test pushes are blocked', testCrossOrigin.status === 403, String(testCrossOrigin.status));

  const testSend = await fetch(`${base}/api/admin/test-push`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...adminHeaders },
    body: JSON.stringify({ id: listed.id }),
  });
  const testSendJson = await testSend.json();
  check(
    'test push reports the delivery result',
    (testSend.status === 502 || testSend.status === 200) && testSendJson.id === listed.id && 'ok' in testSendJson,
    JSON.stringify(testSendJson),
  );
  const afterTest = await (await fetch(`${base}/api/admin/stats`, { headers: adminHeaders })).json();
  check(
    'test pushes appear in the activity log',
    afterTest.recent.some((entry) => entry.kind === 'test'),
    JSON.stringify(afterTest.recent.slice(0, 2)),
  );

  // Test every device at once.
  const allAnon = await fetch(`${base}/api/admin/test-all`, { method: 'POST' });
  check('broadcast requires a password', allAnon.status === 401, String(allAnon.status));
  const allCrossOrigin = await fetch(`${base}/api/admin/test-all`, {
    method: 'POST',
    headers: { ...adminHeaders, Origin: 'https://evil.example' },
  });
  check('cross-origin broadcasts are blocked', allCrossOrigin.status === 403, String(allCrossOrigin.status));

  const allRes = await fetch(`${base}/api/admin/test-all`, { method: 'POST', headers: adminHeaders });
  const allJson = await allRes.json();
  check('broadcast reports a summary', allRes.ok && allJson.ok === true && allJson.total === 1, JSON.stringify(allJson).slice(0, 200));
  check('broadcast counts a failed delivery', allJson.failed === 1 && allJson.sent === 0, JSON.stringify(allJson).slice(0, 200));
  check('broadcast reports duration and per-device results', typeof allJson.tookMs === 'number' && allJson.results?.[0]?.id === listed.id, JSON.stringify(allJson).slice(0, 200));
  check(
    'broadcast results carry no endpoint',
    !JSON.stringify(allJson.results).includes('https://'),
    JSON.stringify(allJson.results).slice(0, 160),
  );

  await fetch(`${base}/api/push/unsubscribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint: validBody.subscription.endpoint }),
  });
  const emptyRes = await fetch(`${base}/api/admin/test-all`, { method: 'POST', headers: adminHeaders });
  const emptyJson = await emptyRes.json();
  check(
    'broadcast with no subscribers is a safe no-op',
    emptyRes.ok && emptyJson.total === 0 && emptyJson.sent === 0 && Array.isArray(emptyJson.results),
    JSON.stringify(emptyJson),
  );
} finally {
  child.kill('SIGTERM');
  await fsp.rm(tmpDir, { recursive: true, force: true });
}

/* ------------------------------------------------------------------ */
console.log('\n──────────────────────────────────────────────');
if (failures.length === 0) {
  console.log(`✅ ${passed} push checks passed, 0 failed`);
  console.log('──────────────────────────────────────────────');
  process.exit(0);
}
console.log(`❌ ${passed} passed, ${failures.length} failed`);
for (const failure of failures) console.log(`   • ${failure}`);
console.log('──────────────────────────────────────────────');
process.exit(1);
