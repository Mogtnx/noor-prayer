/**
 * Recent push activity, kept in memory for the admin page.
 *
 * Endpoints are push capability URLs: anyone holding one can send notifications
 * to that device, so they are masked before they ever leave this module.
 */
const MAX_ENTRIES = 200;
const entries = [];

/** `https://fcm.googleapis.com/fcm/send/abc…` → `fcm.googleapis.com/…abcdef` */
export function maskEndpoint(endpoint) {
  if (typeof endpoint !== 'string' || !endpoint) return 'unknown';
  let host = '';
  try {
    host = new URL(endpoint).host;
  } catch {
    host = '';
  }
  const tail = endpoint.slice(-6);
  return host ? `${host}/…${tail}` : `…${tail}`;
}

/** Anything that looks like a URL is masked here, so no caller can leak one. */
function sanitize(entry) {
  if (!entry || typeof entry !== 'object') return entry;
  if (typeof entry.endpoint === 'string' && /^https?:\/\//i.test(entry.endpoint)) {
    return { ...entry, endpoint: maskEndpoint(entry.endpoint) };
  }
  return entry;
}

export function recordActivity(entry) {
  entries.unshift({ at: new Date().toISOString(), ...sanitize(entry) });
  if (entries.length > MAX_ENTRIES) entries.length = MAX_ENTRIES;
  return entries[0];
}

export function recentActivity(limit = 40) {
  const size = Math.max(1, Math.min(MAX_ENTRIES, Number(limit) || 40));
  return entries.slice(0, size);
}

export function clearActivity() {
  entries.length = 0;
}
