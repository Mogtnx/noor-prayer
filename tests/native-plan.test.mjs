#!/usr/bin/env node
/**
 * Native notification planner tests.
 *
 * The planner is what the Android app hands to the OS, so it is tested without
 * Capacitor: pure inputs, deterministic ids, and parity with the push server's
 * own event maths.
 *
 * Run: npm run test:native
 */
import { epochForLocal, eventsForDate } from '../js/schedule.js';
import {
  ID_BASE,
  localDates,
  notificationId,
  planSchedule,
  planSummary,
  staleIds,
} from '../js/native-plan.js';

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
  schedule: {
    lat: 36.8065,
    lng: 10.1815,
    tz: 'Africa/Tunis',
    method: 'TUNISIA',
    school: 'standard',
    adjustments: { fajr: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 },
    customFajr: 18,
    customIsha: 17,
    label: 'Tunis',
  },
  prefs: {
    prayers: { fajr: true, dhuhr: true, asr: true, maghrib: true, isha: true },
    reminders: [10],
    silent: false,
  },
  lang: 'en',
};

const midnight = epochForLocal('2026-11-15', 0, 'Africa/Tunis');

/* ------------------------------------------------------------------ */
start('Schedule planning');
/* ------------------------------------------------------------------ */

const plan = planSchedule({ record, now: midnight, days: 7, adhanSound: 'adhan' });
check('seven days of five prayers plus reminders', plan.length === 70, String(plan.length));
check('plan is sorted by time', plan.every((item, i) => i === 0 || item.at >= plan[i - 1].at));
check('every entry is in the future', plan.every((item) => item.at > midnight));
check('ids are unique', new Set(plan.map((item) => item.id)).size === plan.length);
check('ids sit in the app namespace', plan.every((item) => item.id >= ID_BASE));
check('every entry carries a title and body', plan.every((item) => item.title && item.body));

const firstPrayer = plan.find((item) => item.kind === 'prayer');
const firstReminder = plan.find((item) => item.kind === 'reminder' && item.prayer === firstPrayer.prayer);
check('reminder fires exactly ten minutes early', firstReminder.at === firstPrayer.at - 600000,
  `${firstReminder.at} vs ${firstPrayer.at}`);
check('reminder and prayer share the same date', firstReminder.date === firstPrayer.date);
check('bundled adhan sound is attached', plan.every((item) => item.sound === 'adhan'));

/* ------------------------------------------------------------------ */
start('Parity with the push server');
/* ------------------------------------------------------------------ */

const sameDay = eventsForDate(record, '2026-11-15')
  .filter((event) => event.at > midnight)
  .sort((a, b) => a.at - b.at);
const planned = plan.filter((item) => item.date === '2026-11-15');
check('same events as the server schedule', sameDay.length === planned.length, `${sameDay.length} vs ${planned.length}`);
check(
  'identical instants for every event',
  sameDay.every((event, i) => event.at === planned[i].at),
  JSON.stringify(sameDay.map((event) => event.at)),
);
check(
  'prayer names match',
  sameDay.every((event, i) => event.prayer === planned[i].prayer && event.kind === planned[i].kind),
);

/* ------------------------------------------------------------------ */
start('Determinism and reuse');
/* ------------------------------------------------------------------ */

const again = planSchedule({ record, now: midnight, days: 7, adhanSound: 'adhan' });
check('re-planning produces identical ids', JSON.stringify(again.map((item) => item.id)) === JSON.stringify(plan.map((item) => item.id)));
check('ids stay stable per prayer and day', notificationId(0, 'fajr', 'prayer') === ID_BASE);
check('reminder ids differ from prayer ids', notificationId(0, 'fajr', 'reminder', 10) !== notificationId(0, 'fajr', 'prayer'));
check('unknown prayers are rejected', notificationId(0, 'tahajjud', 'prayer') === null);

const existing = [{ id: 999 }, { id: 1001 }, { id: 1002 }];
check('stale ids exclude current ones', JSON.stringify(staleIds(existing, [{ id: 1002 }])) === JSON.stringify([1001]));
check('ids below the namespace are left alone', !staleIds(existing, []).includes(999));

/* ------------------------------------------------------------------ */
start('Settings are respected');
/* ------------------------------------------------------------------ */

const quiet = {
  ...record,
  prefs: { ...record.prefs, prayers: { ...record.prefs.prayers, asr: false, isha: false } },
};
const quietPlan = planSchedule({ record: quiet, now: midnight, days: 7, adhanSound: 'adhan' });
check('disabled prayers are not scheduled', !quietPlan.some((item) => item.prayer === 'asr' || item.prayer === 'isha'));
check('remaining prayers keep their slots', quietPlan.length === 42, String(quietPlan.length));

const noReminders = planSchedule({ record: { ...record, prefs: { ...record.prefs, reminders: [] } }, now: midnight, days: 7 });
check('no reminders means five entries a day', noReminders.length === 35, String(noReminders.length));

const silentPlan = planSchedule({ record: { ...record, prefs: { ...record.prefs, silent: true } }, now: midnight, days: 7, adhanSound: 'adhan' });
check('silent mode attaches no sound', silentPlan.every((item) => item.sound === null));
check('silent mode still schedules every prayer', silentPlan.length === 70, String(silentPlan.length));

const noAdhan = planSchedule({ record, now: midnight, days: 7 });
check('missing adhan file falls back to the default sound', noAdhan.every((item) => item.sound === null));

/* ------------------------------------------------------------------ */
start('Dates, DST and limits');
/* ------------------------------------------------------------------ */

const paris = {
  ...record,
  schedule: { ...record.schedule, lat: 48.8566, lng: 2.3522, tz: 'Europe/Paris', method: 'MWL', label: 'Paris' },
  prefs: { ...record.prefs, reminders: [] },
};
const dstStart = epochForLocal('2026-10-22', 0, 'Europe/Paris'); // DST ends 25 Oct 2026
const dstPlan = planSchedule({ record: paris, now: dstStart, days: 7 });
const dstDates = [...new Set(dstPlan.map((item) => item.date))];
check('seven distinct local dates across a DST change', dstDates.length === 7, dstDates.join(','));
check('no duplicate ids across the DST change', new Set(dstPlan.map((item) => item.id)).size === dstPlan.length);
check('a full week of prayers survives the change', dstPlan.length === 35, String(dstPlan.length));

const dstDay = eventsForDate(paris, '2026-10-25');
const dstDhuhr = dstDay.find((event) => event.prayer === 'dhuhr');
check('DST day instants match the engine', dstPlan.some((item) => item.date === '2026-10-25' && item.at === dstDhuhr.at));

check('localDates clamps to eight days', localDates(midnight, 'Africa/Tunis', 60).length === 8);
check('localDates returns distinct dates', new Set(localDates(midnight, 'Africa/Tunis', 7)).size === 7);

const fajrToday = eventsForDate(record, '2026-11-15').find((event) => event.prayer === 'fajr');
const justAfterFajr = planSchedule({ record, now: fajrToday.at + 60000, days: 1 });
check('prayers already past are not scheduled', !justAfterFajr.some((item) => item.prayer === 'fajr' && item.kind === 'prayer'), JSON.stringify(justAfterFajr.map((item) => item.id)));
check('later prayers that day still are', justAfterFajr.some((item) => item.prayer === 'dhuhr'));
check('tomorrow is planned after the last prayer', planSchedule({ record, now: fajrToday.at + 60000, days: 2 }).some((item) => item.date === '2026-11-16'));

/* ------------------------------------------------------------------ */
start('Summary');
/* ------------------------------------------------------------------ */

const summary = planSummary(plan, midnight);
check('summary reports the planned count', summary.count === plan.length);
check('summary names the next prayer', summary.next && summary.next.at === plan[0].at && summary.next.prayer === plan[0].prayer);
check('summary is empty for an empty plan', planSummary([], midnight).next === null);

/* ------------------------------------------------------------------ */
console.log('\n──────────────────────────────────────────────');
if (failures.length === 0) {
  console.log(`✅ ${passed} native schedule checks passed, 0 failed`);
  console.log('──────────────────────────────────────────────');
  process.exit(0);
}
console.log(`❌ ${passed} passed, ${failures.length} failed`);
for (const failure of failures) console.log(`   • ${failure}`);
console.log('──────────────────────────────────────────────');
process.exit(1);
