import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import dns from 'node:dns';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { MongoClient } from 'mongodb';
import { WebSocketServer } from 'ws';

function loadEnvFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) return;
    const raw = fs.readFileSync(filePath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
  } catch {
    // ignore
  }
}

loadEnvFile(path.join(process.cwd(), '.env.local'));
loadEnvFile(path.join(process.cwd(), '.env'));

const PORT = Number(process.env.RELAY_PORT || process.env.PORT || 8787);
const HOST = process.env.RELAY_HOST || '0.0.0.0';
const RELAY_VERSION = '1.2.0';
const PUBLIC_WS_URL_ENV = normalizeWsUrl(process.env.AIRLINK_PUBLIC_WS_URL || '');
const CLOUDFLARE_TUNNEL_TOKEN = (process.env.CLOUDFLARE_TUNNEL_TOKEN || '').trim();
const TUNNEL_MODE = (
  process.env.AIRLINK_TUNNEL || (PUBLIC_WS_URL_ENV ? 'off' : 'auto')
).toLowerCase();
const MONGODB_URI = (process.env.MONGODB_URI || '').trim();
const MONGODB_DB = (process.env.MONGODB_DB || 'airlink').trim();
const RELAY_CONTROL_TOKEN = (
  process.env.AIRLINK_RELAY_CONTROL_TOKEN || process.env.RELAY_CONTROL_TOKEN || ''
).trim();

function isLoopbackAddress(rawIp) {
  const ip = String(rawIp || '').trim();
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

function isAuthorizedControlRequest(req) {
  if (RELAY_CONTROL_TOKEN) {
    const authHeader = String(req.headers.authorization || '');
    const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
    const candidate = bearer || String(req.headers['x-relay-token'] || '').trim();
    if (!candidate) return false;
    try {
      const a = Buffer.from(candidate);
      const b = Buffer.from(RELAY_CONTROL_TOKEN);
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    } catch {
      return false;
    }
  }
  // If no control token is configured, only allow direct loopback requests (never tunneled/proxied).
  if (req.headers['x-forwarded-for'] || req.headers['cf-connecting-ip']) {
    return false;
  }
  return isLoopbackAddress(req.socket?.remoteAddress);
}

/** @typedef {{ pin: string; token: string; webWs: import('ws').WebSocket | null; androidWs: import('ws').WebSocket | null; device: Record<string, unknown> | null; createdAt: number; lastActivity: number; failedAttempts: number }} Room */
/** @typedef {{ deviceId: string; device: Record<string, unknown>; androidWs: import('ws').WebSocket; webClients: Set<import('ws').WebSocket>; lastTelemetryAt: number; connectedAt: number }} PersistentSession */

/** @type {Map<string, Room>} */
const rooms = new Map();

/** @type {Map<string, PersistentSession>} */
const persistentDevices = new Map();

/** @type {Map<string, Record<string, unknown>>} */
const fallbackDevices = new Map();

/** @type {Set<import('ws').WebSocket>} */
const webWatchers = new Set();

/** @type {Map<string, { count: number; resetAt: number }>} */
const joinRateLimits = new Map();
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_FAILURES = 8;
const MAX_ROOM_FAILED_ATTEMPTS = 12;
const TELEMETRY_PERSIST_INTERVAL_MS = 15_000;

// MongoDB state
/** @type {import('mongodb').MongoClient | null} */
let mongoClient = null;
/** @type {import('mongodb').Db | null} */
let mongoDb = null;
let mongoConnected = false;
let mongoRetryTimer = null;

// Tunnel state
let activeTunnel = null;
let tunnelDesired = TUNNEL_MODE !== 'off' && !PUBLIC_WS_URL_ENV;
let tunnelStatus = PUBLIC_WS_URL_ENV ? 'online' : tunnelDesired ? 'starting' : 'offline';
let tunnelProvider = PUBLIC_WS_URL_ENV ? 'custom' : null;
let publicWsUrl = PUBLIC_WS_URL_ENV || null;
let tunnelError = null;
let tunnelStartPromise = null;
let tunnelRestartTimer = null;
let shuttingDown = false;

function normalizeWsUrl(raw) {
  const trimmed = String(raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (trimmed.startsWith('https://')) return `wss://${trimmed.slice('https://'.length)}`;
  if (trimmed.startsWith('http://')) return `ws://${trimmed.slice('http://'.length)}`;
  return trimmed;
}

function randomPin() {
  let pin = '';
  do {
    pin = String(crypto.randomInt(100000, 999999));
  } while (rooms.has(pin));
  return pin;
}

function randomToken(bytes = 8) {
  return crypto.randomBytes(bytes).toString('hex');
}

function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || a.length !== b.length) {
    return false;
  }
  try {
    return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
  } catch {
    return false;
  }
}

function getLanIpv4Addresses() {
  const ifaces = os.networkInterfaces();
  const ips = [];
  for (const entries of Object.values(ifaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === 'IPv4' && !entry.internal) {
        ips.push(entry.address);
      }
    }
  }
  return ips;
}

function getClientIp(req) {
  const cfIp = req.headers['cf-connecting-ip'];
  if (typeof cfIp === 'string' && cfIp.trim()) return cfIp.trim();
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function isRateLimited(ip) {
  const now = Date.now();
  const entry = joinRateLimits.get(ip);
  if (!entry) return false;
  if (now > entry.resetAt) {
    joinRateLimits.delete(ip);
    return false;
  }
  return entry.count >= RATE_LIMIT_MAX_FAILURES;
}

function recordJoinFailure(ip) {
  const now = Date.now();
  const entry = joinRateLimits.get(ip);
  if (!entry || now > entry.resetAt) {
    joinRateLimits.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function safeSend(ws, payload) {
  if (!ws || ws.readyState !== 1) return false;
  try {
    ws.send(JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

function broadcastToWatchers(payload) {
  for (const ws of webWatchers) {
    if (ws.readyState === 1) {
      safeSend(ws, payload);
    } else {
      webWatchers.delete(ws);
    }
  }
}

async function initMongo() {
  if (!MONGODB_URI) {
    console.log('[AirLink Relay] MONGODB_URI not set — running without persistent database');
    return;
  }
  if (mongoConnected && mongoDb) return;
  try {
    if (mongoClient) {
      try {
        await mongoClient.close();
      } catch {
        // ignore
      }
    }
    mongoClient = new MongoClient(MONGODB_URI, {
      serverSelectionTimeoutMS: 8000,
      maxPoolSize: 10,
    });
    mongoClient.on('topologyClosed', () => {
      mongoConnected = false;
      scheduleMongoRetry();
    });
    await mongoClient.connect();
    mongoDb = mongoClient.db(MONGODB_DB);
    mongoConnected = true;
    if (mongoRetryTimer) {
      clearTimeout(mongoRetryTimer);
      mongoRetryTimer = null;
    }
    await Promise.all([
      mongoDb.collection('devices').createIndex({ deviceId: 1 }, { unique: true }),
      mongoDb.collection('clipboard_history').createIndex({ deviceId: 1, ts: -1 }),
      mongoDb.collection('device_activity').createIndex({ deviceId: 1, ts: -1 }),
      mongoDb.collection('messages').createIndex({ deviceId: 1, postedAt: -1 }),
      mongoDb.collection('command_logs').createIndex({ deviceId: 1, ts: -1 }),
      mongoDb.collection('screenshots').createIndex({ deviceId: 1, ts: -1 }),
      mongoDb.collection('call_logs').createIndex({ deviceId: 1, date: -1 }),
      mongoDb.collection('contacts').createIndex({ deviceId: 1, id: 1 }),
      mongoDb.collection('voice_recordings').createIndex({ deviceId: 1, ts: -1 }),
      mongoDb.collection('location_history').createIndex({ deviceId: 1, ts: -1 }),
    ]);
    // Clear stale online markers from any previous crashed relay instance, keeping live ones
    const liveIds = Array.from(persistentDevices.keys());
    await mongoDb
      .collection('devices')
      .updateMany({ deviceId: { $nin: liveIds }, online: true }, { $set: { online: false } });
    console.log(`[AirLink Relay] Connected to MongoDB (${MONGODB_DB})`);
    await syncRelayStateToDb();
  } catch (err) {
    mongoConnected = false;
    console.error('[AirLink Relay] MongoDB connection failed:', err instanceof Error ? err.message : err);
    scheduleMongoRetry();
  }
}

function scheduleMongoRetry() {
  if (shuttingDown || !MONGODB_URI || mongoRetryTimer) return;
  mongoRetryTimer = setTimeout(() => {
    mongoRetryTimer = null;
    if (!shuttingDown && !mongoConnected) {
      void initMongo();
    }
  }, 10_000);
}

async function syncRelayStateToDb() {
  if (!mongoDb) return;
  try {
    await mongoDb.collection('relay_state').updateOne(
      { _id: 'primary' },
      {
        $set: {
          _id: 'primary',
          publicWsUrl,
          localWsUrl: `ws://127.0.0.1:${PORT}`,
          lanIps: getLanIpv4Addresses(),
          relayPort: PORT,
          tunnelStatus,
          tunnelProvider,
          updatedAt: Date.now(),
        },
      },
      { upsert: true }
    );
  } catch {
    // ignore transient db errors
  }
}

async function upsertPairedDeviceInDb(device, relayUrl) {
  const deviceId = String(device?.id || '').trim();
  if (!deviceId) return { deviceId: '', deviceSecret: null };

  const now = Date.now();
  const cached = fallbackDevices.get(deviceId);

  if (!mongoDb) {
    const deviceSecret = cached?.deviceSecret || randomToken(24);
    const record = {
      deviceId,
      deviceSecret,
      name: String(device?.name || device?.model || cached?.name || 'Android Device'),
      model: String(device?.model || cached?.model || 'Unknown'),
      manufacturer: String(device?.manufacturer || cached?.manufacturer || 'Android'),
      androidVersion: String(device?.androidVersion || cached?.androidVersion || '?'),
      sdkInt: Number(device?.sdkInt || cached?.sdkInt || 0),
      appVersion: device?.appVersion ? String(device.appVersion) : cached?.appVersion,
      lastRelayUrl: relayUrl || cached?.lastRelayUrl || publicWsUrl || null,
      alias: cached?.alias ?? null,
      pairedAt: cached?.pairedAt ?? now,
      online: true,
      lastSeenAt: now,
      autoConnect: true,
      lastTelemetry: cached?.lastTelemetry ?? null,
    };
    fallbackDevices.set(deviceId, record);
    return { deviceId, deviceSecret };
  }

  const existing = await mongoDb.collection('devices').findOne({ deviceId });
  const deviceSecret = existing?.deviceSecret || cached?.deviceSecret || randomToken(24);

  await mongoDb.collection('devices').updateOne(
    { deviceId },
    {
      $set: {
        deviceId,
        deviceSecret,
        name: String(device?.name || device?.model || 'Android Device'),
        model: String(device?.model || 'Unknown'),
        manufacturer: String(device?.manufacturer || 'Android'),
        androidVersion: String(device?.androidVersion || '?'),
        sdkInt: Number(device?.sdkInt || 0),
        appVersion: device?.appVersion ? String(device.appVersion) : undefined,
        lastRelayUrl: relayUrl || existing?.lastRelayUrl || publicWsUrl || null,
        online: true,
        lastSeenAt: now,
      },
      $setOnInsert: {
        alias: null,
        pairedAt: now,
        autoConnect: true,
        lastTelemetry: null,
      },
    },
    { upsert: true }
  );

  fallbackDevices.set(deviceId, {
    deviceId,
    deviceSecret,
    name: String(device?.name || device?.model || 'Android Device'),
    model: String(device?.model || 'Unknown'),
    manufacturer: String(device?.manufacturer || 'Android'),
    androidVersion: String(device?.androidVersion || '?'),
    sdkInt: Number(device?.sdkInt || 0),
    appVersion: device?.appVersion ? String(device.appVersion) : existing?.appVersion,
    lastRelayUrl: relayUrl || existing?.lastRelayUrl || publicWsUrl || null,
    alias: existing?.alias ?? null,
    pairedAt: existing?.pairedAt ?? now,
    online: true,
    lastSeenAt: now,
    autoConnect: existing?.autoConnect ?? true,
    lastTelemetry: existing?.lastTelemetry ?? null,
  });

  return { deviceId, deviceSecret };
}

async function verifySavedDeviceInDb(deviceId, deviceSecret, device, relayUrl) {
  if (!deviceId || !deviceSecret) return null;

  if (!mongoDb) {
    const cached = fallbackDevices.get(deviceId);
    if (!cached || !safeEqualHex(String(cached.deviceSecret || ''), deviceSecret)) {
      return null;
    }
    const updated = {
      ...cached,
      name: String(device?.name || cached.name || 'Android Device'),
      model: String(device?.model || cached.model || 'Unknown'),
      manufacturer: String(device?.manufacturer || cached.manufacturer || 'Android'),
      androidVersion: String(device?.androidVersion || cached.androidVersion || '?'),
      sdkInt: Number(device?.sdkInt ?? cached.sdkInt ?? 0),
      appVersion: device?.appVersion ? String(device.appVersion) : cached.appVersion,
      lastRelayUrl: relayUrl || cached.lastRelayUrl || publicWsUrl || null,
      online: true,
      lastSeenAt: Date.now(),
    };
    fallbackDevices.set(deviceId, updated);
    return updated;
  }

  let existing = null;
  try {
    existing = await mongoDb.collection('devices').findOne({ deviceId });
  } catch (err) {
    console.warn('[AirLink Relay] MongoDB lookup failed in verifySavedDeviceInDb, checking cache:', err?.message || err);
    const cached = fallbackDevices.get(deviceId);
    if (cached && safeEqualHex(String(cached.deviceSecret || ''), deviceSecret)) {
      return cached;
    }
    return null;
  }
  if (!existing || !safeEqualHex(existing.deviceSecret, deviceSecret)) {
    return null;
  }

  const now = Date.now();
  try {
    await mongoDb.collection('devices').updateOne(
      { deviceId },
      {
        $set: {
          name: String(device?.name || existing.name || 'Android Device'),
          model: String(device?.model || existing.model || 'Unknown'),
          manufacturer: String(device?.manufacturer || existing.manufacturer || 'Android'),
          androidVersion: String(device?.androidVersion || existing.androidVersion || '?'),
          sdkInt: Number(device?.sdkInt ?? existing.sdkInt ?? 0),
          appVersion: device?.appVersion ? String(device.appVersion) : existing.appVersion,
          lastRelayUrl: relayUrl || existing.lastRelayUrl || publicWsUrl || null,
          online: true,
          lastSeenAt: now,
        },
      }
    );
  } catch (err) {
    console.warn('[AirLink Relay] MongoDB update failed in verifySavedDeviceInDb:', err?.message || err);
  }
  fallbackDevices.set(deviceId, { ...existing, deviceSecret: existing.deviceSecret, online: true, lastSeenAt: now });
  return existing;
}

async function markDeviceOfflineInDb(deviceId) {
  if (!mongoDb || !deviceId) return;
  try {
    const now = Date.now();
    await mongoDb.collection('devices').updateOne(
      { deviceId },
      { $set: { online: false, lastSeenAt: now } }
    );
    await recordDeviceActivity(deviceId, 'offline', 'Device went offline', undefined, now);
  } catch {
    // ignore
  }
}

async function persistTelemetrySnapshotInDb(deviceId, telemetry) {
  if (!mongoDb || !deviceId) return;
  try {
    const now = Date.now();
    const update = {
      lastTelemetry: telemetry,
      lastSeenAt: now,
      online: true,
    };
    if (typeof telemetry?.screenOn === 'boolean') {
      update.lastScreenOn = telemetry.screenOn;
      if (telemetry.screenOn) {
        update.lastActiveAt = now;
      }
    }
    if (typeof telemetry?.lostMode === 'boolean') {
      update.lostMode = telemetry.lostMode;
    }
    await mongoDb.collection('devices').updateOne(
      { deviceId },
      { $set: update }
    );
  } catch {
    // ignore
  }
}

async function recordDeviceActivity(deviceId, kind, label, detail, ts = Date.now(), explicitId = null) {
  if (!mongoDb || !deviceId) return;
  try {
    const id = String(explicitId || `${ts}-${kind}-${randomToken(3)}`);
    await mongoDb.collection('device_activity').updateOne(
      { deviceId, id },
      {
        $setOnInsert: {
          id,
          deviceId,
          kind,
          label,
          ...(detail ? { detail } : {}),
          ts,
        },
      },
      { upsert: true }
    );
  } catch {
    // ignore
  }
}

async function recordClipboardEntry(deviceId, direction, text, openUrl = false, ts = Date.now(), explicitId = null) {
  if (!mongoDb || !deviceId || !text) return;
  try {
    const id = String(explicitId || `${ts}-${direction}-${randomToken(3)}`);
    await mongoDb.collection('clipboard_history').updateOne(
      { deviceId, id },
      {
        $setOnInsert: {
          id,
          deviceId,
          direction,
          text: String(text),
          ...(openUrl ? { openUrl: true } : {}),
          ts,
        },
      },
      { upsert: true }
    );
  } catch {
    // ignore
  }
}

async function recordMessageEntry(deviceId, notif) {
  if (!mongoDb || !deviceId || !notif) return;
  try {
    const category = String(notif.category || '');
    const ongoing = Boolean(notif.ongoing);
    const canReply = Boolean(notif.canReply);
    if (
      category === 'transport' ||
      category === 'progress' ||
      (ongoing && category !== 'call' && !canReply)
    ) {
      return;
    }

    const postedAt = Number(notif.postedAt || Date.now());
    const key = String(notif.key || `${postedAt}-${randomToken(4)}`);
    const msgs = Array.isArray(notif.messages) ? notif.messages : [];
    const lastMsg = msgs.length > 0 ? msgs[msgs.length - 1] : null;
    const chatTitle = String(notif.conversationTitle || notif.title || '').trim();
    const body = lastMsg
      ? `${String(lastMsg.sender || '')}:${String(lastMsg.text || '')}`
      : String(notif.bigText || notif.text || '').trim();
    const dedupKey = `${String(notif.packageName || '').toLowerCase()}::${chatTitle}::${body}`;

    await mongoDb.collection('messages').updateOne(
      { deviceId, key, dedupKey },
      {
        $set: {
          ...notif,
          deviceId,
          key,
          dedupKey,
          postedAt,
        },
      },
      { upsert: true }
    );
  } catch {
    // ignore
  }
}

async function recordCommandLog(deviceId, entry) {
  if (!mongoDb || !deviceId) return;
  try {
    await mongoDb.collection('command_logs').insertOne({
      id: `${entry.ts || Date.now()}-${randomToken(4)}`,
      deviceId,
      ...entry,
    });
  } catch {
    // ignore
  }
}

async function recordScreenshotEntry(deviceId, frame, kind) {
  if (!mongoDb || !deviceId || !frame?.dataBase64) return;
  try {
    const col = mongoDb.collection('screenshots');
    const ts = Number(frame.ts || Date.now());
    await col.insertOne({
      id: `${ts}-${randomToken(4)}`,
      deviceId,
      dataBase64: frame.dataBase64,
      width: Number(frame.width || 0),
      height: Number(frame.height || 0),
      kind,
      ts,
    });
  } catch {
    // ignore
  }
}

async function recordCallLogEntries(deviceId, entries) {
  if (!mongoDb || !deviceId || !Array.isArray(entries) || entries.length === 0) return;
  try {
    const ops = entries.slice(0, 300).map((e) => {
      const id = String(e.id || `${e.date || Date.now()}-${e.number || 'unknown'}`);
      return {
        updateOne: {
          filter: { deviceId, id },
          update: {
            $set: {
              id,
              deviceId,
              number: String(e.number || 'Unknown'),
              ...(e.contactName ? { contactName: String(e.contactName) } : {}),
              type: String(e.type || 'unknown'),
              date: Number(e.date || Date.now()),
              durationSec: Number(e.durationSec || 0),
              ...(e.geocodedLocation ? { geocodedLocation: String(e.geocodedLocation) } : {}),
            },
          },
          upsert: true,
        },
      };
    });
    if (ops.length > 0) {
      await mongoDb.collection('call_logs').bulkWrite(ops, { ordered: false });
    }
  } catch {
    // ignore
  }
}

async function recordContactEntries(deviceId, entries) {
  if (!mongoDb || !deviceId || !Array.isArray(entries) || entries.length === 0) return;
  try {
    const now = Date.now();
    const ops = entries.slice(0, 2500).map((c) => {
      const id = String(c.id || c.primaryNumber || c.displayName || randomToken(4));
      const phones = Array.isArray(c.phones)
        ? c.phones
            .filter((p) => p && typeof p.number === 'string' && p.number.trim())
            .map((p) => ({
              number: String(p.number).trim(),
              ...(p.label ? { label: String(p.label) } : {}),
            }))
        : [];
      const emails = Array.isArray(c.emails)
        ? c.emails.filter((e) => typeof e === 'string' && e.trim()).map((e) => String(e).trim())
        : [];
      return {
        updateOne: {
          filter: { deviceId, id },
          update: {
            $set: {
              id,
              deviceId,
              displayName: String(c.displayName || c.primaryNumber || 'Unnamed Contact'),
              ...(c.primaryNumber ? { primaryNumber: String(c.primaryNumber) } : {}),
              phones,
              emails,
              starred: Boolean(c.starred),
              timesContacted: Number(c.timesContacted || 0),
              lastUpdatedTs: Number(c.lastUpdatedTs || 0),
              syncedAt: Number(c.syncedAt || now),
            },
          },
          upsert: true,
        },
      };
    });
    if (ops.length > 0) {
      await mongoDb.collection('contacts').bulkWrite(ops, { ordered: false });
    }
  } catch {
    // ignore
  }
}

async function recordVoiceRecordingEntry(deviceId, rec) {
  if (!mongoDb || !deviceId || !rec?.dataBase64) return;
  try {
    const col = mongoDb.collection('voice_recordings');
    const ts = Number(rec.ts || Date.now());
    const id = String(rec.id || `${ts}-aud`);
    await col.updateOne(
      { deviceId, id },
      {
        $set: {
          id,
          deviceId,
          dataBase64: String(rec.dataBase64),
          mimeType: String(rec.mimeType || 'audio/mp4'),
          durationMs: Number(rec.durationMs || 0),
          sizeBytes: Number(rec.sizeBytes || 0),
          sampleRate: Number(rec.sampleRate || 44100),
          source: String(rec.source || 'mic'),
          ts,
        },
      },
      { upsert: true }
    );
  } catch {
    // ignore
  }
}

async function recordLocationEntry(deviceId, loc) {
  if (!deviceId || !loc || typeof loc !== 'object') return;
  const lat = Number(loc.latitude);
  const lon = Number(loc.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return;
  }
  const ts = Number(loc.ts || Date.now());
  const id = String(loc.id || `${ts}-${randomToken(4)}`);
  const entry = {
    id,
    deviceId,
    latitude: lat,
    longitude: lon,
    accuracy: Number.isFinite(Number(loc.accuracy)) ? Number(loc.accuracy) : 0,
    ...(Number.isFinite(Number(loc.altitude)) ? { altitude: Number(loc.altitude) } : {}),
    ...(Number.isFinite(Number(loc.speed)) ? { speed: Number(loc.speed) } : {}),
    ...(Number.isFinite(Number(loc.bearing)) ? { bearing: Number(loc.bearing) } : {}),
    provider: String(loc.provider || 'unknown'),
    ...(loc.address ? { address: String(loc.address) } : {}),
    ...(Number.isFinite(Number(loc.batteryLevel)) ? { batteryLevel: Number(loc.batteryLevel) } : {}),
    ...(typeof loc.isCharging === 'boolean' ? { isCharging: loc.isCharging } : {}),
    ...(loc.networkType ? { networkType: String(loc.networkType) } : {}),
    ...(loc.wifiSsid ? { wifiSsid: String(loc.wifiSsid) } : {}),
    ...(loc.ipAddress ? { ipAddress: String(loc.ipAddress) } : {}),
    ...(typeof loc.screenOn === 'boolean' ? { screenOn: loc.screenOn } : {}),
    ...(typeof loc.isFresh === 'boolean' ? { isFresh: loc.isFresh } : {}),
    ...(loc.source ? { source: String(loc.source) } : {}),
    ...(Number.isFinite(Number(loc.fixTs)) ? { fixTs: Number(loc.fixTs) } : {}),
    ts,
  };

  const cached = fallbackDevices.get(deviceId);
  if (cached) {
    if (!cached.lastLocation || Number(cached.lastLocation.ts || 0) <= ts) {
      cached.lastLocation = entry;
    }
    cached.lastSeenAt = Math.max(Number(cached.lastSeenAt || 0), ts);
  }

  if (!mongoDb) return;
  try {
    const col = mongoDb.collection('location_history');
    await col.updateOne(
      { deviceId, id },
      { $set: entry },
      { upsert: true }
    );
    const dev = await mongoDb.collection('devices').findOne({ deviceId }, { projection: { lastLocation: 1 } });
    const prevTs = Number(dev?.lastLocation?.ts || 0);
    if (!dev?.lastLocation || prevTs <= ts) {
      await mongoDb.collection('devices').updateOne(
        { deviceId },
        { $set: { lastLocation: entry, lastSeenAt: Math.max(Date.now(), ts) } }
      );
    }
  } catch {
    // ignore
  }
}

async function persistAndroidEvent(deviceId, session, eventName, data, fallbackTs = Date.now(), queueId = null) {
  if (!deviceId || !eventName || !data) return;
  const eventTs = Number(data.ts || fallbackTs || Date.now());
  if (eventName === 'telemetry.update') {
    const now = Date.now();
    let stateChanged = false;
    if (typeof data.screenOn === 'boolean' && session.lastScreenOn !== data.screenOn) {
      const prevScreen = session.lastScreenOn;
      session.lastScreenOn = data.screenOn;
      stateChanged = true;
      if (prevScreen !== null) {
        await recordDeviceActivity(
          deviceId,
          data.screenOn ? 'screen_on' : 'screen_off',
          data.screenOn ? 'Device active (Screen On)' : 'Device idle (Screen Off)',
          data.networkType ? `${data.networkType} · ${data.batteryLevel ?? '?'}%` : undefined,
          now
        );
      }
    }
    if (typeof data.isCharging === 'boolean' && session.lastIsCharging !== data.isCharging) {
      const prevCharge = session.lastIsCharging;
      session.lastIsCharging = data.isCharging;
      stateChanged = true;
      if (prevCharge !== null) {
        await recordDeviceActivity(
          deviceId,
          data.isCharging ? 'charging' : 'discharging',
          data.isCharging ? 'Charger connected' : 'Charger disconnected',
          `${data.batteryLevel ?? '?'}%`,
          now
        );
      }
    }
    if (stateChanged || now - session.lastTelemetryAt >= TELEMETRY_PERSIST_INTERVAL_MS) {
      session.lastTelemetryAt = now;
      await persistTelemetrySnapshotInDb(deviceId, data);
    }
  } else if (eventName === 'clipboard.changed' && data.text) {
    const text = String(data.text);
    if (text !== session.lastClipboardText || queueId) {
      session.lastClipboardText = text;
      await recordClipboardEntry(deviceId, 'in', text, false, eventTs, queueId);
    }
  } else if (eventName === 'notification.posted') {
    await recordMessageEntry(deviceId, data);
  } else if (eventName === 'calllog.sync' && Array.isArray(data.entries)) {
    await recordCallLogEntries(deviceId, data.entries);
  } else if (eventName === 'contacts.sync' && Array.isArray(data.entries)) {
    await recordContactEntries(deviceId, data.entries);
  } else if (eventName === 'audio.recorded') {
    await recordVoiceRecordingEntry(deviceId, data);
  } else if (eventName === 'location.update') {
    await recordLocationEntry(deviceId, data);
  } else if (eventName === 'device.activity') {
    await recordDeviceActivity(
      deviceId,
      String(data.kind || 'activity'),
      String(data.label || 'Device event'),
      data.detail ? String(data.detail) : undefined,
      eventTs,
      queueId
    );
  }
}

async function recordLostModeState(deviceId, lostMode) {
  if (!deviceId || typeof lostMode !== 'boolean') return;
  const cached = fallbackDevices.get(deviceId);
  if (cached) cached.lostMode = lostMode;
  if (!mongoDb) return;
  try {
    await mongoDb.collection('devices').updateOne(
      { deviceId },
      { $set: { lostMode, lastSeenAt: Date.now() } }
    );
    await recordDeviceActivity(
      deviceId,
      lostMode ? 'lost_mode_on' : 'lost_mode_off',
      lostMode ? 'Anti-theft Lost Mode enabled' : 'Anti-theft Lost Mode disabled'
    );
  } catch {
    // ignore
  }
}

async function getSavedDevicesSnapshot() {
  if (!mongoDb) {
    return Array.from(persistentDevices.values()).map((s) => ({
      deviceId: s.deviceId,
      name: String(s.device?.name || s.device?.model || 'Android Device'),
      alias: null,
      model: String(s.device?.model || 'Unknown'),
      manufacturer: String(s.device?.manufacturer || 'Android'),
      androidVersion: String(s.device?.androidVersion || '?'),
      sdkInt: Number(s.device?.sdkInt || 0),
      online: s.androidWs?.readyState === 1,
      pairedAt: s.connectedAt,
      lastSeenAt: Date.now(),
      lastTelemetry: null,
      autoConnect: true,
    }));
  }
  const docs = await mongoDb
    .collection('devices')
    .find({}, { projection: { _id: 0, deviceSecret: 0 } })
    .sort({ online: -1, lastSeenAt: -1 })
    .toArray();
  return docs.map((d) => ({
    ...d,
    online: persistentDevices.get(d.deviceId)?.androidWs?.readyState === 1 || false,
  }));
}

function findSystemCloudflared() {
  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const out = execFileSync(cmd, ['cloudflared'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const first = out.split(/\r?\n/)[0]?.trim();
    return first && fs.existsSync(first) ? first : null;
  } catch {
    return null;
  }
}

async function waitForPublicDns(hostname, maxWaitMs = 15_000) {
  const resolver = new dns.Resolver();
  resolver.setServers(['1.1.1.1', '8.8.8.8']);
  const resolveAny = () =>
    new Promise((resolve) => {
      resolver.resolve4(hostname, (err4, addrs4) => {
        if (!err4 && addrs4?.length) return resolve(true);
        resolver.resolve6(hostname, (err6, addrs6) => {
          resolve(!err6 && Boolean(addrs6?.length));
        });
      });
    });

  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline && !shuttingDown && tunnelDesired) {
    if (await resolveAny()) {
      await new Promise((r) => setTimeout(r, 2000));
      for (let i = 0; i < 4; i++) {
        try {
          await dns.promises.lookup(hostname);
          return true;
        } catch {
          await new Promise((r) => setTimeout(r, 1000));
        }
      }
      return true;
    }
    await new Promise((r) => setTimeout(r, 800));
  }
  return false;
}

async function startPublicTunnel() {
  if (PUBLIC_WS_URL_ENV) {
    publicWsUrl = PUBLIC_WS_URL_ENV;
    tunnelStatus = 'online';
    tunnelProvider = 'custom';
    tunnelError = null;
    await syncRelayStateToDb();
    return getHealthPayload(true);
  }

  tunnelDesired = true;
  if (tunnelRestartTimer) {
    clearTimeout(tunnelRestartTimer);
    tunnelRestartTimer = null;
  }

  if (activeTunnel && tunnelStatus === 'online' && publicWsUrl) {
    return getHealthPayload(true);
  }

  if (tunnelStartPromise) {
    return tunnelStartPromise;
  }

  tunnelStartPromise = (async () => {
    try {
      tunnelStatus = 'starting';
      tunnelProvider = 'cloudflared';
      tunnelError = null;
      void syncRelayStateToDb();

      const cf = await import('cloudflared');
      const systemBin = findSystemCloudflared();
      if (systemBin) {
        cf.use(systemBin);
      } else if (!fs.existsSync(cf.bin)) {
        console.log('[AirLink Relay] Downloading cloudflared binary for any-network tunnel...');
        await cf.install(cf.bin);
      }

      if (!tunnelDesired || shuttingDown) {
        tunnelStatus = 'offline';
        return getHealthPayload(true);
      }

      const instance = CLOUDFLARE_TUNNEL_TOKEN
        ? cf.Tunnel.withToken(CLOUDFLARE_TUNNEL_TOKEN, { '--no-autoupdate': true })
        : cf.Tunnel.quick(`http://127.0.0.1:${PORT}`, { '--no-autoupdate': true });
      activeTunnel = instance;

      await new Promise((resolve) => {
        let settled = false;
        let candidateUrl = null;
        let edgeConnected = false;
        let activating = false;

        const finish = () => {
          if (!settled) {
            settled = true;
            resolve();
          }
        };

        const timeout = setTimeout(() => {
          if (tunnelStatus === 'starting') {
            if (CLOUDFLARE_TUNNEL_TOKEN && edgeConnected) {
              tunnelStatus = 'online';
              tunnelError = null;
            } else {
              tunnelError = 'Timed out waiting for Cloudflare Quick Tunnel URL';
              tunnelStatus = 'error';
            }
          }
          finish();
        }, 35_000);

        const maybeActivate = async () => {
          if (activating || !candidateUrl || !edgeConnected) return;
          activating = true;
          try {
            const host = new URL(candidateUrl.replace(/^ws/, 'http')).hostname;
            await waitForPublicDns(host);
          } catch {
            // proceed even if custom DNS check cannot run
          }
          clearTimeout(timeout);
          if (activeTunnel !== instance || !tunnelDesired || shuttingDown) {
            finish();
            return;
          }
          publicWsUrl = candidateUrl;
          tunnelStatus = 'online';
          tunnelError = null;
          console.log(`[AirLink Relay] Public WSS endpoint (any network): ${publicWsUrl}`);
          await syncRelayStateToDb();
          finish();
        };

        instance.once('url', (rawUrl) => {
          if (activeTunnel !== instance || !tunnelDesired) {
            finish();
            return;
          }
          candidateUrl = normalizeWsUrl(rawUrl);
          void maybeActivate();
        });

        instance.once('connected', () => {
          if (activeTunnel !== instance || !tunnelDesired) return;
          edgeConnected = true;
          void maybeActivate();
        });

        instance.on('error', (err) => {
          clearTimeout(timeout);
          if (activeTunnel !== instance) return;
          tunnelError = err?.message || 'Cloudflare tunnel failed';
          tunnelStatus = 'error';
          console.error('[AirLink Relay] Tunnel error:', tunnelError);
          void syncRelayStateToDb();
          finish();
        });

        instance.on('exit', (code) => {
          clearTimeout(timeout);
          if (activeTunnel !== instance) return;
          activeTunnel = null;
          publicWsUrl = null;
          if (!shuttingDown && tunnelDesired) {
            tunnelStatus = 'error';
            tunnelError = `Tunnel exited (code ${code ?? 'unknown'}). Retrying...`;
            void syncRelayStateToDb();
            tunnelRestartTimer = setTimeout(() => {
              tunnelRestartTimer = null;
              if (tunnelDesired && !shuttingDown) {
                void startPublicTunnel();
              }
            }, 5_000);
          } else {
            tunnelStatus = 'offline';
            void syncRelayStateToDb();
          }
          finish();
        });
      });
    } catch (err) {
      tunnelStatus = 'error';
      tunnelError = err instanceof Error ? err.message : 'Unable to start public tunnel';
      publicWsUrl = null;
      console.error('[AirLink Relay] Failed to start public tunnel:', tunnelError);
      void syncRelayStateToDb();
    } finally {
      tunnelStartPromise = null;
    }

    return getHealthPayload(true);
  })();

  return tunnelStartPromise;
}

function stopPublicTunnel() {
  tunnelDesired = false;
  if (tunnelRestartTimer) {
    clearTimeout(tunnelRestartTimer);
    tunnelRestartTimer = null;
  }
  if (activeTunnel) {
    const t = activeTunnel;
    activeTunnel = null;
    try {
      t.stop();
    } catch {
      // ignore
    }
  }
  if (!PUBLIC_WS_URL_ENV) {
    publicWsUrl = null;
    tunnelStatus = 'offline';
    tunnelProvider = null;
    tunnelError = null;
    void syncRelayStateToDb();
  }
}

function getHealthPayload() {
  const activePersistent = Array.from(persistentDevices.values()).filter(
    (s) => s.androidWs?.readyState === 1
  ).length;
  const activeRoomPairs = Array.from(rooms.values()).filter(
    (r) => r.webWs?.readyState === 1 && r.androidWs?.readyState === 1
  ).length;
  return {
    ok: true,
    service: 'hackite-airlink-relay',
    version: RELAY_VERSION,
    port: PORT,
    rooms: rooms.size,
    connectedDevices: persistentDevices.size,
    activePairs: activePersistent + activeRoomPairs,
    mongoConnected,
    lanIps: getLanIpv4Addresses(),
    publicWsUrl,
    tunnelStatus,
    tunnelProvider,
    tunnelError,
    uptimeSec: Math.round(process.uptime()),
  };
}

function readRequestJson(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 65536) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

function attachWebToDevice(ws, deviceId) {
  // Detach from any previous persistent device
  if (ws.attachedDeviceId && ws.attachedDeviceId !== deviceId) {
    const prev = persistentDevices.get(ws.attachedDeviceId);
    prev?.webClients.delete(ws);
    ws.attachedDeviceId = null;
  }

  const session = persistentDevices.get(deviceId);
  if (!session || session.androidWs.readyState !== 1) {
    safeSend(ws, { type: 'device_offline', deviceId });
    return false;
  }

  session.webClients.add(ws);
  ws.role = 'web';
  ws.attachedDeviceId = deviceId;
  ws.roomPin = null;

  safeSend(ws, {
    type: 'peer_joined',
    device: session.device,
    persistent: true,
  });
  return true;
}

function registerPersistentAndroid(ws, deviceId, device) {
  const existing = persistentDevices.get(deviceId);
  const webClients = existing ? existing.webClients : new Set();

  if (existing && existing.androidWs && existing.androidWs !== ws) {
    try {
      existing.androidWs.close(4000, 'Replaced by newer connection');
    } catch {
      // ignore
    }
  }

  const session = {
    deviceId,
    device,
    androidWs: ws,
    webClients,
    lastTelemetryAt: 0,
    lastScreenOn: existing?.lastScreenOn ?? null,
    lastIsCharging: existing?.lastIsCharging ?? null,
    lastClipboardText: existing?.lastClipboardText ?? '',
    pendingRpcs: new Map(),
    persistChain: Promise.resolve(),
    connectedAt: Date.now(),
  };

  persistentDevices.set(deviceId, session);
  ws.role = 'android';
  ws.deviceId = deviceId;
  ws.roomPin = null;

  void recordDeviceActivity(
    deviceId,
    'online',
    'Device connected to relay',
    `${device?.manufacturer || ''} ${device?.model || ''}`.trim()
  );

  // Notify any attached web clients
  for (const webWs of session.webClients) {
    if (webWs.readyState === 1) {
      safeSend(webWs, { type: 'peer_joined', device, persistent: true });
    } else {
      session.webClients.delete(webWs);
    }
  }

  broadcastToWatchers({
    type: 'saved_device_status',
    deviceId,
    online: true,
    device,
    lastSeenAt: Date.now(),
  });

  return session;
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Relay-Token, X-AirLink-Operator-Key');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
  const reqPath = reqUrl.pathname;

  if (req.method === 'OPTIONS' && (reqPath === '/health' || reqPath === '/' || reqPath === '/bootstrap')) {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    res.end();
    return;
  }

  if (req.method === 'GET' && (reqPath === '/health' || reqPath === '/')) {
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify(getHealthPayload()));
    return;
  }

  if (req.method === 'GET' && reqPath === '/bootstrap') {
    const ips = getLanIpv4Addresses();
    const lanUrls = ips.map((ip) => `ws://${ip}:${PORT}`);
    const recommendedWsUrl = publicWsUrl || lanUrls[0] || `ws://127.0.0.1:${PORT}`;
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store',
    });
    res.end(
      JSON.stringify({
        ok: true,
        relayVersion: RELAY_VERSION,
        publicWsUrl,
        lanUrls,
        recommendedWsUrl,
        tunnelStatus,
        ts: Date.now(),
      })
    );
    return;
  }

  if (req.method === 'GET' && reqPath === '/devices/live') {
    if (!isAuthorizedControlRequest(req)) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized relay control request' }));
      return;
    }
    const devices = [];
    const seen = new Set();
    for (const session of persistentDevices.values()) {
      seen.add(session.deviceId);
      const cached = fallbackDevices.get(session.deviceId);
      devices.push({
        deviceId: session.deviceId,
        name: String(session.device?.name || cached?.name || 'Android Device'),
        alias: cached?.alias ?? null,
        model: String(session.device?.model || cached?.model || 'Unknown'),
        manufacturer: String(session.device?.manufacturer || cached?.manufacturer || 'Android'),
        androidVersion: String(session.device?.androidVersion || cached?.androidVersion || '?'),
        sdkInt: Number(session.device?.sdkInt ?? cached?.sdkInt ?? 0),
        appVersion: session.device?.appVersion ? String(session.device.appVersion) : cached?.appVersion,
        lastRelayUrl: cached?.lastRelayUrl ?? publicWsUrl ?? null,
        online: session.androidWs?.readyState === 1,
        pairedAt: Number(cached?.pairedAt ?? session.connectedAt ?? Date.now()),
        lastSeenAt: Date.now(),
        autoConnect: cached?.autoConnect ?? true,
      });
    }
    for (const cached of fallbackDevices.values()) {
      const id = String(cached.deviceId || '');
      if (!id || seen.has(id)) continue;
      devices.push({
        deviceId: id,
        name: String(cached.name || 'Android Device'),
        alias: cached.alias ?? null,
        model: String(cached.model || 'Unknown'),
        manufacturer: String(cached.manufacturer || 'Android'),
        androidVersion: String(cached.androidVersion || '?'),
        sdkInt: Number(cached.sdkInt ?? 0),
        appVersion: cached.appVersion ? String(cached.appVersion) : undefined,
        lastRelayUrl: cached.lastRelayUrl ?? null,
        online: false,
        pairedAt: Number(cached.pairedAt ?? Date.now()),
        lastSeenAt: Number(cached.lastSeenAt ?? Date.now()),
        autoConnect: cached.autoConnect ?? true,
      });
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, devices }));
    return;
  }

  if (req.method === 'POST' && (reqPath === '/tunnel/start' || reqPath === '/tunnel/stop' || reqPath === '/devices/revoke')) {
    if (!isAuthorizedControlRequest(req)) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized relay control request' }));
      return;
    }
    if (reqPath === '/tunnel/start') {
      const health = await startPublicTunnel();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(health));
      return;
    }

    if (reqPath === '/tunnel/stop') {
      stopPublicTunnel();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(getHealthPayload(true)));
      return;
    }

    if (reqPath === '/devices/revoke') {
      const body = await readRequestJson(req);
      const targetId = String(body?.deviceId || '').trim();
      if (targetId) {
        fallbackDevices.delete(targetId);
      }
      if (targetId && persistentDevices.has(targetId)) {
        const session = persistentDevices.get(targetId);
        persistentDevices.delete(targetId);
        if (session?.androidWs?.readyState === 1) {
          safeSend(session.androidWs, {
            type: 'relay_error',
            code: 'DEVICE_REVOKED',
            message: 'Device removed from Saved Devices on Web.',
          });
          try {
            session.androidWs.close(4001, 'Device revoked');
          } catch {
            // ignore
          }
        }
        for (const webWs of session?.webClients || []) {
          if (webWs.attachedDeviceId === targetId) {
            webWs.attachedDeviceId = null;
          }
          safeSend(webWs, { type: 'peer_left', reason: 'Device removed from Saved Devices' });
        }
      }
      if (targetId) {
        broadcastToWatchers({
          type: 'saved_device_status',
          deviceId: targetId,
          online: false,
          lastSeenAt: Date.now(),
        });
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Not found' }));
});

const wss = new WebSocketServer({
  server,
  maxPayload: 32 * 1024 * 1024,
});

wss.on('connection', (ws, req) => {
  ws.isAlive = true;
  ws.missedPongs = 0;
  ws.role = null; // 'web' | 'android'
  ws.roomPin = null;
  ws.deviceId = null;
  ws.attachedDeviceId = null;
  ws.clientIp = getClientIp(req);

  ws.on('pong', () => {
    ws.isAlive = true;
    ws.missedPongs = 0;
  });

  ws.on('message', async (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString('utf8'));
    } catch {
      safeSend(ws, {
        type: 'relay_error',
        code: 'INVALID_JSON',
        message: 'Malformed JSON payload',
      });
      return;
    }

    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'ping') {
      ws.isAlive = true;
      ws.missedPongs = 0;
      safeSend(ws, { type: 'pong', ts: Date.now() });
      return;
    }

    if (msg.type === 'watch_devices') {
      ws.role = 'web';
      webWatchers.add(ws);
      const devices = await getSavedDevicesSnapshot();
      safeSend(ws, { type: 'saved_devices_snapshot', devices });
      return;
    }

    if (msg.type === 'attach_device') {
      const deviceId = typeof msg.deviceId === 'string' ? msg.deviceId.trim() : '';
      if (!deviceId) {
        safeSend(ws, {
          type: 'relay_error',
          code: 'INVALID_DEVICE',
          message: 'deviceId is required',
        });
        return;
      }
      attachWebToDevice(ws, deviceId);
      return;
    }

    if (msg.type === 'detach_device') {
      if (ws.attachedDeviceId) {
        const session = persistentDevices.get(ws.attachedDeviceId);
        session?.webClients.delete(ws);
        ws.attachedDeviceId = null;
      }
      return;
    }

    if (msg.type === 'create_room') {
      // Detach from any previous PIN room owned by this web socket
      if (ws.roomPin && rooms.has(ws.roomPin)) {
        const old = rooms.get(ws.roomPin);
        if (old.webWs === ws) {
          rooms.delete(ws.roomPin);
        }
      }

      const requestedPin = typeof msg.pin === 'string' && /^\d{6}$/.test(msg.pin) ? msg.pin : null;
      const pin = requestedPin && !rooms.has(requestedPin) ? requestedPin : randomPin();
      const token = randomToken(8);
      const createdAt = Date.now();

      rooms.set(pin, {
        pin,
        token,
        webWs: ws,
        androidWs: null,
        device: null,
        createdAt,
        lastActivity: createdAt,
        failedAttempts: 0,
      });
      ws.role = 'web';
      ws.roomPin = pin;

      safeSend(ws, { type: 'room_created', pin, token, createdAt });
      return;
    }

    if (msg.type === 'join_room') {
      if (isRateLimited(ws.clientIp)) {
        safeSend(ws, {
          type: 'relay_error',
          code: 'RATE_LIMITED',
          message: 'Too many failed pairing attempts. Please wait 60 seconds.',
        });
        return;
      }

      const pin = typeof msg.pin === 'string' ? msg.pin.trim() : '';
      const room = rooms.get(pin);
      if (!room || !room.webWs || room.webWs.readyState !== 1) {
        recordJoinFailure(ws.clientIp);
        safeSend(ws, {
          type: 'relay_error',
          code: 'ROOM_NOT_FOUND',
          message: `No active AirLink Web session for PIN ${pin || '(empty)'}`,
        });
        return;
      }

      if (room.failedAttempts >= MAX_ROOM_FAILED_ATTEMPTS) {
        recordJoinFailure(ws.clientIp);
        safeSend(ws, {
          type: 'relay_error',
          code: 'ROOM_LOCKED',
          message: 'Pairing PIN locked due to repeated invalid attempts. Generate a New PIN on Web.',
        });
        return;
      }

      if (typeof msg.token === 'string' && msg.token.length > 0 && msg.token !== room.token) {
        room.failedAttempts += 1;
        recordJoinFailure(ws.clientIp);
        safeSend(ws, {
          type: 'relay_error',
          code: 'INVALID_TOKEN',
          message: 'QR pairing token mismatch. Refresh QR code on Web.',
        });
        return;
      }

      const device = msg.device && typeof msg.device === 'object'
        ? msg.device
        : {
            id: `anon-${randomToken(6)}`,
            name: 'Android Device',
            model: 'Unknown',
            manufacturer: 'Android',
            androidVersion: '?',
            sdkInt: 0,
          };

      const relayUrlUsed = typeof msg.relayUrl === 'string' ? normalizeWsUrl(msg.relayUrl) : publicWsUrl;
      const { deviceId, deviceSecret } = await upsertPairedDeviceInDb(device, relayUrlUsed);

      const webWs = room.webWs;
      rooms.delete(pin);

      if (deviceId && deviceSecret) {
        const session = registerPersistentAndroid(ws, deviceId, device);
        session.webClients.add(webWs);
        webWs.attachedDeviceId = deviceId;
        webWs.roomPin = null;

        safeSend(ws, {
          type: 'paired',
          pin,
          relayVersion: RELAY_VERSION,
          deviceId,
          deviceSecret,
          persistent: true,
          webAttached: true,
        });
        safeSend(webWs, { type: 'peer_joined', device, persistent: true });
      } else {
        // Fallback if MongoDB is unavailable: keep classic ephemeral room
        rooms.set(pin, {
          pin,
          token: room.token,
          webWs,
          androidWs: ws,
          device,
          createdAt: room.createdAt,
          lastActivity: Date.now(),
          failedAttempts: 0,
        });
        ws.role = 'android';
        ws.roomPin = pin;
        safeSend(ws, { type: 'paired', pin, relayVersion: RELAY_VERSION, persistent: false });
        safeSend(webWs, { type: 'peer_joined', device, persistent: false });
      }
      return;
    }

    if (msg.type === 'auto_enroll') {
      if (isRateLimited(ws.clientIp)) {
        safeSend(ws, {
          type: 'relay_error',
          code: 'RATE_LIMITED',
          message: 'Too many enrollment attempts. Please wait 60 seconds.',
        });
        return;
      }

      const rawDevice = msg.device && typeof msg.device === 'object' ? msg.device : {};
      const resolvedId =
        typeof rawDevice.id === 'string' && rawDevice.id.trim()
          ? rawDevice.id.trim()
          : `apk-${randomToken(8)}`;
      const device = {
        id: resolvedId,
        name: String(rawDevice.name || rawDevice.model || 'Android Device'),
        model: String(rawDevice.model || 'Unknown'),
        manufacturer: String(rawDevice.manufacturer || 'Android'),
        androidVersion: String(rawDevice.androidVersion || '?'),
        sdkInt: Number(rawDevice.sdkInt || 0),
        ...(rawDevice.appVersion ? { appVersion: String(rawDevice.appVersion) } : {}),
      };

      const relayUrlUsed = typeof msg.relayUrl === 'string' ? normalizeWsUrl(msg.relayUrl) : publicWsUrl;
      const { deviceId, deviceSecret } = await upsertPairedDeviceInDb(device, relayUrlUsed);
      const session = registerPersistentAndroid(ws, deviceId || resolvedId, device);

      void recordDeviceActivity(
        deviceId || resolvedId,
        'auto_enroll',
        'APK auto-enrolled cleanly',
        `${device.manufacturer} ${device.model}`
      );

      safeSend(ws, {
        type: 'paired',
        relayVersion: RELAY_VERSION,
        deviceId: deviceId || resolvedId,
        deviceSecret: deviceSecret || randomToken(24),
        persistent: true,
        autoEnrolled: true,
        webAttached: session.webClients.size > 0,
      });
      return;
    }

    if (msg.type === 'connect_saved') {
      if (isRateLimited(ws.clientIp)) {
        safeSend(ws, {
          type: 'relay_error',
          code: 'RATE_LIMITED',
          message: 'Too many authentication attempts. Please wait 60 seconds.',
        });
        return;
      }

      const deviceId = typeof msg.deviceId === 'string' ? msg.deviceId.trim() : '';
      const deviceSecret = typeof msg.deviceSecret === 'string' ? msg.deviceSecret.trim() : '';
      if (!deviceId || !deviceSecret) {
        safeSend(ws, {
          type: 'relay_error',
          code: 'DEVICE_REVOKED',
          message: 'Missing saved device credentials. Please pair via QR code.',
        });
        return;
      }

      const device = msg.device && typeof msg.device === 'object' ? msg.device : { id: deviceId };
      const relayUrlUsed = typeof msg.relayUrl === 'string' ? normalizeWsUrl(msg.relayUrl) : publicWsUrl;
      let verified = await verifySavedDeviceInDb(deviceId, deviceSecret, device, relayUrlUsed);

      // If relay restarted without DB persistence, allow seamless re-enrollment in single-user mode
      if (!verified && !mongoDb) {
        const upserted = await upsertPairedDeviceInDb({ ...device, id: deviceId }, relayUrlUsed);
        verified = { ...device, deviceSecret: upserted.deviceSecret };
      }

      if (!verified) {
        recordJoinFailure(ws.clientIp);
        safeSend(ws, {
          type: 'relay_error',
          code: 'DEVICE_REVOKED',
          message: 'Device not found or removed on Web. Scan QR code to re-pair.',
        });
        return;
      }

      const session = registerPersistentAndroid(ws, deviceId, {
        id: deviceId,
        name: String(device.name || verified.name || 'Android Device'),
        model: String(device.model || verified.model || 'Unknown'),
        manufacturer: String(device.manufacturer || verified.manufacturer || 'Android'),
        androidVersion: String(device.androidVersion || verified.androidVersion || '?'),
        sdkInt: Number(device.sdkInt ?? verified.sdkInt ?? 0),
        appVersion: device.appVersion ? String(device.appVersion) : verified.appVersion,
      });

      safeSend(ws, {
        type: 'paired',
        relayVersion: RELAY_VERSION,
        deviceId,
        ...(verified.deviceSecret ? { deviceSecret: String(verified.deviceSecret) } : {}),
        persistent: true,
        webAttached: session.webClients.size > 0,
      });
      return;
    }

    // Forward RPC & Events inside persistent device session first
    if (ws.role === 'web' && ws.attachedDeviceId) {
      const session = persistentDevices.get(ws.attachedDeviceId);
      if (!session || session.androidWs.readyState !== 1) {
        if (msg.type === 'rpc_req' && msg.id) {
          safeSend(ws, {
            type: 'rpc_res',
            id: msg.id,
            ok: false,
            error: 'Android device is currently offline',
          });
        }
        return;
      }
      if (msg.type === 'rpc_req' && msg.id && msg.method) {
        if (msg.method === 'clipboard.set' && typeof msg.params?.text === 'string' && msg.params.text.trim()) {
          const text = msg.params.text;
          session.lastClipboardText = text;
          void recordClipboardEntry(ws.attachedDeviceId, 'out', text, Boolean(msg.params?.openUrl));
        }
        if (
          msg.method === 'shell.exec' ||
          msg.method === 'screen.screenshot' ||
          msg.method === 'camera.snapshot' ||
          msg.method === 'calllogs.list' ||
          msg.method === 'contacts.list' ||
          msg.method === 'audio.stop' ||
          msg.method === 'audio.record' ||
          msg.method === 'clipboard.get' ||
          msg.method === 'location.get' ||
          msg.method === 'location.config' ||
          msg.method === 'location.start' ||
          msg.method === 'location.stop'
        ) {
          session.pendingRpcs.set(msg.id, {
            method: msg.method,
            params: msg.params || {},
            ts: Date.now(),
          });
        }
      }
      safeSend(session.androidWs, msg);
      return;
    }

    if (ws.role === 'android' && ws.deviceId) {
      const session = persistentDevices.get(ws.deviceId);
      if (!session) return;

      if (msg.type === 'rpc_res' && msg.id && session.pendingRpcs.has(msg.id)) {
        const meta = session.pendingRpcs.get(msg.id);
        session.pendingRpcs.delete(msg.id);
        if (meta.method === 'shell.exec') {
          const resObj = msg.result && typeof msg.result === 'object' ? msg.result : {};
          void recordCommandLog(ws.deviceId, {
            command: String(meta.params?.command || resObj.command || ''),
            exitCode: msg.ok ? Number(resObj.exitCode ?? 0) : -1,
            stdout: String(resObj.stdout || ''),
            stderr: msg.ok ? String(resObj.stderr || '') : String(msg.error || 'Command failed'),
            durationMs: Number(resObj.durationMs || Date.now() - meta.ts),
            cwd: resObj.cwd ? String(resObj.cwd) : undefined,
            ts: Number(resObj.ts || Date.now()),
          });
        } else if ((meta.method === 'screen.screenshot' || meta.method === 'camera.snapshot') && msg.ok && msg.result) {
          void recordScreenshotEntry(
            ws.deviceId,
            msg.result,
            meta.method === 'screen.screenshot' ? 'screenshot' : 'camera'
          );
        } else if (meta.method === 'calllogs.list' && msg.ok && Array.isArray(msg.result?.entries)) {
          void recordCallLogEntries(ws.deviceId, msg.result.entries);
        } else if (meta.method === 'contacts.list' && msg.ok && Array.isArray(msg.result?.entries)) {
          void recordContactEntries(ws.deviceId, msg.result.entries);
        } else if ((meta.method === 'audio.stop' || meta.method === 'audio.record') && msg.ok && msg.result) {
          void recordVoiceRecordingEntry(ws.deviceId, msg.result);
        } else if (meta.method === 'clipboard.get' && msg.ok && typeof msg.result?.text === 'string') {
          const text = msg.result.text.trim() ? String(msg.result.text) : '';
          if (text && text !== session.lastClipboardText) {
            session.lastClipboardText = text;
            void recordClipboardEntry(
              ws.deviceId,
              'in',
              text,
              false,
              Number(msg.result.ts || Date.now())
            );
          }
        } else if (meta.method === 'location.get' && msg.ok && msg.result) {
          void recordLocationEntry(ws.deviceId, msg.result);
        } else if (
          (meta.method === 'location.config' || meta.method === 'location.start' || meta.method === 'location.stop') &&
          msg.ok &&
          msg.result &&
          typeof msg.result.lostMode === 'boolean'
        ) {
          if (meta.method === 'location.config' || meta.params?.lostMode !== undefined) {
            void recordLostModeState(ws.deviceId, msg.result.lostMode);
          }
        }
      }

      if (msg.type === 'sync_batch' && Array.isArray(msg.events)) {
        const acked = [];
        for (const item of msg.events) {
          if (!item || typeof item.event !== 'string' || !item.data) continue;
          const qId = typeof item.queueId === 'string' ? item.queueId : null;
          await persistAndroidEvent(ws.deviceId, session, item.event, item.data, item.ts, qId);
          if (qId) acked.push(qId);
          for (const webWs of session.webClients) {
            if (webWs.readyState === 1) {
              safeSend(webWs, {
                type: 'event',
                event: item.event,
                data: item.data,
                ts: Number(item.ts || item.data?.ts || Date.now()),
              });
            } else {
              session.webClients.delete(webWs);
            }
          }
        }
        if (acked.length > 0) {
          safeSend(ws, { type: 'event_ack', queueIds: acked });
        }
        return;
      }

      if (msg.type === 'event') {
        const qId = typeof msg._queueId === 'string' ? msg._queueId : null;
        if (msg.event === 'telemetry.update' && msg.data) {
          session.persistChain = (session.persistChain || Promise.resolve())
            .then(() => persistAndroidEvent(ws.deviceId, session, msg.event, msg.data, msg.ts, qId))
            .catch(() => {});
        } else if (msg.data) {
          await persistAndroidEvent(ws.deviceId, session, msg.event, msg.data, msg.ts, qId);
          if (qId) {
            safeSend(ws, { type: 'event_ack', queueIds: [qId] });
          }
        }
      }

      for (const webWs of session.webClients) {
        if (webWs.readyState === 1) {
          safeSend(webWs, msg);
        } else {
          session.webClients.delete(webWs);
        }
      }
      return;
    }

    // Fallback: ephemeral PIN room forwarding (when MongoDB is unavailable)
    const room = ws.roomPin ? rooms.get(ws.roomPin) : null;
    if (!room) {
      safeSend(ws, {
        type: 'relay_error',
        code: 'NOT_PAIRED',
        message: 'Socket is not paired to an active device or room',
      });
      return;
    }

    room.lastActivity = Date.now();

    if (ws.role === 'web') {
      if (!room.androidWs || room.androidWs.readyState !== 1) {
        if (msg.type === 'rpc_req' && msg.id) {
          safeSend(ws, {
            type: 'rpc_res',
            id: msg.id,
            ok: false,
            error: 'Android device is disconnected',
          });
        }
        return;
      }
      safeSend(room.androidWs, msg);
      return;
    }

    if (ws.role === 'android') {
      if (room.webWs && room.webWs.readyState === 1) {
        safeSend(room.webWs, msg);
      }
    }
  });

  ws.on('close', () => {
    webWatchers.delete(ws);

    // Detach web client from persistent device WITHOUT disconnecting Android!
    if (ws.role === 'web' && ws.attachedDeviceId) {
      const session = persistentDevices.get(ws.attachedDeviceId);
      if (session) {
        session.webClients.delete(ws);
        if (session.webClients.size === 0 && session.androidWs.readyState === 1) {
          safeSend(session.androidWs, {
            type: 'web_detached',
            reason: 'Web dashboard closed — staying online in always-on standby',
          });
        }
      }
      ws.attachedDeviceId = null;
    }

    // Persistent Android disconnected
    if (ws.role === 'android' && ws.deviceId) {
      const session = persistentDevices.get(ws.deviceId);
      if (session && session.androidWs === ws) {
        persistentDevices.delete(ws.deviceId);
        void markDeviceOfflineInDb(ws.deviceId);
        for (const webWs of session.webClients) {
          if (webWs.readyState === 1) {
            safeSend(webWs, { type: 'peer_left', reason: 'Android device went offline' });
          }
        }
        broadcastToWatchers({
          type: 'saved_device_status',
          deviceId: ws.deviceId,
          online: false,
          lastSeenAt: Date.now(),
        });
      }
      return;
    }

    // Ephemeral PIN room cleanup
    const pin = ws.roomPin;
    if (!pin || !rooms.has(pin)) return;
    const room = rooms.get(pin);
    if (ws.role === 'web' && room.webWs === ws) {
      if (room.androidWs && room.androidWs.readyState === 1) {
        safeSend(room.androidWs, { type: 'peer_left', reason: 'Web session closed' });
      }
      rooms.delete(pin);
    } else if (ws.role === 'android' && room.androidWs === ws) {
      room.androidWs = null;
      room.device = null;
      if (room.webWs && room.webWs.readyState === 1) {
        safeSend(room.webWs, { type: 'peer_left', reason: 'Android device disconnected' });
      }
    }
  });
});

// Periodic keepalive & stale room/rate-limit cleanup
const interval = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      ws.missedPongs = (ws.missedPongs || 0) + 1;
      if (ws.missedPongs >= 5) {
        ws.terminate();
        continue;
      }
    } else {
      ws.missedPongs = 0;
    }
    ws.isAlive = false;
    try {
      ws.ping();
    } catch {
      // ignore
    }
  }

  if (tunnelDesired && !shuttingDown && !activeTunnel && !tunnelStartPromise && !tunnelRestartTimer) {
    void startPublicTunnel();
  }

  const now = Date.now();
  for (const [pin, room] of rooms.entries()) {
    const webDead = !room.webWs || room.webWs.readyState !== 1;
    if (webDead && now - room.lastActivity > 60_000) {
      rooms.delete(pin);
    }
  }
  for (const [ip, entry] of joinRateLimits.entries()) {
    if (now > entry.resetAt) {
      joinRateLimits.delete(ip);
    }
  }
  for (const session of persistentDevices.values()) {
    if (!session.pendingRpcs) continue;
    for (const [rpcId, meta] of session.pendingRpcs.entries()) {
      if (now - meta.ts > 90_000) {
        session.pendingRpcs.delete(rpcId);
      }
    }
  }
}, 12_000);

wss.on('close', () => {
  clearInterval(interval);
});

async function shutdown() {
  shuttingDown = true;
  if (mongoRetryTimer) {
    clearTimeout(mongoRetryTimer);
    mongoRetryTimer = null;
  }
  stopPublicTunnel();
  clearInterval(interval);
  try {
    for (const deviceId of persistentDevices.keys()) {
      await markDeviceOfflineInDb(deviceId);
    }
    await mongoClient?.close();
    wss.close();
    server.close();
  } catch {
    // ignore
  }
  process.exit(0);
}

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());

void initMongo().finally(() => {
  server.listen(PORT, HOST, () => {
    const ips = getLanIpv4Addresses();
    console.log(`[AirLink Relay] Listening on ws://${HOST}:${PORT}`);
    if (ips.length > 0) {
      console.log(`[AirLink Relay] LAN endpoints: ${ips.map((ip) => `ws://${ip}:${PORT}`).join(', ')}`);
    }
    if (PUBLIC_WS_URL_ENV) {
      console.log(`[AirLink Relay] Configured public WSS endpoint: ${PUBLIC_WS_URL_ENV}`);
    } else if (TUNNEL_MODE !== 'off') {
      console.log('[AirLink Relay] Starting Cloudflare Quick Tunnel for any-network access...');
      void startPublicTunnel();
    }
  });
});
