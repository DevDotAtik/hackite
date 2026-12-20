import { NextResponse } from 'next/server';
import {
  ingestDeviceEvents,
  verifyIngestDeviceSecret,
  type IngestEventInput,
} from '@/lib/db/mongodb';
import type { DeviceIdentity } from '@/lib/deviceLink/protocol';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

interface IngestRequestBody {
  deviceId?: string;
  deviceSecret?: string;
  device?: Partial<DeviceIdentity>;
  events?: IngestEventInput[];
}

/**
 * Direct HTTP offline-sync ingest endpoint for the Android companion APK.
 * Allows the APK to push locally buffered events (location, messages, clipboard,
 * call logs, device activity) straight into MongoDB even when the WebSocket relay
 * or browser UI is unavailable.
 */
export async function POST(req: Request) {
  let body: IngestRequestBody;
  try {
    body = (await req.json()) as IngestRequestBody;
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const deviceId = String(body.deviceId || body.device?.id || '').trim();
  const deviceSecret = String(body.deviceSecret || '').trim();
  if (!deviceId) {
    return NextResponse.json({ ok: false, error: 'deviceId is required' }, { status: 400 });
  }
  if (!deviceSecret) {
    return NextResponse.json({ ok: false, error: 'deviceSecret is required' }, { status: 401 });
  }

  const authorized = await verifyIngestDeviceSecret(deviceId, deviceSecret);
  if (!authorized) {
    return NextResponse.json({ ok: false, error: 'Unauthorized device credentials' }, { status: 401 });
  }

  const events = Array.isArray(body.events) ? body.events.slice(0, 100) : [];
  if (events.length === 0) {
    return NextResponse.json({ ok: true, ackedIds: [] });
  }

  try {
    const result = await ingestDeviceEvents({
      deviceId,
      device: body.device,
      events,
    });
    return NextResponse.json({ ok: true, ackedIds: result.ackedIds });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Ingest failed' },
      { status: 500 }
    );
  }
}
