/**
 * Prayer event scheduling — pure functions shared by the browser, the push
 * server and the Android app.
 *
 * Everything here is side-effect free and runs unchanged in Node and in a
 * WebView, so a prayer alert is always computed by the same code path.
 */
import {
  NOTIFIABLE,
  PRAYER_LABELS,
  formatMinutes,
  prayerTimes,
  tzOffsetMinutes,
} from './prayer.js';

/** Local calendar date ('YYYY-MM-DD') of an instant in a time zone. */
export function localDateISO(nowMs, timeZone) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return fmt.format(new Date(nowMs));
}

/**
 * Epoch milliseconds for a wall-clock time (minutes after local midnight).
 * Resolves the zone offset twice so DST-change days land on the right instant.
 */
export function epochForLocal(dateISO, minutes, timeZone) {
  const [y, m, d] = dateISO.split('-').map(Number);
  const naive = Date.UTC(y, m - 1, d) + Math.round(minutes) * 60000;
  const first = tzOffsetMinutes(new Date(naive), timeZone);
  const corrected = naive - first * 60000;
  const second = tzOffsetMinutes(new Date(corrected), timeZone);
  return second === first ? corrected : naive - second * 60000;
}

export function prayerOptions(schedule) {
  return {
    method: schedule.method,
    school: schedule.school === 'hanafi' ? 'hanafi' : 'standard',
    adjustments: schedule.adjustments || {},
    customFajr: schedule.customFajr,
    customIsha: schedule.customIsha,
  };
}

/**
 * Every notification event for one local date.
 * @returns {Array<{id,prayer,kind,lead,at,time}>}
 */
export function eventsForDate(record, dateISO) {
  const { schedule, prefs = {} } = record;
  const times = prayerTimes(dateISO, schedule.lat, schedule.lng, schedule.tz, prayerOptions(schedule));
  const reminders = Array.isArray(prefs.reminders) ? prefs.reminders : [];
  const events = [];

  for (const prayer of NOTIFIABLE) {
    if (prefs.prayers && prefs.prayers[prayer] === false) continue;
    const minutes = times.minutes[prayer];
    if (!Number.isFinite(minutes)) continue;

    const at = epochForLocal(dateISO, minutes, schedule.tz);
    const time = formatMinutes(minutes);
    events.push({ id: `prayer:${prayer}:${dateISO}`, kind: 'prayer', prayer, lead: 0, at, time, date: dateISO });

    for (const lead of reminders) {
      if (![5, 10, 15].includes(Number(lead))) continue;
      events.push({
        id: `reminder:${prayer}:${lead}:${dateISO}`,
        kind: 'reminder',
        prayer,
        lead: Number(lead),
        at: at - Number(lead) * 60000,
        time,
        date: dateISO,
      });
    }
  }
  return events;
}

/** Events whose instant falls inside [fromMs, toMs]. */
export function eventsBetween(record, fromMs, toMs) {
  const tz = record.schedule.tz;
  const dates = new Set([localDateISO(fromMs, tz), localDateISO(toMs, tz)]);
  const out = [];
  for (const dateISO of dates) {
    for (const event of eventsForDate(record, dateISO)) {
      if (event.at >= fromMs && event.at <= toMs) out.push(event);
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/** Notification payload (localised on the subscriber's language). */
export function buildPayload(record, event) {
  const lang = record.lang === 'ar' ? 'ar' : 'en';
  const name = PRAYER_LABELS[event.prayer]?.[lang] || event.prayer;
  const place = record.schedule?.label || '';

  if (event.kind === 'reminder') {
    const title = lang === 'ar' ? `${name} بعد ${event.lead} دقيقة` : `${name} in ${event.lead} minutes`;
    return {
      title,
      body: `${event.time}${place ? ' · ' + place : ''}`,
      tag: `noor-rem-${event.prayer}-${event.lead}-${event.date}`,
      silent: Boolean(record.prefs?.silent),
      prayer: event.prayer,
      kind: event.kind,
      time: event.time,
      lang,
    };
  }

  return {
    title: `${name} · ${event.time}`,
    body:
      lang === 'ar'
        ? `${place ? place + ' — ' : ''}حان وقت الصلاة`
        : `${place ? place + ' — ' : ''}it is time for ${PRAYER_LABELS[event.prayer]?.en || event.prayer}`,
    tag: `noor-prayer-${event.prayer}-${event.date}`,
    silent: Boolean(record.prefs?.silent),
    prayer: event.prayer,
    kind: event.kind,
    time: event.time,
    lang,
  };
}
