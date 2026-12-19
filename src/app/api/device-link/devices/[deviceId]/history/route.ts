import { NextResponse } from 'next/server';
import { requireAdminApiAuth } from '@/lib/auth/adminAuth';
import {
  clearDeviceHistory,
  deleteDeviceMessage,
  getDeviceHistory,
  saveScreenshotRecord,
  type HistoryKind,
} from '@/lib/db/mongodb';
import type { ScreenshotItem } from '@/lib/deviceLink/protocol';

export const dynamic = 'force-dynamic';

export async function GET(
  req: Request,
  { params }: { params: Promise<{ deviceId: string }> }
) {
  const auth = await requireAdminApiAuth();
  if (!auth.ok) return auth.response;

  const { deviceId } = await params;
  const decodedId = decodeURIComponent(deviceId);
  const url = new URL(req.url);
  const fromParam = url.searchParams.get('from');
  const toParam = url.searchParams.get('to');
  const from = fromParam !== null && fromParam !== '' && Number.isFinite(Number(fromParam)) ? Number(fromParam) : null;
  const to = toParam !== null && toParam !== '' && Number.isFinite(Number(toParam)) ? Number(toParam) : null;
  try {
    const history = await getDeviceHistory(decodedId, { from, to });
    return NextResponse.json({ ok: true, ...history });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Failed to load device history' },
      { status: 500 }
    );
  }
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ deviceId: string }> }
) {
  const auth = await requireAdminApiAuth();
  if (!auth.ok) return auth.response;

  const { deviceId } = await params;
  const decodedId = decodeURIComponent(deviceId);
  try {
    const body = (await req.json()) as Partial<ScreenshotItem>;
    if (!body.dataBase64 || !body.width || !body.height) {
      return NextResponse.json({ error: 'Invalid screenshot payload' }, { status: 400 });
    }
    await saveScreenshotRecord({
      deviceId: decodedId,
      dataBase64: body.dataBase64,
      width: body.width,
      height: body.height,
      kind: body.kind === 'camera' ? 'camera' : 'screenshot',
      ts: body.ts || Date.now(),
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to save screenshot' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ deviceId: string }> }
) {
  const auth = await requireAdminApiAuth();
  if (!auth.ok) return auth.response;

  const { deviceId } = await params;
  const decodedId = decodeURIComponent(deviceId);
  const url = new URL(req.url);
  const rawKind = (url.searchParams.get('kind') || 'all') as HistoryKind;
  const allowed: HistoryKind[] = [
    'clipboard',
    'messages',
    'commands',
    'activity',
    'screenshots',
    'calllogs',
    'contacts',
    'recordings',
    'locations',
    'all',
  ];
  const kind = allowed.includes(rawKind) ? rawKind : 'all';
  const fromParam = url.searchParams.get('from');
  const toParam = url.searchParams.get('to');
  const msgKey = url.searchParams.get('key');
  const postedAtParam = url.searchParams.get('postedAt');
  const from = fromParam !== null && fromParam !== '' && Number.isFinite(Number(fromParam)) ? Number(fromParam) : null;
  const to = toParam !== null && toParam !== '' && Number.isFinite(Number(toParam)) ? Number(toParam) : null;

  try {
    if (kind === 'messages' && msgKey) {
      const postedAt =
        postedAtParam !== null && postedAtParam !== '' && Number.isFinite(Number(postedAtParam))
          ? Number(postedAtParam)
          : null;
      const deletedCount = await deleteDeviceMessage(decodedId, msgKey, postedAt);
      return NextResponse.json({
        ok: true,
        cleared: 'messages',
        deletedCount,
      });
    }
    const res = await clearDeviceHistory(decodedId, kind, { from, to });
    return NextResponse.json({
      ok: true,
      cleared: kind,
      deletedCount: res.deletedCount,
      lastLocation: res.lastLocation,
      from,
      to,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to clear history' },
      { status: 500 }
    );
  }
}
