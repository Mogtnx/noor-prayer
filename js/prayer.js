/**
 * Noor Prayer — astronomical prayer time engine.
 *
 * Implements the standard solar-position algorithm used by surveyed prayer
 * timetables (declination + equation of time, hour angles for twilight /
 * shadow angles), then converts to civil time using the location's real
 * IANA time zone (so DST is handled by the platform, never by constants).
 *
 * No prayer time is ever hardcoded. Everything below is derived from the
 * date, the coordinates and the selected calculation method.
 */

const DEG = Math.PI / 180;
const dsin = (d) => Math.sin(d * DEG);
const dcos = (d) => Math.cos(d * DEG);
const dtan = (d) => Math.tan(d * DEG);
const darcsin = (x) => Math.asin(x) / DEG;
const darccos = (x) => Math.acos(x) / DEG;
const darctan2 = (y, x) => Math.atan2(y, x) / DEG;
const darccot = (x) => Math.atan2(1, x) / DEG;

const fix = (a, b) => {
  const v = a - b * Math.floor(a / b);
  return v < 0 ? v + b : v;
};
const fixAngle = (a) => fix(a, 360);
const fixHour = (a) => fix(a, 24);

/* ------------------------------------------------------------------ */
/* Calculation methods                                                 */
/* ------------------------------------------------------------------ */

/**
 * Each method stores the twilight angles published by that authority.
 * `ishaInterval` means "Isha is N minutes after Maghrib" (Umm al-Qura etc.).
 * `maghribAngle` means Maghrib is defined by a solar depression angle
 * instead of sunset (Ja'fari / Tehran).
 */
export const METHODS = {
  TUNISIA: {
    id: 'TUNISIA',
    label: { en: 'Tunisia — Ministry of Religious Affairs', ar: 'تونس — وزارة الشؤون الدينية' },
    fajrAngle: 18,
    ishaAngle: 18,
    country: 'TN',
  },
  MWL: {
    id: 'MWL',
    label: { en: 'Muslim World League', ar: 'رابطة العالم الإسلامي' },
    fajrAngle: 18,
    ishaAngle: 17,
  },
  ISNA: {
    id: 'ISNA',
    label: { en: 'Islamic Society of North America (ISNA)', ar: 'الجمعية الإسلامية لأمريكا الشمالية' },
    fajrAngle: 15,
    ishaAngle: 15,
  },
  EGYPT: {
    id: 'EGYPT',
    label: { en: 'Egyptian General Authority of Survey', ar: 'الهيئة المصرية العامة للمساحة' },
    fajrAngle: 19.5,
    ishaAngle: 17.5,
    country: 'EG',
  },
  MAKKAH: {
    id: 'MAKKAH',
    label: { en: 'Umm al-Qura University, Makkah', ar: 'جامعة أم القرى، مكة المكرمة' },
    fajrAngle: 18.5,
    ishaInterval: 90,
    country: 'SA',
  },
  KARACHI: {
    id: 'KARACHI',
    label: { en: 'University of Islamic Sciences, Karachi', ar: 'جامعة العلوم الإسلامية، كراتشي' },
    fajrAngle: 18,
    ishaAngle: 18,
    country: 'PK',
  },
  DUBAI: {
    id: 'DUBAI',
    label: { en: 'Dubai (UAE)', ar: 'دبي' },
    fajrAngle: 18.2,
    ishaAngle: 18.2,
    // Dubai's published table uses a fixed 3 minute ihtiyat.
    offsets: { dhuhr: 3, maghrib: 3 },
    country: 'AE',
  },
  KUWAIT: {
    id: 'KUWAIT',
    label: { en: 'Kuwait', ar: 'الكويت' },
    fajrAngle: 18,
    ishaAngle: 17.5,
    country: 'KW',
  },
  QATAR: {
    id: 'QATAR',
    label: { en: 'Qatar', ar: 'قطر' },
    fajrAngle: 18,
    ishaInterval: 90,
    country: 'QA',
  },
  TURKEY: {
    id: 'TURKEY',
    label: { en: 'Diyanet İşleri Başkanlığı, Turkey', ar: 'رئاسة الشؤون الدينية التركية' },
    fajrAngle: 18,
    ishaAngle: 17,
    // Diyanet applies "temkin" safety margins to the raw astronomical times.
    offsets: { sunrise: -7, dhuhr: 5, asr: 4, maghrib: 7 },
    country: 'TR',
  },
  SINGAPORE: {
    id: 'SINGAPORE',
    label: { en: 'Majlis Ugama Islam Singapura', ar: 'المجلس الإسلامي السنغافوري' },
    fajrAngle: 20,
    ishaAngle: 18,
    country: 'SG',
  },
  JAKIM: {
    id: 'JAKIM',
    label: { en: 'Jabatan Kemajuan Islam Malaysia (JAKIM)', ar: 'إدارة التنمية الإسلامية الماليزية' },
    fajrAngle: 20,
    ishaAngle: 18,
    country: 'MY',
  },
  KEMENAG: {
    id: 'KEMENAG',
    label: { en: 'Kementerian Agama, Indonesia', ar: 'وزارة الشؤون الدينية الإندونيسية' },
    fajrAngle: 20,
    ishaAngle: 18,
    country: 'ID',
  },
  FRANCE: {
    id: 'FRANCE',
    label: { en: 'Union des Organisations Islamiques de France', ar: 'اتحاد المنظمات الإسلامية بفرنسا' },
    fajrAngle: 12,
    ishaAngle: 12,
    country: 'FR',
  },
  RUSSIA: {
    id: 'RUSSIA',
    label: { en: 'Spiritual Administration of Muslims of Russia', ar: 'الإدارة الدينية لمسلمي روسيا' },
    fajrAngle: 16,
    ishaAngle: 15,
    country: 'RU',
  },
  ALGERIA: {
    id: 'ALGERIA',
    label: { en: 'Algeria — Ministry of Religious Affairs', ar: 'الجزائر — وزارة الشؤون الدينية' },
    fajrAngle: 18,
    ishaAngle: 17,
    country: 'DZ',
  },
  MOROCCO: {
    id: 'MOROCCO',
    label: { en: 'Morocco — Ministry of Habous', ar: 'المغرب — وزارة الأوقاف' },
    fajrAngle: 19,
    ishaAngle: 17,
    country: 'MA',
  },
  TEHRAN: {
    id: 'TEHRAN',
    label: { en: 'Institute of Geophysics, University of Tehran', ar: 'معهد الجيوفيزياء، جامعة طهران' },
    fajrAngle: 17.7,
    ishaAngle: 14,
    maghribAngle: 4.5,
    country: 'IR',
  },
  JAFARI: {
    id: 'JAFARI',
    label: { en: 'Shia Ithna-Ashari (Ja\'fari)', ar: 'الشيعة الإثنا عشرية (الجعفري)' },
    fajrAngle: 16,
    ishaAngle: 14,
    maghribAngle: 4,
  },
  CUSTOM: {
    id: 'CUSTOM',
    label: { en: 'Custom angles', ar: 'زوايا مخصصة' },
    fajrAngle: 18,
    ishaAngle: 17,
  },
};

export const PRAYER_KEYS = ['fajr', 'sunrise', 'dhuhr', 'asr', 'maghrib', 'isha'];
/** Prayers that get notifications (sunrise is not a prayer). */
export const NOTIFIABLE = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];

export const PRAYER_LABELS = {
  fajr: { en: 'Fajr', ar: 'الفجر' },
  sunrise: { en: 'Sunrise', ar: 'الشروق' },
  dhuhr: { en: 'Dhuhr', ar: 'الظهر' },
  asr: { en: 'Asr', ar: 'العصر' },
  maghrib: { en: 'Maghrib', ar: 'المغرب' },
  isha: { en: 'Isha', ar: 'العشاء' },
};

/** Pick the calculation method a country's official body uses. */
export function methodForCountry(countryCode) {
  switch (countryCode) {
    case 'TN':
      return 'TUNISIA';
    case 'SA':
      return 'MAKKAH';
    case 'EG':
      return 'EGYPT';
    case 'AE':
      return 'DUBAI';
    case 'KW':
      return 'KUWAIT';
    case 'QA':
      return 'QATAR';
    case 'TR':
      return 'TURKEY';
    case 'SG':
      return 'SINGAPORE';
    case 'MY':
      return 'JAKIM';
    case 'ID':
      return 'KEMENAG';
    case 'FR':
      return 'FRANCE';
    case 'RU':
      return 'RUSSIA';
    case 'DZ':
      return 'ALGERIA';
    case 'MA':
      return 'MOROCCO';
    case 'PK':
    case 'IN':
    case 'BD':
    case 'AF':
      return 'KARACHI';
    case 'US':
    case 'CA':
      return 'ISNA';
    case 'IR':
      return 'TEHRAN';
    default:
      return 'MWL';
  }
}

/* ------------------------------------------------------------------ */
/* Solar position                                                      */
/* ------------------------------------------------------------------ */

/** Julian day number for a Gregorian calendar date (UT midnight). */
export function julianDay(year, month, day) {
  let y = year;
  let m = month;
  if (m <= 2) {
    y -= 1;
    m += 12;
  }
  const A = Math.floor(y / 100);
  const B = 2 - A + Math.floor(A / 4);
  return (
    Math.floor(365.25 * (y + 4716)) +
    Math.floor(30.6001 * (m + 1)) +
    day +
    B -
    1524.5
  );
}

/**
 * Solar declination and equation of time for a Julian day.
 * Accuracy is well within a minute of published timetables.
 */
export function sunPosition(jd) {
  const D = jd - 2451545.0;
  const g = fixAngle(357.529 + 0.98560028 * D); // mean anomaly
  const q = fixAngle(280.459 + 0.98564736 * D); // mean longitude
  const L = fixAngle(q + 1.915 * dsin(g) + 0.02 * dsin(2 * g)); // ecliptic longitude
  const e = 23.439 - 0.00000036 * D; // obliquity
  const RA = fixHour(darctan2(dcos(e) * dsin(L), dcos(L)) / 15); // right ascension (hours)
  const eqt = q / 15 - RA; // equation of time (hours)
  const decl = darcsin(dsin(e) * dsin(L));
  return { decl, eqt };
}

function midDay(jd, t) {
  return fixHour(12 - sunPosition(jd + t).eqt);
}

/**
 * Time (hours) when the sun reaches `angle` above/below the horizon,
 * in local mean-solar time for the date.
 */
function sunAngleTime(lat, angle, jd, t, direction) {
  const decl = sunPosition(jd + t).decl;
  const noon = midDay(jd, t);
  const numerator = -dsin(angle) - dsin(decl) * dsin(lat);
  const denominator = dcos(decl) * dcos(lat);
  const ratio = numerator / denominator;
  if (ratio > 1 || ratio < -1) return NaN; // sun never reaches the angle
  const T = darccos(ratio) / 15;
  return noon + (direction === 'ccw' ? -T : T);
}

function asrTime(lat, factor, jd, t) {
  const decl = sunPosition(jd + t).decl;
  const angle = -darccot(factor + dtan(Math.abs(lat - decl)));
  return sunAngleTime(lat, angle, jd, t, 'cw');
}

const timeDiff = (a, b) => fixHour(b - a);

/**
 * High-latitude safety net.
 *
 * Below roughly 48° the sun always reaches the Fajr/Isha depression angle and
 * the computed time is used unchanged. Only where the angle is unreachable
 * (polar twilight) do we fall back to the classical "portion of the night"
 * rule, so ordinary latitudes are never altered.
 */
function adjustHighLat(times, lat, method) {
  // Night length from sunset to the following sunrise, so the fallback also
  // works when Fajr itself is the value that is undefined.
  const night = fixHour(24 - times.sunset + times.sunrise);
  if (!isFinite(night) || night <= 0) return;

  const fill = (key, base, angle, direction) => {
    if (!Number.isFinite(angle)) return;
    if (Number.isFinite(times[key])) return; // angle was reached: keep it
    if (!Number.isFinite(base)) return;
    const portion = (angle / 60) * night;
    times[key] = base + (direction === 'ccw' ? -portion : portion);
  };

  fill('fajr', times.sunrise, method.fajrAngle, 'ccw');
  fill('isha', times.sunset, method.ishaAngle, 'cw');
}

/* ------------------------------------------------------------------ */
/* Time zone helpers (real IANA zones, DST aware)                      */
/* ------------------------------------------------------------------ */

const offsetFormatters = new Map();

export function isValidTimeZone(tz) {
  if (!tz || typeof tz !== 'string') return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** UTC offset in minutes of `timeZone` at the given instant. */
export function tzOffsetMinutes(date, timeZone) {
  const tz = isValidTimeZone(timeZone)
    ? timeZone
    : Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  let fmt = offsetFormatters.get(tz);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    offsetFormatters.set(tz, fmt);
  }
  const parts = {};
  for (const p of fmt.formatToParts(date)) parts[p.type] = p.value;
  const asUTC = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return Math.round((asUTC - date.getTime()) / 60000);
}

export function detectedTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

export function resolveMethod(opts = {}) {
  const method = METHODS[opts.method] || METHODS.MWL;
  if (method.id !== 'CUSTOM') return method;
  return {
    ...method,
    fajrAngle: Number(opts.customFajr ?? 18),
    ishaAngle: Number(opts.customIsha ?? 17),
  };
}

export function formatDateISO(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Compute prayer times for one civil date at a location.
 *
 * @param {string} dateISO      'YYYY-MM-DD' (civil date at the location)
 * @param {number} lat          latitude in degrees
 * @param {number} lng          longitude in degrees (east positive)
 * @param {string} timeZone     IANA zone, e.g. 'Africa/Tunis'
 * @param {object} opts         { method:'TUNISIA', school:'standard'|'hanafi',
 *                                adjustments:{fajr:-2,...}, customFajr, customIsha,
 *                                maghribMinutes, dhuhrMinutes }
 * @returns {{date,timeZone,method,hours,minutes,times}}
 *          `hours` are decimal local hours, `minutes` are rounded minutes
 *          after local midnight, `times` are 'HH:MM' strings.
 */
export function prayerTimes(dateISO, lat, lng, timeZone, opts = {}) {
  const [year, month, day] = dateISO.split('-').map(Number);
  if (!year || !month || !day) throw new Error(`Invalid date: ${dateISO}`);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    throw new Error('Latitude and longitude are required');
  }

  const method = resolveMethod(opts);
  const school = opts.school === 'hanafi' ? 2 : 1;
  const gmtOffset =
    tzOffsetMinutes(new Date(Date.UTC(year, month - 1, day, 12, 0, 0)), timeZone) / 60;

  // Shift the ephemeris to the location's solar meridian.
  const jd = julianDay(year, month, day) - lng / (15 * 24);

  const computeSet = (evaluationLat) => {
    const set = {
      fajr: sunAngleTime(evaluationLat, method.fajrAngle, jd, 5 / 24, 'ccw'),
      sunrise: sunAngleTime(evaluationLat, 0.833, jd, 6 / 24, 'ccw'),
      dhuhr: midDay(jd, 12 / 24),
      asr: asrTime(evaluationLat, school, jd, 13 / 24),
      sunset: sunAngleTime(evaluationLat, 0.833, jd, 18 / 24, 'cw'),
      isha: method.ishaInterval
        ? NaN
        : sunAngleTime(evaluationLat, method.ishaAngle, jd, 18 / 24, 'cw'),
    };
    set.maghrib = method.maghribAngle
      ? sunAngleTime(evaluationLat, method.maghribAngle, jd, 18 / 24, 'cw')
      : set.sunset;
    return set;
  };

  let t = computeSet(lat);
  let highLatitude = null;

  // Polar day / polar night: the sun never crosses the horizon, so sunrise and
  // sunset do not exist and twilight angles are undefined. The established
  // convention is the "nearest latitude" rule: evaluate the solar events at a
  // latitude where the sun does rise (48.5°), keeping the true solar noon.
  if (!Number.isFinite(t.sunrise) || !Number.isFinite(t.sunset)) {
    highLatitude = 'nearest-latitude';
    const clamped = Math.sign(lat || 1) * Math.min(Math.abs(lat), 48.5);
    const alternative = computeSet(clamped);
    t = {
      ...alternative,
      dhuhr: Number.isFinite(t.dhuhr) ? t.dhuhr : alternative.dhuhr,
      asr: Number.isFinite(t.asr) ? t.asr : alternative.asr,
    };
  }

  // Convert local mean-solar hours to civil time.
  const shift = gmtOffset - lng / 15;
  for (const key of Object.keys(t)) if (Number.isFinite(t[key])) t[key] += shift;

  // Method-specific published offsets (temkin / ihtiyat) + manual offsets.
  const methodOffsets = method.offsets || {};
  for (const key of Object.keys(methodOffsets)) {
    if (Number.isFinite(t[key])) t[key] += methodOffsets[key] / 60;
  }
  if (Number.isFinite(t.dhuhr)) t.dhuhr += (opts.dhuhrMinutes ?? 0) / 60;
  if (Number.isFinite(t.maghrib)) t.maghrib += (opts.maghribMinutes ?? 0) / 60;
  if (method.ishaInterval) {
    t.isha = t.maghrib + method.ishaInterval / 60;
  }

  // High latitude adjustment only kicks in when the angle is unreachable.
  adjustHighLat(t, lat, method);

  // User adjustments (per prayer, in minutes).
  const adjustments = opts.adjustments || {};
  for (const key of Object.keys(adjustments)) {
    const delta = Number(adjustments[key]);
    if (Number.isFinite(t[key]) && Number.isFinite(delta)) t[key] += delta / 60;
  }

  const hours = {};
  const minutes = {};
  const times = {};
  for (const key of Object.keys(t)) {
    const value = t[key];
    if (!Number.isFinite(value)) {
      hours[key] = NaN;
      minutes[key] = NaN;
      times[key] = '—';
      continue;
    }
    const h = fixHour(value);
    hours[key] = h;
    const total = Math.round(h * 60);
    minutes[key] = total;
    times[key] = formatMinutes(total);
  }

  return { date: dateISO, timeZone, method: method.id, hours, minutes, times, highLatitude };
}

/** 'HH:MM' (24h) from minutes after midnight; handles negative / overflow. */
export function formatMinutes(totalMinutes, hour12 = false) {
  if (!Number.isFinite(totalMinutes)) return '—';
  const normalized = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  if (!hour12) return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  const suffix = h < 12 ? 'AM' : 'PM';
  const hh = h % 12 === 0 ? 12 : h % 12;
  return `${hh}:${String(m).padStart(2, '0')} ${suffix}`;
}

export function formatHours(hours, hour12 = false) {
  if (!Number.isFinite(hours)) return '—';
  return formatMinutes(Math.round(hours * 60), hour12);
}

/** Night helpers: Islamic midnight and the last third of the night. */
export function nightTimes(dateISO, lat, lng, timeZone, opts = {}) {
  const today = prayerTimes(dateISO, lat, lng, timeZone, opts);
  const [y, m, d] = dateISO.split('-').map(Number);
  const tomorrow = new Date(Date.UTC(y, m - 1, d + 1));
  const nextISO = `${tomorrow.getUTCFullYear()}-${String(tomorrow.getUTCMonth() + 1).padStart(2, '0')}-${String(tomorrow.getUTCDate()).padStart(2, '0')}`;
  const next = prayerTimes(nextISO, lat, lng, timeZone, opts);
  if (!Number.isFinite(today.hours.maghrib) || !Number.isFinite(next.hours.fajr)) {
    return { midnight: NaN, lastThird: NaN };
  }
  const nightLength = 24 - today.hours.maghrib + next.hours.fajr;
  return {
    midnight: fixHour(today.hours.maghrib + nightLength / 2),
    lastThird: fixHour(today.hours.maghrib + (nightLength * 2) / 3),
  };
}

/** Whole-month table for the calendar view. */
export function monthSchedule(year, month, lat, lng, timeZone, opts = {}) {
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const rows = [];
  for (let d = 1; d <= days; d += 1) {
    const iso = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    rows.push(prayerTimes(iso, lat, lng, timeZone, opts));
  }
  return rows;
}

/** Seven days starting at `startDate` (a Date object, local). */
export function weekSchedule(startDate, lat, lng, timeZone, opts = {}, days = 7) {
  const rows = [];
  for (let i = 0; i < days; i += 1) {
    const d = new Date(startDate.getTime() + i * 86400000);
    rows.push(prayerTimes(formatDateISO(d), lat, lng, timeZone, opts));
  }
  return rows;
}

/** Hijri date via the platform's Umm al-Qura calendar (not hardcoded). */
export function hijriDate(date, lang = 'en') {
  try {
    return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA-u-ca-islamic-umalqura' : 'en-US-u-ca-islamic-umalqura', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(date);
  } catch {
    return '';
  }
}

/** Qibla bearing (degrees from true north, clockwise) — see qibla.js. */
export { qiblaBearing, distanceToKaaba } from './qibla.js';
import { qiblaBearing, distanceToKaaba } from './qibla.js';
