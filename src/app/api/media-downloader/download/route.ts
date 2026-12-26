import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { NextRequest, NextResponse } from 'next/server';
import { requireAdminApiAuth } from '@/lib/auth/adminAuth';
import {
  buildFormatSelector,
  buildYtDlpBaseArgs,
  ensureFfmpegBinary,
  ensureYtDlpBinary,
  formatFriendlyYtDlpError,
  formatSectionTimestamp,
  getCachedInspect,
  getYtDlpRetryProfiles,
  inspectAndCacheMedia,
  isYouTubeUrl,
  parseTimelineSeconds,
  pickCachedDirectStreams,
  resolveAria2cBinary,
  resolveFfmpegBinary,
  resolveYtDlpCookieArgs,
  runExecFile,
  sanitizeDownloadBaseName,
  validateMediaUrl,
  verifyStreamBundle,
  type DownloadQualityPreset,
} from '@/lib/mediaDownloader';

function formatFfmpegHeaders(hdrs: Record<string, string>): string | null {
  const entries = Object.entries(hdrs).filter(
    ([k, v]) => k.toLowerCase() !== 'accept-encoding' && k.toLowerCase() !== 'host' && v.trim()
  );
  if (entries.length === 0) return null;
  return entries.map(([k, v]) => `${k}: ${v}`).join('\r\n') + '\r\n';
}

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * Spawns `yt-dlp -o -` and waits for the first byte before returning a live Web ReadableStream.
 * If yt-dlp fails before sending any bytes, rejects so the caller can fall back cleanly.
 */
function startDirectStdoutStream(
  ytDlp: string,
  args: string[],
  signal?: AbortSignal
): Promise<ReadableStream<Uint8Array>> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Download cancelled by operator.'));
      return;
    }

    const child = spawn(ytDlp, args, {
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const errChunks: Buffer[] = [];
    let resolved = false;
    let settled = false;

    const killTree = () => {
      if (child.pid) {
        try {
          process.kill(-child.pid, 'SIGKILL');
          return;
        } catch {
          // ignore
        }
      }
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
    };

    const onAbort = () => {
      killTree();
      if (!settled) {
        settled = true;
        reject(new Error('Download cancelled by operator.'));
      }
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    child.stderr?.on('data', (chunk: Buffer) => {
      if (errChunks.length < 32) errChunks.push(chunk);
    });

    let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;
    const webStream = new ReadableStream<Uint8Array>({
      start(controller) {
        streamController = controller;
      },
      cancel() {
        signal?.removeEventListener('abort', onAbort);
        killTree();
      },
    });

    child.stdout?.on('data', (chunk: Buffer) => {
      if (!chunk || chunk.length === 0) return;
      if (!resolved) {
        resolved = true;
        settled = true;
        resolve(webStream);
      }
      try {
        streamController?.enqueue(new Uint8Array(chunk));
      } catch {
        killTree();
      }
    });

    child.on('error', (err) => {
      signal?.removeEventListener('abort', onAbort);
      if (!settled) {
        settled = true;
        reject(err);
      } else {
        try {
          streamController?.error(err);
        } catch {
          // ignore
        }
      }
    });

    child.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort);
      if (!settled) {
        settled = true;
        const stderr = Buffer.concat(errChunks).toString('utf8');
        const err = new Error(`Direct stream exited (${code ?? -1})`) as Error & { stderr?: string };
        err.stderr = stderr;
        reject(err);
        return;
      }
      try {
        streamController?.close();
      } catch {
        // ignore
      }
    });
  });
}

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
    streamBundleToken?: string | null;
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

  const startedAt = Date.now();
  const logs: string[] = [];
  const pushLog = (msg: string) => {
    const line = `[MediaDownloader][download] ${msg}`;
    logs.push(line);
    console.log(line);
  };

  const cookieOverrideB64 = req.headers.get('x-ytdlp-cookies-b64')?.trim() || null;
  const preset: DownloadQualityPreset = body.quality || 'best';
  const hasTimelineCut = startSec !== null || endSec !== null;
  let ffmpeg = resolveFfmpegBinary();
  if (!ffmpeg && (hasTimelineCut || preset === 'audio_mp3' || preset === '1080' || preset === '1440' || preset === '2160' || preset === 'best')) {
    ffmpeg = await ensureFfmpegBinary();
  }
  const aria2c = resolveAria2cBinary();
  const { formatArg, sortArg, isAudioOnly, targetExt } = buildFormatSelector(
    preset,
    body.formatId,
    Boolean(ffmpeg)
  );

  let ytDlp: string;
  try {
    ytDlp = await ensureYtDlpBinary();
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'yt-dlp unavailable';
    console.error(`[MediaDownloader][download] Binary error: ${msg}`);
    return NextResponse.json({ error: msg, logs }, { status: 500 });
  }
  const { source: cookieSource } = resolveYtDlpCookieArgs(cookieOverrideB64);
  pushLog(`url=${safeUrl} preset=${preset} formatId=${body.formatId || 'auto'} ffmpeg=${ffmpeg || 'none'} aria2c=${aria2c || 'none'} cookies=${cookieSource} ytDlp=${ytDlp}`);
  if (hasTimelineCut && !ffmpeg) {
    return NextResponse.json(
      { error: 'ffmpeg binary is unavailable on this server for timeline trimming.', logs },
      { status: 500 }
    );
  }

  const baseName = sanitizeDownloadBaseName(body.titleHint || 'media');
  const clipTag = hasTimelineCut
    ? `_${Math.floor(startSec ?? 0)}s-${endSec !== null ? `${Math.floor(endSec)}s` : 'end'}`
    : '';
  let cachedEntry =
    getCachedInspect(safeUrl) || verifyStreamBundle(body.streamBundleToken, safeUrl);

  // If trimming (e.g. parallel YouTube Shorts batch) and cache is cold, coalesce a single fast inspect
  if (!cachedEntry && hasTimelineCut && ffmpeg) {
    try {
      const warmed = await inspectAndCacheMedia(safeUrl, pushLog, cookieOverrideB64);
      cachedEntry = warmed.entry;
    } catch {
      // Fall back silently to yt-dlp --download-sections
    }
  }

  // ULTRA-FAST PATH: reuse cached direct CDN URLs from inspect (0ms yt-dlp re-extraction!)
  if (cachedEntry && hasTimelineCut && ffmpeg) {
    const picked = pickCachedDirectStreams(cachedEntry, preset, body.formatId, true);
    if (picked && (picked.video || picked.audio)) {
      const trimDur =
        endSec !== null ? Math.max(0.5, endSec - (startSec ?? 0)) : null;
      const ffArgs: string[] = ['-nostdin', '-loglevel', 'error'];

      const pushSeekInput = (url: string, hdrMap: Record<string, string>) => {
        const hdr = formatFfmpegHeaders(hdrMap);
        if (hdr) ffArgs.push('-headers', hdr);
        if (startSec !== null && startSec > 0) {
          ffArgs.push('-ss', String(startSec));
        }
        if (trimDur !== null) {
          ffArgs.push('-t', String(trimDur));
        }
        ffArgs.push('-i', url);
      };

      if (picked.mode === 'mux' && picked.video && picked.audio) {
        pushSeekInput(picked.video.url, picked.video.httpHeaders);
        pushSeekInput(picked.audio.url, picked.audio.httpHeaders);
        ffArgs.push('-map', '0:v:0', '-map', '1:a:0', '-c', 'copy');
      } else {
        const single = picked.video || picked.audio!;
        pushSeekInput(single.url, single.httpHeaders);
        if (picked.ext === 'mp3') {
          ffArgs.push('-vn', '-c:a', 'libmp3lame', '-q:a', '2');
        } else {
          ffArgs.push('-c', 'copy');
        }
      }

      if (picked.ext === 'mp3') {
        ffArgs.push('-f', 'mp3', 'pipe:1');
      } else if (picked.ext === 'webm') {
        ffArgs.push('-f', 'webm', 'pipe:1');
      } else {
        ffArgs.push(
          '-avoid_negative_ts',
          'make_zero',
          '-movflags',
          'frag_keyframe+empty_moov+default_base_moof',
          '-f',
          'mp4',
          'pipe:1'
        );
      }

      pushLog(
        `Direct ffmpeg HTTP-range trim: mode=${picked.mode} start=${startSec ?? 0}s dur=${trimDur ?? 'end'}s ext=${picked.ext}`
      );
      try {
        const webStream = await startDirectStdoutStream(ffmpeg, ffArgs, req.signal);
        const outExt =
          picked.ext === 'm4a'
            ? 'm4a'
            : picked.ext === 'mp3'
              ? 'mp3'
              : picked.ext === 'webm'
                ? 'webm'
                : 'mp4';
        const downloadFileName = `${baseName}${clipTag}.${outExt}`;
        const elapsedMs = Date.now() - startedAt;
        pushLog(`Direct ffmpeg trim streaming started in ${elapsedMs}ms (${downloadFileName})`);
        return new Response(webStream, {
          status: 200,
          headers: {
            'Content-Type':
              outExt === 'mp3'
                ? 'audio/mpeg'
                : outExt === 'm4a'
                  ? 'audio/mp4'
                  : outExt === 'webm'
                    ? 'video/webm'
                    : 'video/mp4',
            'Content-Disposition': `attachment; filename="${downloadFileName}"`,
            'X-AirLink-Filename': downloadFileName,
            'X-Media-Mode': 'direct-ffmpeg-trim',
            'X-Media-Attempt': cachedEntry.attempt || 'cached',
            'X-Media-Duration-Ms': String(elapsedMs),
            'Cache-Control': 'no-store',
          },
        });
      } catch (trimErr) {
        if (req.signal.aborted) {
          return NextResponse.json({ error: 'Download cancelled by operator.', logs }, { status: 499 });
        }
        pushLog(
          `Direct ffmpeg trim failed, falling back to yt-dlp sections: ${
            trimErr instanceof Error ? trimErr.message : String(trimErr)
          }`
        );
      }
    }
  }

  if (cachedEntry && !hasTimelineCut) {
    const picked = pickCachedDirectStreams(cachedEntry, preset, body.formatId, Boolean(ffmpeg));
    if (picked?.mode === 'single') {
      const target = picked.video || picked.audio;
      if (target) {
        pushLog(`Direct CDN fetch (no yt-dlp re-run): format=${target.formatId} ext=${picked.ext}`);
        try {
          const cdnRes = await fetch(target.url, {
            headers: target.httpHeaders,
            signal: req.signal,
          });
          if (cdnRes.ok && cdnRes.body) {
            const downloadFileName = `${baseName}.${picked.ext}`;
            const headers: Record<string, string> = {
              'Content-Type':
                picked.ext === 'm4a'
                  ? 'audio/mp4'
                  : picked.ext === 'webm'
                    ? 'video/webm'
                    : 'video/mp4',
              'Content-Disposition': `attachment; filename="${downloadFileName}"`,
              'X-AirLink-Filename': downloadFileName,
              'X-Media-Mode': 'direct-cdn',
              'X-Media-Attempt': cachedEntry.attempt || 'cached',
              'X-Media-Duration-Ms': String(Date.now() - startedAt),
              'Cache-Control': 'no-store',
            };
            const cl = cdnRes.headers.get('content-length');
            if (cl) headers['Content-Length'] = cl;
            pushLog(`Direct CDN streaming started in ${Date.now() - startedAt}ms (len=${cl || 'unknown'})`);
            return new Response(cdnRes.body, { status: 200, headers });
          }
          pushLog(`Direct CDN returned HTTP ${cdnRes.status}, falling back`);
        } catch (cdnErr) {
          if (req.signal.aborted) {
            return NextResponse.json({ error: 'Download cancelled by operator.', logs }, { status: 499 });
          }
          pushLog(`Direct CDN error: ${cdnErr instanceof Error ? cdnErr.message : String(cdnErr)}`);
        }
      }
    } else if (picked?.mode === 'mux' && picked.video && picked.audio && ffmpeg) {
      // Pipe live fragmented MP4 directly from two CDN URLs via ffmpeg (zero yt-dlp spawn, zero temp disk wait!)
      const ffArgs: string[] = ['-nostdin', '-loglevel', 'error'];
      const vHdr = formatFfmpegHeaders(picked.video.httpHeaders);
      if (vHdr) ffArgs.push('-headers', vHdr);
      ffArgs.push('-i', picked.video.url);
      const aHdr = formatFfmpegHeaders(picked.audio.httpHeaders);
      if (aHdr) ffArgs.push('-headers', aHdr);
      ffArgs.push(
        '-i',
        picked.audio.url,
        '-map',
        '0:v:0',
        '-map',
        '1:a:0',
        '-c',
        'copy',
        '-movflags',
        'frag_keyframe+empty_moov+default_base_moof',
        '-f',
        'mp4',
        'pipe:1'
      );
      pushLog(`Direct ffmpeg mux stream: video=${picked.video.formatId} (${picked.video.height}p) + audio=${picked.audio.formatId}`);
      try {
        const webStream = await startDirectStdoutStream(ffmpeg, ffArgs, req.signal);
        const downloadFileName = `${baseName}.mp4`;
        const elapsedMs = Date.now() - startedAt;
        pushLog(`Direct ffmpeg mux streaming started in ${elapsedMs}ms`);
        return new Response(webStream, {
          status: 200,
          headers: {
            'Content-Type': 'video/mp4',
            'Content-Disposition': `attachment; filename="${downloadFileName}"`,
            'X-AirLink-Filename': downloadFileName,
            'X-Media-Mode': 'direct-ffmpeg-mux',
            'X-Media-Attempt': cachedEntry.attempt || 'cached',
            'X-Media-Duration-Ms': String(elapsedMs),
            'Cache-Control': 'no-store',
          },
        });
      } catch (muxErr) {
        if (req.signal.aborted) {
          return NextResponse.json({ error: 'Download cancelled by operator.', logs }, { status: 499 });
        }
        pushLog(`Direct ffmpeg mux failed, falling back: ${muxErr instanceof Error ? muxErr.message : String(muxErr)}`);
      }
    }
  }

  const profiles = getYtDlpRetryProfiles(safeUrl);

  // Fast-path live streaming (-o -) when no timeline trim & single-file format (instant start, 0 disk wait)
  const canTryFastStream =
    !hasTimelineCut &&
    (!ffmpeg ||
      preset === 'audio_m4a' ||
      preset === '480' ||
      (!isYouTubeUrl(safeUrl) && !isAudioOnly && preset !== 'audio_mp3'));

  if (canTryFastStream && !body.formatId) {
    const fastFormat =
      preset === 'audio_m4a'
        ? 'bestaudio[ext=m4a]/bestaudio/best'
        : preset === '480' || preset === '720'
          ? `best[height<=${preset}][ext=mp4]/best[height<=${preset}]/best[ext=mp4]/best`
          : 'best[ext=mp4]/best';
    const streamArgs = buildYtDlpBaseArgs([
      '-f',
      fastFormat,
      '-o',
      '-',
      '--',
      safeUrl,
    ], cookieOverrideB64);
    pushLog(`Fast-stream attempt: ${ytDlp} ${streamArgs.join(' ')}`);
    try {
      const webStream = await startDirectStdoutStream(ytDlp, streamArgs, req.signal);
      const streamExt = preset === 'audio_m4a' ? 'm4a' : 'mp4';
      const downloadFileName = `${baseName}.${streamExt}`;
      const elapsedMs = Date.now() - startedAt;
      pushLog(`Fast-stream started in ${elapsedMs}ms (${downloadFileName})`);
      return new Response(webStream, {
        status: 200,
        headers: {
          'Content-Type': streamExt === 'm4a' ? 'audio/mp4' : 'video/mp4',
          'Content-Disposition': `attachment; filename="${downloadFileName}"`,
          'X-AirLink-Filename': downloadFileName,
          'X-Media-Mode': 'direct-stream',
          'X-Media-Attempt': 'fast-default',
          'X-Media-Duration-Ms': String(elapsedMs),
          'Cache-Control': 'no-store',
        },
      });
    } catch (streamErr) {
      if (req.signal.aborted) {
        return NextResponse.json({ error: 'Download cancelled by operator.', logs }, { status: 499 });
      }
      const errSnippet =
        streamErr && typeof streamErr === 'object' && 'stderr' in streamErr && typeof streamErr.stderr === 'string'
          ? streamErr.stderr.trim().split(/\r?\n/).slice(-2).join(' | ')
          : streamErr instanceof Error
            ? streamErr.message
            : String(streamErr);
      pushLog(`Fast-stream fallback triggered: ${errSnippet}`);
    }
  }

  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'hackite-media-'));
  let handedToStream = false;
  let usedAttempt = 'default';

  try {
    const outTemplate = path.join(tmpDir, 'media.%(ext)s');
    const baseArgs: string[] = buildYtDlpBaseArgs([
      '-f',
      formatArg,
      ...(sortArg ? ['-S', sortArg] : []),
      '-o',
      outTemplate,
    ], cookieOverrideB64);

    if (ffmpeg) {
      baseArgs.push('--ffmpeg-location', ffmpeg);
    }
    if (aria2c && !hasTimelineCut) {
      baseArgs.push(
        '--downloader',
        aria2c,
        '--downloader-args',
        'aria2c:-x16 -s16 -k1M -j8 --file-allocation=none --console-log-level=error --summary-interval=0'
      );
    }
    if (isAudioOnly) {
      baseArgs.push('-x', '--audio-format', targetExt, '--audio-quality', '0');
    } else {
      baseArgs.push('--merge-output-format', 'mp4');
    }

    const runWithFallback = async (tailArgs: string[]) => {
      let lastErr: unknown = null;
      for (const profile of profiles) {
        if (req.signal.aborted) throw new Error('Download cancelled by operator.');
        for (const leftover of fs.readdirSync(tmpDir)) {
          fs.rmSync(path.join(tmpDir, leftover), { force: true, recursive: true });
        }
        const attemptArgs = [...profile.extraArgs, ...baseArgs, ...tailArgs];
        pushLog(`Attempt "${profile.label}": ${ytDlp} ${attemptArgs.join(' ')}`);
        try {
          await runExecFile(ytDlp, attemptArgs, 180_000, 16 * 1024 * 1024, req.signal);
          usedAttempt = profile.label;
          pushLog(`Attempt "${profile.label}" succeeded in ${Date.now() - startedAt}ms`);
          return;
        } catch (err) {
          lastErr = err;
          if (req.signal.aborted) throw err;
          const errSnippet =
            err && typeof err === 'object' && 'stderr' in err && typeof err.stderr === 'string'
              ? err.stderr.trim().split(/\r?\n/).slice(-3).join(' | ')
              : err instanceof Error
                ? err.message
                : String(err);
          pushLog(`Attempt "${profile.label}" failed: ${errSnippet}`);
        }
      }
      throw lastErr || new Error('All yt-dlp download strategies failed.');
    };

    let finalPath: string | null = null;

    if (hasTimelineCut) {
      const startStamp = formatSectionTimestamp(startSec ?? 0);
      const endStamp = endSec !== null ? formatSectionTimestamp(endSec) : 'inf';
      // Omit --force-keyframes-at-cuts so ffmpeg uses fast keyframe stream copy instead of full re-encoding
      const sectionArgs = [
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
        await runWithFallback(['--', safeUrl]);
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
      await runWithFallback(['--', safeUrl]);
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
    const elapsedMs = Date.now() - startedAt;
    pushLog(`Serving ${downloadFileName} (${stat.size} bytes) mode=${hasTimelineCut ? 'trim' : 'temp-file'} attempt=${usedAttempt} elapsed=${elapsedMs}ms`);
    return new Response(webStream, {
      status: 200,
      headers: {
        'Content-Type': contentTypeForFile(finalPath),
        'Content-Disposition': `attachment; filename="${downloadFileName}"`,
        'Content-Length': String(stat.size),
        'X-AirLink-Filename': downloadFileName,
        'X-Media-Mode': hasTimelineCut ? 'trim' : 'temp-file',
        'X-Media-Attempt': usedAttempt,
        'X-Media-Duration-Ms': String(elapsedMs),
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    if (!handedToStream) {
      void fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
    const rawMsg =
      err && typeof err === 'object' && 'stderr' in err && typeof err.stderr === 'string' && err.stderr.trim()
        ? err.stderr.trim().split(/\r?\n/).slice(-3).join(' ')
        : err instanceof Error
          ? err.message
          : 'Failed to download media';
    const msg = formatFriendlyYtDlpError(rawMsg);
    console.error(`[MediaDownloader][download] FAILED: ${rawMsg}`);
    return NextResponse.json({ error: msg, logs }, { status: 500 });
  }
}
