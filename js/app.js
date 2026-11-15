/**
 * Noor Prayer — application logic.
 *
 * Everything here is real data: prayer times are computed on the device from
 * coordinates, the Qibla from great-circle maths, and the compass from the
 * device's orientation/magnetometer sensors. There is no simulated motion or
 * placeholder time.
 */

import {
  METHODS,
  NOTIFIABLE,
  PRAYER_KEYS,
  PRAYER_LABELS,
  detectedTimeZone,
  formatDateISO,
  formatMinutes,
  hijriDate,
  isValidTimeZone,
  methodForCountry,
  monthSchedule,
  nightTimes,
  prayerTimes,
  tzOffsetMinutes,
} from './prayer.js';
import { angleDelta, distanceToKaaba, qiblaBearing } from './qibla.js';
import { findLocation, GOVERNORATES, nearestLocation, WORLD_CITIES } from './locations.js';
import { applyTranslations, t } from './i18n.js';
import {
  ADHAN_TONES,
  isPlaying,
  playAdhanFile,
  playTone,
  stopAdhan,
  unlockAudio,
} from './audio.js';
import {
  notificationSupport,
  permissionState,
  requestPermission,
  showNotification,
  vibrate,
} from './notify.js';
import {
  currentSubscription,
  disablePush,
  enablePush,
  pushSupported,
  sendTestPush,
  serverAvailable,
  syncPush,
} from './push.js';
import {
  disableNativeAlerts,
  enableNativeAlerts,
  isNativeApp,
  lastNativeSchedule,
  nativeAlertStatus,
  nativeDebugInfo,
  openExactAlarmSettings,
  refreshNativeAlerts,
  sendNativeTest,
} from './native.js';

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

const STORAGE_KEY = 'noor.settings.v1';
const FIRED_KEY = 'noor.fired.v1';
const CACHE_PREFIX = 'noor.cache.';

const DEFAULT_SETTINGS = {
  lang: 'en',
  theme: 'auto',
  methodAuto: true,
  method: 'TUNISIA',
  school: 'standard',
  customFajr: 18,
  customIsha: 17,
  adjustments: { fajr: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 },
  location: {
    id: 'tunis',
    name: { en: 'Tunis', ar: 'تونس' },
    lat: 36.8065,
    lng: 10.1815,
    tz: 'Africa/Tunis',
    country: 'TN',
    source: 'default',
  },
  notifications: {
    enabled: false,
    prayers: { fajr: true, dhuhr: true, asr: true, maghrib: true, isha: true },
    reminders: [10],
    sound: 'noor',
    volume: 0.8,
    respectSilent: false,
  },
  hijriOffset: 0,
  pushEnabled: false,
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function merge(base, patch) {
  if (!patch || typeof patch !== 'object') return base;
  for (const key of Object.keys(patch)) {
    const value = patch[key];
    if (value && typeof value === 'object' && !Array.isArray(value) && base[key]) {
      base[key] = merge(base[key], value);
    } else {
      base[key] = value;
    }
  }
  return base;
}

function loadSettings() {
  const base = clone(DEFAULT_SETTINGS);
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) merge(base, JSON.parse(raw));
  } catch {
    /* corrupted storage: use defaults */
  }
  if (!isValidTimeZone(base.location.tz)) base.location.tz = detectedTimeZone();
  return base;
}

let settings = loadSettings();
let customAdhanBlob = null;

function persistSettings() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /* storage full or blocked: the app keeps working in memory */
  }
}

function saveSettings() {
  persistSettings();
  syncPushSettingsSoon();
  syncNativeScheduleSoon();
}

const cache = {
  set(key, value) {
    try {
      localStorage.setItem(CACHE_PREFIX + key, JSON.stringify({ at: Date.now(), value }));
    } catch {}
  },
  get(key, maxAgeMs = 1000 * 60 * 60 * 24 * 40) {
    try {
      const raw = localStorage.getItem(CACHE_PREFIX + key);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || Date.now() - parsed.at > maxAgeMs) return null;
      return parsed.value;
    } catch {
      return null;
    }
  },
};

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

const isArabic = () => settings.lang === 'ar';
const L = (en, ar) => (isArabic() ? ar : en);
const locale = () => (isArabic() ? 'ar-TN' : 'en-GB');
const locName = (loc = settings.location) => loc.name?.[settings.lang] || loc.name?.en || '';
const pad2 = (n) => String(n).padStart(2, '0');

function minutesNow(date = new Date()) {
  return date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60;
}

function toast(message) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = message;
  el.hidden = false;
  requestAnimationFrame(() => el.classList.add('show'));
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => {
      el.hidden = true;
    }, 260);
  }, 2800);
}

function weekdayShort(date) {
  return new Intl.DateTimeFormat(locale(), { weekday: 'short' }).format(date);
}

function dateLabel(date, opts = { weekday: 'long', day: 'numeric', month: 'long' }) {
  try {
    return new Intl.DateTimeFormat(locale(), opts).format(date);
  } catch {
    return formatDateISO(date);
  }
}

function shortDuration(totalMinutes) {
  const total = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h <= 0) return `${m} ${t(settings.lang, 'minute')}`;
  return `${h}${t(settings.lang, 'hour')} ${m}${t(settings.lang, 'minute')}`;
}

function formatDuration(totalMinutes) {
  const total = Math.max(0, Math.round(totalMinutes * 60));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${pad2(h)}:${pad2(m)}:${pad2(s)}`;
}

function addDays(date, days) {
  const copy = new Date(date.getTime());
  copy.setDate(copy.getDate() + days);
  return copy;
}

/* ------------------------------------------------------------------ */
/* Prayer calculations for the current settings                        */
/* ------------------------------------------------------------------ */

function prayerOptions() {
  return {
    method: settings.method,
    school: settings.school,
    adjustments: settings.adjustments,
    customFajr: settings.customFajr,
    customIsha: settings.customIsha,
  };
}

function computeDay(dateISO) {
  const { location } = settings;
  return prayerTimes(dateISO, location.lat, location.lng, location.tz, prayerOptions());
}

function todayISO() {
  return formatDateISO(new Date());
}

/** Next prayer and timing, following prayer order across midnight. */
function nextPrayer(now = new Date()) {
  const today = computeDay(formatDateISO(now));
  const nowMin = minutesNow(now);
  for (const key of NOTIFIABLE) {
    const m = today.minutes[key];
    if (Number.isFinite(m) && m > nowMin) {
      return { key, minutes: m, time: today.times[key], today, isTomorrow: false };
    }
  }
  const tomorrowDate = addDays(now, 1);
  const tomorrow = computeDay(formatDateISO(tomorrowDate));
  return {
    key: 'fajr',
    minutes: 1440 + tomorrow.minutes.fajr,
    time: tomorrow.times.fajr,
    today,
    tomorrow,
    isTomorrow: true,
  };
}

function currentPrayerKey(prayers, nowMin) {
  let current = null;
  for (const key of NOTIFIABLE) {
    if (Number.isFinite(prayers.minutes[key]) && prayers.minutes[key] <= nowMin) current = key;
  }
  return current;
}

/* ------------------------------------------------------------------ */
/* Time zone detection                                                 */
/* ------------------------------------------------------------------ */

async function timeZoneForCoords(lat, lng) {
  const near = nearestLocation(lat, lng);
  if (near && near.distanceKm < 700) return near.tz;

  const cacheKey = `tz:${lat.toFixed(1)},${lng.toFixed(1)}`;
  const cached = cache.get(cacheKey, 1000 * 60 * 60 * 24 * 180);
  if (cached && isValidTimeZone(cached)) return cached;

  if (navigator.onLine) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const res = await fetch(
        `https://timeapi.io/api/TimeZone/coordinate?latitude=${encodeURIComponent(lat)}&longitude=${encodeURIComponent(lng)}`,
        { signal: controller.signal },
      );
      clearTimeout(timer);
      if (res.ok) {
        const data = await res.json();
        if (data && isValidTimeZone(data.timeZone)) {
          cache.set(cacheKey, data.timeZone);
          return data.timeZone;
        }
      }
    } catch {
      /* offline or blocked: fall through to the longitude estimate */
    }
  }

  // Last resort: a fixed UTC offset from longitude (clearly visible in Settings).
  const offset = Math.max(-12, Math.min(14, Math.round(lng / 15)));
  const zone = `Etc/GMT${offset <= 0 ? '+' : '-'}${Math.abs(offset)}`;
  return isValidTimeZone(zone) ? zone : 'UTC';
}

/* ------------------------------------------------------------------ */
/* Location handling                                                   */
/* ------------------------------------------------------------------ */

function applyLocation(loc, { persist = true, silentToast = false } = {}) {
  const country = loc.country || settings.location.country || 'TN';
  settings.location = {
    id: loc.id || 'custom',
    name: loc.name || { en: 'Custom', ar: 'مخصص' },
    lat: Number(loc.lat),
    lng: Number(loc.lng),
    tz: isValidTimeZone(loc.tz) ? loc.tz : detectedTimeZone(),
    country,
    source: loc.source || 'manual',
  };
  if (settings.methodAuto) {
    settings.method = methodForCountry(country);
  }
  if (persist) saveSettings();
  renderAll();
  if (!silentToast) toast(locName());
}

async function detectLocation({ silent = false } = {}) {
  const status = $('#gpsStatus');
  const showStatus = (msg) => {
    if (!status) return;
    status.hidden = !msg;
    status.textContent = msg || '';
  };

  if (!navigator.geolocation) {
    showStatus(t('en', 'sensorUnavailable'));
    return;
  }
  if (!silent) showStatus(L('Detecting your location…', 'جارٍ تحديد موقعك…'));

  navigator.geolocation.getCurrentPosition(
    async (position) => {
      const { latitude, longitude, accuracy } = position.coords;
      const tz = await timeZoneForCoords(latitude, longitude);
      const near = nearestLocation(latitude, longitude);
      const close = near && near.distanceKm < 40;
      const name = close
        ? near.name
        : {
            en: `${latitude.toFixed(2)}°, ${longitude.toFixed(2)}°`,
            ar: `${latitude.toFixed(2)}°، ${longitude.toFixed(2)}°`,
          };
      applyLocation(
        { id: 'gps', name, lat: latitude, lng: longitude, tz, country: near?.country || settings.location.country, source: 'gps' },
        { silentToast: true },
      );
      showStatus(
        L(
          `GPS fix ±${Math.round(accuracy)} m — times recalculated.`,
          `تم تحديد الموقع بدقة ±${Math.round(accuracy)} م — أُعيد حساب المواقيت.`,
        ),
      );
      toast(L('Location updated from GPS', 'تم تحديث الموقع عبر GPS'));
    },
    (error) => {
      const message =
        error.code === 1
          ? L('Location permission denied. Choose a city instead.', 'تم رفض إذن الموقع. اختر مدينة بدلاً من ذلك.')
          : L('Could not get a GPS fix. Choose a city instead.', 'تعذر تحديد الموقع. اختر مدينة بدلاً من ذلك.');
      showStatus(message);
      if (!silent) toast(message);
    },
    { enableHighAccuracy: true, timeout: 12000, maximumAge: 300000 },
  );
}

/* ------------------------------------------------------------------ */
/* Rendering — Today                                                   */
/* ------------------------------------------------------------------ */

let lastTodaySignature = '';

function renderToday() {
  const now = new Date();
  const iso = formatDateISO(now);
  const day = computeDay(iso);
  const next = nextPrayer(now);
  const nowMin = minutesNow(now);

  // Hero
  const nameEl = $('#nextName');
  const timeEl = $('#nextTime');
  const countdownEl = $('#nextCountdown');
  const ring = $('#ringProgress');
  if (nameEl) nameEl.textContent = PRAYER_LABELS[next.key][settings.lang] || PRAYER_LABELS[next.key].en;
  if (timeEl) timeEl.textContent = next.time;
  if (countdownEl) countdownEl.textContent = formatDuration(next.minutes - nowMin);

  const heroLoc = $('#heroLocation');
  const heroMethod = $('#heroMethod');
  const heroHijri = $('#heroHijri');
  if (heroLoc) heroLoc.textContent = locName();
  if (heroMethod) heroMethod.textContent = METHODS[day.method]?.label?.[settings.lang] || METHODS[day.method]?.label?.en || day.method;
  const hijri = hijriDate(addDays(now, settings.hijriOffset || 0), settings.lang);
  if (heroHijri) heroHijri.textContent = hijri;

  const todayEl = $('#todayDateLabel');
  if (todayEl) todayEl.textContent = dateLabel(now, { weekday: 'long', day: 'numeric', month: 'long' });

  // Ring: progress through the interval between the previous and next prayer.
  let prevMinutes = 0;
  const current = currentPrayerKey(day, nowMin);
  if (current) prevMinutes = day.minutes[current];
  if (next.isTomorrow) prevMinutes = day.minutes.isha || 0;
  const span = Math.max(1, next.minutes - prevMinutes);
  const fraction = Math.min(1, Math.max(0, (nowMin - prevMinutes) / span));
  if (ring) {
    const circumference = 2 * Math.PI * 52;
    ring.style.strokeDasharray = String(circumference);
    ring.style.strokeDashoffset = String(circumference * (1 - fraction));
  }
  const ringIcon = $('#ringIconUse');
  if (ringIcon) ringIcon.setAttribute('href', `#i-${next.key}`);

  // Rail
  const railName = $('#railNextName');
  const railTime = $('#railNextTime');
  if (railName) railName.textContent = PRAYER_LABELS[next.key][settings.lang];
  if (railTime) railTime.textContent = next.time;

  // Signature decides whether the heavier parts need rebuilding.
  const signature = [
    iso,
    settings.lang,
    settings.location.lat,
    settings.location.lng,
    settings.method,
    settings.school,
    JSON.stringify(settings.adjustments),
    next.key,
    current,
    Number.isFinite(nowMin) ? Math.floor(nowMin) : 0,
  ].join('|');

  if (signature === lastTodaySignature) return;
  lastTodaySignature = signature;

  renderPrayerGrid(day, next, current, nowMin);
  renderTimeline(day, next, nowMin);
  renderExtras(iso);
}

function renderPrayerGrid(day, next, current, nowMin) {
  const grid = $('#prayerGrid');
  if (!grid) return;
  const notifOn = settings.notifications.enabled && settings.notifications.prayers;

  grid.innerHTML = PRAYER_KEYS.map((key) => {
    const minutes = day.minutes[key];
    const isNext = key === next.key && !next.isTomorrow;
    const isPast = Number.isFinite(minutes) && minutes <= nowMin && !isNext;
    const stateLabel = isNext ? L('Next', 'التالية') : key === current ? L('Now', 'الآن') : '';
    const reminder = key !== 'sunrise' && notifOn && notifOn[key] && settings.notifications.enabled;
    return `
      <article class="prayer-card${isNext ? ' is-next' : ''}${isPast ? ' is-past' : ''}" aria-label="${PRAYER_LABELS[key][settings.lang]} ${day.times[key]}">
        <span class="pc-top">
          <svg class="ico"><use href="#i-${key}"></use></svg>
          ${stateLabel ? `<span class="pc-state">${stateLabel}</span>` : ''}
        </span>
        <span class="pc-name">${PRAYER_LABELS[key][settings.lang]}</span>
        <span class="pc-time">${day.times[key]}</span>
        <span class="pc-foot">
          ${reminder ? '<svg class="ico pc-bell"><use href="#i-bell"></use></svg>' : ''}
          ${isNext ? `<span>${L('in', 'بعد')} ${shortDuration(next.minutes - nowMin)}</span>` : ''}
        </span>
      </article>`;
  }).join('');
}

function renderTimeline(day, next, nowMin) {
  const pointsEl = $('#timelinePoints');
  const progressEl = $('#timelineProgress');
  const nowEl = $('#timelineNow');
  if (!pointsEl) return;

  const keys = PRAYER_KEYS.filter((k) => Number.isFinite(day.minutes[k]));
  if (keys.length < 2) {
    pointsEl.innerHTML = '';
    if (nowEl) nowEl.classList.remove('visible');
    return;
  }
  const start = day.minutes[keys[0]];
  const end = day.minutes[keys[keys.length - 1]];
  const span = Math.max(1, end - start);
  // Keep the first/last markers inside the card so their labels never clip.
  const position = (minutes) =>
    8 + Math.min(1, Math.max(0, (minutes - start) / span)) * 84;

  pointsEl.innerHTML = keys
    .map((key) => {
      const isNext = key === next.key && !next.isTomorrow;
      const isPast = day.minutes[key] <= nowMin && !isNext;
      return `
        <div class="tl-point${isNext ? ' is-next' : ''}${isPast ? ' is-past' : ''}" style="left:${position(day.minutes[key]).toFixed(2)}%">
          <span class="tl-dot"></span>
          <span class="tl-label">${PRAYER_LABELS[key][settings.lang]}</span>
          <span class="tl-time">${day.times[key]}</span>
        </div>`;
    })
    .join('');

  if (progressEl) progressEl.style.width = `${position(nowMin).toFixed(2)}%`;
  if (nowEl) {
    const inside = nowMin >= start && nowMin <= end;
    nowEl.classList.toggle('visible', inside);
    if (inside) nowEl.style.left = `${position(nowMin).toFixed(2)}%`;
  }
}

function renderExtras(iso) {
  const night = nightTimes(iso, settings.location.lat, settings.location.lng, settings.location.tz, prayerOptions());
  const midnight = $('#midnightTime');
  const lastThird = $('#lastThirdTime');
  if (midnight) midnight.textContent = formatMinutes(Math.round(night.midnight * 60));
  if (lastThird) lastThird.textContent = formatMinutes(Math.round(night.lastThird * 60));
}

/* ------------------------------------------------------------------ */
/* Rendering — Schedule                                                */
/* ------------------------------------------------------------------ */

const schedState = { mode: 'week', anchor: new Date() };

function renderSchedule() {
  const body = $('#scheduleBody');
  if (!body) return;
  const { mode, anchor } = schedState;
  const todayIso = todayISO();
  const day = computeDay(formatDateISO(anchor));
  const next = nextPrayer();
  const nowMin = minutesNow();

  $$('[data-sched]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.sched === mode);
  });

  const labelEl = $('#schedLabel');
  const subEl = $('#schedSub');
  if (subEl) subEl.textContent = `${locName()} · ${METHODS[day.method]?.label?.[settings.lang] || day.method}`;

  if (mode === 'day') {
    if (labelEl) labelEl.textContent = dateLabel(anchor, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    body.innerHTML = `
      <div class="sched-day-list">
        ${PRAYER_KEYS.map((key) => {
          const isNext = key === next.key && formatDateISO(anchor) === todayIso;
          return `<div class="sched-day-row${isNext ? ' is-next' : ''}">
            <span class="sdr-left"><svg class="ico"><use href="#i-${key}"></use></svg><span class="sdr-name">${PRAYER_LABELS[key][settings.lang]}</span></span>
            <span class="sdr-time">${day.times[key]}</span>
          </div>`;
        }).join('')}
      </div>`;
    return;
  }

  if (mode === 'week') {
    const start = anchor;
    if (labelEl) {
      const end = addDays(start, 6);
      labelEl.textContent = `${dateLabel(start, { day: 'numeric', month: 'short' })} – ${dateLabel(end, { day: 'numeric', month: 'short', year: 'numeric' })}`;
    }
    const rows = [];
    for (let i = 0; i < 7; i += 1) {
      const date = addDays(start, i);
      const iso = formatDateISO(date);
      const r = computeDay(iso);
      rows.push({ date, iso, r });
    }
    body.innerHTML = scheduleTable(rows, todayIso, next, nowMin, false);
    return;
  }

  // Month
  const year = anchor.getFullYear();
  const month = anchor.getMonth() + 1;
  if (labelEl) {
    labelEl.textContent = dateLabel(new Date(year, month - 1, 1), { month: 'long', year: 'numeric' });
  }
  const cacheKey = `month:${settings.location.id}:${settings.method}:${settings.school}:${year}-${month}`;
  let rows = !navigator.onLine ? cache.get(cacheKey) : null;
  if (!rows) {
    rows = monthSchedule(year, month, settings.location.lat, settings.location.lng, settings.location.tz, prayerOptions()).map(
      (r) => {
        const [y, m, d] = r.date.split('-').map(Number);
        return { date: new Date(y, m - 1, d), iso: r.date, r };
      },
    );
    cache.set(cacheKey, rows.map((row) => ({ iso: row.iso, times: row.r.times, minutes: row.r.minutes })));
  } else {
    rows = rows.map((row) => {
      const [y, m, d] = row.iso.split('-').map(Number);
      return { date: new Date(y, m - 1, d), iso: row.iso, r: { times: row.times, minutes: row.minutes } };
    });
  }
  body.innerHTML = scheduleTable(rows, todayIso, next, nowMin, true);
}

function scheduleTable(rows, todayIso, next, nowMin, showWeekday) {
  const heads = PRAYER_KEYS.map((k) => `<th>${PRAYER_LABELS[k][settings.lang]}</th>`).join('');
  const body = rows
    .map(({ date, iso, r }) => {
      const isToday = iso === todayIso;
      const cells = PRAYER_KEYS.map((key) => {
        const isNext = isToday && key === next.key && !next.isTomorrow;
        return `<td class="${isNext ? 'is-next-prayer' : ''}">${r.times[key]}</td>`;
      }).join('');
      const dateCell = `${showWeekday ? weekdayShort(date) + ' ' : ''}${date.getDate()}`;
      return `<tr class="${isToday ? 'is-today' : ''}"><td>${dateCell}</td>${cells}</tr>`;
    })
    .join('');
  return `<table class="sched-table"><thead><tr><th>${L('Date', 'التاريخ')}</th>${heads}</tr></thead><tbody>${body}</tbody></table>`;
}

/* ------------------------------------------------------------------ */
/* Qibla compass                                                       */
/* ------------------------------------------------------------------ */

const compass = {
  enabled: false,
  heading: null,
  absolute: false,
  gotEvent: false,
  samples: [],
  lastPainted: 0,
  aligned: false,
  fallback: false,
  timer: null,
  onOrientation(e) {
    let heading = null;
    if (typeof e.webkitCompassHeading === 'number' && !Number.isNaN(e.webkitCompassHeading)) {
      heading = e.webkitCompassHeading;
      compass.absolute = true;
    } else if (typeof e.alpha === 'number' && !Number.isNaN(e.alpha)) {
      heading = (360 - e.alpha) % 360;
      if (e.absolute === true || e.type === 'deviceorientationabsolute') compass.absolute = true;
    }
    if (heading == null) return;

    compass.gotEvent = true;
    compass.samples.push(heading);
    if (compass.samples.length > 12) compass.samples.shift();

    if (compass.heading == null) {
      compass.heading = heading;
    } else {
      const delta = angleDelta(compass.heading, heading);
      // Smooth real readings; large turns react faster. Nothing is invented.
      const factor = Math.abs(delta) > 40 ? 0.55 : 0.22;
      compass.heading = (compass.heading + delta * factor + 360) % 360;
    }
    compass.requestPaint();
  },
  requestPaint() {
    const now = performance.now();
    if (now - compass.lastPainted < 40) {
      if (!compass.raf) {
        compass.raf = requestAnimationFrame(() => {
          compass.raf = null;
          compass.paint();
        });
      }
      return;
    }
    compass.lastPainted = now;
    compass.paint();
  },
  paint() {
    const dial = $('#dialGroup');
    const needle = $('#qiblaNeedle');
    const wrap = $('.compass-wrap');
    if (!dial || !needle) return;

    const bearing = qiblaBearing(settings.location.lat, settings.location.lng);
    const heading = compass.heading;
    const rotation = heading == null ? 0 : -heading;
    dial.style.transform = `rotate(${rotation}deg)`;
    needle.style.transform = `rotate(${bearing - (heading || 0)}deg)`;

    const diff = heading == null ? null : Math.abs(angleDelta(heading, bearing));
    const aligned = diff != null && diff < 4;
    if (wrap) wrap.classList.toggle('is-aligned', aligned);
    if (aligned && !compass.aligned) {
      vibrate([30, 40, 30]);
      const status = $('#sensorStatus');
      if (status) status.textContent = t(settings.lang, 'facingQibla');
    }
    if (!aligned && compass.aligned) {
      const status = $('#sensorStatus');
      if (status) status.textContent = t(settings.lang, 'compassActive');
    }
    compass.aligned = aligned;

    updateAccuracy(diff);
  },
  async enable({ fromGesture = true } = {}) {
    if (!('DeviceOrientationEvent' in window)) {
      compass.setUnavailable();
      return false;
    }
    const DOE = window.DeviceOrientationEvent;
    if (typeof DOE.requestPermission === 'function') {
      if (!fromGesture) {
        const btn = $('#btnEnableCompass');
        if (btn) btn.hidden = false;
        setSensorStatus(L('Tap “Enable compass” to allow motion sensors.', 'اضغط «تشغيل البوصلة» للسماح بالحساسات.'), 'warn');
        return false;
      }
      try {
        const result = await DOE.requestPermission();
        if (result !== 'granted') {
          setSensorStatus(
            L('Motion sensor permission was denied.', 'تم رفض إذن حساسات الحركة.'),
            'off',
          );
          compass.setUnavailable(true);
          return false;
        }
      } catch {
        setSensorStatus(L('Could not request sensor permission.', 'تعذر طلب إذن الحساسات.'), 'off');
        compass.setUnavailable(true);
        return false;
      }
    }

    if (!compass.enabled) {
      window.addEventListener('deviceorientationabsolute', compass.onOrientation, true);
      window.addEventListener('deviceorientation', compass.onOrientation, true);
      compass.enabled = true;
    }
    const btn = $('#btnEnableCompass');
    if (btn) btn.hidden = true;
    setSensorStatus(L('Waiting for the compass…', 'في انتظار البوصلة…'), 'warn');

    clearTimeout(compass.timer);
    compass.timer = setTimeout(() => {
      if (!compass.gotEvent) compass.setUnavailable();
      else if (compass.heading != null) {
        setSensorStatus(
          compass.absolute ? t(settings.lang, 'compassActive') : t(settings.lang, 'compassActive'),
          'ok',
        );
      }
    }, 2600);
    return true;
  },
  setUnavailable(forced = false) {
    compass.fallback = true;
    const note = $('#compassFallbackNote');
    if (note) note.hidden = false;
    setSensorStatus(
      forced
        ? L('Sensor permission denied — showing a north-up compass.', 'تم رفض إذن الحساسات — تُعرض بوصلة ثابتة على الشمال.')
        : L('No compass sensor detected', 'لم يتم العثور على حساس بوصلة'),
      'off',
    );
    const hint = $('#sensorHint');
    if (hint) {
      hint.hidden = false;
      hint.textContent = t(settings.lang, 'fallbackNoteNoSensor');
    }
    const fb = $('#fallbackText');
    if (fb) fb.textContent = t(settings.lang, 'fallbackNote');
    compass.paint();
  },
  stop() {
    window.removeEventListener('deviceorientationabsolute', compass.onOrientation, true);
    window.removeEventListener('deviceorientation', compass.onOrientation, true);
    compass.enabled = false;
    clearTimeout(compass.timer);
  },
};

function setSensorStatus(text, tone = '') {
  const dot = $('#sensorDot');
  const status = $('#sensorStatus');
  if (dot) dot.className = `dot${tone ? ' ' + tone : ''}`;
  if (status) status.textContent = text;
}

function updateAccuracy(diff) {
  const pill = $('#accuracyPill');
  const hint = $('#sensorHint');
  if (!pill) return;
  if (compass.heading == null) {
    pill.hidden = true;
    return;
  }
  // Stability of real readings (standard deviation over the last samples).
  const samples = compass.samples;
  let spread = 0;
  if (samples.length > 2) {
    const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
    const variance = samples.reduce((acc, v) => acc + angleDelta(mean, v) ** 2, 0) / samples.length;
    spread = Math.sqrt(variance);
  }
  const key = spread < 3 ? 'accuracyGood' : spread < 10 ? 'accuracyFair' : 'accuracyPoor';
  pill.hidden = false;
  pill.textContent = t(settings.lang, key);

  if (hint) {
    if (!compass.absolute) {
      hint.hidden = false;
      hint.textContent = t(settings.lang, 'relativeHeading');
    } else {
      hint.hidden = true;
    }
  }
}

function buildCompassDial() {
  const ticks = $('#dialTicks');
  const labels = $('#dialLabels');
  if (!ticks || !labels) return;

  let tickMarkup = '';
  for (let deg = 0; deg < 360; deg += 5) {
    const cardinal = deg % 90 === 0;
    const major = deg % 30 === 0;
    const length = cardinal ? 22 : major ? 16 : 8;
    const className = cardinal ? 'tick cardinal' : major ? 'tick major' : 'tick';
    tickMarkup += `<line class="${className}" x1="200" y1="${28}" x2="200" y2="${28 + length}" transform="rotate(${deg} 200 200)" />`;
  }
  ticks.innerHTML = tickMarkup;

  const cardinalLabels = isArabic()
    ? ['ش', 'ق', 'ج', 'غ']
    : ['N', 'E', 'S', 'W'];
  const radius = 132;
  let labelMarkup = '';
  for (let i = 0; i < 4; i += 1) {
    const angle = (i * 90 - 90) * (Math.PI / 180);
    const x = 200 + radius * Math.cos(angle);
    const y = 200 + radius * Math.sin(angle);
    labelMarkup += `<text class="dial-label cardinal${isArabic() ? ' ar' : ''}" x="${x.toFixed(1)}" y="${y.toFixed(1)}">${cardinalLabels[i]}</text>`;
  }
  for (let deg = 30; deg < 360; deg += 60) {
    if (deg % 90 === 0) continue;
    const angle = (deg - 90) * (Math.PI / 180);
    const x = 200 + (radius + 2) * Math.cos(angle);
    const y = 200 + (radius + 2) * Math.sin(angle);
    labelMarkup += `<text class="dial-label" x="${x.toFixed(1)}" y="${y.toFixed(1)}">${deg}°</text>`;
  }
  labels.innerHTML = labelMarkup;
}

function renderQibla() {
  const bearing = qiblaBearing(settings.location.lat, settings.location.lng);
  const distance = distanceToKaaba(settings.location.lat, settings.location.lng);
  const bearingEl = $('#qiblaBearing');
  const distanceEl = $('#qiblaDistance');
  const fallbackAngle = $('#fallbackAngle');
  if (bearingEl) bearingEl.textContent = `${bearing.toFixed(1)}°`;
  if (distanceEl) {
    distanceEl.textContent = `${new Intl.NumberFormat(locale(), { maximumFractionDigits: 0 }).format(distance)} km`;
  }
  if (fallbackAngle) fallbackAngle.textContent = `${bearing.toFixed(1)}°`;

  const fallbackText = $('#fallbackText');
  if (fallbackText && !compass.gotEvent) {
    fallbackText.textContent = t(settings.lang, 'fallbackNote');
  }
  buildCompassDial();
  compass.paint();
  if (!compass.gotEvent) {
    const hint = $('#sensorHint');
    if (hint && compass.fallback) {
      hint.hidden = false;
      hint.textContent = t(settings.lang, 'fallbackNoteNoSensor');
    }
  }
}

/* ------------------------------------------------------------------ */
/* Rendering — Settings                                                */
/* ------------------------------------------------------------------ */

function renderSettings() {
  const { location } = settings;

  // Location card
  const locNameEl = $('#locName');
  const locCoordsEl = $('#locCoords');
  const locTzEl = $('#locTz');
  if (locNameEl) locNameEl.textContent = locName();
  if (locCoordsEl) {
    locCoordsEl.textContent = `${t(settings.lang, 'latitude')}: ${location.lat.toFixed(4)} · ${t(settings.lang, 'longitude')}: ${location.lng.toFixed(4)}`;
  }
  if (locTzEl) {
    const offset = tzOffsetMinutes(new Date(), location.tz);
    const sign = offset < 0 ? '−' : '+';
    const hours = Math.abs(Math.floor(offset / 60));
    const mins = Math.abs(offset % 60);
    locTzEl.textContent = `${t(settings.lang, 'timezone')}: ${location.tz} (UTC${sign}${hours}${mins ? ':' + pad2(mins) : ''})`;
  }

  // Method select
  const select = $('#methodSelect');
  if (select) {
    const options = Object.values(METHODS)
      .map((m) => `<option value="${m.id}">${m.label[settings.lang] || m.label.en}</option>`)
      .join('');
    if (select.dataset.built !== settings.lang) {
      select.innerHTML = options;
      select.dataset.built = settings.lang;
    }
    select.value = settings.method;
  }

  const customAngles = $('#customAngles');
  if (customAngles) customAngles.hidden = settings.method !== 'CUSTOM';
  const cf = $('#customFajr');
  const ci = $('#customIsha');
  if (cf) cf.value = settings.customFajr;
  if (ci) ci.value = settings.customIsha;

  $$('[data-school]').forEach((btn) => btn.classList.toggle('is-active', btn.dataset.school === settings.school));

  // Adjustments
  const adjList = $('#adjList');
  if (adjList) {
    adjList.innerHTML = NOTIFIABLE.map(
      (key) => `
        <div class="adj-row">
          <span>${PRAYER_LABELS[key][settings.lang]}</span>
          <div class="stepper">
            <button type="button" data-adj-step="-1" data-adj-key="${key}" aria-label="−">−</button>
            <input type="number" id="adj-${key}" data-adj-key="${key}" min="-60" max="60" step="1" value="${settings.adjustments[key] || 0}" />
            <button type="button" data-adj-step="1" data-adj-key="${key}" aria-label="+">+</button>
          </div>
        </div>`,
    ).join('');
    $$('[data-adj-step]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.adjKey;
        const input = $(`#adj-${key}`);
        const next = Math.max(-60, Math.min(60, Number(input.value || 0) + Number(btn.dataset.adjStep)));
        input.value = next;
        settings.adjustments[key] = next;
        saveSettings();
        lastTodaySignature = '';
        renderAll();
      });
    });
    $$('[data-adj-key]').forEach((input) => {
      if (input.tagName !== 'INPUT') return;
      input.addEventListener('change', () => {
        const key = input.dataset.adjKey;
        const value = Math.max(-60, Math.min(60, Math.round(Number(input.value) || 0)));
        input.value = value;
        settings.adjustments[key] = value;
        saveSettings();
        lastTodaySignature = '';
        renderAll();
      });
    });
  }

  // Notifications
  const notif = settings.notifications;
  const notifEnabled = $('#notifEnabled');
  if (notifEnabled) notifEnabled.checked = notif.enabled;
  const silentSwitch = $('#silentMode');
  if (silentSwitch) silentSwitch.checked = notif.respectSilent;
  const volumeRange = $('#volumeRange');
  if (volumeRange) volumeRange.value = String(Math.round(notif.volume * 100));

  const notifStatus = $('#notifStatus');
  if (notifStatus) {
    const support = notificationSupport();
    if (!support) notifStatus.textContent = t(settings.lang, 'notifUnsupported');
    else if (permissionState() === 'granted') notifStatus.textContent = L('Permission granted', 'تم منح الإذن');
    else if (permissionState() === 'denied') notifStatus.textContent = t(settings.lang, 'notificationBlocked');
    else notifStatus.textContent = t(settings.lang, 'permissionNeeded');
  }

  const prayerList = $('#prayerNotifList');
  if (prayerList) {
    prayerList.innerHTML = NOTIFIABLE.map(
      (key) => `
        <div class="notif-prayer">
          <span>${PRAYER_LABELS[key][settings.lang]}</span>
          <label class="switch">
            <input type="checkbox" data-notif-prayer="${key}" ${notif.prayers[key] ? 'checked' : ''} />
            <span class="track"></span>
          </label>
        </div>`,
    ).join('');
    $$('[data-notif-prayer]').forEach((input) => {
      input.addEventListener('change', () => {
        settings.notifications.prayers[input.dataset.notifPrayer] = input.checked;
        saveSettings();
        renderPrayerGrid(computeDay(todayISO()), nextPrayer(), currentPrayerKey(computeDay(todayISO()), minutesNow()), minutesNow());
      });
    });
  }

  const reminderChips = $('#reminderChips');
  if (reminderChips) {
    reminderChips.innerHTML = [5, 10, 15]
      .map(
        (minutes) => `
        <label class="chip-check">
          <input type="checkbox" data-reminder="${minutes}" ${notif.reminders.includes(minutes) ? 'checked' : ''} />
          <span>${minutes} ${t(settings.lang, 'minutesShort')} ${t(settings.lang, 'before')}</span>
        </label>`,
      )
      .join('');
    $$('[data-reminder]').forEach((input) => {
      input.addEventListener('change', () => {
        const value = Number(input.dataset.reminder);
        const set = new Set(settings.notifications.reminders);
        if (input.checked) set.add(value);
        else set.delete(value);
        settings.notifications.reminders = Array.from(set).sort((a, b) => a - b);
        saveSettings();
      });
    });
  }

  const soundSelect = $('#soundSelect');
  if (soundSelect && soundSelect.dataset.built !== settings.lang + ADHAN_TONES.length) {
    soundSelect.innerHTML = ADHAN_TONES.map(
      (tone) => `<option value="${tone.id}">${tone.label[settings.lang] || tone.label.en}</option>`,
    ).join('');
    soundSelect.dataset.built = settings.lang + ADHAN_TONES.length;
  }
  if (soundSelect) soundSelect.value = notif.sound;

  const adhanStatus = $('#adhanFileStatus');
  const removeBtn = $('#btnRemoveAdhan');
  if (adhanStatus) adhanStatus.hidden = !customAdhanBlob;
  if (removeBtn) removeBtn.hidden = !customAdhanBlob;

  // Background alerts
  $('#pushEnabled')?.addEventListener('change', async (event) => {
    if (isNativeApp()) {
      if (event.target.checked) {
        const result = await enableNativeAlerts(pushPayload());
        if (!result.ok) {
          settings.pushEnabled = false;
          persistSettings();
          event.target.checked = false;
          renderPushCard();
          toast(t(settings.lang, result.reason === 'permission' ? 'pushNeedsPermission' : 'pushSyncFailed'));
          return;
        }
        settings.pushEnabled = true;
        persistSettings();
        renderPushCard();
        toast(t(settings.lang, 'pushActive'));
      } else {
        await disableNativeAlerts();
        settings.pushEnabled = false;
        persistSettings();
        renderPushCard();
        toast(t(settings.lang, 'nativeOff'));
      }
      return;
    }
    if (event.target.checked) {
      toast(t(settings.lang, 'pushSyncing'));
      const result = await enablePush(pushPayload());
      if (!result.ok) {
        settings.pushEnabled = false;
        persistSettings();
        event.target.checked = false;
        renderPushCard();
        toast(pushReasonMessage(result.reason));
        return;
      }
      settings.pushEnabled = true;
      persistSettings();
      renderPushCard();
      toast(t(settings.lang, 'pushActive'));
    } else {
      await disablePush();
      settings.pushEnabled = false;
      persistSettings();
      renderPushCard();
      toast(t(settings.lang, 'pushOff'));
    }
  });

  $('#btnExactAlarm')?.addEventListener('click', async () => {
    const opened = await openExactAlarmSettings();
    if (!opened) toast(t(settings.lang, 'nativeExactAlarmManual'));
    setTimeout(() => renderPushCard(), 1200);
  });

  $('#btnPushTest')?.addEventListener('click', async () => {
    if (isNativeApp()) {
      const result = await sendNativeTest(pushPayload());
      toast(t(settings.lang, result.ok ? 'nativeTestSent' : 'nativeTestFailed'));
      return;
    }
    const subscription = await currentSubscription();
    if (!subscription) {
      toast(t(settings.lang, 'pushOff'));
      return;
    }
    const result = await sendTestPush();
    toast(result.ok ? t(settings.lang, 'pushTestSent') : t(settings.lang, 'pushTestFailed'));
  });

  // Appearance
  $$('[data-theme-choice]').forEach((btn) => {
    const choice = btn.dataset.themeChoice;
    btn.classList.toggle('is-active', choice === settings.theme || (choice === 'auto' && settings.theme === 'auto'));
  });
  $$('[data-lang-choice]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.langChoice === settings.lang);
  });
  document.body.dataset.theme = effectiveTheme();

  // Install
  const installBtn = $('#btnInstall');
  if (installBtn) {
    if (isStandalone()) {
      installBtn.textContent = t(settings.lang, 'installed');
      installBtn.disabled = true;
    } else {
      installBtn.textContent = t(settings.lang, 'installApp');
      installBtn.disabled = false;
    }
  }
  const installStatus = $('#installStatus');
  if (installStatus) {
    installStatus.textContent = L(
      'Available offline · background alerts when enabled',
      'متاح دون إنترنت · تنبيهات في الخلفية عند تفعيلها',
    );
  }

  renderPushCard();
}

function effectiveTheme() {
  if (settings.theme === 'auto') {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  return settings.theme === 'light' ? 'light' : 'dark';
}

function isStandalone() {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    window.navigator.standalone === true
  );
}

/* ------------------------------------------------------------------ */
/* Global render                                                       */
/* ------------------------------------------------------------------ */

function renderAll() {
  document.body.dataset.lang = settings.lang;
  document.body.dataset.theme = effectiveTheme();
  applyTranslations(settings.lang);
  const langToggle = $('#langToggleLabel');
  if (langToggle) langToggle.textContent = isArabic() ? 'EN' : 'ع';
  const chip = $('#locationChipLabel');
  if (chip) chip.textContent = locName();

  lastTodaySignature = '';
  renderToday();
  renderSchedule();
  renderQibla();
  renderSettings();
  updateStatusIndicators();
}

function updateStatusIndicators() {
  const online = navigator.onLine;
  const statusText = $('#statusText');
  const dot = $('#statusDot');
  if (statusText) statusText.textContent = online ? t(settings.lang, 'online') : t(settings.lang, 'offline');
  if (dot) dot.className = `dot ${online ? 'ok' : 'warn'}`;
}

/* ------------------------------------------------------------------ */
/* Notifications engine                                                */
/* ------------------------------------------------------------------ */

const fired = {
  load() {
    try {
      return JSON.parse(localStorage.getItem(FIRED_KEY) || '{}');
    } catch {
      return {};
    }
  },
  save(map) {
    try {
      localStorage.setItem(FIRED_KEY, JSON.stringify(map));
    } catch {}
  },
  has(id) {
    const map = fired.load();
    return Boolean(map[id]);
  },
  mark(id) {
    const map = fired.load();
    map[id] = Date.now();
    const cutoff = Date.now() - 1000 * 60 * 60 * 48;
    for (const key of Object.keys(map)) if (map[key] < cutoff) delete map[key];
    fired.save(map);
  },
};

async function firePrayer(key, minutes) {
  const iso = todayISO();
  const timeString = formatMinutes(minutes);
  const notif = settings.notifications;
  const silent = notif.respectSilent && notificationIsSilentContext();
  const title = `${PRAYER_LABELS[key][settings.lang]} · ${timeString}`;
  const body = L(
    `${locName()} — it is time for ${PRAYER_LABELS[key].en}`,
    `${locName()} — حان وقت صلاة ${PRAYER_LABELS[key].ar}`,
  );
  await showNotification({ title, body, tag: `noor-prayer-${key}-${iso}`, silent });
  if (!silent) {
    unlockAudio();
    if (customAdhanBlob) await playAdhanFile(customAdhanBlob, { volume: notif.volume });
    else await playTone(notif.sound, { volume: notif.volume });
  } else {
    vibrate([200, 100, 200]);
  }
}

async function fireReminder(key, minutes, lead) {
  const notif = settings.notifications;
  const timeString = formatMinutes(minutes);
  const silent = notif.respectSilent && notificationIsSilentContext();
  const title = L(
    `${PRAYER_LABELS[key].en} in ${lead} minutes`,
    `${PRAYER_LABELS[key].ar} بعد ${lead} دقيقة`,
  );
  await showNotification({
    title,
    body: L(`${locName()} — ${timeString}`, `${locName()} — ${timeString}`),
    tag: `noor-rem-${key}-${lead}-${formatDateISO(new Date())}`,
    silent,
  });
  if (!silent) vibrate([120, 60, 120]);
}

/**
 * There is no web API for "silent mode". When the user asks us to respect it we
 * post silent notifications and let the OS honour its own ringer/DND state,
 * and we never force audio.
 */
function notificationIsSilentContext() {
  return settings.notifications.respectSilent === true;
}

function checkNotifications() {
  if (!settings.notifications.enabled) return;
  if (permissionState() !== 'granted') return;

  const now = new Date();
  const nowMin = minutesNow(now);
  const day = computeDay(formatDateISO(now));
  const notif = settings.notifications;
  const grace = document.visibilityState === 'visible' ? 1.2 : 3; // minutes

  for (const key of NOTIFIABLE) {
    if (!notif.prayers[key]) continue;
    const minutes = day.minutes[key];
    if (!Number.isFinite(minutes)) continue;

    const adhanId = `adhan:${key}:${formatDateISO(now)}`;
    if (!fired.has(adhanId) && nowMin >= minutes && nowMin - minutes < grace) {
      fired.mark(adhanId);
      firePrayer(key, minutes);
    }

    for (const lead of notif.reminders) {
      const target = minutes - lead;
      const reminderId = `rem:${key}:${lead}:${formatDateISO(now)}`;
      if (!fired.has(reminderId) && nowMin >= target && nowMin - target < grace) {
        fired.mark(reminderId);
        fireReminder(key, minutes, lead);
      }
    }
  }
}

/* ------------------------------------------------------------------ */
/* Adhan file storage (IndexedDB)                                      */
/* ------------------------------------------------------------------ */

function openDb() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) return reject(new Error('no indexedDB'));
    const request = indexedDB.open('noor-prayer', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('files');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function idbPut(key, value) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('files', 'readwrite');
    tx.objectStore('files').put(value, key);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

async function idbGet(key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('files', 'readonly');
    const req = tx.objectStore('files').get(key);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

async function idbDelete(key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('files', 'readwrite');
    tx.objectStore('files').delete(key);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

async function loadCustomAdhan() {
  try {
    const stored = await idbGet('adhan');
    if (stored && stored.blob) {
      customAdhanBlob = stored.blob;
      const status = $('#adhanFileStatus');
      const removeBtn = $('#btnRemoveAdhan');
      if (status) status.hidden = false;
      if (removeBtn) removeBtn.hidden = false;
    }
  } catch {
    /* IndexedDB unavailable: tones still work */
  }
}

/* ------------------------------------------------------------------ */
/* Background alerts (Web Push)                                        */
/* ------------------------------------------------------------------ */

let pushServerReady = null; // null until checked
let pushSyncTimer = null;

function pushPayload() {
  return {
    schedule: {
      lat: settings.location.lat,
      lng: settings.location.lng,
      tz: settings.location.tz,
      method: settings.method,
      school: settings.school,
      adjustments: settings.adjustments,
      customFajr: settings.customFajr,
      customIsha: settings.customIsha,
      label: locName(),
    },
    prefs: {
      prayers: settings.notifications.prayers,
      reminders: settings.notifications.reminders,
      silent: settings.notifications.respectSilent,
    },
    lang: settings.lang,
  };
}

/** Keep the server copy of the schedule in step with the app. */
function syncPushSettingsSoon() {
  if (!settings.pushEnabled) return;
  clearTimeout(pushSyncTimer);
  pushSyncTimer = setTimeout(async () => {
    const result = await syncPush(pushPayload()).catch(() => ({ ok: false, reason: 'server' }));
    if (!result.ok && result.reason === 'no-subscription') {
      settings.pushEnabled = false;
      persistSettings();
      renderPushCard();
    }
  }, 1600);
}

function pushReasonMessage(reason) {
  switch (reason) {
    case 'unsupported':
      return t(settings.lang, 'pushUnsupported');
    case 'needs-install':
      return t(settings.lang, 'pushNeedsInstall');
    case 'permission':
      return t(settings.lang, 'pushNeedsPermission');
    case 'server':
      return t(settings.lang, 'pushServerOffline');
    default:
      return t(settings.lang, 'pushSyncFailed');
  }
}

let nativeSyncTimer = null;

/** Push setting changes into the OS schedule without prompting again. */
function syncNativeScheduleSoon() {
  if (!isNativeApp() || !settings.pushEnabled) return;
  clearTimeout(nativeSyncTimer);
  nativeSyncTimer = setTimeout(() => {
    refreshNativeAlerts(pushPayload())
      .catch(() => {})
      .finally(() => renderPushCard());
  }, 900);
}

async function renderNativeCard() {
  const toggle = $('#pushEnabled');
  const status = $('#pushStatus');
  const test = $('#btnPushTest');
  const badge = $('#pushBadge');
  const hint = $('#pushHint');
  const exactBtn = $('#btnExactAlarm');
  if (!toggle || !status) return;

  toggle.checked = Boolean(settings.pushEnabled);
  toggle.disabled = false;
  if (hint) hint.textContent = t(settings.lang, 'nativeHint');
  const limits = $('#notificationLimits');
  if (limits) limits.textContent = t(settings.lang, 'nativeLimitsText');

  const { permission, exactAlarm } = await nativeAlertStatus();
  const scheduled = lastNativeSchedule().count;

  let text = t(settings.lang, 'nativeOff');
  if (settings.pushEnabled && permission === 'denied') text = t(settings.lang, 'pushNeedsPermission');
  else if (settings.pushEnabled) text = `${t(settings.lang, 'nativeActive')} ${scheduled}`;
  status.textContent = text;

  if (test) test.disabled = !settings.pushEnabled;
  if (badge) {
    badge.hidden = !settings.pushEnabled;
    badge.textContent = t(settings.lang, 'pushActive');
  }
  if (exactBtn) {
    const needsExact = settings.pushEnabled && exactAlarm === 'denied';
    exactBtn.hidden = !needsExact;
    if (needsExact) status.textContent = `${text} · ${t(settings.lang, 'nativeExactAlarm')}`;
  }
}

function renderPushCard() {
  if (isNativeApp()) {
    renderNativeCard().catch(() => {});
    return;
  }
  const toggle = $('#pushEnabled');
  const status = $('#pushStatus');
  const test = $('#btnPushTest');
  const badge = $('#pushBadge');
  if (!toggle || !status) return;

  toggle.checked = Boolean(settings.pushEnabled);
  const unavailable = !pushSupported() || pushServerReady === false;
  toggle.disabled = unavailable && !settings.pushEnabled;

  let text = t(settings.lang, 'pushOff');
  if (!pushSupported()) text = t(settings.lang, 'pushUnsupported');
  else if (pushServerReady === false) text = t(settings.lang, 'pushServerOffline');
  else if (settings.pushEnabled) text = t(settings.lang, 'pushActive');
  status.textContent = text;

  if (test) test.disabled = !settings.pushEnabled;
  if (badge) {
    badge.hidden = !settings.pushEnabled;
    badge.textContent = t(settings.lang, 'pushActive');
  }
}

async function initNativeUi() {
  window.__noorNative = nativeDebugInfo();
  renderPushCard();
  if (settings.pushEnabled) {
    await refreshNativeAlerts(pushPayload()).catch(() => {});
    renderPushCard();
  }
  // Android can revoke permissions or kill alarms while the app is backgrounded.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    renderPushCard();
    if (settings.pushEnabled) refreshNativeAlerts(pushPayload()).catch(() => {});
  });
}

async function initPushUi() {
  if (isNativeApp()) return initNativeUi();
  pushServerReady = await serverAvailable();
  renderPushCard();
  if (settings.pushEnabled && pushServerReady) {
    // Re-register after a server restart or a new deployment.
    syncPush(pushPayload()).catch(() => {});
  }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', async (event) => {
      const type = event.data?.type;
      if (type === 'noor-open') setView('today');
      if (type === 'noor-push-received') {
        lastTodaySignature = '';
        renderToday();
      }
      if (type === 'noor-push-resubscribe' && settings.pushEnabled) {
        const result = await enablePush(pushPayload());
        if (!result.ok) toast(pushReasonMessage(result.reason));
      }
    });
  }
}

/* ------------------------------------------------------------------ */
/* Self test                                                           */
/* ------------------------------------------------------------------ */

async function runSelfTest() {
  const results = [];
  const add = (label, ok, detail = '') => results.push({ label, ok, detail });
  const near = (a, b, tolerance) => Number.isFinite(a) && Math.abs(a - b) <= tolerance;

  try {
    // 1. Tunis vs the published Tunisia-method timetable (14 Nov 2026).
    const tunis = prayerTimes('2026-11-14', 36.8065, 10.1815, 'Africa/Tunis', { method: 'TUNISIA' });
    const refTunis = { fajr: '05:27', dhuhr: '12:04', asr: '14:51', maghrib: '17:11', isha: '18:40' };
    const mismatches = Object.keys(refTunis).filter((k) => {
      const [h, m] = refTunis[k].split(':').map(Number);
      return !near(tunis.minutes[k], h * 60 + m, 2);
    });
    add('Tunis 2026-11-14 vs reference', mismatches.length === 0, mismatches.length ? `differs: ${mismatches.join(', ')}` : Object.entries(tunis.times).slice(0, 6).map(([k, v]) => `${k} ${v}`).join(' · '));

    // 2. Ordering of all five prayers today.
    const today = computeDay(todayISO());
    const order = NOTIFIABLE.map((k) => today.minutes[k]);
    const ordered = order.every((v, i) => i === 0 || (Number.isFinite(v) && v > order[i - 1]));
    add('Prayer order today', ordered, order.map((m) => formatMinutes(m)).join(' → '));

    // 3. Qibla bearing for Tunis (independent reference 112.67°).
    const bearing = qiblaBearing(36.8065, 10.1815);
    add('Qibla bearing Tunis ≈ 112.7°', near(bearing, 112.67, 0.2), `${bearing.toFixed(2)}°`);

    // 4. Distance to Makkah is plausible (Tunis ≈ 3 200 km).
    const distance = distanceToKaaba(36.8065, 10.1815);
    add('Distance Tunis → Kaaba', distance > 2800 && distance < 3600, `${Math.round(distance)} km`);

    // 5. Time zone offsets resolve correctly (DST aware).
    const jan = tzOffsetMinutes(new Date(Date.UTC(2026, 0, 15, 12)), 'Europe/London');
    const jul = tzOffsetMinutes(new Date(Date.UTC(2026, 6, 15, 12)), 'Europe/London');
    add('London DST offset', jan === 0 && jul === 60, `Jan ${jan} min · Jul ${jul} min`);
    const tunisOffset = tzOffsetMinutes(new Date(), 'Africa/Tunis');
    add('Tunisia time zone', tunisOffset === 60, `UTC+${tunisOffset / 60}`);

    // 6. Storage round-trip.
    localStorage.setItem('noor.selftest', 'ok');
    const stored = localStorage.getItem('noor.selftest') === 'ok';
    localStorage.removeItem('noor.selftest');
    add('Offline storage', stored, 'localStorage writable');

    // 7. Service worker / offline cache.
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
    add('Offline app shell', Boolean(reg && reg.active), reg ? 'service worker active' : 'not registered');

    // 8. Notifications.
    add('Notification permission', permissionState(), permissionState());

    // 9. Sensors.
    add(
      'Orientation sensor',
      'DeviceOrientationEvent' in window ? 'available' : 'unavailable',
      'DeviceOrientationEvent',
    );
  } catch (error) {
    add('Unexpected error', false, String(error));
  }

  const okCount = results.filter((r) => r.ok === true || r.ok === 'granted' || r.ok === 'available').length;
  const summary = $('#testSummary');
  if (summary) {
    summary.textContent = `${okCount}/${results.length} — ${okCount === results.length ? t(settings.lang, 'selfTestPass') : t(settings.lang, 'selfTestFail')}`;
  }
  const list = $('#testResults');
  if (list) {
    list.innerHTML = results
      .map((r) => {
        const pass = r.ok === true || r.ok === 'granted' || r.ok === 'available';
        return `<li><svg class="ico ${pass ? 'ok' : 'fail'}"><use href="#i-${pass ? 'check' : 'close'}"></use></svg><span><strong>${r.label}</strong>${r.detail ? `<br><small>${r.detail}</small>` : ''}</span></li>`;
      })
      .join('');
  }
  const dialog = $('#testDialog');
  if (dialog && typeof dialog.showModal === 'function') dialog.showModal();
}

/* ------------------------------------------------------------------ */
/* Navigation & events                                                 */
/* ------------------------------------------------------------------ */

function setView(name) {
  $$('.view').forEach((view) => {
    const active = view.id === `view-${name}`;
    view.hidden = !active;
    view.classList.toggle('is-active', active);
  });
  $$('[data-view]').forEach((btn) => btn.classList.toggle('is-active', btn.dataset.view === name));
  if (name === 'qibla') {
    if (!compass.enabled && !compass.fallback) compass.enable({ fromGesture: false });
    renderQibla();
  }
  if (name === 'schedule') renderSchedule();
  if (name === 'settings') renderSettings();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function bindEvents() {
  $$('[data-view]').forEach((btn) => btn.addEventListener('click', () => setView(btn.dataset.view)));

  $('#themeToggle')?.addEventListener('click', () => {
    const next = effectiveTheme() === 'dark' ? 'light' : 'dark';
    settings.theme = next;
    saveSettings();
    renderSettings();
    const icon = $('#themeIcon');
    if (icon) icon.setAttribute('href', next === 'dark' ? '#i-moon' : '#i-sun');
  });

  $('#langToggle')?.addEventListener('click', () => {
    settings.lang = isArabic() ? 'en' : 'ar';
    saveSettings();
    renderAll();
  });

  $('#locationChip')?.addEventListener('click', () => {
    setView('settings');
    openLocationDialog();
  });

  // Location
  $('#btnGps')?.addEventListener('click', () => detectLocation());
  $('#btnPickCity')?.addEventListener('click', openLocationDialog);
  $$('[data-close-dialog]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const dialog = document.getElementById(btn.dataset.closeDialog);
      dialog?.close();
    }),
  );

  $('#citySearch')?.addEventListener('input', (event) => {
    filterLocations(event.target.value.trim().toLowerCase());
  });

  // Calculation method
  $('#methodSelect')?.addEventListener('change', (event) => {
    settings.method = event.target.value;
    settings.methodAuto = false;
    saveSettings();
    lastTodaySignature = '';
    renderAll();
    toast(METHODS[settings.method]?.label?.[settings.lang] || settings.method);
  });

  $$('[data-school]').forEach((btn) =>
    btn.addEventListener('click', () => {
      settings.school = btn.dataset.school;
      saveSettings();
      lastTodaySignature = '';
      renderAll();
    }),
  );

  $('#customFajr')?.addEventListener('change', (event) => {
    settings.customFajr = Math.max(10, Math.min(25, Number(event.target.value) || 18));
    saveSettings();
    lastTodaySignature = '';
    renderAll();
  });
  $('#customIsha')?.addEventListener('change', (event) => {
    settings.customIsha = Math.max(10, Math.min(25, Number(event.target.value) || 17));
    saveSettings();
    lastTodaySignature = '';
    renderAll();
  });

  $('#btnResetAdj')?.addEventListener('click', () => {
    settings.adjustments = { fajr: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 };
    saveSettings();
    lastTodaySignature = '';
    renderAll();
    toast(t(settings.lang, 'saved'));
  });

  // Notifications
  $('#notifEnabled')?.addEventListener('change', async (event) => {
    if (event.target.checked) {
      const state = await requestPermission();
      if (state !== 'granted') {
        settings.notifications.enabled = false;
        event.target.checked = false;
        saveSettings();
        renderSettings();
        toast(
          state === 'unsupported'
            ? t(settings.lang, 'notifUnsupported')
            : t(settings.lang, 'notificationBlocked'),
        );
        return;
      }
      settings.notifications.enabled = true;
      saveSettings();
      toast(L('Notifications enabled', 'تم تشغيل الإشعارات'));
      checkNotifications();
    } else {
      settings.notifications.enabled = false;
      saveSettings();
      toast(L('Notifications disabled', 'تم إيقاف الإشعارات'));
    }
    renderSettings();
  });

  $('#silentMode')?.addEventListener('change', (event) => {
    settings.notifications.respectSilent = event.target.checked;
    saveSettings();
  });

  $('#volumeRange')?.addEventListener('input', (event) => {
    settings.notifications.volume = Number(event.target.value) / 100;
    saveSettings();
  });

  $('#soundSelect')?.addEventListener('change', async (event) => {
    settings.notifications.sound = event.target.value;
    saveSettings();
    await unlockAudio();
    if (!customAdhanBlob || event.target.value !== 'custom') playTone(event.target.value, { volume: settings.notifications.volume });
  });

  $('#btnTestNotif')?.addEventListener('click', async () => {
    const state = await requestPermission();
    if (state !== 'granted') {
      toast(state === 'unsupported' ? t(settings.lang, 'notifUnsupported') : t(settings.lang, 'notificationBlocked'));
      return;
    }
    await showNotification({
      title: t(settings.lang, 'brand'),
      body: L('Test notification — Adhan alerts are working.', 'إشعار تجريبي — تنبيهات الأذان تعمل.'),
      tag: 'noor-test',
      silent: false,
    });
    unlockAudio();
    if (customAdhanBlob) await playAdhanFile(customAdhanBlob, { volume: settings.notifications.volume });
    else await playTone(settings.notifications.sound, { volume: settings.notifications.volume });
    toast(t(settings.lang, 'testSent'));
  });

  $('#btnStopAudio')?.addEventListener('click', () => {
    stopAdhan();
    toast(L('Audio stopped', 'تم إيقاف الصوت'));
  });

  $('#btnPickAdhan')?.addEventListener('click', () => $('#adhanFile')?.click());
  $('#adhanFile')?.addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    customAdhanBlob = file;
    try {
      await idbPut('adhan', { blob: file, name: file.name, at: Date.now() });
    } catch {
      toast(L('Could not store the file on this device.', 'تعذر حفظ الملف على هذا الجهاز.'));
    }
    renderSettings();
    toast(t(settings.lang, 'adhanFileReady'));
    unlockAudio();
    playAdhanFile(file, { volume: settings.notifications.volume });
  });
  $('#btnRemoveAdhan')?.addEventListener('click', async () => {
    customAdhanBlob = null;
    try {
      await idbDelete('adhan');
    } catch {}
    renderSettings();
    toast(t(settings.lang, 'removeFile'));
  });

  // Appearance
  $$('[data-theme-choice]').forEach((btn) =>
    btn.addEventListener('click', () => {
      settings.theme = btn.dataset.themeChoice;
      saveSettings();
      renderAll();
      const icon = $('#themeIcon');
      if (icon) icon.setAttribute('href', effectiveTheme() === 'dark' ? '#i-moon' : '#i-sun');
    }),
  );
  $$('[data-lang-choice]').forEach((btn) =>
    btn.addEventListener('click', () => {
      settings.lang = btn.dataset.langChoice;
      saveSettings();
      renderAll();
    }),
  );

  // Schedule controls
  $$('[data-sched]').forEach((btn) =>
    btn.addEventListener('click', () => {
      schedState.mode = btn.dataset.sched;
      schedState.anchor = new Date();
      renderSchedule();
    }),
  );
  $('#schedPrev')?.addEventListener('click', () => {
    if (schedState.mode === 'month') {
      schedState.anchor = new Date(schedState.anchor.getFullYear(), schedState.anchor.getMonth() - 1, 1);
    } else {
      schedState.anchor = addDays(schedState.anchor, schedState.mode === 'week' ? -7 : -1);
    }
    renderSchedule();
  });
  $('#schedNext')?.addEventListener('click', () => {
    if (schedState.mode === 'month') {
      schedState.anchor = new Date(schedState.anchor.getFullYear(), schedState.anchor.getMonth() + 1, 1);
    } else {
      schedState.anchor = addDays(schedState.anchor, schedState.mode === 'week' ? 7 : 1);
    }
    renderSchedule();
  });

  // Compass
  $('#btnEnableCompass')?.addEventListener('click', async () => {
    await unlockAudio();
    compass.fallback = false;
    compass.gotEvent = false;
    compass.enable({ fromGesture: true });
  });

  // Self test + install
  $('#btnSelfTest')?.addEventListener('click', runSelfTest);
  $('#btnCloseTest')?.addEventListener('click', () => $('#testDialog')?.close());

  $('#btnInstall')?.addEventListener('click', async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      deferredPrompt = null;
      if (choice.outcome === 'accepted') toast(t(settings.lang, 'installed'));
    } else {
      toast(
        L(
          'Use your browser menu → “Install app” / “Add to Home screen”.',
          'استخدم قائمة المتصفح ← «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».',
        ),
      );
    }
  });

  // Global audio unlock (browsers require a gesture before audio plays).
  const unlock = () => {
    unlockAudio();
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock, { once: true });
  window.addEventListener('keydown', unlock, { once: true });

  // Network + lifecycle
  window.addEventListener('online', () => {
    updateStatusIndicators();
    renderAll();
  });
  window.addEventListener('offline', updateStatusIndicators);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      lastTodaySignature = '';
      renderAll();
      checkNotifications();
    }
  });

  window.matchMedia?.('(prefers-color-scheme: light)').addEventListener?.('change', () => {
    if (settings.theme === 'auto') renderAll();
  });

  // Keyboard shortcuts for the compass-free flow are intentionally absent:
  // the Qibla is only ever shown from real sensor or the static north-up dial.
}

let deferredPrompt = null;
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  deferredPrompt = event;
});

/* ------------------------------------------------------------------ */
/* Location dialog                                                     */
/* ------------------------------------------------------------------ */

function filterLocations(query) {
  $$('.location-btn').forEach((btn) => {
    const haystack = btn.dataset.search || '';
    btn.hidden = query.length > 0 && !haystack.includes(query);
  });
  const anythingVisible = $$('.location-btn').some((btn) => !btn.hidden);
  const empty = $('#searchEmpty');
  if (empty) {
    empty.hidden = anythingVisible;
    empty.textContent = anythingVisible ? '' : L('No city matches that search.', 'لا توجد مدينة مطابقة.');
  }
}

function renderLocationLists() {
  const govList = $('#governorateList');
  const worldList = $('#worldList');
  const makeBtn = (location, isGov) => {
    const label = locName(location);
    const search = `${location.name.en} ${location.name.ar} ${location.id}`.toLowerCase();
    const active = settings.location.id === location.id;
    return `<button type="button" class="location-btn${active ? ' is-active' : ''}" data-loc-id="${location.id}" data-loc-group="${isGov ? 'gov' : 'world'}" data-search="${search}">${label}</button>`;
  };
  if (govList) govList.innerHTML = GOVERNORATES.map((g) => makeBtn(g, true)).join('');
  if (worldList) worldList.innerHTML = WORLD_CITIES.map((c) => makeBtn(c, false)).join('');

  $$('.location-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.locId;
      const source = btn.dataset.locGroup === 'gov' ? GOVERNORATES : WORLD_CITIES;
      const location = source.find((l) => l.id === id) || findLocation(id);
      if (!location) return;
      applyLocation({ ...location, source: btn.dataset.locGroup });
      settings.methodAuto = true;
      settings.method = methodForCountry(location.country || settings.location.country);
      saveSettings();
      renderAll();
      $('#locationDialog')?.close();
    });
  });
}

function openLocationDialog() {
  renderLocationLists();
  const search = $('#citySearch');
  if (search) search.value = '';
  filterLocations('');
  const dialog = $('#locationDialog');
  if (dialog && typeof dialog.showModal === 'function') dialog.showModal();
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

function registerServiceWorker() {
  // The native shell serves the app from its own origin; a service worker there
  // would only add a stale cache layer over assets that ship with the APK.
  if (isNativeApp()) return;
  if (!('serviceWorker' in navigator)) return;
  // Register straight away: push subscriptions need an active worker, and a
  // late "load" event must never leave the app without one.
  navigator.serviceWorker
    .register('sw.js')
    .then((reg) => {
      if (reg.waiting) reg.waiting.postMessage({ type: 'skip-waiting' });
    })
    .catch(() => {
      /* offline shell unavailable: the app still computes locally */
    });
}

function startClock() {
  setInterval(() => {
    const next = nextPrayer();
    const countdown = $('#nextCountdown');
    if (countdown) countdown.textContent = formatDuration(next.minutes - minutesNow());
    renderToday();
  }, 1000);

  setInterval(checkNotifications, 15000);
}

async function init() {
  document.body.dataset.theme = effectiveTheme();
  document.body.dataset.lang = settings.lang;
  const icon = $('#themeIcon');
  if (icon) icon.setAttribute('href', effectiveTheme() === 'dark' ? '#i-moon' : '#i-sun');

  bindEvents();
  renderAll();
  buildCompassDial();
  await loadCustomAdhan();
  renderSettings();
  registerServiceWorker();
  initPushUi();
  startClock();

  // Automatic location on first run (or when previously granted).
  if (settings.location.source === 'default') {
    const firstRun = !localStorage.getItem(STORAGE_KEY);
    if (firstRun || permissionState() === 'granted') detectLocation({ silent: true });
  }

  // Re-check on the next minute boundary so the countdown never drifts.
  setTimeout(checkNotifications, 1500);
}

document.addEventListener('DOMContentLoaded', init);
