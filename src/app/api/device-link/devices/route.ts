import { NextResponse } from 'next/server';
import { requireAdminApiAuth } from '@/lib/auth/adminAuth';
import { listSavedDevices, type SavedDeviceRecord } from '@/lib/db/mongodb';
import { fetchLiveDevicesFromRelay } from '@/lib/deviceLink/relayControl';

export const dynamic = 'force-dynamic';

export async function GET() {
  const auth = await requireAdminApiAuth();
  if (!auth.ok) return auth.response;

  try {
    let dbError: string | null = null;
    const dbConfigured = Boolean(process.env.MONGODB_URI?.trim());
    const [dbDevices, liveDevices] = await Promise.all([
      listSavedDevices().catch((err) => {
        dbError = err instanceof Error ? err.message : 'MongoDB connection failed';
        return [] as SavedDeviceRecord[];
      }),
      fetchLiveDevicesFromRelay(),
    ]);

    const merged = new Map<string, SavedDeviceRecord>();
    for (const d of dbDevices) {
      merged.set(d.deviceId, d);
    }
    for (const live of liveDevices) {
      const id = typeof live.deviceId === 'string' ? live.deviceId : '';
      if (!id) continue;
      const existing = merged.get(id);
      if (existing) {
        merged.set(id, {
          ...existing,
          online: Boolean(live.online) || existing.online,
          lastSeenAt: Number(live.lastSeenAt || existing.lastSeenAt),
        });
      } else {
        merged.set(id, {
          deviceId: id,
          name: String(live.name || 'Android Device'),
          alias: (live.alias as string | null) ?? null,
          model: String(live.model || 'Unknown'),
          manufacturer: String(live.manufacturer || 'Android'),
          androidVersion: String(live.androidVersion || '?'),
          sdkInt: Number(live.sdkInt ?? 0),
          appVersion: live.appVersion ? String(live.appVersion) : undefined,
          lastRelayUrl: (live.lastRelayUrl as string | null) ?? null,
          online: Boolean(live.online),
          pairedAt: Number(live.pairedAt || Date.now()),
          lastSeenAt: Number(live.lastSeenAt || Date.now()),
          autoConnect: typeof live.autoConnect === 'boolean' ? live.autoConnect : true,
        });
      }
    }

    const devices = Array.from(merged.values()).sort(
      (a, b) => Number(b.online) - Number(a.online) || b.lastSeenAt - a.lastSeenAt
    );

    return NextResponse.json({
      ok: true,
      dbConfigured,
      dbError,
      devices,
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        dbConfigured: Boolean(process.env.MONGODB_URI?.trim()),
        devices: [],
        error: err instanceof Error ? err.message : 'Failed to load saved devices',
      },
      { status: 500 }
    );
  }
}
