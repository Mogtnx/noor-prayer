/**
 * Admin authentication for the delivery dashboard.
 *
 * The password comes from ADMIN_PASSWORD, or is generated once on first start
 * and stored in DATA_DIR/admin.json (mode 0600), then printed to the server log.
 * HTTP Basic auth keeps the page usable without a session store.
 */
import crypto from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';

const digest = (value) => crypto.createHash('sha256').update(String(value), 'utf8').digest();

function isUsable(password) {
  return typeof password === 'string' && password.length >= 8;
}

export async function resolveAdminAuth({ dataDir, env = process.env, log = () => {} }) {
  const user = env.ADMIN_USER || 'admin';
  if (env.ADMIN_PASSWORD) {
    return { user, password: env.ADMIN_PASSWORD, generated: false };
  }

  const file = path.join(dataDir, 'admin.json');
  try {
    const saved = JSON.parse(await fs.readFile(file, 'utf8'));
    if (saved && isUsable(saved.password)) {
      return { user: saved.user || user, password: saved.password, generated: false };
    }
  } catch {
    /* first start, or an unreadable file: generate below */
  }

  const password = crypto.randomBytes(12).toString('base64url');
  await fs.mkdir(dataDir, { recursive: true });
  await fs.writeFile(file, JSON.stringify({ user, password }, null, 2), { encoding: 'utf8', mode: 0o600 });
  log({ user, password });
  return { user, password, generated: true };
}

/** Constant-time comparison of the Basic credentials in a request. */
export function isAuthorized(req, credentials) {
  const header = req?.headers?.authorization;
  if (typeof header !== 'string' || !header.startsWith('Basic ')) return false;
  let decoded;
  try {
    decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
  } catch {
    return false;
  }
  return crypto.timingSafeEqual(digest(decoded), digest(`${credentials.user}:${credentials.password}`));
}

export function unauthorized(res, message = 'Authentication required') {
  const body = JSON.stringify({ error: message });
  res.writeHead(401, {
    'WWW-Authenticate': 'Basic realm="Noor Prayer admin", charset="UTF-8"',
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}
