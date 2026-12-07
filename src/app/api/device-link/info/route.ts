import { NextResponse } from 'next/server';
import { requireAdminApiAuth } from '@/lib/auth/adminAuth';
import {
  buildRelayInfo,
  ensureRelayRunning,
  getRelayOperatorHeaders,
  RELAY_BASE_URL,
} from '@/lib/deviceLink/relayControl';

export const dynamic = 'force-dynamic';

export async function GET() {
  const auth = await requireAdminApiAuth();
  if (!auth.ok) return auth.response;

  const info = await buildRelayInfo();
  return NextResponse.json(info);
}

export async function POST(req: Request) {
  const auth = await requireAdminApiAuth();
  if (!auth.ok) return auth.response;
  let body: { action?: string } = {};
  try {
    body = (await req.json()) as { action?: string };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const action = body.action;
  if (action !== 'start_relay' && action !== 'start_tunnel' && action !== 'stop_tunnel') {
    return NextResponse.json({ error: 'Unsupported action' }, { status: 400 });
  }

  if (action === 'start_relay' || action === 'start_tunnel') {
    const up = await ensureRelayRunning();
    if (!up) {
      return NextResponse.json(
        { error: 'Unable to start local AirLink relay process', ...(await buildRelayInfo()) },
        { status: 500 }
      );
    }
    if (action === 'start_tunnel') {
      try {
        await fetch(`${RELAY_BASE_URL}/tunnel/start`, {
          method: 'POST',
          headers: getRelayOperatorHeaders(),
          cache: 'no-store',
        });
      } catch {
        // ignore; buildRelayInfo will reflect current state
      }
    }
  } else if (action === 'stop_tunnel') {
    try {
      await fetch(`${RELAY_BASE_URL}/tunnel/stop`, {
        method: 'POST',
        headers: getRelayOperatorHeaders(),
        cache: 'no-store',
      });
    } catch {
      // ignore
    }
  }

  const info = await buildRelayInfo();
  return NextResponse.json(info);
}
