/* Login for exactly one user.

   The username and password live only in two Worker secrets that the owner
   sets in the Cloudflare dashboard: LEDGER_USERNAME and LEDGER_PASSWORD.

   Why no slow password hash (PBKDF2, bcrypt)? Workers Free allows 10 ms of CPU
   per request, and 100,000 PBKDF2 rounds already take longer than that. A slow
   hash protects a password database that gets stolen; here there is none, the
   password never leaves the secret. Guessing is stopped by the minimum length
   and by the limits on login attempts instead.                              */
import { withSchema } from './schema.js';

export const MIN_PASSWORD = 14;      // below the 15 characters that Chrome suggests
export const SESSION_DAYS = 30;
export const COOKIE = '__Host-ledger';

const MINUTE = 60_000;
const PER_ADDRESS = { max: 5, window: 15 * MINUTE };
const EVERYONE = { max: 100, window: 60 * MINUTE };

const enc = new TextEncoder();
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');

/* What is still missing before anybody can log in, or null. The app stays
   locked until this returns null. */
export function setupProblem(env) {
  if (!env.DB) return 'The database is not connected yet.';
  const user = secret(env.LEDGER_USERNAME), pass = secret(env.LEDGER_PASSWORD);
  if (!user || !pass) return 'The secrets LEDGER_USERNAME and LEDGER_PASSWORD are not set yet.';
  if (pass.length < MIN_PASSWORD) return `LEDGER_PASSWORD must have at least ${MIN_PASSWORD} characters.`;
  if (pass.toLowerCase().includes(user.toLowerCase()) && user.length >= 4) return 'LEDGER_PASSWORD must not contain the username.';
  return null;
}

/* pasting into the dashboard easily adds a stray space or line break */
const secret = v => (typeof v === 'string' ? v.trim() : '');

/* A key made from the credentials. Everything stored in the database is hashed
   with it, so a leaked database reveals neither cookies nor addresses, and
   changing the password logs every device out. */
let cached = null;
async function credentialKey(env) {
  const material = JSON.stringify([secret(env.LEDGER_USERNAME), secret(env.LEDGER_PASSWORD)]);
  if (!cached || cached.material !== material) {
    const key = await crypto.subtle.importKey('raw', enc.encode(material), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    cached = { material, key };
  }
  return cached.key;
}
const mac = (key, text) => crypto.subtle.sign('HMAC', key, enc.encode(text));

/* compares fixed-size digests, so timing says nothing about the length or the
   first wrong character; both fields are always checked */
async function credentialsMatch(env, user, pass) {
  const key = await credentialKey(env);
  const [a, b, c, d] = await Promise.all([
    mac(key, 'u:' + user), mac(key, 'u:' + secret(env.LEDGER_USERNAME)),
    mac(key, 'p:' + pass), mac(key, 'p:' + secret(env.LEDGER_PASSWORD)),
  ]);
  const userOk = crypto.subtle.timingSafeEqual(a, b), passOk = crypto.subtle.timingSafeEqual(c, d);
  return userOk && passOk;
}

/* one home connection owns a whole IPv6 /64, so count that as one address */
export function addressBucket(ip) {
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.split('::');
  const left = head ? head.split(':') : [];
  if (tail === undefined) return left.slice(0, 4).join(':');
  const right = tail ? tail.split(':') : [];
  const zeros = Array(Math.max(0, 8 - left.length - right.length)).fill('0');
  return [...left, ...zeros, ...right].slice(0, 4).join(':');
}

/* → { cookie } | { error:'wrong' } | { error:'limited' } */
export async function login(env, request, user, pass) {
  const now = Date.now(), key = await credentialKey(env);
  const ip = hex(await mac(key, 'ip:' + addressBucket(request.headers.get('CF-Connecting-IP') || 'unknown'))).slice(0, 32);

  /* The attempt is counted before the password is looked at, in one statement,
     so many requests at the same moment cannot slip past the limit. A blocked
     attempt writes nothing. */
  const counted = await withSchema(env.DB, () => env.DB.batch([
    env.DB.prepare('DELETE FROM attempts WHERE at <= ?').bind(now - EVERYONE.window),
    env.DB.prepare(
      `INSERT INTO attempts (ip, at) SELECT ?1, ?2
        WHERE (SELECT COUNT(*) FROM attempts WHERE at > ?3 AND ip = ?1) < ?4
          AND (SELECT COUNT(*) FROM attempts WHERE at > ?5) < ?6`
    ).bind(ip, now, now - PER_ADDRESS.window, PER_ADDRESS.max, now - EVERYONE.window, EVERYONE.max),
  ]));
  if (counted[1].meta.changes !== 1) return { error: 'limited' };
  if (!(await credentialsMatch(env, user, pass))) return { error: 'wrong' };

  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  const maxAge = SESSION_DAYS * 24 * 60 * 60;
  await env.DB.batch([
    env.DB.prepare('DELETE FROM attempts WHERE ip = ?').bind(ip),
    env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
    env.DB.prepare('INSERT INTO sessions (id, created_at, expires_at) VALUES (?, ?, ?)')
      .bind(await sessionId(env, token), now, now + maxAge * 1000),
  ]);
  return { cookie: cookie(token, maxAge) };
}

const cookie = (value, maxAge) => `${COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
export const clearedCookie = () => cookie('', 0);

const sessionId = async (env, token) => hex(await mac(await credentialKey(env), 's:' + token));

function tokenFrom(request) {
  for (const part of (request.headers.get('Cookie') || '').split(';')) {
    const [name, value] = part.trim().split('=');
    if (name === COOKIE && /^[0-9a-f]{64}$/.test(value || '')) return value;
  }
  return null;
}

export async function isLoggedIn(env, request) {
  const token = tokenFrom(request);
  if (!token) return false;                       // no cookie: no database query
  const id = await sessionId(env, token);
  const row = await withSchema(env.DB, () =>
    env.DB.prepare('SELECT 1 AS ok FROM sessions WHERE id = ? AND expires_at > ?').bind(id, Date.now()).first());
  return !!row;
}

export async function logout(env, request, everywhere) {
  if (everywhere) return env.DB.prepare('DELETE FROM sessions').run();
  return env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(await sessionId(env, tokenFrom(request))).run();
}
