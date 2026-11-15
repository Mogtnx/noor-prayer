#!/usr/bin/env node
/**
 * Noor Prayer — calculation & data test suite.
 *
 * Run: npm test
 *
 * The prayer-time checks compare the engine against 102 rows of published
 * timetables (Aladhan API, official authority methods) fetched by
 * tests/fetch-fixtures.mjs, plus independent Qibla bearings. No value here is
 * produced by the engine itself, so the comparison is meaningful.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  METHODS,
  NOTIFIABLE,
  PRAYER_KEYS,
  formatMinutes,
  hijriDate,
  methodForCountry,
  monthSchedule,
  nightTimes,
  prayerTimes,
  tzOffsetMinutes,
  weekSchedule,
} from '../js/prayer.js';
import { angleDelta, distanceToKaaba, qiblaBearing } from '../js/qibla.js';
import { GOVERNORATES, WORLD_CITIES } from '../js/locations.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const readJSON = (file) => JSON.parse(fs.readFileSync(path.join(__dirname, file), 'utf8'));

let passed = 0;
const failures = [];
let currentSection = '';

function section(name) {
  currentSection = name;
  console.log(`\n\u25c6 ${name}`);
}

function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    if (process.env.VERBOSE) console.log(`  \u2713 ${name}`);
  } else {
    failures.push(`${currentSection} › ${name}${detail ? ` — ${detail}` : ''}`);
    console.log(`  \u2717 ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const toMinutes = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

const METHOD_BY_API_ID = {
  0: 'JAFARI',
  1: 'KARACHI',
  2: 'ISNA',
  3: 'MWL',
  4: 'MAKKAH',
  5: 'EGYPT',
  12: 'FRANCE',
  13: 'TURKEY',
  16: 'DUBAI',
  17: 'JAKIM',
  18: 'TUNISIA',
  20: 'KEMENAG',
};

/* ------------------------------------------------------------------ */
section('Prayer times vs published timetables (102 reference rows)');
/* ------------------------------------------------------------------ */

const reference = readJSON('fixtures/reference-times.json');

function toleranceFor(row) {
  const lat = Math.abs(row.lat);
  // High latitudes: near-grazing sun makes authority tables differ by minutes.
  if (lat > 55) return 10;
  // Paris in midsummer: 12° twilight is a documented grey zone between bodies.
  if (row.methodId === 12 && ['05', '06', '07'].includes(row.date.slice(5, 7))) return 12;
  return 2;
}

let worstRow = null;
let worstDelta = 0;
for (const row of reference.rows) {
  const method = METHOD_BY_API_ID[row.methodId];
  const computed = prayerTimes(row.date, row.lat, row.lng, row.tz, { method });
  const tolerance = toleranceFor(row);
  for (const key of PRAYER_KEYS) {
    const ref = toMinutes(row[key]);
    const mine = computed.minutes[key];
    if (!Number.isFinite(mine)) {
      check(`${row.label} ${row.date} ${key} finite`, false, 'computed NaN');
      continue;
    }
    let delta = mine - ref;
    if (delta > 720) delta -= 1440;
    if (delta < -720) delta += 1440;
    const abs = Math.abs(delta);
    if (abs > worstDelta) {
      worstDelta = abs;
      worstRow = `${row.label} ${row.date} ${key}: expected ${row[key]}, got ${formatMinutes(mine)}`;
    }
    check(
      `${row.label} ${row.date} ${key} ±${tolerance}min`,
      abs <= tolerance,
      `expected ${row[key]}, got ${formatMinutes(mine)} (${delta > 0 ? '+' : ''}${delta} min)`,
    );
  }
}
console.log(`  worst deviation across all rows: ${worstDelta} min (${worstRow || 'none'})`);

/* ------------------------------------------------------------------ */
section('All 24 Tunisian governorates (every month of the year)');
/* ------------------------------------------------------------------ */

check('24 governorates present', GOVERNORATES.length === 24, `found ${GOVERNORATES.length}`);
check('unique governorate ids', new Set(GOVERNORATES.map((g) => g.id)).size === 24);
check(
  'all governorates inside Tunisia',
  GOVERNORATES.every((g) => g.lat > 30 && g.lat < 38 && g.lng > 7 && g.lng < 12),
);
check('all governorates on Africa/Tunis', GOVERNORATES.every((g) => g.tz === 'Africa/Tunis'));

for (const gov of GOVERNORATES) {
  let ok = true;
  let detail = '';
  for (let month = 1; month <= 12; month += 1) {
    const iso = `2026-${String(month).padStart(2, '0')}-15`;
    const r = prayerTimes(iso, gov.lat, gov.lng, gov.tz, { method: 'TUNISIA' });
    const values = NOTIFIABLE.map((k) => r.minutes[k]);
    if (values.some((v) => !Number.isFinite(v))) {
      ok = false;
      detail = `${gov.id} ${iso}: non-finite time`;
      break;
    }
    const ordered = values.every((v, i) => i === 0 || v > values[i - 1]);
    if (!ordered) {
      ok = false;
      detail = `${gov.id} ${iso}: out of order (${values.map(formatMinutes).join(', ')})`;
      break;
    }
    if (r.minutes.fajr < 180 || r.minutes.fajr > 400) {
      ok = false;
      detail = `${gov.id} ${iso}: implausible Fajr ${formatMinutes(r.minutes.fajr)}`;
      break;
    }
    if (r.minutes.isha < 1050 || r.minutes.isha > 1320) {
      ok = false;
      detail = `${gov.id} ${iso}: implausible Isha ${formatMinutes(r.minutes.isha)}`;
      break;
    }
  }
  check(`${gov.name.en}: 12 months sane`, ok, detail);
}

/* ------------------------------------------------------------------ */
section('International cities & DST');
/* ------------------------------------------------------------------ */

for (const city of WORLD_CITIES) {
  const r = prayerTimes('2026-03-20', city.lat, city.lng, city.tz, {
    method: methodForCountry(city.country),
  });
  const values = NOTIFIABLE.map((k) => r.minutes[k]);
  const ordered = values.every((v, i) => i === 0 || v > values[i - 1]);
  check(`${city.name.en}: finite & ordered`, values.every(Number.isFinite) && ordered, values.map(formatMinutes).join(', '));
}

const tz = (date, zone) => tzOffsetMinutes(date, zone);
check('Tunisia has no DST (UTC+1 all year)', tz(new Date(Date.UTC(2026, 0, 15, 12)), 'Africa/Tunis') === 60 && tz(new Date(Date.UTC(2026, 6, 15, 12)), 'Africa/Tunis') === 60);
check('London GMT in January', tz(new Date(Date.UTC(2026, 0, 15, 12)), 'Europe/London') === 0);
check('London BST in July', tz(new Date(Date.UTC(2026, 6, 15, 12)), 'Europe/London') === 60);
check('New York EST in January', tz(new Date(Date.UTC(2026, 0, 15, 12)), 'America/New_York') === -300);
check('New York EDT in July', tz(new Date(Date.UTC(2026, 6, 15, 12)), 'America/New_York') === -240);
check('Sydney AEDT in January', tz(new Date(Date.UTC(2026, 0, 15, 12)), 'Australia/Sydney') === 660);
check('Kathmandu +05:45', tz(new Date(Date.UTC(2026, 0, 15, 12)), 'Asia/Kathmandu') === 345);

// DST transition day must not shift prayer times by an hour.
const beforeDst = prayerTimes('2026-03-28', 51.5074, -0.1278, 'Europe/London', { method: 'MWL' });
const afterDst = prayerTimes('2026-03-30', 51.5074, -0.1278, 'Europe/London', { method: 'MWL' });
check(
  'London DST change keeps Dhuhr near solar noon',
  Math.abs(beforeDst.minutes.dhuhr - 12 * 60) < 20 && Math.abs(afterDst.minutes.dhuhr - 13 * 60) < 20,
  `before ${formatMinutes(beforeDst.minutes.dhuhr)}, after ${formatMinutes(afterDst.minutes.dhuhr)}`,
);

/* ------------------------------------------------------------------ */
section('Calculation methods, madhab & adjustments');
/* ------------------------------------------------------------------ */

const base = prayerTimes('2026-06-21', 36.8065, 10.1815, 'Africa/Tunis', { method: 'MWL' });
const hanafi = prayerTimes('2026-06-21', 36.8065, 10.1815, 'Africa/Tunis', { method: 'MWL', school: 'hanafi' });
check('Hanafi Asr is later than standard', hanafi.minutes.asr > base.minutes.asr, `${formatMinutes(hanafi.minutes.asr)} vs ${formatMinutes(base.minutes.asr)}`);

const shifted = prayerTimes('2026-06-21', 36.8065, 10.1815, 'Africa/Tunis', {
  method: 'MWL',
  adjustments: { fajr: 5, dhuhr: -3, asr: 0, maghrib: 2, isha: 4 },
});
check('Fajr adjustment +5 min', shifted.minutes.fajr - base.minutes.fajr === 5);
check('Dhuhr adjustment −3 min', shifted.minutes.dhuhr - base.minutes.dhuhr === -3);
check('Maghrib adjustment +2 min', shifted.minutes.maghrib - base.minutes.maghrib === 2);
check('Isha adjustment +4 min', shifted.minutes.isha - base.minutes.isha === 4);

const tunisia = prayerTimes('2026-06-21', 36.8065, 10.1815, 'Africa/Tunis', { method: 'TUNISIA' });
const makkahMethod = prayerTimes('2026-06-21', 36.8065, 10.1815, 'Africa/Tunis', { method: 'MAKKAH' });
check('Isha interval method (Umm al-Qura) = Maghrib + 90', makkahMethod.minutes.isha - makkahMethod.minutes.maghrib === 90, `${makkahMethod.minutes.isha - makkahMethod.minutes.maghrib} min`);

const isna = prayerTimes('2026-06-21', 36.8065, 10.1815, 'Africa/Tunis', { method: 'ISNA' });
check('ISNA 15° gives a later Fajr than Tunisia 18°', isna.minutes.fajr > tunisia.minutes.fajr, `${formatMinutes(isna.minutes.fajr)} vs ${formatMinutes(tunisia.minutes.fajr)}`);

const custom = prayerTimes('2026-06-21', 36.8065, 10.1815, 'Africa/Tunis', {
  method: 'CUSTOM',
  customFajr: 20,
  customIsha: 19,
});
check('Custom angles change Fajr & Isha', custom.minutes.fajr < tunisia.minutes.fajr && custom.minutes.isha > tunisia.minutes.isha, `${formatMinutes(custom.minutes.fajr)} / ${formatMinutes(custom.minutes.isha)}`);

const turkish = prayerTimes('2026-01-15', 41.0082, 28.9784, 'Europe/Istanbul', { method: 'TURKEY' });
const turkishMwl = prayerTimes('2026-01-15', 41.0082, 28.9784, 'Europe/Istanbul', { method: 'MWL' });
check('Diyanet temkin applied to sunrise (−7)', turkishMwl.minutes.sunrise - turkish.minutes.sunrise === 7);

/* ------------------------------------------------------------------ */
section('High latitudes (fallback, never NaN)');
/* ------------------------------------------------------------------ */

for (const [name, lat, lng, tzName, polar] of [
  // Reykjavík sees sunrise/sunset all year: only the twilight angle fails in
  // midsummer, which the night-portion rule covers.
  ['Reykjavík', 64.1466, -21.9426, 'Atlantic/Reykjavik', false],
  ['Tromsø', 69.6492, 18.9553, 'Europe/Oslo', true],
  ['Longyearbyen', 78.2232, 15.6469, 'Arctic/Longyearbyen', true],
]) {
  for (const date of ['2026-06-21', '2026-12-21']) {
    const r = prayerTimes(date, lat, lng, tzName, { method: 'MWL' });
    check(
      `${name} ${date}: finite times`,
      NOTIFIABLE.every((k) => Number.isFinite(r.minutes[k])),
      Object.entries(r.times).map(([k, v]) => `${k} ${v}`).join(', '),
    );
    check(
      `${name} ${date}: ${polar ? 'uses the nearest-latitude polar fallback' : 'keeps a real sunrise'}`,
      polar ? r.highLatitude === 'nearest-latitude' : Number.isFinite(r.minutes.sunrise),
      `flag=${String(r.highLatitude)}`,
    );
  }
}

/* ------------------------------------------------------------------ */
section('Qibla bearing & distance (independent references)');
/* ------------------------------------------------------------------ */

const qiblaRef = readJSON('fixtures/qibla.json');
for (const [city, expected] of Object.entries(qiblaRef)) {
  const found = [...GOVERNORATES, ...WORLD_CITIES].find((c) => c.id === city);
  if (!found) {
    check(`qibla reference ${city} exists`, false);
    continue;
  }
  const bearing = qiblaBearing(found.lat, found.lng);
  check(
    `${found.name.en} Qibla ≈ ${expected.toFixed(2)}°`,
    Math.abs(angleDelta(bearing, expected)) <= 0.2,
    `got ${bearing.toFixed(3)}°`,
  );
}

const tunisBearing = qiblaBearing(36.8065, 10.1815);
check('Qibla bearing in [0,360)', tunisBearing >= 0 && tunisBearing < 360, String(tunisBearing));
check('Tunis Qibla points east-south-east', tunisBearing > 90 && tunisBearing < 135, `${tunisBearing.toFixed(2)}°`);

const distanceTunis = distanceToKaaba(36.8065, 10.1815);
check('Tunis → Kaaba ≈ 3 100–3 400 km', distanceTunis > 3100 && distanceTunis < 3400, `${Math.round(distanceTunis)} km`);
const distanceLondon = distanceToKaaba(51.5074, -0.1278);
check('London → Kaaba ≈ 4 700–4 900 km', distanceLondon > 4700 && distanceLondon < 4900, `${Math.round(distanceLondon)} km`);
check('Distance to Kaaba at Kaaba ≈ 0', distanceToKaaba(21.4224779, 39.8251832) < 0.001);

// From the antipode of the Kaaba every direction is north-ish; just ensure a valid bearing.
const antipode = qiblaBearing(-21.4224779, 39.8251832 - 180);
check('Antipodal point still yields a valid bearing', Number.isFinite(antipode) && antipode >= 0 && antipode < 360);

/* ------------------------------------------------------------------ */
section('Schedules, formatting & Hijri date');
/* ------------------------------------------------------------------ */

const feb = monthSchedule(2028, 2, 36.8065, 10.1815, 'Africa/Tunis', { method: 'TUNISIA' });
check('Leap-day February has 29 days', feb.length === 29, String(feb.length));
check('Month rows are ordered dates', feb[0].date === '2028-02-01' && feb[28].date === '2028-02-29');
check('Every month row has 5 prayers', feb.every((row) => NOTIFIABLE.every((k) => row.times[k] !== '—')));

const week = weekSchedule(new Date(2026, 10, 14), 36.8065, 10.1815, 'Africa/Tunis', { method: 'TUNISIA' });
check('Week schedule returns 7 days', week.length === 7);
check('Week starts on the requested date', week[0].date === '2026-11-14', week[0].date);

check('formatMinutes 0 → 00:00', formatMinutes(0) === '00:00');
check('formatMinutes 1439 → 23:59', formatMinutes(1439) === '23:59');
check('formatMinutes wraps midnight', formatMinutes(1445) === '00:05');
check('formatMinutes 12h mode', formatMinutes(13 * 60 + 5, true) === '1:05 PM');
check('formatMinutes midnight 12h', formatMinutes(0, true) === '12:00 AM');

const night = nightTimes('2026-11-14', 36.8065, 10.1815, 'Africa/Tunis', { method: 'TUNISIA' });
check('Islamic midnight computed', Number.isFinite(night.midnight) && night.midnight > 22 && night.midnight < 24, String(night.midnight));
check('Last third computed', Number.isFinite(night.lastThird));

const hijri = hijriDate(new Date(2026, 10, 14), 'en');
check('Hijri date rendered', /14\d\d/.test(hijri) && hijri.length > 5, hijri);
const hijriAr = hijriDate(new Date(2026, 10, 14), 'ar');
check('Hijri date rendered in Arabic', /[\u0600-\u06FF]/.test(hijriAr), hijriAr);

/* ------------------------------------------------------------------ */
section('Robustness');
/* ------------------------------------------------------------------ */

let threw = false;
try {
  prayerTimes('not-a-date', 36.8, 10.1, 'Africa/Tunis', {});
} catch {
  threw = true;
}
check('Invalid date throws', threw);

threw = false;
try {
  prayerTimes('2026-11-14', NaN, 10.1, 'Africa/Tunis', {});
} catch {
  threw = true;
}
check('Missing coordinates throws', threw);

const fallbackTz = prayerTimes('2026-11-14', 36.8065, 10.1815, 'Not/AZone', { method: 'TUNISIA' });
check('Invalid time zone falls back gracefully', NOTIFIABLE.every((k) => Number.isFinite(fallbackTz.minutes[k])));

const a = prayerTimes('2026-11-14', 36.8065, 10.1815, 'Africa/Tunis', { method: 'TUNISIA' });
const b = prayerTimes('2026-11-14', 36.8065, 10.1815, 'Africa/Tunis', { method: 'TUNISIA' });
check('Deterministic output', JSON.stringify(a.minutes) === JSON.stringify(b.minutes));

const coast = prayerTimes('2026-11-14', 36.8065, 10.1815, 'Africa/Tunis', { method: 'TUNISIA' });
const sahar = prayerTimes('2026-11-14', 32.9211, 10.4518, 'Africa/Tunis', { method: 'TUNISIA' });
check('Location actually affects the times', coast.minutes.fajr !== sahar.minutes.fajr || coast.minutes.dhuhr !== sahar.minutes.dhuhr);

/* ------------------------------------------------------------------ */
section('App assets referenced by index.html exist');
/* ------------------------------------------------------------------ */

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const refs = [...html.matchAll(/(?:href|src)="([^"#][^"]*)"/g)]
  .map((m) => m[1])
  .filter((ref) => !ref.startsWith('http') && !ref.startsWith('data:'));
let missing = 0;
for (const ref of new Set(refs)) {
  if (!fs.existsSync(path.join(root, ref))) {
    missing += 1;
    check(`asset exists: ${ref}`, false);
  }
}
check('All local assets referenced by index.html exist', missing === 0, `${missing} missing`);

for (const file of ['sw.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png']) {
  check(`file present: ${file}`, fs.existsSync(path.join(root, file)));
}

const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8'));
check('Manifest is standalone & has icons', manifest.display === 'standalone' && manifest.icons.length >= 2);
check('Manifest has a maskable icon', manifest.icons.some((i) => String(i.purpose).includes('maskable')));

/* ------------------------------------------------------------------ */

console.log('\n──────────────────────────────────────────────');
if (failures.length === 0) {
  console.log(`✅ ${passed} checks passed, 0 failed`);
  console.log('──────────────────────────────────────────────');
  process.exit(0);
}
console.log(`❌ ${passed} passed, ${failures.length} failed`);
for (const failure of failures.slice(0, 40)) console.log(`   • ${failure}`);
if (failures.length > 40) console.log(`   … and ${failures.length - 40} more`);
console.log('──────────────────────────────────────────────');
process.exit(1);
