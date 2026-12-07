import { NextResponse } from 'next/server';
import { requireAdminApiAuth } from '@/lib/auth/adminAuth';
import { deleteSavedDevice, getSavedDevice, updateSavedDevice } from '@/lib/db/mongodb';
import { revokeDeviceOnRelay } from '@/lib/deviceLink/relayControl';

export const dynamic = 'force-dynamic';

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ deviceId: string }> }
) {
  const auth = await requireAdminApiAuth();
  if (!auth.ok) return auth.response;

  const { deviceId } = await params;
  const decodedId = decodeURIComponent(deviceId);
  try {
    const device = await getSavedDevice(decodedId);
    if (!device) {
      return NextResponse.json({ error: 'Device not found' }, { status: 404 });
    }
    return NextResponse.json({ ok: true, device });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load device' },
      { status: 500 }
    );
  }
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ deviceId: string }> }
) {
  const auth = await requireAdminApiAuth();
  if (!auth.ok) return auth.response;

  const { deviceId } = await params;
  const decodedId = decodeURIComponent(deviceId);
  let body: { alias?: string | null; autoConnect?: boolean } = {};
  try {
    body = (await req.json()) as { alias?: string | null; autoConnect?: boolean };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  try {
    const updated = await updateSavedDevice(decodedId, {
      ...(Object.prototype.hasOwnProperty.call(body, 'alias') ? { alias: body.alias } : {}),
      ...(typeof body.autoConnect === 'boolean' ? { autoConnect: body.autoConnect } : {}),
    });
    if (!updated) {
      return NextResponse.json({ error: 'Device not found' }, { status: 404 });
    }
    return NextResponse.json({ ok: true, device: updated });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to update device' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ deviceId: string }> }
) {
  const auth = await requireAdminApiAuth();
  if (!auth.ok) return auth.response;

  const { deviceId } = await params;
  const decodedId = decodeURIComponent(deviceId);
  try {
    const deleted = await deleteSavedDevice(decodedId);
    await revokeDeviceOnRelay(decodedId);
    if (!deleted) {
      return NextResponse.json({ error: 'Device not found' }, { status: 404 });
    }
    return NextResponse.json({ ok: true, deviceId: decodedId });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to delete device' },
      { status: 500 }
    );
  }
}
