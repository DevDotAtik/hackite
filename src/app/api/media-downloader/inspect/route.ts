import { NextRequest, NextResponse } from 'next/server';
import { requireAdminApiAuth } from '@/lib/auth/adminAuth';
import {
  formatFriendlyYtDlpError,
  inspectAndCacheMedia,
  signStreamBundle,
  validateMediaUrl,
} from '@/lib/mediaDownloader';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const auth = await requireAdminApiAuth();
  if (!auth.ok) return auth.response;

  let body: { url?: string };
  try {
    body = (await req.json()) as { url?: string };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  let safeUrl: string;
  try {
    safeUrl = validateMediaUrl(String(body.url || ''));
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Invalid URL' },
      { status: 400 }
    );
  }

  const startedAt = Date.now();
  const logs: string[] = [];
  const pushLog = (msg: string) => {
    const line = `[MediaDownloader][inspect] ${msg}`;
    logs.push(line);
    console.log(line);
  };

  try {
    const cookieOverrideB64 = req.headers.get('x-ytdlp-cookies-b64')?.trim() || null;
    const { entry, cached } = await inspectAndCacheMedia(safeUrl, pushLog, cookieOverrideB64);
    const streamBundleToken = signStreamBundle(entry);

    return NextResponse.json({
      ok: true,
      info: entry.info,
      streamBundleToken,
      cached,
      meta: {
        elapsedMs: Date.now() - startedAt,
        cached,
        attempt: entry.attempt,
        platform: entry.info.platform,
        formatCount: entry.info.formats.length,
        logs,
      },
    });
  } catch (err) {
    const rawMsg =
      err && typeof err === 'object' && 'stderr' in err && typeof err.stderr === 'string' && err.stderr.trim()
        ? err.stderr.trim().split(/\r?\n/).slice(-3).join(' ')
        : err instanceof Error
          ? err.message
          : 'Failed to inspect media URL';
    const msg = formatFriendlyYtDlpError(rawMsg);
    console.error(`[MediaDownloader][inspect] FAILED: ${rawMsg}`);
    return NextResponse.json({ error: msg, logs }, { status: 500 });
  }
}
