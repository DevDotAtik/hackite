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
  const localBin = path.join(os.homedir(), '.local', 'bin', 'yt-dlp');
  const bin = findBinary([localBin, '/usr/local/bin/yt-dlp', 'yt-dlp', '/usr/bin/yt-dlp']);
  if (!bin) {
    throw new Error('yt-dlp binary is not installed on the server.');
  }
  return bin;
}

export function buildYtDlpBaseArgs(extra: string[] = []): string[] {
  const args: string[] = [
    '--no-warnings',
    '--no-playlist',
    '--retries',
    '3',
    '--fragment-retries',
    '5',
    '--remote-components',
    'ejs:github',
  ];
  if (process.execPath && fs.existsSync(/*turbopackIgnore: true*/ process.execPath)) {
    args.push('--js-runtimes', `node:${process.execPath}`);
  }
  return [...args, ...extra];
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
  return findBinary(['/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg', 'ffmpeg']);
}

export function buildFormatSelector(
  preset: DownloadQualityPreset,
  explicitFormatId?: string | null
): {
  formatArg: string;
  sortArg: string | null;
  isAudioOnly: boolean;
  targetExt: 'mp4' | 'mp3' | 'm4a';
} {
  if (explicitFormatId && /^[a-zA-Z0-9.+_-]{1,32}$/.test(explicitFormatId.trim())) {
    const cleanId = explicitFormatId.trim();
    return {
      formatArg: `${cleanId}+bestaudio[ext=m4a]/${cleanId}+bestaudio/${cleanId}/best`,
      sortArg: null,
      isAudioOnly: preset === 'audio_mp3' || preset === 'audio_m4a',
      targetExt: preset === 'audio_mp3' ? 'mp3' : preset === 'audio_m4a' ? 'm4a' : 'mp4',
    };
  }
  switch (preset) {
    case 'audio_mp3':
      return { formatArg: 'bestaudio/best', sortArg: null, isAudioOnly: true, targetExt: 'mp3' };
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
        formatArg: `bestvideo[height<=${preset}]+bestaudio/best[height<=${preset}]/best`,
        sortArg: `res:${preset},proto:https,vcodec:h264,acodec:aac,ext:mp4:m4a`,
        isAudioOnly: false,
        targetExt: 'mp4',
      };
    case 'best':
    default:
      return {
        formatArg: 'bestvideo+bestaudio/best',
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
