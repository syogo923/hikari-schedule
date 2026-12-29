// Only the estimate API uses this store. Never include it in the public backup API.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { getStore } from '@netlify/blobs';

export const IDLE_MS = 30 * 60 * 1000;
const MAX_MS = 8 * 60 * 60 * 1000;
const COOKIE = '__Secure-hikari-estimate';
const PATH = '/api/estimate';
export const privateStore = () => getStore({ name: 'hikari-estimate-private', consistency: 'strong' });

export function response(data, status = 200, cookie) {
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'private, no-store, max-age=0',
    'netlify-cdn-cache-control': 'no-store',
    'vary': 'Cookie',
    'x-content-type-options': 'nosniff'
  };
  if (cookie) headers['set-cookie'] = cookie;
  return new Response(JSON.stringify(data), { status, headers });
}

function password() {
  const value = process.env.ESTIMATE_PASSWORD || '';
  return value.length >= 16 && Buffer.byteLength(value) <= 256 ? value : null;
}
export const configured = () => password() !== null;
// Netlify's runtime URL is the canonical production address. Reject deploy permalinks,
// preview hosts and other aliases, which may retain an older password.
export function isPrimaryRequest(request) {
  try {
    const primary = new URL(process.env.URL || '');
    return primary.protocol === 'https:' && new URL(request.url).origin === primary.origin;
  } catch { return false; }
}
export function verifyPassword(candidate) {
  const expected = password();
  if (!expected || typeof candidate !== 'string' || Buffer.byteLength(candidate) > 256) return false;
  const digest = value => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(candidate), digest(expected));
}
export function verifyOrigin(request) {
  return request.headers.get('origin') === new URL(request.url).origin &&
    (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase() === 'application/json';
}
export async function readBody(request, maxBytes = 96_000) {
  if (Number(request.headers.get('content-length')) > maxBytes) throw new Error('invalid body');
  const body = await request.text();
  if (Buffer.byteLength(body) > maxBytes) throw new Error('invalid body');
  return JSON.parse(body);
}
function cookieValue(request) {
  const prefix = COOKIE + '=';
  return (request.headers.get('cookie') || '').split(';').map(v => v.trim())
    .find(v => v.startsWith(prefix))?.slice(prefix.length) || '';
}
function cookie(token, seconds) {
  return COOKIE + '=' + token + '; Path=' + PATH + '; Max-Age=' + seconds +
    '; HttpOnly; Secure; SameSite=Strict';
}
export const expiredCookie = () => cookie('', 0);

function tokenKey(token) {
  const secret = password();
  if (!secret || !/^\d{13}\.[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const hard = Number(token.split('.')[0]);
  if (!Number.isSafeInteger(hard) || hard <= Date.now()) return null;
  const hash = createHmac('sha256', secret).update(token).digest('hex');
  return { key: 'session/' + hard + '/' + hash, hard };
}

export async function createSession(store = privateStore()) {
  const now = Date.now();
  const hard = now + MAX_MS;
  const token = hard + '.' + randomBytes(32).toString('base64url');
  const { key } = tokenKey(token);
  const expiresAt = now + IDLE_MS;
  const saved = await store.setJSON(key, { expiresAt }, { onlyIfNew: true });
  if (!saved.modified) throw new Error('session creation failed');
  // Opportunistic cleanup after a legitimate login; expiry is enforced even if cleanup fails.
  try {
    const { blobs } = await store.list({ prefix: 'session/' });
    const old = blobs.filter(item => /^session\/\d{13}\//.test(item.key) &&
      Number(item.key.split('/')[1]) <= now).slice(0, 25);
    await Promise.all(old.map(item => store.delete(item.key)));
  } catch { /* expiry remains enforced */ }
  return { expiresAt, hardExpiresAt: hard, cookie: cookie(token, Math.ceil(IDLE_MS / 1000)) };
}

export async function getSession(request, store) {
  const token = cookieValue(request);
  const identity = tokenKey(token);
  if (!identity) return null;
  const target = store || privateStore();
  const entry = await target.getWithMetadata(identity.key, { type: 'json' });
  const expiresAt = Number(entry?.data?.expiresAt);
  if (!entry || !Number.isFinite(expiresAt) || expiresAt <= Date.now() || expiresAt > identity.hard) return null;
  return { ...identity, token, expiresAt, etag: entry.etag, store: target };
}
export async function renewSession(session) {
  const now = Date.now();
  if (session.expiresAt <= now || !session.etag) return null;
  const expiresAt = Math.min(now + IDLE_MS, session.hard);
  const result = await session.store.setJSON(session.key, { expiresAt }, { onlyIfMatch: session.etag });
  if (!result.modified) return null;
  return { expiresAt, hardExpiresAt: session.hard, cookie: cookie(session.token, Math.max(0, Math.ceil((expiresAt - now) / 1000))) };
}
export async function revokeSession(request) {
  const identity = tokenKey(cookieValue(request));
  if (identity) await privateStore().delete(identity.key);
}
export const unauthorized = () => response({ error: '見積のロックを解除してください。' }, 401, expiredCookie());
export function publicSession(session) {
  return { unlocked: true, expiresAt: session.expiresAt, hardExpiresAt: session.hardExpiresAt ?? session.hard, serverNow: Date.now() };
}
