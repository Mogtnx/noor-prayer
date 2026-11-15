/**
 * Stable, non-secret identifiers for subscribers.
 *
 * Push endpoints are capability URLs — anyone holding one can notify that
 * device — so the dashboard never sees them. A short hash gives each
 * subscriber a handle the admin can act on without exposing the endpoint.
 */
import crypto from 'node:crypto';

export function subscriberId(endpoint) {
  return crypto.createHash('sha256').update(String(endpoint || ''), 'utf8').digest('hex').slice(0, 12);
}
