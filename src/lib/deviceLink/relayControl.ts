import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getStoredRelayState } from '@/lib/db/mongodb';

export const DEFAULT_RELAY_PORT = Number(process.env.RELAY_PORT || 8787);
export const RELAY_BASE_URL = (
  process.env.AIRLINK_RELAY_HTTP_URL || `http://127.0.0.1:${DEFAULT_RELAY_PORT}`
).replace(/\/+$/, '');

export function normalizeWsUrl(raw: string | undefined | null): string | null {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  if (trimmed.startsWith('https://')) return `wss://${trimmed.slice('https://'.length)}`;
  if (trimmed.startsWith('http://')) return `ws://${trimmed.slice('http://'.length)}`;
  return trimmed;
}

export function detectLanIps(): string[] {
  const ifaces = os.networkInterfaces();
  const candidates: { address: string; score: number }[] = [];

  for (const [name, entries] of Object.entries(ifaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      let score = 1;
      if (entry.address.startsWith('192.168.')) score += 4;
      else if (entry.address.startsWith('10.')) score += 3;
      else if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(entry.address)) score += 2;
      if (/^(wlan|wl|eth|en|enp)/i.test(name)) score += 2;
      if (/^(docker|br-|veth|virbr|tun|tap)/i.test(name)) score -= 5;
      candidates.push({ address: entry.address, score });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates.map((c) => c.address);
}

export function getRelayOperatorHeaders(): Record<string, string> {
  const opKey = process.env.AIRLINK_OPERATOR_KEY?.trim();
  return opKey ? { 'X-AirLink-Operator-Key': opKey } : {};
}

export async function fetchRelayHealth(timeoutMs = 1200): Promise<Record<string, unknown> | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetch(`${RELAY_BASE_URL}/health`, {
      signal: controller.signal,
      headers: getRelayOperatorHeaders(),
      cache: 'no-store',
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function ensureRelayRunning(): Promise<boolean> {
  if (await fetchRelayHealth(800)) return true;
  if (process.env.VERCEL === '1' || process.env.AIRLINK_AUTO_START === 'false') {
    return false;
  }

  const child = spawn(process.execPath, ['relay/server.mjs'], {
    cwd: process.cwd(),
    detached: true,
    stdio: 'ignore',
    env: {
      ...process.env,
      RELAY_PORT: String(DEFAULT_RELAY_PORT),
    },
  });
  child.unref();

  for (let i = 0; i < 14; i++) {
    await new Promise((r) => setTimeout(r, 250));
    if (await fetchRelayHealth(600)) return true;
  }
  return false;
}

export async function revokeDeviceOnRelay(deviceId: string): Promise<void> {
  try {
    await fetch(`${RELAY_BASE_URL}/devices/revoke`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getRelayOperatorHeaders(),
      },
      body: JSON.stringify({ deviceId }),
      cache: 'no-store',
    });
  } catch {
    // ignore if relay is offline
  }
}

export async function buildRelayInfo() {
  const lanIps = detectLanIps();
  const localWsUrl = `ws://127.0.0.1:${DEFAULT_RELAY_PORT}`;
  const relayStats = await fetchRelayHealth();
  const relayRunning = Boolean(relayStats);
  const storedState = !relayRunning ? await getStoredRelayState().catch(() => null) : null;

  const envPublicWsUrl = normalizeWsUrl(process.env.AIRLINK_PUBLIC_WS_URL);
  const statsPublicWsUrl =
    relayStats && typeof relayStats.publicWsUrl === 'string'
      ? normalizeWsUrl(relayStats.publicWsUrl)
      : storedState?.publicWsUrl
        ? normalizeWsUrl(storedState.publicWsUrl)
        : null;

  const publicWsUrl = envPublicWsUrl || statsPublicWsUrl;
  const tunnelStatus = envPublicWsUrl
    ? 'online'
    : relayStats && typeof relayStats.tunnelStatus === 'string'
      ? relayStats.tunnelStatus
      : 'offline';
  const tunnelProvider = envPublicWsUrl
    ? 'custom'
    : relayStats && typeof relayStats.tunnelProvider === 'string'
      ? relayStats.tunnelProvider
      : null;
  const tunnelError =
    relayStats && typeof relayStats.tunnelError === 'string' ? relayStats.tunnelError : null;
  const operatorKey =
    (relayStats && typeof relayStats.operatorKey === 'string' ? relayStats.operatorKey : null) ||
    process.env.AIRLINK_OPERATOR_KEY?.trim() ||
    null;
  const enrollKey = await getRelayEnrollKey(relayStats);
  const mongoConnected = Boolean(
    relayStats ? relayStats.mongoConnected : Boolean(process.env.MONGODB_URI?.trim())
  );

  const primaryLanIp = lanIps[0];
  const recommendedWsUrl =
    publicWsUrl || (primaryLanIp ? `ws://${primaryLanIp}:${DEFAULT_RELAY_PORT}` : localWsUrl);

  return {
    lanIps,
    relayPort: DEFAULT_RELAY_PORT,
    localWsUrl,
    publicWsUrl,
    tunnelStatus,
    tunnelProvider,
    tunnelError,
    recommendedWsUrl,
    relayRunning,
    mongoConnected,
    operatorKey,
    enrollReady: Boolean(enrollKey),
    relayStats,
  };
}

export async function getRelayEnrollKey(
  relayStatsOverride?: Record<string, unknown> | null
): Promise<string | null> {
  const fromEnv = process.env.AIRLINK_ENROLL_KEY?.trim();
  if (fromEnv) return fromEnv;

  const stats = relayStatsOverride ?? (await fetchRelayHealth(800));
  if (stats && typeof stats.enrollKey === 'string' && stats.enrollKey.trim()) {
    return stats.enrollKey.trim();
  }

  try {
    const keyFile = path.join(process.cwd(), 'relay', '.airlink-enroll-key');
    if (fs.existsSync(keyFile)) {
      const saved = fs.readFileSync(keyFile, 'utf8').trim();
      if (saved) return saved;
    }
  } catch {
    // ignore
  }
  return null;
}

export function safeEqualSecret(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
  } catch {
    return false;
  }
}

export async function fetchLiveDevicesFromRelay(timeoutMs = 1200): Promise<Record<string, unknown>[]> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetch(`${RELAY_BASE_URL}/devices/live`, {
      signal: controller.signal,
      headers: getRelayOperatorHeaders(),
      cache: 'no-store',
    });
    clearTimeout(timer);
    if (!res.ok) return [];
    const data = (await res.json()) as { devices?: Record<string, unknown>[] };
    return Array.isArray(data.devices) ? data.devices : [];
  } catch {
    return [];
  }
}
