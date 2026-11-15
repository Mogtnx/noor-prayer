/**
 * One scheduler pass, separated from the HTTP server so it can be tested with
 * a fake clock and a fake sender.
 */
import { buildPayload, eventsBetween } from './schedule.mjs';

export async function runTick({
  store,
  now = Date.now(),
  send,
  lookbackMs = 55000,
  lookaheadMs = 5000,
  onSent = () => {},
  onDropped = () => {},
  onFailed = () => {},
  onError = () => {},
}) {
  const from = now - lookbackMs;
  const to = now + lookaheadMs;
  const stats = { sent: 0, failed: 0, dropped: 0, considered: 0 };

  for (const record of store.list()) {
    let events;
    try {
      events = eventsBetween(record, from, to);
    } catch (error) {
      onError(record, error);
      continue;
    }

    for (const event of events) {
      if (record.sent && record.sent[event.id]) continue;
      stats.considered += 1;

      const result = await send(record, buildPayload(record, event));
      if (result.ok) {
        stats.sent += 1;
        await store.markSent(record.endpoint, event.id);
        onSent(record, event, result);
      } else if (result.statusCode === 404 || result.statusCode === 410) {
        stats.dropped += 1;
        await store.remove(record.endpoint);
        onDropped(record, event, result);
        break;
      } else {
        stats.failed += 1;
        onFailed(record, event, result);
      }
    }
  }

  return stats;
}
