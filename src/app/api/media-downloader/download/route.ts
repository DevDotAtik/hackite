import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { NextRequest, NextResponse } from 'next/server';
import { requireAdminApiAuth } from '@/lib/auth/adminAuth';
import {
  buildFormatSelector,
  buildYtDlpBaseArgs,
  formatSectionTimestamp,
  parseTimelineSeconds,
  resolveFfmpegBinary,
  resolveYtDlpBinary,
  runExecFile,
  sanitizeDownloadBaseName,
  validateMediaUrl,
  type DownloadQualityPreset,
} from '@/lib/mediaDownloader';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function pickDownloadedFile(dir: string, preferredExt: string): string | null {
  const files = fs
    .readdirSync(dir)
    .map((name) => path.join(dir, name))
    .filter((full) => {
      try {
        const st = fs.statSync(full);
        return st.isFile() && st.size > 0 && !full.endsWith('.part') && !full.endsWith('.ytdl');
      } catch {
        return false;
      }
    });
  if (files.length === 0) return null;
  const exact = files.find((f) => f.toLowerCase().endsWith(`.${preferredExt}`));
  if (exact) return exact;
  files.sort((a, b) => fs.statSync(b).size - fs.statSync(a).size);
  return files[0];
}

function contentTypeForFile(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mkv')) return 'video/x-matroska';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.m4a')) return 'audio/mp4';
  return 'application/octet-stream';
}

export async function POST(req: NextRequest) {
  const auth = await requireAdminApiAuth();
  if (!auth.ok) return auth.response;

  let body: {
    url?: string;
    quality?: DownloadQualityPreset;
    formatId?: string | null;
    startTime?: string | number | null;
    endTime?: string | number | null;
    titleHint?: string;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  let safeUrl: string;
  let startSec: number | null;
  let endSec: number | null;
  try {
    safeUrl = validateMediaUrl(String(body.url || ''));
    startSec = parseTimelineSeconds(body.startTime);
    endSec = parseTimelineSeconds(body.endTime);
    if (startSec !== null && endSec !== null && endSec <= startSec) {
      throw new Error('Timeline end time must be greater than start time.');
    }
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Invalid parameters' },
      { status: 400 }
    );
  }

  const preset: DownloadQualityPreset = body.quality || 'best';
  const { formatArg, sortArg, isAudioOnly, targetExt } = buildFormatSelector(preset, body.formatId);
  const hasTimelineCut = startSec !== null || endSec !== null;

  let ytDlp: string;
  try {
    ytDlp = resolveYtDlpBinary();
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'yt-dlp unavailable' },
      { status: 500 }
    );
  }
  const ffmpeg = resolveFfmpegBinary();
  if (hasTimelineCut && !ffmpeg) {
    return NextResponse.json(
      { error: 'ffmpeg is required for timeline trimming.' },
      { status: 500 }
    );
  }

  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'hackite-media-'));
  let handedToStream = false;

  try {
    const outTemplate = path.join(tmpDir, 'media.%(ext)s');
    const baseArgs: string[] = buildYtDlpBaseArgs([
      '-f',
      formatArg,
      ...(sortArg ? ['-S', sortArg] : []),
      '-o',
      outTemplate,
    ]);

    if (ffmpeg) {
      baseArgs.push('--ffmpeg-location', ffmpeg);
    }
    if (isAudioOnly) {
      baseArgs.push('-x', '--audio-format', targetExt, '--audio-quality', '0');
    } else {
      baseArgs.push('--merge-output-format', 'mp4');
    }

    const runWithFallback = async (args: string[]) => {
      try {
        await runExecFile(ytDlp, args, 180_000, 16 * 1024 * 1024, req.signal);
      } catch (firstErr) {
        if (req.signal.aborted) throw firstErr;
        for (const leftover of fs.readdirSync(tmpDir)) {
          fs.rmSync(path.join(tmpDir, leftover), { force: true, recursive: true });
        }
        // Retry over IPv4 with explicit client fallback for 403 / IPv6 CDN mismatch
        await runExecFile(
          ytDlp,
          ['-4', '--extractor-args', 'youtube:player_client=android_vr,web,tv_simply', ...args],
          180_000,
          16 * 1024 * 1024,
          req.signal
        ).catch(() => {
          throw firstErr;
        });
      }
    };

    let finalPath: string | null = null;

    if (hasTimelineCut) {
      const startStamp = formatSectionTimestamp(startSec ?? 0);
      const endStamp = endSec !== null ? formatSectionTimestamp(endSec) : 'inf';
      // Omit --force-keyframes-at-cuts so ffmpeg uses fast keyframe stream copy instead of full re-encoding
      const sectionArgs = [
        ...baseArgs,
        '--download-sections',
        `*${startStamp}-${endStamp}`,
        '--',
        safeUrl,
      ];

      let sectionFailed = false;
      try {
        await runWithFallback(sectionArgs);
        finalPath = pickDownloadedFile(tmpDir, targetExt);
        if (!finalPath) sectionFailed = true;
      } catch (err) {
        if (req.signal.aborted) throw err;
        sectionFailed = true;
      }

      // Fallback: download source & trim locally via ffmpeg (stream copy first)
      if (sectionFailed && ffmpeg && !req.signal.aborted) {
        for (const leftover of fs.readdirSync(tmpDir)) {
          fs.rmSync(path.join(tmpDir, leftover), { force: true, recursive: true });
        }
        await runWithFallback([...baseArgs, '--', safeUrl]);
        const rawDownloaded = pickDownloadedFile(tmpDir, targetExt);
        if (!rawDownloaded) {
          throw new Error('Failed to download source media for timeline trimming.');
        }

        const trimmedPath = path.join(tmpDir, `trimmed.${targetExt}`);
        const ffArgs: string[] = ['-nostdin', '-y'];
        if (startSec !== null && startSec > 0) {
          ffArgs.push('-ss', String(startSec));
        }
        if (endSec !== null) {
          ffArgs.push('-to', String(endSec));
        }
        ffArgs.push('-i', rawDownloaded);
        if (isAudioOnly) {
          ffArgs.push(
            ...(targetExt === 'mp3'
              ? ['-c:a', 'libmp3lame', '-q:a', '0']
              : ['-c:a', 'copy'])
          );
        } else {
          ffArgs.push('-c', 'copy', '-movflags', '+faststart');
        }
        ffArgs.push(trimmedPath);
        await runExecFile(ffmpeg, ffArgs, 180_000, 16 * 1024 * 1024, req.signal);
        finalPath = pickDownloadedFile(tmpDir, targetExt) || trimmedPath;
      }
    } else {
      await runWithFallback([...baseArgs, '--', safeUrl]);
      finalPath = pickDownloadedFile(tmpDir, targetExt);
    }

    if (!finalPath || !fs.existsSync(/*turbopackIgnore: true*/ finalPath)) {
      throw new Error('Download completed but output file was empty.');
    }

    const stat = await fs.promises.stat(/*turbopackIgnore: true*/ finalPath);
    const actualExt = path.extname(finalPath).replace(/^\./, '') || targetExt;
    const baseName = sanitizeDownloadBaseName(body.titleHint || 'media');
    const clipTag = hasTimelineCut
      ? `_${Math.floor(startSec ?? 0)}s-${endSec !== null ? `${Math.floor(endSec)}s` : 'end'}`
      : '';
    const downloadFileName = `${baseName}${clipTag}.${actualExt}`;

    const cleanup = () => {
      void fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    };

    const nodeStream = fs.createReadStream(/*turbopackIgnore: true*/ finalPath);
    nodeStream.once('close', cleanup);
    nodeStream.once('error', cleanup);
    handedToStream = true;

    const webStream = Readable.toWeb(nodeStream) as unknown as ReadableStream<Uint8Array>;
    return new Response(webStream, {
      status: 200,
      headers: {
        'Content-Type': contentTypeForFile(finalPath),
        'Content-Disposition': `attachment; filename="${downloadFileName}"`,
        'Content-Length': String(stat.size),
        'X-AirLink-Filename': downloadFileName,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    if (!handedToStream) {
      void fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
    const msg =
      err && typeof err === 'object' && 'stderr' in err && typeof err.stderr === 'string' && err.stderr.trim()
        ? err.stderr.trim().split(/\r?\n/).slice(-3).join(' ')
        : err instanceof Error
          ? err.message
          : 'Failed to download media';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
