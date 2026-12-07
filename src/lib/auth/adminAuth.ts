import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import type { OperatorSession } from '@/lib/auth/session';

export const ADMIN_COOKIE_NAME = 'hackite_admin_session';
export const REMEMBER_TTL_SECONDS = 60 * 60 * 24 * 14;
const SESSION_TOKEN_TTL_MS = 1000 * 60 * 60 * 24;

export function getAdminUsername(): string {
  return process.env.ADMIN_USERNAME?.trim() || 'atikkhanxyz';
}

function getAdminPassword(): string {
  return process.env.ADMIN_PASSWORD || 'atikkhan59986';
}

function getSessionSecret(): string {
  const configured = process.env.ADMIN_SESSION_SECRET?.trim();
  if (configured) return configured;

  // Stable fallback across serverless invocations when ADMIN_SESSION_SECRET is not explicitly set.
  return crypto
    .createHmac('sha256', 'hackite-admin-session-key-v1')
    .update(`${getAdminUsername()}:${getAdminPassword()}:${process.env.MONGODB_URI || ''}`)
    .digest('hex');
}

function safeEqualText(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a).digest();
  const digestB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

export function verifyAdminCredentials(username: string, password: string): boolean {
  const cleanUser = username.trim();
  if (!cleanUser || !password) return false;
  const userOk = safeEqualText(cleanUser, getAdminUsername());
  const passOk = safeEqualText(password, getAdminPassword());
  return userOk && passOk;
}

interface SignedSessionPayload {
  handle: string;
  role: string;
  clearance: string;
  method: 'passphrase';
  issuedAt: string;
  exp: number;
}

export function createAdminSessionToken(remember: boolean): {
  token: string;
  session: OperatorSession;
} {
  const ttlMs = remember ? REMEMBER_TTL_SECONDS * 1000 : SESSION_TOKEN_TTL_MS;
  const now = Date.now();
  const payload: SignedSessionPayload = {
    handle: getAdminUsername(),
    role: 'Administrator',
    clearance: 'LEVEL 4 · ROOT ADMIN',
    method: 'passphrase',
    issuedAt: new Date(now).toISOString(),
    exp: now + ttlMs,
  };

  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');

  return {
    token: `${encoded}.${sig}`,
    session: {
      handle: payload.handle,
      role: payload.role,
      clearance: payload.clearance,
      method: payload.method,
      issuedAt: payload.issuedAt,
    },
  };
}

export function verifyAdminSessionToken(token: string | undefined | null): OperatorSession | null {
  if (!token) return null;
  const dot = token.indexOf('.');
  if (dot <= 0) return null;

  const encoded = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');

  if (!safeEqualText(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as Partial<SignedSessionPayload>;

    if (
      !parsed ||
      typeof parsed.handle !== 'string' ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= Date.now()
    ) {
      return null;
    }

    if (!safeEqualText(parsed.handle, getAdminUsername())) {
      return null;
    }

    return {
      handle: parsed.handle,
      role: typeof parsed.role === 'string' ? parsed.role : 'Administrator',
      clearance: typeof parsed.clearance === 'string' ? parsed.clearance : 'LEVEL 4 · ROOT ADMIN',
      method: 'passphrase',
      issuedAt: typeof parsed.issuedAt === 'string' ? parsed.issuedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export async function getServerAdminSession(): Promise<OperatorSession | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(ADMIN_COOKIE_NAME)?.value;
  return verifyAdminSessionToken(token);
}

export async function requireAdminApiAuth(): Promise<
  { ok: true; session: OperatorSession } | { ok: false; response: NextResponse }
> {
  const session = await getServerAdminSession();
  if (!session) {
    return {
      ok: false,
      response: NextResponse.json({ ok: false, error: 'Unauthorized: admin login required' }, { status: 401 }),
    };
  }
  return { ok: true, session };
}
