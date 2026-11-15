/**
 * Subscription storage.
 *
 * A small JSON store is enough for hundreds of subscribers and keeps the
 * deployment free of a database. Writes are serialised and atomic so a crash
 * cannot leave a half-written file.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';

export class SubscriptionStore {
  constructor(file) {
    this.file = file;
    this.subscriptions = new Map();
    this.writeQueue = Promise.resolve();
    this.loaded = false;
  }

  async load() {
    if (this.loaded) return this;
    try {
      const raw = await fs.readFile(this.file, 'utf8');
      const data = JSON.parse(raw);
      for (const record of data.subscriptions || []) {
        if (record && record.endpoint) this.subscriptions.set(record.endpoint, record);
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    this.loaded = true;
    return this;
  }

  list() {
    return [...this.subscriptions.values()];
  }

  get(endpoint) {
    return this.subscriptions.get(endpoint) || null;
  }

  count() {
    return this.subscriptions.size;
  }

  /** Create or merge a subscription record. */
  async upsert(record) {
    const existing = this.subscriptions.get(record.endpoint);
    const merged = {
      ...existing,
      ...record,
      createdAt: existing?.createdAt || record.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      sent: existing?.sent || record.sent || {},
    };
    this.subscriptions.set(merged.endpoint, merged);
    await this.flush();
    return merged;
  }

  async remove(endpoint) {
    const deleted = this.subscriptions.delete(endpoint);
    if (deleted) await this.flush();
    return deleted;
  }

  async markSent(endpoint, eventId) {
    const record = this.subscriptions.get(endpoint);
    if (!record) return;
    record.sent = record.sent || {};
    record.sent[eventId] = Date.now();
    record.lastSentAt = new Date().toISOString();
    // Keep the log to roughly the last three days.
    const cutoff = Date.now() - 1000 * 60 * 60 * 72;
    for (const key of Object.keys(record.sent)) {
      if (record.sent[key] < cutoff) delete record.sent[key];
    }
    await this.flush();
  }

  /** Serialise writes and swap the file atomically. */
  flush() {
    this.writeQueue = this.writeQueue.then(async () => {
      const payload = JSON.stringify(
        { version: 1, updatedAt: new Date().toISOString(), subscriptions: this.list() },
        null,
        2,
      );
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      await fs.writeFile(tmp, payload, 'utf8');
      await fs.rename(tmp, this.file);
    });
    return this.writeQueue.catch(() => {});
  }
}
