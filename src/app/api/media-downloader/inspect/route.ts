import { NextRequest, NextResponse } from 'next/server';
import { requireAdminApiAuth } from '@/lib/auth/adminAuth';
import {
  buildYtDlpBaseArgs,
  getTempDiskFreeBytes,
  resolveYtDlpBinary,
  runExecFile,
  validateMediaUrl,
  type DownloadQualityPreset,
  type InspectedMediaFormat,
  type InspectedMediaInfo,
} from '@/lib/mediaDownloader';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

interface RawYtDlpFormat {
  format_id?: string;
  ext?: string;
  height?: number | null;
  width?: number | null;
  fps?: number | null;
  vcodec?: string | null;
  acodec?: string | null;
  filesize?: number | null;
  filesize_approx?: number | null;
  tbr?: number | null;
  format_note?: string | null;
}

interface RawYtDlpJson {
  id?: string;
  title?: string;
  uploader?: string;
  channel?: string;
  extractor_key?: string;
  extractor?: string;
  webpage_url?: string;
  original_url?: string;
  thumbnail?: string;
  duration?: number | null;
  view_count?: number | null;
  upload_date?: string | null;
  is_live?: boolean;
  formats?: RawYtDlpFormat[];
}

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

  try {
    const ytDlp = resolveYtDlpBinary();
    const [{ stdout }, diskFreeBytes] = await Promise.all([
      runExecFile(
        ytDlp,
        buildYtDlpBaseArgs(['--dump-single-json', '--skip-download', '--', safeUrl]),
        45_000,
        20 * 1024 * 1024
      ),
      getTempDiskFreeBytes(),
    ]);

    const raw = JSON.parse(stdout) as RawYtDlpJson;
    const rawFormats = Array.isArray(raw.formats) ? raw.formats : [];

    const seen = new Set<string>();
    const formats: InspectedMediaFormat[] = [];
    for (const f of rawFormats) {
      const id = String(f.format_id || '').trim();
      const ext = String(f.ext || '').trim();
      if (!id || !ext || ext === 'mhtml') continue;
      const vcodec = String(f.vcodec || 'none');
      const acodec = String(f.acodec || 'none');
      const hasVideo = vcodec !== 'none' && Boolean(vcodec);
      const hasAudio = acodec !== 'none' && Boolean(acodec);
      if (!hasVideo && !hasAudio) continue;

      const height = typeof f.height === 'number' && f.height > 0 ? f.height : null;
      const width = typeof f.width === 'number' && f.width > 0 ? f.width : null;
      const fps = typeof f.fps === 'number' && f.fps > 0 ? Math.round(f.fps) : null;
      const size =
        typeof f.filesize === 'number' && f.filesize > 0
          ? f.filesize
          : typeof f.filesize_approx === 'number' && f.filesize_approx > 0
            ? f.filesize_approx
            : null;
      const tbr = typeof f.tbr === 'number' && f.tbr > 0 ? Math.round(f.tbr) : null;

      const resLabel = height ? `${height}p${fps && fps >= 50 ? fps : ''}` : hasVideo ? 'Video' : 'Audio';
      const streamTag = hasVideo && hasAudio ? 'Muxed' : hasVideo ? 'Video+Merge Audio' : 'Audio Only';
      const label = `${resLabel} · ${ext.toUpperCase()} · ${streamTag}${f.format_note ? ` (${f.format_note})` : ''}`;

      const dedupeKey = `${id}-${ext}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      formats.push({
        formatId: id,
        ext,
        height,
        width,
        fps,
        vcodec,
        acodec,
        filesizeBytes: size,
        tbrKbps: tbr,
        hasVideo,
        hasAudio,
        label,
      });
    }

    formats.sort((a, b) => {
      if (a.hasVideo !== b.hasVideo) return a.hasVideo ? -1 : 1;
      const hDiff = (b.height ?? 0) - (a.height ?? 0);
      if (hDiff !== 0) return hDiff;
      if (a.hasAudio !== b.hasAudio) return a.hasAudio ? -1 : 1;
      return (b.tbrKbps ?? 0) - (a.tbrKbps ?? 0);
    });

    const maxHeight = formats.reduce<number | null>(
      (max, f) => (f.height && (!max || f.height > max) ? f.height : max),
      null
    );

    const durationSec =
      typeof raw.duration === 'number' && Number.isFinite(raw.duration) ? raw.duration : null;

    const estimateStreamBytes = (f?: InspectedMediaFormat | null): number | null => {
      if (!f) return null;
      if (f.filesizeBytes && f.filesizeBytes > 0) return f.filesizeBytes;
      if (f.tbrKbps && durationSec && durationSec > 0) {
        return Math.round(((f.tbrKbps * 1000) / 8) * durationSec);
      }
      return null;
    };

    const audioStreams = formats
      .filter((f) => f.hasAudio && !f.hasVideo)
      .sort((a, b) => (b.tbrKbps ?? 0) - (a.tbrKbps ?? 0));
    const bestM4aAudio =
      audioStreams.find((f) => f.ext === 'm4a') || audioStreams[0] || null;
    const bestAudioBytes = estimateStreamBytes(bestM4aAudio);

    const scoreVideoForPreset = (f: InspectedMediaFormat): number => {
      let score = 0;
      if (f.filesizeBytes && f.filesizeBytes > 0) score += 100;
      if (f.vcodec.startsWith('avc1')) score += 40;
      else if (f.vcodec.startsWith('vp9') || f.vcodec.startsWith('vp09')) score += 25;
      else if (f.vcodec.startsWith('av01')) score += 10;
      if (f.ext === 'mp4') score += 5;
      if (!f.label.includes('HDR')) score += 15;
      return score;
    };

    const estimatePresetBytes = (maxH: number | null): number | null => {
      if (maxH !== null && maxHeight !== null && maxHeight < maxH) {
        return null;
      }
      const candidates = formats.filter(
        (f) => f.hasVideo && (maxH === null || !f.height || f.height <= maxH)
      );
      if (candidates.length === 0) return null;
      const topHeight = candidates[0].height;
      const sameHeight = topHeight
        ? candidates.filter((f) => f.height === topHeight)
        : candidates;
      const chosen = [...sameHeight].sort((a, b) => {
        const scoreDiff = scoreVideoForPreset(b) - scoreVideoForPreset(a);
        if (scoreDiff !== 0) return scoreDiff;
        return (b.tbrKbps ?? 0) - (a.tbrKbps ?? 0);
      })[0];
      const vBytes = estimateStreamBytes(chosen);
      if (vBytes === null) return null;
      if (chosen.hasAudio) return vBytes;
      return vBytes + (bestAudioBytes ?? 0);
    };

    const estimatedSizes: Partial<Record<DownloadQualityPreset, number | null>> = {
      best: estimatePresetBytes(null),
      '2160': estimatePresetBytes(2160),
      '1440': estimatePresetBytes(1440),
      '1080': estimatePresetBytes(1080),
      '720': estimatePresetBytes(720),
      '480': estimatePresetBytes(480),
      audio_m4a: bestAudioBytes,
      audio_mp3:
        durationSec && durationSec > 0
          ? Math.round(((320 * 1000) / 8) * durationSec)
          : bestAudioBytes,
    };

    const info: InspectedMediaInfo = {
      id: String(raw.id || ''),
      title: String(raw.title || 'Untitled Media'),
      uploader: String(raw.uploader || raw.channel || ''),
      platform: String(raw.extractor_key || raw.extractor || 'Web Media'),
      webpageUrl: String(raw.webpage_url || raw.original_url || safeUrl),
      thumbnail: typeof raw.thumbnail === 'string' ? raw.thumbnail : null,
      durationSec,
      viewCount: typeof raw.view_count === 'number' ? raw.view_count : null,
      uploadDate: typeof raw.upload_date === 'string' ? raw.upload_date : null,
      isLive: Boolean(raw.is_live),
      maxHeight,
      formats: formats.slice(0, 40),
      estimatedSizes,
      diskFreeBytes,
    };

    return NextResponse.json({ ok: true, info });
  } catch (err) {
    const msg =
      err && typeof err === 'object' && 'stderr' in err && typeof err.stderr === 'string' && err.stderr.trim()
        ? err.stderr.trim().split(/\r?\n/).slice(-3).join(' ')
        : err instanceof Error
          ? err.message
          : 'Failed to inspect media URL';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
