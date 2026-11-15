/**
 * Noor Prayer — locations.
 *
 * All 24 Tunisian governorates (with their capital coordinates) plus a set of
 * major world cities. Every entry uses its real IANA time zone, so DST is
 * resolved by the platform instead of offset constants.
 */

export const TUNISIA_TIMEZONE = 'Africa/Tunis';

/** 24 governorates of Tunisia. */
export const GOVERNORATES = [
  { id: 'tunis', name: { en: 'Tunis', ar: 'تونس' }, lat: 36.8065, lng: 10.1815, tz: TUNISIA_TIMEZONE },
  { id: 'ariana', name: { en: 'Ariana', ar: 'أريانة' }, lat: 36.8663, lng: 10.1934, tz: TUNISIA_TIMEZONE },
  { id: 'benarous', name: { en: 'Ben Arous', ar: 'بن عروس' }, lat: 36.7531, lng: 10.2189, tz: TUNISIA_TIMEZONE },
  { id: 'manouba', name: { en: 'Manouba', ar: 'منوبة' }, lat: 36.8081, lng: 10.0972, tz: TUNISIA_TIMEZONE },
  { id: 'nabeul', name: { en: 'Nabeul', ar: 'نابل' }, lat: 36.4513, lng: 10.7357, tz: TUNISIA_TIMEZONE },
  { id: 'zaghouan', name: { en: 'Zaghouan', ar: 'زغوان' }, lat: 36.4029, lng: 10.1429, tz: TUNISIA_TIMEZONE },
  { id: 'bizerte', name: { en: 'Bizerte', ar: 'بنزرت' }, lat: 37.2744, lng: 9.8739, tz: TUNISIA_TIMEZONE },
  { id: 'beja', name: { en: 'Béja', ar: 'باجة' }, lat: 36.7256, lng: 9.1817, tz: TUNISIA_TIMEZONE },
  { id: 'jendouba', name: { en: 'Jendouba', ar: 'جندوبة' }, lat: 36.5011, lng: 8.7802, tz: TUNISIA_TIMEZONE },
  { id: 'kef', name: { en: 'Le Kef', ar: 'الكاف' }, lat: 36.1742, lng: 8.7049, tz: TUNISIA_TIMEZONE },
  { id: 'siliana', name: { en: 'Siliana', ar: 'سليانة' }, lat: 36.0849, lng: 9.3708, tz: TUNISIA_TIMEZONE },
  { id: 'sousse', name: { en: 'Sousse', ar: 'سوسة' }, lat: 35.8256, lng: 10.6084, tz: TUNISIA_TIMEZONE },
  { id: 'monastir', name: { en: 'Monastir', ar: 'المنستير' }, lat: 35.7643, lng: 10.8113, tz: TUNISIA_TIMEZONE },
  { id: 'mahdia', name: { en: 'Mahdia', ar: 'المهدية' }, lat: 35.5047, lng: 11.0622, tz: TUNISIA_TIMEZONE },
  { id: 'sfax', name: { en: 'Sfax', ar: 'صفاقس' }, lat: 34.7406, lng: 10.7603, tz: TUNISIA_TIMEZONE },
  { id: 'kairouan', name: { en: 'Kairouan', ar: 'القيروان' }, lat: 35.6781, lng: 10.0963, tz: TUNISIA_TIMEZONE },
  { id: 'kasserine', name: { en: 'Kasserine', ar: 'القصرين' }, lat: 35.1676, lng: 8.8365, tz: TUNISIA_TIMEZONE },
  { id: 'sidibouzid', name: { en: 'Sidi Bouzid', ar: 'سيدي بوزيد' }, lat: 35.0382, lng: 9.4849, tz: TUNISIA_TIMEZONE },
  { id: 'gabes', name: { en: 'Gabès', ar: 'قابس' }, lat: 33.8815, lng: 10.0982, tz: TUNISIA_TIMEZONE },
  { id: 'medenine', name: { en: 'Médenine', ar: 'مدنين' }, lat: 33.3549, lng: 10.5055, tz: TUNISIA_TIMEZONE },
  { id: 'tataouine', name: { en: 'Tataouine', ar: 'تطاوين' }, lat: 32.9211, lng: 10.4518, tz: TUNISIA_TIMEZONE },
  { id: 'gafsa', name: { en: 'Gafsa', ar: 'قفصة' }, lat: 34.425, lng: 8.7842, tz: TUNISIA_TIMEZONE },
  { id: 'tozeur', name: { en: 'Tozeur', ar: 'توزر' }, lat: 33.9197, lng: 8.1335, tz: TUNISIA_TIMEZONE },
  { id: 'kebili', name: { en: 'Kébili', ar: 'قبلي' }, lat: 33.7044, lng: 8.969, tz: TUNISIA_TIMEZONE },
];

/** Major world cities, used for quick selection abroad. */
export const WORLD_CITIES = [
  { id: 'makkah', name: { en: 'Makkah', ar: 'مكة المكرمة' }, lat: 21.3891, lng: 39.8579, tz: 'Asia/Riyadh', country: 'SA' },
  { id: 'madinah', name: { en: 'Madinah', ar: 'المدينة المنورة' }, lat: 24.5247, lng: 39.5692, tz: 'Asia/Riyadh', country: 'SA' },
  { id: 'cairo', name: { en: 'Cairo', ar: 'القاهرة' }, lat: 30.0444, lng: 31.2357, tz: 'Africa/Cairo', country: 'EG' },
  { id: 'istanbul', name: { en: 'Istanbul', ar: 'إسطنبول' }, lat: 41.0082, lng: 28.9784, tz: 'Europe/Istanbul', country: 'TR' },
  { id: 'london', name: { en: 'London', ar: 'لندن' }, lat: 51.5074, lng: -0.1278, tz: 'Europe/London', country: 'GB' },
  { id: 'paris', name: { en: 'Paris', ar: 'باريس' }, lat: 48.8566, lng: 2.3522, tz: 'Europe/Paris', country: 'FR' },
  { id: 'newyork', name: { en: 'New York', ar: 'نيويورك' }, lat: 40.7128, lng: -74.006, tz: 'America/New_York', country: 'US' },
  { id: 'dubai', name: { en: 'Dubai', ar: 'دبي' }, lat: 25.2048, lng: 55.2708, tz: 'Asia/Dubai', country: 'AE' },
  { id: 'kualalumpur', name: { en: 'Kuala Lumpur', ar: 'كوالا لمبور' }, lat: 3.139, lng: 101.6869, tz: 'Asia/Kuala_Lumpur', country: 'MY' },
  { id: 'jakarta', name: { en: 'Jakarta', ar: 'جاكرتا' }, lat: -6.2088, lng: 106.8456, tz: 'Asia/Jakarta', country: 'ID' },
  { id: 'karachi', name: { en: 'Karachi', ar: 'كراتشي' }, lat: 24.8607, lng: 67.0011, tz: 'Asia/Karachi', country: 'PK' },
  { id: 'algiers', name: { en: 'Algiers', ar: 'الجزائر' }, lat: 36.7538, lng: 3.0588, tz: 'Africa/Algiers', country: 'DZ' },
  { id: 'casablanca', name: { en: 'Casablanca', ar: 'الدار البيضاء' }, lat: 33.5731, lng: -7.5898, tz: 'Africa/Casablanca', country: 'MA' },
  { id: 'tripoli', name: { en: 'Tripoli', ar: 'طرابلس' }, lat: 32.8872, lng: 13.1913, tz: 'Africa/Tripoli', country: 'LY' },
  { id: 'berlin', name: { en: 'Berlin', ar: 'برلين' }, lat: 52.52, lng: 13.405, tz: 'Europe/Berlin', country: 'DE' },
  { id: 'toronto', name: { en: 'Toronto', ar: 'تورونتو' }, lat: 43.6532, lng: -79.3832, tz: 'America/Toronto', country: 'CA' },
  { id: 'sydney', name: { en: 'Sydney', ar: 'سيدني' }, lat: -33.8688, lng: 151.2093, tz: 'Australia/Sydney', country: 'AU' },
  { id: 'jeddah', name: { en: 'Jeddah', ar: 'جدة' }, lat: 21.4858, lng: 39.1925, tz: 'Asia/Riyadh', country: 'SA' },
  { id: 'doha', name: { en: 'Doha', ar: 'الدوحة' }, lat: 25.2854, lng: 51.531, tz: 'Asia/Qatar', country: 'QA' },
  { id: 'amman', name: { en: 'Amman', ar: 'عمّان' }, lat: 31.9454, lng: 35.9284, tz: 'Asia/Amman', country: 'JO' },
];

export const ALL_LOCATIONS = [...GOVERNORATES, ...WORLD_CITIES];

export function findLocation(id) {
  return ALL_LOCATIONS.find((l) => l.id === id) || null;
}

/**
 * Nearest known location to a coordinate, with the distance in km.
 * Used as an offline-friendly name for GPS fixes.
 */
export function nearestLocation(lat, lng) {
  let best = null;
  let bestDistance = Infinity;
  for (const location of ALL_LOCATIONS) {
    const dLat = (location.lat - lat) * 111.32;
    const dLng = (location.lng - lng) * 111.32 * Math.cos((lat * Math.PI) / 180);
    const d = Math.hypot(dLat, dLng);
    if (d < bestDistance) {
      bestDistance = d;
      best = location;
    }
  }
  return best ? { ...best, distanceKm: bestDistance } : null;
}

/** Governorate grouping used by the location picker. */
export function governorateOptions(lang = 'en') {
  return GOVERNORATES.map((g) => ({ value: g.id, label: g.name[lang] || g.name.en }));
}
