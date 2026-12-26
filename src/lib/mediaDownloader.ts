import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

export type DownloadQualityPreset =
  | 'best'
  | '2160'
  | '1440'
  | '1080'
  | '720'
  | '480'
  | 'audio_mp3'
  | 'audio_m4a';

export interface InspectedMediaFormat {
  formatId: string;
  ext: string;
  height: number | null;
  width: number | null;
  fps: number | null;
  vcodec: string;
  acodec: string;
  filesizeBytes: number | null;
  tbrKbps: number | null;
  hasVideo: boolean;
  hasAudio: boolean;
  label: string;
}

export interface InspectedMediaInfo {
  id: string;
  title: string;
  uploader: string;
  platform: string;
  webpageUrl: string;
  thumbnail: string | null;
  durationSec: number | null;
  viewCount: number | null;
  uploadDate: string | null;
  isLive: boolean;
  maxHeight: number | null;
  formats: InspectedMediaFormat[];
  estimatedSizes: Partial<Record<DownloadQualityPreset, number | null>>;
  diskFreeBytes: number | null;
}

export interface CachedDirectFormat {
  formatId: string;
  ext: string;
  height: number | null;
  vcodec: string;
  acodec: string;
  hasVideo: boolean;
  hasAudio: boolean;
  tbrKbps: number | null;
  filesizeBytes: number | null;
  url: string;
  httpHeaders: Record<string, string>;
}

export interface CachedInspectEntry {
  ts: number;
  info: InspectedMediaInfo;
  attempt: string;
  directFormats: CachedDirectFormat[];
}

const INSPECT_CACHE_TTL_MS = 5 * 60_000;
const globalCacheKey = '__hackiteMediaInspectCache';
type GlobalWithCache = typeof globalThis & {
  [globalCacheKey]?: Map<string, CachedInspectEntry>;
};

function getInspectCacheMap(): Map<string, CachedInspectEntry> {
  const g = globalThis as GlobalWithCache;
  if (!g[globalCacheKey]) {
    g[globalCacheKey] = new Map<string, CachedInspectEntry>();
  }
  return g[globalCacheKey]!;
}

export function getCachedInspect(url: string): CachedInspectEntry | null {
  const map = getInspectCacheMap();
  const entry = map.get(url);
  if (!entry) return null;
  if (Date.now() - entry.ts > INSPECT_CACHE_TTL_MS) {
    map.delete(url);
    return null;
  }
  return entry;
}

export function setCachedInspect(url: string, entry: CachedInspectEntry): void {
  const map = getInspectCacheMap();
  if (map.size >= 50) {
    const oldest = map.keys().next().value;
    if (oldest) map.delete(oldest);
  }
  map.set(url, entry);
}

export function pickCachedDirectStreams(
  entry: CachedInspectEntry,
  preset: DownloadQualityPreset,
  explicitFormatId?: string | null,
  hasFfmpeg = true
): {
  mode: 'single' | 'mux';
  video?: CachedDirectFormat;
  audio?: CachedDirectFormat;
  ext: 'mp4' | 'm4a' | 'mp3' | 'webm';
} | null {
  const usable = entry.directFormats.filter(
    (f) => f.url.startsWith('https://') || f.url.startsWith('http://')
  );
  if (usable.length === 0) return null;

  const isH264 = (f: CachedDirectFormat) => /avc|h264/i.test(f.vcodec);
  const isAac = (f: CachedDirectFormat) => /mp4a|aac/i.test(f.acodec);

  if (explicitFormatId) {
    const target = usable.find((f) => f.formatId === explicitFormatId.trim());
    if (!target) return null;
    if (target.hasVideo && target.hasAudio) {
      return { mode: 'single', video: target, ext: target.ext === 'webm' ? 'webm' : 'mp4' };
    }
    if (target.hasVideo && hasFfmpeg) {
      const audio = [...usable]
        .filter((f) => !f.hasVideo && f.hasAudio)
        .sort((a, b) => (isAac(b) ? 1 : 0) - (isAac(a) ? 1 : 0) || (b.tbrKbps ?? 0) - (a.tbrKbps ?? 0))[0];
      if (audio) return { mode: 'mux', video: target, audio, ext: 'mp4' };
    }
    if (!target.hasVideo && target.hasAudio) {
      return { mode: 'single', audio: target, ext: target.ext === 'm4a' ? 'm4a' : 'mp4' };
    }
    return null;
  }

  const audioCandidates = [...usable]
    .filter((f) => !f.hasVideo && f.hasAudio)
    .sort((a, b) => (isAac(b) ? 1 : 0) - (isAac(a) ? 1 : 0) || (b.ext === 'm4a' ? 1 : 0) - (a.ext === 'm4a' ? 1 : 0) || (b.tbrKbps ?? 0) - (a.tbrKbps ?? 0));

  if (preset === 'audio_m4a') {
    const a = audioCandidates.find((f) => f.ext === 'm4a' || isAac(f)) || audioCandidates[0];
    return a ? { mode: 'single', audio: a, ext: 'm4a' } : null;
  }
  if (preset === 'audio_mp3') {
    const a = audioCandidates[0];
    return a && hasFfmpeg ? { mode: 'single', audio: a, ext: 'mp3' } : null;
  }

  const maxH = preset === 'best' ? 99999 : Number(preset);
  const muxed = usable
    .filter((f) => f.hasVideo && f.hasAudio && (f.height ?? 0) <= maxH)
    .sort((a, b) => (b.height ?? 0) - (a.height ?? 0) || (isH264(b) ? 1 : 0) - (isH264(a) ? 1 : 0) || (b.tbrKbps ?? 0) - (a.tbrKbps ?? 0));

  if (!hasFfmpeg) {
    const bestMuxed = muxed[0];
    return bestMuxed ? { mode: 'single', video: bestMuxed, ext: bestMuxed.ext === 'webm' ? 'webm' : 'mp4' } : null;
  }

  const videoOnly = usable
    .filter((f) => f.hasVideo && !f.hasAudio && (f.height ?? 0) <= maxH)
    .sort((a, b) => (b.height ?? 0) - (a.height ?? 0) || (isH264(b) ? 1 : 0) - (isH264(a) ? 1 : 0) || (b.tbrKbps ?? 0) - (a.tbrKbps ?? 0));

  const bestMuxed = muxed[0];
  const bestVideo = videoOnly[0];

  // Prefer single muxed file whenever it matches or beats DASH height (instant CDN pass-through!)
  if (bestMuxed && (!bestVideo || (bestMuxed.height ?? 0) >= (bestVideo.height ?? 0))) {
    return { mode: 'single', video: bestMuxed, ext: bestMuxed.ext === 'webm' ? 'webm' : 'mp4' };
  }
  if (bestVideo && audioCandidates[0]) {
    // Only use H.264/AAC or compatible MP4 mux streams for fast fragmented MP4 copy
    const h264SameRes = videoOnly.find((v) => v.height === bestVideo.height && isH264(v));
    const chosenVideo = h264SameRes || bestVideo;
    const chosenAudio = audioCandidates.find((a) => isAac(a) || a.ext === 'm4a') || audioCandidates[0];
    if (isH264(chosenVideo) && (isAac(chosenAudio) || chosenAudio.ext === 'm4a')) {
      return { mode: 'mux', video: chosenVideo, audio: chosenAudio, ext: 'mp4' };
    }
  }
  if (bestMuxed) {
    return { mode: 'single', video: bestMuxed, ext: bestMuxed.ext === 'webm' ? 'webm' : 'mp4' };
  }
  return null;
}

const PRIVATE_HOSTNAME_RE = /^(localhost|.*\.local|.*\.internal)$/i;

function isPrivateIp(host: string): boolean {
  const clean = host.replace(/^\[|\]$/g, '');
  const ipVer = net.isIP(clean);
  if (ipVer === 4) {
    const parts = clean.split('.').map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    return false;
  }
  if (ipVer === 6) {
    const lower = clean.toLowerCase();
    return (
      lower === '::1' ||
      lower === '::' ||
      lower.startsWith('fe80:') ||
      lower.startsWith('fc') ||
      lower.startsWith('fd')
    );
  }
  return false;
}

export function validateMediaUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error('Media URL is required.');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid URL format. Include https://...');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are supported.');
  }
  const host = parsed.hostname.toLowerCase();
  if (!host || PRIVATE_HOSTNAME_RE.test(host) || isPrivateIp(host)) {
    throw new Error('Local or private network URLs are blocked.');
  }
  return parsed.toString();
}

export function parseTimelineSeconds(input?: string | number | null): number | null {
  if (input === undefined || input === null) return null;
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input < 0) {
      throw new Error('Timeline timestamp must be non-negative.');
    }
    return input;
  }
  const trimmed = input.trim();
  if (!trimmed) return null;

  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const sec = Number(trimmed);
    if (!Number.isFinite(sec) || sec < 0) throw new Error('Invalid seconds value.');
    return sec;
  }

  const parts = trimmed.split(':');
  if (parts.length < 2 || parts.length > 3) {
    throw new Error(`Invalid timestamp "${trimmed}". Use MM:SS, HH:MM:SS, or seconds.`);
  }
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) {
    throw new Error(`Invalid timestamp "${trimmed}".`);
  }
  if (parts.length === 2) {
    return nums[0] * 60 + nums[1];
  }
  return nums[0] * 3600 + nums[1] * 60 + nums[2];
}

export function formatSectionTimestamp(totalSec: number): string {
  const safe = Math.max(0, totalSec);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const sInt = Math.floor(s);
  const ms = Math.round((s - sInt) * 1000);
  const base = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sInt).padStart(2, '0')}`;
  return ms > 0 ? `${base}.${String(ms).padStart(3, '0')}` : base;
}

export function sanitizeDownloadBaseName(raw: string): string {
  const cleaned = raw
    .normalize('NFKD')
    .replace(/[^\w\s.-]/g, '')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 72);
  return cleaned || 'hackite_media';
}

export function findBinary(candidates: string[]): string | null {
  for (const c of candidates) {
    if (path.isAbsolute(c) && fs.existsSync(c)) return c;
  }
  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    for (const c of candidates) {
      if (path.isAbsolute(c)) continue;
      const full = path.join(dir, c);
      if (fs.existsSync(full)) return full;
    }
  }
  return null;
}

export function resolveYtDlpBinary(): string {
  const envBin = process.env.YTDLP_BIN?.trim();
  const localBin = path.join(os.homedir(), '.local', 'bin', 'yt-dlp');
  const tmpBin = path.join(os.tmpdir(), 'hackite-bin', 'yt-dlp');
  const bin = findBinary([
    ...(envBin ? [envBin] : []),
    localBin,
    '/usr/local/bin/yt-dlp',
    'yt-dlp',
    '/usr/bin/yt-dlp',
    tmpBin,
  ]);
  if (!bin) {
    throw new Error('yt-dlp binary is not installed on the server.');
  }
  return bin;
}

let ytDlpBootstrapPromise: Promise<string> | null = null;

/**
 * Resolves yt-dlp from system/env paths, or automatically bootstraps the official
 * standalone Linux binary into os.tmpdir()/hackite-bin/yt-dlp on serverless hosts (e.g. Vercel).
 */
export async function ensureYtDlpBinary(): Promise<string> {
  try {
    return resolveYtDlpBinary();
  } catch {
    // Not installed on host PATH — bootstrap standalone binary into /tmp
  }

  if (ytDlpBootstrapPromise) return ytDlpBootstrapPromise;

  ytDlpBootstrapPromise = (async () => {
    const binDir = path.join(os.tmpdir(), 'hackite-bin');
    const dest = path.join(binDir, 'yt-dlp');
    if (fs.existsSync(dest)) {
      try {
        const st = fs.statSync(dest);
        if (st.size > 1_000_000) {
          fs.chmodSync(dest, 0o755);
          console.log(`[MediaDownloader] Using cached yt-dlp binary: ${dest}`);
          return dest;
        }
      } catch {
        // re-download
      }
    }

    await fs.promises.mkdir(binDir, { recursive: true });
    const arch = process.arch === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux';
    const downloadUrl = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${arch}`;
    console.log(`[MediaDownloader] Downloading standalone yt-dlp binary from ${downloadUrl}`);

    const res = await fetch(downloadUrl, {
      redirect: 'follow',
      signal: AbortSignal.timeout(45_000),
    });
    if (!res.ok || !res.body) {
      throw new Error(`Failed to auto-install yt-dlp binary (HTTP ${res.status}).`);
    }

    const tmpPart = `${dest}.${Date.now()}.part`;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength < 1_000_000) {
      throw new Error('Downloaded yt-dlp binary was incomplete.');
    }
    await fs.promises.writeFile(tmpPart, buf);
    await fs.promises.chmod(tmpPart, 0o755);
    await fs.promises.rename(tmpPart, dest);
    console.log(`[MediaDownloader] Installed yt-dlp binary (${buf.byteLength} bytes) at ${dest}`);
    return dest;
  })().finally(() => {
    ytDlpBootstrapPromise = null;
  });

  return ytDlpBootstrapPromise;
}

export function isYouTubeUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host === 'youtu.be' || host.endsWith('.youtube.com') || host === 'youtube.com' || host === 'music.youtube.com';
  } catch {
    return false;
  }
}

export interface YtDlpRetryProfile {
  label: string;
  extraArgs: string[];
}

export function getYtDlpRetryProfiles(targetUrl: string): YtDlpRetryProfile[] {
  if (!isYouTubeUrl(targetUrl)) {
    return [
      { label: 'default', extraArgs: [] },
      { label: 'ipv4-no-check', extraArgs: ['-4'] },
    ];
  }
  return [
    {
      label: 'yt-default-node',
      extraArgs: [],
    },
    {
      label: 'yt-tv-web-ejs',
      extraArgs: [
        '--extractor-args',
        'youtube:player_client=tv,web,default',
        '--remote-components',
        'ejs:github',
      ],
    },
    {
      label: 'yt-safari-mweb-ejs',
      extraArgs: [
        '--extractor-args',
        'youtube:player_client=web_safari,mweb,android_vr',
        '--remote-components',
        'ejs:github',
      ],
    },
    {
      label: 'yt-android-vr-ejs',
      extraArgs: [
        '--extractor-args',
        'youtube:player_client=android_vr,web_embedded',
        '--remote-components',
        'ejs:github',
      ],
    },
  ];
}

export function resolveYtDlpCookieArgs(): { args: string[]; source: string } {
  const cookiesFile = process.env.YTDLP_COOKIES_FILE?.trim();
  if (cookiesFile && fs.existsSync(cookiesFile)) {
    try {
      // Copy into writable tmpdir so yt-dlp can update session cookies without read-only FS errors
      const tmpCopy = path.join(os.tmpdir(), 'hackite-ytdlp-cookies.txt');
      fs.copyFileSync(cookiesFile, tmpCopy);
      fs.chmodSync(tmpCopy, 0o600);
      return { args: ['--cookies', tmpCopy], source: 'env-file' };
    } catch {
      return { args: ['--cookies', cookiesFile], source: 'env-file-ro' };
    }
  }

  const cookiesB64 = process.env.YTDLP_COOKIES_B64?.trim();
  if (cookiesB64) {
    try {
      const decoded = Buffer.from(cookiesB64, 'base64').toString('utf8');
      if (decoded.includes('\t') || decoded.includes('# Netscape')) {
        const tmpFile = path.join(os.tmpdir(), 'hackite-ytdlp-cookies.txt');
        fs.writeFileSync(tmpFile, decoded, { mode: 0o600 });
        return { args: ['--cookies', tmpFile], source: 'env-b64' };
      }
    } catch {
      // ignore invalid base64
    }
  }

  const defaultLocal = path.join(os.homedir(), '.config', 'hackite', 'youtube-cookies.txt');
  if (fs.existsSync(defaultLocal)) {
    return { args: ['--cookies', defaultLocal], source: 'local-file' };
  }

  const browser = process.env.YTDLP_COOKIES_FROM_BROWSER?.trim();
  if (browser && /^[a-z0-9_-]{2,24}(:[a-z0-9_-]{1,32})?$/i.test(browser)) {
    return { args: ['--cookies-from-browser', browser], source: `browser:${browser}` };
  }

  return { args: [], source: 'none' };
}

export function buildYtDlpBaseArgs(extra: string[] = []): string[] {
  const cacheDir = path.join(os.tmpdir(), 'hackite-ytdlp-cache');
  const { args: cookieArgs } = resolveYtDlpCookieArgs();
  const args: string[] = [
    '-4',
    '--no-warnings',
    '--no-playlist',
    '--cache-dir',
    cacheDir,
    '--socket-timeout',
    '15',
    '--retries',
    '3',
    '--fragment-retries',
    '5',
    '--concurrent-fragments',
    '8',
    ...cookieArgs,
  ];
  if (process.execPath && fs.existsSync(/*turbopackIgnore: true*/ process.execPath)) {
    args.push('--js-runtimes', `node:${process.execPath}`);
  }
  return [...args, ...extra];
}

export function formatFriendlyYtDlpError(rawMsg: string): string {
  if (/sign in to confirm you.?re not a bot/i.test(rawMsg)) {
    const { source } = resolveYtDlpCookieArgs();
    return source === 'none'
      ? 'YouTube flagged the server IP for verification. Set YTDLP_COOKIES_B64 (base64 Netscape cookies.txt) in your deployment environment variables and redeploy/restart.'
      : `YouTube rejected the configured cookies (${source}) with a bot verification check. Export fresh YouTube cookies.txt from a logged-in incognito browser and update YTDLP_COOKIES_B64.`;
  }
  return rawMsg;
}

export async function getTempDiskFreeBytes(): Promise<number | null> {
  try {
    const stats = await fs.promises.statfs(os.tmpdir());
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return null;
  }
}

export function resolveFfmpegBinary(): string | null {
  const envBin = process.env.FFMPEG_BIN?.trim();
  const tmpBin = path.join(os.tmpdir(), 'hackite-bin', 'ffmpeg');
  return findBinary([
    ...(envBin ? [envBin] : []),
    '/usr/bin/ffmpeg',
    '/usr/local/bin/ffmpeg',
    'ffmpeg',
    tmpBin,
  ]);
}

export function resolveAria2cBinary(): string | null {
  const envBin = process.env.ARIA2C_BIN?.trim();
  return findBinary([
    ...(envBin ? [envBin] : []),
    '/usr/bin/aria2c',
    '/usr/local/bin/aria2c',
    'aria2c',
  ]);
}

export function buildFormatSelector(
  preset: DownloadQualityPreset,
  explicitFormatId?: string | null,
  hasFfmpeg = true
): {
  formatArg: string;
  sortArg: string | null;
  isAudioOnly: boolean;
  targetExt: 'mp4' | 'mp3' | 'm4a';
} {
  if (explicitFormatId && /^[a-zA-Z0-9.+_-]{1,32}$/.test(explicitFormatId.trim())) {
    const cleanId = explicitFormatId.trim();
    return {
      formatArg: hasFfmpeg
        ? `${cleanId}+bestaudio[ext=m4a]/${cleanId}+bestaudio/${cleanId}/best`
        : `${cleanId}/best[ext=mp4]/best`,
      sortArg: null,
      isAudioOnly: preset === 'audio_mp3' || preset === 'audio_m4a',
      targetExt: preset === 'audio_mp3' ? 'mp3' : preset === 'audio_m4a' ? 'm4a' : 'mp4',
    };
  }
  switch (preset) {
    case 'audio_mp3':
      return {
        formatArg: hasFfmpeg ? 'bestaudio/best' : 'bestaudio[ext=m4a]/bestaudio/best',
        sortArg: null,
        isAudioOnly: true,
        targetExt: hasFfmpeg ? 'mp3' : 'm4a',
      };
    case 'audio_m4a':
      return {
        formatArg: 'bestaudio[ext=m4a]/bestaudio/best',
        sortArg: null,
        isAudioOnly: true,
        targetExt: 'm4a',
      };
    case '2160':
    case '1440':
    case '1080':
    case '720':
    case '480':
      return {
        formatArg: hasFfmpeg
          ? `bestvideo[height<=${preset}]+bestaudio/best[height<=${preset}]/best`
          : `best[height<=${preset}][ext=mp4]/best[height<=${preset}]/best[ext=mp4]/best`,
        sortArg: `res:${preset},proto:https,vcodec:h264,acodec:aac,ext:mp4:m4a`,
        isAudioOnly: false,
        targetExt: 'mp4',
      };
    case 'best':
    default:
      return {
        formatArg: hasFfmpeg
          ? 'bestvideo+bestaudio/best'
          : 'best[ext=mp4]/best',
        sortArg: 'res,proto:https,vcodec:h264,acodec:aac,ext:mp4:m4a',
        isAudioOnly: false,
        targetExt: 'mp4',
      };
  }
}

export async function runExecFile(
  bin: string,
  args: string[],
  timeoutMs = 240_000,
  maxBuffer = 16 * 1024 * 1024,
  signal?: AbortSignal
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Download cancelled by operator.'));
      return;
    }

    const child = spawn(bin, args, {
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdoutLen = 0;
    let stderrLen = 0;
    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    let settled = false;

    const killTree = () => {
      if (child.pid) {
        try {
          process.kill(-child.pid, 'SIGKILL');
          return;
        } catch {
          // fallback to direct kill
        }
      }
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
    };

    const cleanupListeners = () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      killTree();
      reject(new Error('Download cancelled by operator.'));
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      killTree();
      const stderrText = Buffer.concat(errChunks).toString('utf8');
      const err = new Error(`Timed out after ${Math.round(timeoutMs / 1000)}s`) as Error & {
        stderr?: string;
      };
      err.stderr = stderrText;
      reject(err);
    }, timeoutMs);

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdoutLen < maxBuffer) {
        outChunks.push(chunk);
        stdoutLen += chunk.length;
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderrLen < maxBuffer) {
        errChunks.push(chunk);
        stderrLen += chunk.length;
      }
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      killTree();
      reject(err);
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      const stdout = Buffer.concat(outChunks).toString('utf8');
      const stderr = Buffer.concat(errChunks).toString('utf8');
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        const err = new Error(`Process exited with code ${code ?? -1}`) as Error & {
          stderr?: string;
        };
        err.stderr = stderr;
        reject(err);
      }
    });
  });
}
