/**
 * Plan the on-device notification schedule for the Android app.
 *
 * Pure functions only: the same prayer maths the web app and the push server
 * use (js/schedule.js) turns into a list of notifications that
 * @capacitor/local-notifications can schedule with the OS. Keeping this free of
 * Capacitor calls means it can be unit tested in Node and compared against the
 * push server's output.
 */
import { buildPayload, eventsForDate, localDateISO } from './schedule.js';
import { NOTIFIABLE } from './prayer.js';

/** Notification ids at or above this belong to Noor; older ones get cancelled. */
export const ID_BASE = 1000;
const MAX_DAYS = 8;

const PRAYER_INDEX = new Map(NOTIFIABLE.map((prayer, index) => [prayer, index]));

/** Slot 0 is the prayer itself; 1–3 are the 5/10/15 minute reminders. */
function slotFor(event) {
  if (event.kind !== 'reminder') return 0;
  if (event.lead === 5) return 1;
  if (event.lead === 10) return 2;
  if (event.lead === 15) return 3;
  return 0;
}

/**
 * Deterministic id for a slot in the plan: day offset × 100 + prayer × 10 + slot.
 * Re-planning therefore replaces the same five alarms instead of piling up
 * duplicates, which is what happens when ids are random.
 */
export function notificationId(dayOffset, prayer, kind, lead = 0) {
  const prayerIndex = PRAYER_INDEX.get(prayer);
  if (prayerIndex === undefined) return null;
  return ID_BASE + dayOffset * 100 + prayerIndex * 10 + slotFor({ kind, lead });
}

/** Local calendar dates from today up to `days` ahead, de-duplicated across DST. */
export function localDates(nowMs, timeZone, days = 7) {
  const wanted = Math.max(1, Math.min(MAX_DAYS, Math.floor(days)));
  const dates = [];
  for (let offset = 0; offset < wanted + 1 && dates.length < wanted; offset += 1) {
    const dateISO = localDateISO(nowMs + offset * 86400000, timeZone);
    if (!dates.includes(dateISO)) dates.push(dateISO);
  }
  return dates;
}

/**
 * Build the schedule for one device.
 *
 * @param {object} options
 * @param {object} options.record  { schedule, prefs, lang } — same shape the push server stores
 * @param {number} [options.now]   epoch ms
 * @param {number} [options.days]  how many local days to cover (default 7)
 * @param {string|null} [options.adhanSound] bundled raw resource name, if any
 * @param {string} [options.channelId]
 * @returns {Array<{id,title,body,at,prayer,kind,date,time,sound,channelId}>}
 */
export function planSchedule({
  record,
  now = Date.now(),
  days = 7,
  adhanSound = null,
  channelId = 'noor-prayers',
}) {
  const { schedule, prefs = {}, lang } = record;
  const timeZone = schedule.tz;
  const silent = Boolean(prefs.silent);
  const sound = silent ? null : adhanSound;
  const dates = localDates(now, timeZone, days);
  const plan = [];

  dates.forEach((dateISO, dayOffset) => {
    for (const event of eventsForDate(record, dateISO)) {
      // Give the OS a minute of slack: scheduling in the past is rejected.
      if (event.at <= now + 5000) continue;
      const id = notificationId(dayOffset, event.prayer, event.kind, event.lead);
      if (id === null) continue;
      const payload = buildPayload(record, event);
      plan.push({
        id,
        title: payload.title,
        body: payload.body,
        at: event.at,
        prayer: event.prayer,
        kind: event.kind,
        lead: event.lead || 0,
        date: event.date,
        time: event.time,
        sound,
        channelId,
        lang: lang === 'ar' ? 'ar' : 'en',
      });
    }
  });

  return plan.sort((a, b) => a.at - b.at);
}

/** Ids to cancel before scheduling a fresh plan. */
export function staleIds(existing, keep) {
  const keepSet = new Set(keep.map((item) => item.id));
  return existing
    .filter((item) => item.id >= ID_BASE && !keepSet.has(item.id))
    .map((item) => item.id);
}

/** Human summary for the settings card: `{ next, count }`. */
export function planSummary(plan, now = Date.now()) {
  return {
    count: plan.length,
    next: plan.find((item) => item.at > now) || null,
  };
}
