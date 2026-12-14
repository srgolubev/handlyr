import 'server-only';
import { createHmac, scrypt, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';

const COOKIE = 'handlyr_admin';
const MAX_AGE = 60 * 60 * 24 * 30;

// `<salt hex>:<scrypt hex>`, written by scripts/set-admin-password.mjs.
// Without it the admin stays locked.
function storedHash(): { salt: Buffer; hash: Buffer } | null {
  const m = /^([0-9a-f]{32}):([0-9a-f]{128})$/.exec(process.env.ADMIN_PASSWORD_HASH || '');
  return m ? { salt: Buffer.from(m[1], 'hex'), hash: Buffer.from(m[2], 'hex') } : null;
}

export const isConfigured = () => storedHash() !== null;

function safeEqual(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function checkPassword(password: string): Promise<boolean> {
  const stored = storedHash();
  if (!stored) return false;
  const derived = await new Promise<Buffer>((resolve, reject) =>
    scrypt(password, stored.salt, 64, (err, key) => (err ? reject(err) : resolve(key))),
  );
  return safeEqual(derived, stored.hash);
}

// Keyed by the password hash, so changing the password signs out every device.
function sign(expires: string): string {
  const stored = storedHash();
  if (!stored) throw new Error('ADMIN_PASSWORD_HASH is not set');
  return createHmac('sha256', stored.hash).update(`admin-session:${expires}`).digest('hex');
}

export async function startSession(): Promise<void> {
  const expires = String(Date.now() + MAX_AGE * 1000);
  (await cookies()).set(COOKIE, `${expires}.${sign(expires)}`, {
    httpOnly: true,
    // Not 'strict': that shows the sign-in form again when /admin is opened
    // from a link in another app. 'lax' still keeps cross-site POSTs signed out.
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: MAX_AGE,
  });
}

export async function endSession(): Promise<void> {
  (await cookies()).delete(COOKIE);
}

export async function isSignedIn(): Promise<boolean> {
  if (!isConfigured()) return false;
  const [expires, mac] = ((await cookies()).get(COOKIE)?.value || '').split('.');
  if (!expires || !mac || !/^\d+$/.test(expires) || Number(expires) < Date.now()) return false;
  return safeEqual(Buffer.from(mac), Buffer.from(sign(expires)));
}

/** Returns an error response when the request must be refused, otherwise null. */
export async function refuse(req: Request): Promise<NextResponse | null> {
  if (!(await isSignedIn())) return NextResponse.json({ error: 'Войдите заново' }, { status: 401 });
  return req.method === 'GET' ? null : refuseNonJson(req);
}

// Together with the SameSite cookie this stops other sites from posting here:
// a cross-site JSON request needs a CORS preflight, which we never answer.
export function refuseNonJson(req: Request): NextResponse | null {
  return req.headers.get('content-type')?.startsWith('application/json')
    ? null
    : NextResponse.json({ error: 'Неверный запрос' }, { status: 415 });
}

// Sign-in throttle. In memory: the site runs as a single process.
const WINDOW = 15 * 60 * 1000;
const PER_IP = 8;
const TOTAL = 60;
let attempts: { ip: string; at: number }[] = [];

/** Counts the attempt up front, so parallel guesses can't slip past the limit. */
export function allowAttempt(ip: string): boolean {
  const now = Date.now();
  attempts = attempts.filter((a) => now - a.at < WINDOW);
  if (attempts.length >= TOTAL || attempts.filter((a) => a.ip === ip).length >= PER_IP) return false;
  attempts.push({ ip, at: now });
  return true;
}

export function clearAttempts(ip: string): void {
  attempts = attempts.filter((a) => a.ip !== ip);
}
