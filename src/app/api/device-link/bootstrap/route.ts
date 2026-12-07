import { NextResponse } from 'next/server';
import { buildRelayInfo, ensureRelayRunning } from '@/lib/deviceLink/relayControl';

export const dynamic = 'force-dynamic';

/**
 * Allows an already-installed companion APK to rediscover the current live
 * WebSocket endpoints (`publicWsUrl`, LAN IPs) if the relay or tunnel restarted.
 */
export async function GET() {
  await ensureRelayRunning().catch(() => false);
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
