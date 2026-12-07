import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { NextResponse } from 'next/server';
import { requireAdminApiAuth } from '@/lib/auth/adminAuth';
import {
  buildRelayInfo,
  DEFAULT_RELAY_PORT,
  ensureRelayRunning,
  getRelayEnrollKey,
  normalizeWsUrl,
} from '@/lib/deviceLink/relayControl';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const ANDROID_DIR = path.join(process.cwd(), 'android-companion');
const APK_OUTPUT_PATH = path.join(
  ANDROID_DIR,
  'app',
  'build',
  'outputs',
  'apk',
  'debug',
  'app-debug.apk'
);
const BUILD_PROPS_PATH = path.join(ANDROID_DIR, 'airlink-build.properties');
const CONFIG_META_PATH = path.join(ANDROID_DIR, 'airlink-build.meta.json');

interface BakedApkSummary {
  wsUrl: string;
  fallbackUrls: string[];
  bootstrapUrls: string[];
  autoConnect: boolean;
  builtAt: number;
}

interface ApkBuildState {
  building: boolean;
  startedAt: number | null;
  finishedAt: number | null;
  lastError: string | null;
  lastOutputTail: string | null;
  bakedConfig: BakedApkSummary | null;
  activePromise: Promise<{ ok: boolean; error?: string; output: string }> | null;
}

declare global {
  var __airlinkApkBuildState: ApkBuildState | undefined;
}

function getBuildState(): ApkBuildState {
  if (!globalThis.__airlinkApkBuildState) {
    let savedConfig: BakedApkSummary | null = null;
    try {
      if (fs.existsSync(CONFIG_META_PATH)) {
        savedConfig = JSON.parse(fs.readFileSync(CONFIG_META_PATH, 'utf8')) as BakedApkSummary;
      }
    } catch {
      savedConfig = null;
    }
    globalThis.__airlinkApkBuildState = {
      building: false,
      startedAt: null,
      finishedAt: null,
      lastError: null,
      lastOutputTail: null,
      bakedConfig: savedConfig,
      activePromise: null,
    };
  }
  return globalThis.__airlinkApkBuildState;
}

function findGradleBinary(): string | null {
  const fromEnv = process.env.AIRLINK_GRADLE_BIN?.trim();
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;

  const gradlew = path.join(ANDROID_DIR, 'gradlew');
  if (fs.existsSync(gradlew)) return gradlew;

  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    const candidate = path.join(dir, 'gradle');
    if (fs.existsSync(candidate)) return candidate;
  }

  // Search standard Gradle wrapper cache installed by Android Studio / Gradle
  const distRoot = path.join(os.homedir(), '.gradle', 'wrapper', 'dists');
  try {
    if (fs.existsSync(distRoot)) {
      const distDirs = fs
        .readdirSync(distRoot)
        .filter((d) => d.startsWith('gradle-'))
        .sort()
        .reverse();
      for (const distDir of distDirs) {
        const subRoot = path.join(distRoot, distDir);
        for (const hashDir of fs.readdirSync(subRoot)) {
          const hashPath = path.join(subRoot, hashDir);
          if (!fs.statSync(hashPath).isDirectory()) continue;
          for (const inner of fs.readdirSync(hashPath)) {
            const bin = path.join(hashPath, inner, 'bin', 'gradle');
            if (fs.existsSync(bin)) return bin;
          }
        }
      }
    }
  } catch {
    // ignore scan errors
  }
  return null;
}

function findJavaHome(): string | null {
  const candidates = [
    process.env.AIRLINK_JAVA_HOME?.trim(),
    process.env.JAVA_HOME?.trim(),
    '/opt/android-studio/jbr',
    '/usr/lib/jvm/java-21-openjdk-amd64',
    '/usr/lib/jvm/java-17-openjdk-amd64',
    '/usr/lib/jvm/default-java',
  ].filter((c): c is string => Boolean(c));

  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'bin', 'javac'))) {
      return c;
    }
  }
  return null;
}

function findAndroidSdk(): string | null {
  const candidates: string[] = [];
  const localProps = path.join(ANDROID_DIR, 'local.properties');
  try {
    if (fs.existsSync(localProps)) {
      const raw = fs.readFileSync(localProps, 'utf8');
      const m = raw.match(/^sdk\.dir=(.+)$/m);
      if (m?.[1]) {
        candidates.push(m[1].trim().replace(/\\:/g, ':'));
      }
    }
  } catch {
    // ignore
  }
  if (process.env.ANDROID_HOME) candidates.push(process.env.ANDROID_HOME);
  if (process.env.ANDROID_SDK_ROOT) candidates.push(process.env.ANDROID_SDK_ROOT);
  candidates.push(path.join(os.homedir(), 'Android', 'Sdk'));

  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return null;
}

function escapePropValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/\r?\n/g, '');
}

function extractRequestOrigin(req: Request): { origin: string | null; webPort: number } {
  const originHeader = req.headers.get('origin')?.trim();
  const fwdHost = req.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const hostHeader = (fwdHost || req.headers.get('host') || '').trim();
  const reqUrl = new URL(req.url);
  const proto =
    req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() ||
    reqUrl.protocol.replace(/:$/, '') ||
    'http';

  let origin: string | null = originHeader || (hostHeader ? `${proto}://${hostHeader}` : reqUrl.origin);
  let webPort = Number(reqUrl.port || (proto === 'https' ? 443 : 3000));
  try {
    const parsed = new URL(origin);
    if (parsed.port) webPort = Number(parsed.port);
    origin = parsed.origin;
  } catch {
    origin = null;
  }

  return { origin, webPort: Number.isFinite(webPort) && webPort > 0 ? webPort : 3000 };
}

function isLocalhostHostname(hostOrUrl: string): boolean {
  return /(^|\/\/)(127\.0\.0\.1|localhost|0\.0\.0\.0)(:|\/|$)/i.test(hostOrUrl);
}

async function inspectApkStatus() {
  const state = getBuildState();
  const gradleBin = findGradleBinary();
  const javaHome = findJavaHome();
  const androidSdk = findAndroidSdk();

  let exists = false;
  let sizeBytes = 0;
  let updatedAt: number | null = null;
  try {
    const stat = await fs.promises.stat(APK_OUTPUT_PATH);
    if (stat.isFile() && stat.size > 0) {
      exists = true;
      sizeBytes = stat.size;
      updatedAt = Math.round(stat.mtimeMs);
    }
  } catch {
    exists = false;
  }

  return {
    ok: true,
    exists,
    sizeBytes,
    updatedAt,
    downloadPath: '/api/device-link/apk?download=1',
    building: state.building,
    startedAt: state.startedAt,
    finishedAt: state.finishedAt,
    lastError: state.lastError,
    lastOutputTail: state.lastOutputTail,
    bakedConfig: state.bakedConfig,
    toolchain: {
      canBuild: Boolean(gradleBin && javaHome && androidSdk),
      gradleFound: Boolean(gradleBin),
      javaFound: Boolean(javaHome),
      sdkFound: Boolean(androidSdk),
    },
  };
}

function runGradleAssemble(gradleBin: string, javaHome: string, sdkDir: string) {
  return new Promise<{ ok: boolean; error?: string; output: string }>((resolve) => {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      JAVA_HOME: javaHome,
      ANDROID_HOME: sdkDir,
      ANDROID_SDK_ROOT: sdkDir,
      PATH: `${path.join(javaHome, 'bin')}${path.delimiter}${process.env.PATH || ''}`,
    };

    const child = spawn(
      gradleBin,
      ['assembleDebug', '--console=plain', '--no-daemon'],
      {
        cwd: ANDROID_DIR,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );

    const chunks: string[] = [];
    const append = (buf: Buffer) => {
      chunks.push(buf.toString('utf8'));
      if (chunks.length > 160) {
        chunks.splice(0, chunks.length - 160);
      }
    };

    child.stdout?.on('data', append);
    child.stderr?.on('data', append);

    const timeout = setTimeout(() => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      resolve({
        ok: false,
        error: 'Gradle build timed out after 5 minutes',
        output: chunks.join('').slice(-3000),
      });
    }, 300_000);

    child.on('error', (err) => {
      clearTimeout(timeout);
      resolve({
        ok: false,
        error: err.message || 'Failed to start Gradle build process',
        output: chunks.join('').slice(-3000),
      });
    });

    child.on('close', (code) => {
      clearTimeout(timeout);
      const output = chunks.join('').slice(-3000);
      if (code === 0 && fs.existsSync(APK_OUTPUT_PATH)) {
        resolve({ ok: true, output });
      } else {
        resolve({
          ok: false,
          error: `Gradle exited with code ${code ?? -1}`,
          output,
        });
      }
    });
  });
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  if (url.searchParams.get('download') === '1') {
    try {
      const stat = await fs.promises.stat(APK_OUTPUT_PATH);
      if (!stat.isFile() || stat.size <= 0) {
        return NextResponse.json(
          { error: 'APK is not built yet. Build it first from the dashboard.' },
          { status: 404 }
        );
      }
      const nodeStream = fs.createReadStream(APK_OUTPUT_PATH);
      const webStream = Readable.toWeb(nodeStream) as unknown as ReadableStream<Uint8Array>;
      return new Response(webStream, {
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.android.package-archive',
          'Content-Disposition': 'attachment; filename="hackite-airlink-companion.apk"',
          'Content-Length': String(stat.size),
          'Cache-Control': 'no-store',
        },
      });
    } catch {
      return NextResponse.json(
        { error: 'APK is not built yet. Build it first from the dashboard.' },
        { status: 404 }
      );
    }
  }

  const auth = await requireAdminApiAuth();
  if (!auth.ok) return auth.response;

  return NextResponse.json(await inspectApkStatus());
}

export async function POST(req: Request) {
  const auth = await requireAdminApiAuth();
  if (!auth.ok) return auth.response;

  let body: { wsUrl?: string; autoConnect?: boolean } = {};
  try {
    body = (await req.json()) as { wsUrl?: string; autoConnect?: boolean };
  } catch {
    body = {};
  }

  const state = getBuildState();
  if (state.building && state.activePromise) {
    const existingResult = await state.activePromise;
    const status = await inspectApkStatus();
    if (!existingResult.ok) {
      return NextResponse.json({ ...status, error: existingResult.error }, { status: 500 });
    }
    return NextResponse.json(status);
  }

  const gradleBin = findGradleBinary();
  const javaHome = findJavaHome();
  const sdkDir = findAndroidSdk();
  if (!gradleBin || !javaHome || !sdkDir) {
    return NextResponse.json(
      {
        ...(await inspectApkStatus()),
        error: `Android build toolchain incomplete (gradle=${Boolean(gradleBin)}, java=${Boolean(javaHome)}, sdk=${Boolean(sdkDir)}).`,
      },
      { status: 500 }
    );
  }

  const relayUp = await ensureRelayRunning();
  if (!relayUp) {
    return NextResponse.json(
      { ...(await inspectApkStatus()), error: 'AirLink relay could not be started for APK enrollment.' },
      { status: 500 }
    );
  }

  let info = await buildRelayInfo();
  // If Cloudflare Quick Tunnel is starting on boot, give it a brief window so public wss:// is baked in
  if (!info.publicWsUrl && info.tunnelStatus === 'starting') {
    for (let i = 0; i < 6; i++) {
      await new Promise((r) => setTimeout(r, 500));
      info = await buildRelayInfo();
      if (info.publicWsUrl || info.tunnelStatus === 'error' || info.tunnelStatus === 'offline') {
        break;
      }
    }
  }

  const enrollKey = await getRelayEnrollKey(info.relayStats);
  if (!enrollKey) {
    return NextResponse.json(
      { ...(await inspectApkStatus()), error: 'Relay did not provide an enrollment key.' },
      { status: 500 }
    );
  }

  const { origin: reqOrigin, webPort } = extractRequestOrigin(req);
  const customWsUrl = normalizeWsUrl(body.wsUrl);
  const lanWsUrls = info.lanIps.map((ip) => `ws://${ip}:${info.relayPort || DEFAULT_RELAY_PORT}`);
  const primaryWsUrl =
    customWsUrl ||
    info.publicWsUrl ||
    lanWsUrls[0] ||
    info.recommendedWsUrl;

  const fallbackSet = new Set<string>();
  for (const candidate of [customWsUrl, info.publicWsUrl, ...lanWsUrls, info.recommendedWsUrl]) {
    if (candidate && candidate !== primaryWsUrl && !isLocalhostHostname(candidate)) {
      fallbackSet.add(candidate);
    }
  }
  // Last-resort Android emulator host loopback
  fallbackSet.add(`ws://10.0.2.2:${info.relayPort || DEFAULT_RELAY_PORT}`);
  const fallbackUrls = Array.from(fallbackSet);

  const bootstrapSet = new Set<string>();
  if (reqOrigin && !isLocalhostHostname(reqOrigin)) {
    bootstrapSet.add(`${reqOrigin}/api/device-link/bootstrap`);
  }
  if (info.publicWsUrl) {
    try {
      const parsed = new URL(info.publicWsUrl);
      const httpProto = parsed.protocol === 'wss:' ? 'https:' : 'http:';
      bootstrapSet.add(`${httpProto}//${parsed.host}/bootstrap`);
    } catch {
      // ignore invalid publicWsUrl
    }
  }
  for (const ip of info.lanIps) {
    bootstrapSet.add(`http://${ip}:${webPort}/api/device-link/bootstrap`);
    bootstrapSet.add(`http://${ip}:${info.relayPort || DEFAULT_RELAY_PORT}/bootstrap`);
  }
  const bootstrapUrls = Array.from(bootstrapSet);
  const autoConnect = body.autoConnect !== false;

  const propsContent = [
    '# Auto-generated by Hack.I.T.E Website APK Builder',
    `airlinkWsUrl=${escapePropValue(primaryWsUrl)}`,
    `airlinkFallbackUrls=${escapePropValue(fallbackUrls.join(','))}`,
    `airlinkBootstrapUrl=${escapePropValue(bootstrapUrls.join(','))}`,
    `airlinkEnrollKey=${escapePropValue(enrollKey)}`,
    `airlinkAutoConnect=${autoConnect ? 'true' : 'false'}`,
    '',
  ].join('\n');

  await fs.promises.writeFile(BUILD_PROPS_PATH, propsContent, 'utf8');

  const bakedSummary: BakedApkSummary = {
    wsUrl: primaryWsUrl,
    fallbackUrls,
    bootstrapUrls,
    autoConnect,
    builtAt: Date.now(),
  };

  state.building = true;
  state.startedAt = Date.now();
  state.lastError = null;
  state.activePromise = runGradleAssemble(gradleBin, javaHome, sdkDir);

  const result = await state.activePromise;
  state.building = false;
  state.finishedAt = Date.now();
  state.lastOutputTail = result.output || null;
  state.activePromise = null;

  if (!result.ok) {
    state.lastError = result.error || 'APK build failed';
    return NextResponse.json(
      { ...(await inspectApkStatus()), error: state.lastError },
      { status: 500 }
    );
  }

  state.lastError = null;
  state.bakedConfig = bakedSummary;
  await fs.promises.writeFile(CONFIG_META_PATH, JSON.stringify(bakedSummary, null, 2), 'utf8').catch(() => {});

  return NextResponse.json(await inspectApkStatus());
}
