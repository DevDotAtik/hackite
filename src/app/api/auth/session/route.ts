import { NextResponse } from 'next/server';
import { getServerAdminSession } from '@/lib/auth/adminAuth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  const session = await getServerAdminSession();
  return NextResponse.json({
    authenticated: Boolean(session),
    session,
  });
}
