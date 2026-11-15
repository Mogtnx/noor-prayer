#!/usr/bin/env node
/**
 * Fetch reference prayer times from the Aladhan API (which serves official
 * authority methods) and store them as fixtures, so the test suite can run
 * offline afterwards and prove the engine matches trusted timetables.
 */
import fs from 'node:fs/promises';

const CITIES = [
  // Tunisia — official Tunisia method
  { id: 'tunis', lat: 36.8065, lng: 10.1815, tz: 'Africa/Tunis', method: 18, label: 'Tunis' },
  { id: 'sfax', lat: 34.7406, lng: 10.7603, tz: 'Africa/Tunis', method: 18, label: 'Sfax' },
  { id: 'sousse', lat: 35.8256, lng: 10.6084, tz: 'Africa/Tunis', method: 18, label: 'Sousse' },
  { id: 'kairouan', lat: 35.6781, lng: 10.0963, tz: 'Africa/Tunis', method: 18, label: 'Kairouan' },
  { id: 'gabes', lat: 33.8815, lng: 10.0982, tz: 'Africa/Tunis', method: 18, label: 'Gabès' },
  // International
  { id: 'makkah', lat: 21.3891, lng: 39.8579, tz: 'Asia/Riyadh', method: 4, label: 'Makkah' },
  { id: 'cairo', lat: 30.0444, lng: 31.2357, tz: 'Africa/Cairo', method: 5, label: 'Cairo' },
  { id: 'istanbul', lat: 41.0082, lng: 28.9784, tz: 'Europe/Istanbul', method: 13, label: 'Istanbul' },
  { id: 'london', lat: 51.5074, lng: -0.1278, tz: 'Europe/London', method: 3, label: 'London' },
  { id: 'paris', lat: 48.8566, lng: 2.3522, tz: 'Europe/Paris', method: 12, label: 'Paris' },
  { id: 'newyork', lat: 40.7128, lng: -74.006, tz: 'America/New_York', method: 2, label: 'New York' },
  { id: 'dubai', lat: 25.2048, lng: 55.2708, tz: 'Asia/Dubai', method: 16, label: 'Dubai' },
  { id: 'kualalumpur', lat: 3.139, lng: 101.6869, tz: 'Asia/Kuala_Lumpur', method: 17, label: 'Kuala Lumpur' },
  { id: 'jakarta', lat: -6.2088, lng: 106.8456, tz: 'Asia/Jakarta', method: 20, label: 'Jakarta' },
  { id: 'karachi', lat: 24.8607, lng: 67.0011, tz: 'Asia/Karachi', method: 1, label: 'Karachi' },
  { id: 'sydney', lat: -33.8688, lng: 151.2093, tz: 'Australia/Sydney', method: 3, label: 'Sydney' },
  { id: 'reykjavik', lat: 64.1466, lng: -21.9426, tz: 'Atlantic/Reykjavik', method: 3, label: 'Reykjavík' },
];

// Dates spread across seasons (DST on both sides, solstices, equinox).
const DATES = [
  '2026-01-15',
  '2026-03-20',
  '2026-06-21',
  '2026-09-23',
  '2026-11-14',
  '2026-12-21',
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchTimes(city, iso) {
  const [y, m, d] = iso.split('-');
  const url = `https://api.aladhan.com/v1/timings/${d}-${m}-${y}?latitude=${city.lat}&longitude=${city.lng}&method=${city.method}&timezonestring=${encodeURIComponent(city.tz)}&school=0`;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json.code !== 200) throw new Error(JSON.stringify(json));
      return json.data;
    } catch (err) {
      if (attempt === 3) throw err;
      await sleep(600 * (attempt + 1));
    }
  }
  return null;
}

const fixtures = { fetchedAt: new Date().toISOString(), source: 'api.aladhan.com', rows: [] };

for (const city of CITIES) {
  for (const iso of DATES) {
    const data = await fetchTimes(city, iso);
    const t = data.timings;
    const clean = (v) => String(v).split(' ')[0];
    fixtures.rows.push({
      city: city.id,
      label: city.label,
      lat: city.lat,
      lng: city.lng,
      tz: city.tz,
      methodId: city.method,
      date: iso,
      fajr: clean(t.Fajr),
      sunrise: clean(t.Sunrise),
      dhuhr: clean(t.Dhuhr),
      asr: clean(t.Asr),
      maghrib: clean(t.Maghrib),
      isha: clean(t.Isha),
    });
    process.stdout.write('.');
    await sleep(120);
  }
}

await fs.mkdir('tests/fixtures', { recursive: true });
await fs.writeFile(
  'tests/fixtures/reference-times.json',
  JSON.stringify(fixtures, null, 2) + '\n',
);
console.log(`\nSaved ${fixtures.rows.length} reference rows.`);
