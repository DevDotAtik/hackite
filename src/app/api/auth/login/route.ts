import { NextResponse } from 'next/server';
import {
  ADMIN_COOKIE_NAME,
  REMEMBER_TTL_SECONDS,
  createAdminSessionToken,
  verifyAdminCredentials,
} from '@/lib/auth/adminAuth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(req: Request) {
  let body: { username?: string; password?: string; remember?: boolean } = {};
  try {
    body = (await req.json()) as { username?: string; password?: string; remember?: boolean };
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const username = String(body.username || '').trim();
  const password = String(body.password || '');
  const remember = body.remember !== false;

  if (!username || !password) {
    return NextResponse.json(
      { ok: false, error: 'Username and password are required.' },
      { status: 400 }
    );
  }

  if (!verifyAdminCredentials(username, password)) {
    return NextResponse.json(
      { ok: false, error: 'Access denied. Invalid admin username or password.' },
      { status: 401 }
    );
  }

  const { token, session } = createAdminSessionToken(remember);
  const res = NextResponse.json({ ok: true, session });
  res.cookies.set(ADMIN_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    ...(remember ? { maxAge: REMEMBER_TTL_SECONDS } : {}),
  });
  return res;
}
