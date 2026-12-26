import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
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

export function resolveYtDlpCookieArgs(overrideCookiesB64?: string | null): {
  args: string[];
  source: string;
} {
  const overrideClean = overrideCookiesB64?.trim();
  if (overrideClean) {
    try {
      const decoded = Buffer.from(overrideClean, 'base64').toString('utf8');
      if (decoded.includes('\t') || decoded.includes('# Netscape')) {
        const tmpFile = path.join(os.tmpdir(), 'hackite-ytdlp-cookies-req.txt');
        fs.writeFileSync(tmpFile, decoded, { mode: 0o600 });
        return { args: ['--cookies', tmpFile], source: 'request-cookies' };
      }
    } catch {
      // ignore invalid base64
    }
  }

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

export function buildYtDlpBaseArgs(
  extra: string[] = [],
  overrideCookiesB64?: string | null
): string[] {
  const cacheDir = path.join(os.tmpdir(), 'hackite-ytdlp-cache');
  const { args: cookieArgs } = resolveYtDlpCookieArgs(overrideCookiesB64);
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

let ffmpegBootstrapPromise: Promise<string | null> | null = null;

/**
 * Resolves ffmpeg from host paths, or automatically bootstraps a static Linux
 * binary into os.tmpdir()/hackite-bin/ffmpeg on serverless deployments (e.g. Vercel).
 */
export async function ensureFfmpegBinary(): Promise<string | null> {
  const existing = resolveFfmpegBinary();
  if (existing) return existing;
  if (ffmpegBootstrapPromise) return ffmpegBootstrapPromise;

  ffmpegBootstrapPromise = (async () => {
    const binDir = path.join(os.tmpdir(), 'hackite-bin');
    const dest = path.join(binDir, 'ffmpeg');
    if (fs.existsSync(dest)) {
      try {
        if (fs.statSync(dest).size > 5_000_000) {
          fs.chmodSync(dest, 0o755);
          return dest;
        }
      } catch {
        // re-download
      }
    }

    try {
      await fs.promises.mkdir(binDir, { recursive: true });
      const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
      const url = `https://github.com/eugeneware/ffmpeg-static/releases/latest/download/ffmpeg-linux-${arch}`;
      console.log(`[MediaDownloader] Downloading static ffmpeg binary from ${url}`);
      const res = await fetch(url, {
        redirect: 'follow',
        signal: AbortSignal.timeout(45_000),
      });
      if (!res.ok) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength < 5_000_000) return null;
      const tmpPart = `${dest}.${Date.now()}.part`;
      await fs.promises.writeFile(tmpPart, buf);
      await fs.promises.chmod(tmpPart, 0o755);
      await fs.promises.rename(tmpPart, dest);
      console.log(`[MediaDownloader] Installed static ffmpeg (${buf.byteLength} bytes) at ${dest}`);
      return dest;
    } catch (err) {
      console.warn(
        `[MediaDownloader] Optional ffmpeg bootstrap skipped: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
      return null;
    }
  })().finally(() => {
    ffmpegBootstrapPromise = null;
  });

  return ffmpegBootstrapPromise;
}

function getStreamBundleSecret(): string {
  return (
    process.env.ADMIN_SESSION_SECRET?.trim() ||
    process.env.AIRLINK_RELAY_CONTROL_TOKEN?.trim() ||
    'hackite-dev-session-secret-change-in-production'
  );
}

/**
 * Signs a compact stateless token carrying pre-extracted direct CDN stream URLs
 * so separate serverless Lambda invocations (analyze -> parallel download) share
 * cached streams without database overhead or SSRF risk.
 */
export function signStreamBundle(entry: CachedInspectEntry): string {
  const usable = entry.directFormats
    .filter((f) => f.url.startsWith('https://') || f.url.startsWith('http://'))
    .slice(0, 14);
  const payload = {
    ts: entry.ts,
    url: entry.info.webpageUrl,
    attempt: entry.attempt,
    directFormats: usable,
  };
  const bodyB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getStreamBundleSecret())
    .update(bodyB64)
    .digest('base64url');
  return `${bodyB64}.${sig}`;
}

export function verifyStreamBundle(
  token: string | null | undefined,
  expectedUrl?: string
): CachedInspectEntry | null {
  if (!token || typeof token !== 'string') return null;
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const bodyB64 = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!bodyB64 || !sig) return null;

  try {
    const expectedSig = crypto
      .createHmac('sha256', getStreamBundleSecret())
      .update(bodyB64)
      .digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }

    const decoded = JSON.parse(Buffer.from(bodyB64, 'base64url').toString('utf8')) as {
      ts?: number;
      url?: string;
      attempt?: string;
      directFormats?: CachedDirectFormat[];
    };
    if (!decoded.ts || Date.now() - decoded.ts > INSPECT_CACHE_TTL_MS) return null;
    if (expectedUrl && decoded.url && decoded.url !== expectedUrl) {
      // Allow canonical YouTube URL match
      const idA = extractYouTubeVideoId(expectedUrl);
      const idB = extractYouTubeVideoId(decoded.url);
      if (!idA || idA !== idB) return null;
    }

    const validFormats = (decoded.directFormats || []).filter((f) => {
      try {
        validateMediaUrl(f.url);
        return true;
      } catch {
        return false;
      }
    });
    if (validFormats.length === 0) return null;

    return {
      ts: decoded.ts,
      attempt: decoded.attempt || 'signed-bundle',
      directFormats: validFormats,
      info: {
        id: '',
        title: '',
        uploader: '',
        platform: '',
        webpageUrl: decoded.url || expectedUrl || '',
        thumbnail: null,
        durationSec: null,
        viewCount: null,
        uploadDate: null,
        isLive: false,
        maxHeight: null,
        formats: [],
        estimatedSizes: {},
        diskFreeBytes: null,
      },
    };
  } catch {
    return null;
  }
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

export function extractYouTubeVideoId(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase();
    const isYt =
      host === 'youtu.be' ||
      host === 'youtube.com' ||
      host === 'www.youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'music.youtube.com';
    if (!isYt) return null;

    if (host === 'youtu.be') {
      const seg = parsed.pathname.split('/').filter(Boolean)[0] || '';
      return /^[a-zA-Z0-9_-]{11}$/.test(seg) ? seg : null;
    }

    const vParam = parsed.searchParams.get('v')?.trim() || '';
    if (/^[a-zA-Z0-9_-]{11}$/.test(vParam)) return vParam;

    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length >= 2 && ['shorts', 'live', 'embed', 'v'].includes(parts[0])) {
      return /^[a-zA-Z0-9_-]{11}$/.test(parts[1]) ? parts[1] : null;
    }
    return null;
  } catch {
    return null;
  }
}

export function canonicalYouTubeWatchUrl(rawUrl: string): string | null {
  const id = extractYouTubeVideoId(rawUrl);
  return id ? `https://www.youtube.com/watch?v=${id}` : null;
}

interface RawYtDlpFormatJson {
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
  url?: string | null;
  http_headers?: Record<string, string> | null;
  protocol?: string | null;
}

interface RawYtDlpMediaJson {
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
  formats?: RawYtDlpFormatJson[];
}

const inFlightInspectKey = '__hackiteMediaInFlightInspects';
type GlobalWithInFlight = typeof globalThis & {
  [inFlightInspectKey]?: Map<string, Promise<CachedInspectEntry>>;
};

function getInFlightInspects(): Map<string, Promise<CachedInspectEntry>> {
  const g = globalThis as GlobalWithInFlight;
  if (!g[inFlightInspectKey]) {
    g[inFlightInspectKey] = new Map<string, Promise<CachedInspectEntry>>();
  }
  return g[inFlightInspectKey]!;
}

/**
 * Inspects a media URL via yt-dlp and caches direct CDN stream URLs cleanly.
 * Coalesces simultaneous inspect requests for the same URL.
 */
export async function inspectAndCacheMedia(
  safeUrl: string,
  onLog?: (msg: string) => void,
  overrideCookiesB64?: string | null
): Promise<{ entry: CachedInspectEntry; cached: boolean }> {
  const existing = getCachedInspect(safeUrl);
  if (existing) {
    onLog?.(`Cache hit for ${safeUrl}`);
    return { entry: existing, cached: true };
  }

  const inFlight = getInFlightInspects();
  const pending = inFlight.get(safeUrl);
  if (pending) {
    onLog?.(`Coalescing concurrent inspect for ${safeUrl}`);
    const entry = await pending;
    return { entry, cached: true };
  }

  const work = (async (): Promise<CachedInspectEntry> => {
    const startedAt = Date.now();
    const ytDlp = await ensureYtDlpBinary();
    const { source: cookieSource } = resolveYtDlpCookieArgs(overrideCookiesB64);
    onLog?.(`Using yt-dlp=${ytDlp} cookies=${cookieSource} for ${safeUrl}`);

    const profiles = getYtDlpRetryProfiles(safeUrl);
    let stdout = '';
    let lastErr: unknown = null;
    let usedAttempt = '';
    const diskPromise = getTempDiskFreeBytes();

    for (const profile of profiles) {
      const args = buildYtDlpBaseArgs(
        [
          ...profile.extraArgs,
          '--dump-single-json',
          '--skip-download',
          '--',
          safeUrl,
        ],
        overrideCookiesB64
      );
      onLog?.(`Attempt "${profile.label}": ${ytDlp} ${args.join(' ')}`);
      try {
        const res = await runExecFile(ytDlp, args, 45_000, 20 * 1024 * 1024);
        stdout = res.stdout;
        usedAttempt = profile.label;
        onLog?.(`Attempt "${profile.label}" succeeded in ${Date.now() - startedAt}ms`);
        break;
      } catch (err) {
        lastErr = err;
        const errSnippet =
          err && typeof err === 'object' && 'stderr' in err && typeof err.stderr === 'string'
            ? err.stderr.trim().split(/\r?\n/).slice(-2).join(' | ')
            : err instanceof Error
              ? err.message
              : String(err);
        onLog?.(`Attempt "${profile.label}" failed: ${errSnippet}`);
      }
    }

    if (!stdout) {
      throw lastErr || new Error('All yt-dlp inspect strategies failed.');
    }
    const diskFreeBytes = await diskPromise;

    const raw = JSON.parse(stdout) as RawYtDlpMediaJson;
    const rawFormats = Array.isArray(raw.formats) ? raw.formats : [];

    const seen = new Set<string>();
    const formats: InspectedMediaFormat[] = [];
    const directFormats: CachedDirectFormat[] = [];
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

      const directUrl = typeof f.url === 'string' ? f.url.trim() : '';
      const proto = String(f.protocol || '').toLowerCase();
      if (
        (directUrl.startsWith('https://') || directUrl.startsWith('http://')) &&
        !proto.includes('m3u8') &&
        !proto.includes('dash')
      ) {
        const hdrs: Record<string, string> = {};
        if (f.http_headers && typeof f.http_headers === 'object') {
          for (const [k, v] of Object.entries(f.http_headers)) {
            if (typeof v === 'string' && v.trim()) hdrs[k] = v;
          }
        }
        directFormats.push({
          formatId: id,
          ext,
          height,
          vcodec,
          acodec,
          hasVideo,
          hasAudio,
          tbrKbps: tbr,
          filesizeBytes: size,
          url: directUrl,
          httpHeaders: hdrs,
        });
      }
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
    const bestM4aAudio = audioStreams.find((f) => f.ext === 'm4a') || audioStreams[0] || null;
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

    const entry: CachedInspectEntry = {
      ts: Date.now(),
      info,
      attempt: usedAttempt,
      directFormats,
    };
    setCachedInspect(safeUrl, entry);
    if (info.webpageUrl && info.webpageUrl !== safeUrl) {
      setCachedInspect(info.webpageUrl, entry);
    }
    return entry;
  })();

  inFlight.set(safeUrl, work);
  try {
    const entry = await work;
    return { entry, cached: false };
  } finally {
    inFlight.delete(safeUrl);
  }
}
