// Stateless signed session tokens: base64url(payload) + "." + HMAC-SHA256(payload).
import { createHmac, timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE = 'cs2sid';
const DAY_MS = 24 * 60 * 60 * 1000;
export const SESSION_TTL_MS = 30 * DAY_MS;
export const SESSION_REFRESH_THRESHOLD_MS = SESSION_TTL_MS - DAY_MS;

function sign(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

export function createSessionToken(steamid: string, secret: string, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ sid: steamid, exp: now + SESSION_TTL_MS })).toString('base64url');
  return `${payload}.${sign(payload, secret)}`;
}

/** Returns the SteamID64 and expiration of a valid session. */
export function verifySessionToken(token: string, secret: string, now = Date.now()): { steamid: string; expiresAt: number } | null {
  const dot = token.indexOf('.');
  if (dot < 0) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = Buffer.from(sign(payload, secret));
  const given = Buffer.from(sig);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (typeof data.sid !== 'string' || !Number.isSafeInteger(data.exp) || data.exp <= now) return null;
    return { steamid: data.sid, expiresAt: data.exp };
  } catch {
    return null;
  }
}

/** Reads one cookie value from a Cookie header. */
export function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}
