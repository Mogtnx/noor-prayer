/**
 * Noor Prayer — Qibla direction and distance to the Kaaba.
 *
 * Great-circle (initial bearing) maths on the WGS-84 Earth model.
 * Kaaba coordinates: 21.4224779°N, 39.8251832°E.
 */

export const KAABA = {
  lat: 21.4224779,
  lng: 39.8251832,
  name: { en: 'the Kaaba, Makkah', ar: 'الكعبة المشرفة، مكة المكرمة' },
};

const DEG = Math.PI / 180;
const EARTH_RADIUS_KM = 6371.0088;

const toRad = (d) => d * DEG;
const toDeg = (r) => r / DEG;

/**
 * Initial bearing from (lat,lng) to the Kaaba, degrees clockwise from
 * true north in [0, 360).
 */
export function qiblaBearing(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return NaN;
  const φ1 = toRad(lat);
  const φ2 = toRad(KAABA.lat);
  const Δλ = toRad(KAABA.lng - lng);
  const y = Math.sin(Δλ);
  const x = Math.cos(φ1) * Math.tan(φ2) - Math.sin(φ1) * Math.cos(Δλ);
  const θ = Math.atan2(y, x);
  return (toDeg(θ) + 360) % 360;
}

/** Great-circle distance to the Kaaba in kilometres. */
export function distanceToKaaba(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return NaN;
  const φ1 = toRad(lat);
  const φ2 = toRad(KAABA.lat);
  const Δφ = φ2 - φ1;
  const Δλ = toRad(KAABA.lng - lng);
  const a =
    Math.sin(Δφ / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Great-circle distance between any two points, km. */
export function distanceBetween(lat1, lng1, lat2, lng2) {
  const φ1 = toRad(lat1);
  const φ2 = toRad(lat2);
  const Δφ = φ2 - φ1;
  const Δλ = toRad(lng2 - lng1);
  const a =
    Math.sin(Δφ / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Smallest signed angle from a to b, in (-180, 180]. */
export function angleDelta(a, b) {
  return ((((b - a) % 360) + 540) % 360) - 180;
}

/** Compass point name (16-wind rose) for a heading. */
export function compassPoint(bearing, locale = 'en') {
  const en = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  const ar = ['ش', 'ششق', 'شق', 'قشق', 'ق', 'قج', 'جق', 'جنج', 'ج', 'جغ', 'غج', 'غغش', 'غ', 'غش', 'شغ', 'ششغ'];
  const list = locale === 'ar' ? ar : en;
  const index = Math.round((((bearing % 360) + 360) % 360) / 22.5) % 16;
  return list[index];
}
