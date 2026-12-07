import { NextResponse } from 'next/server';
import {
  buildRelayInfo,
  ensureRelayRunning,
  getRelayEnrollKey,
  safeEqualSecret,
} from '@/lib/deviceLink/relayControl';

export const dynamic = 'force-dynamic';

/**
 * Allows an already-installed companion APK (authenticated by its baked-in
 * enrollKey) to rediscover the current live WebSocket endpoints (`publicWsUrl`,
 * LAN IPs) if the relay or Cloudflare Quick Tunnel restarted.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const key = (url.searchParams.get('k') || '').trim();

  await ensureRelayRunning().catch(() => false);
  const enrollKey = await getRelayEnrollKey();

  if (!enrollKey || !safeEqualSecret(key, enrollKey)) {
    return NextResponse.json({ ok: false, error: 'Invalid enrollment key' }, { status: 403 });
  }

  const info = await buildRelayInfo();
  const lanUrls = info.lanIps.map((ip) => `ws://${ip}:${info.relayPort}`);

  return NextResponse.json({
    ok: true,
    publicWsUrl: info.publicWsUrl,
    lanUrls,
    recommendedWsUrl: info.recommendedWsUrl,
    tunnelStatus: info.tunnelStatus,
    ts: Date.now(),
  });
}
