import crypto from 'node:crypto';
import { MongoClient, type Db } from 'mongodb';
import type {
  CallLogEntry,
  ClipboardHistoryItem,
  CommandLogItem,
  DeviceActivityItem,
  DeviceContactEntry,
  DeviceIdentity,
  DeviceLocationPoint,
  DeviceNotification,
  DeviceTelemetry,
  ScreenshotItem,
  VoiceRecordingItem,
} from '@/lib/deviceLink/protocol';

export interface SavedDeviceRecord {
  deviceId: string;
  name: string;
  alias: string | null;
  model: string;
  manufacturer: string;
  androidVersion: string;
  sdkInt: number;
  appVersion?: string;
  lastRelayUrl?: string | null;
  online: boolean;
  pairedAt: number;
  lastSeenAt: number;
  lastScreenOn?: boolean | null;
  lastActiveAt?: number | null;
  lastTelemetry?: DeviceTelemetry | null;
  lastLocation?: DeviceLocationPoint | null;
  lostMode?: boolean;
  autoConnect: boolean;
}

interface SavedDeviceDoc extends SavedDeviceRecord {
  deviceSecret: string;
}

export interface RelayStateDoc {
  _id: string;
  publicWsUrl: string | null;
  localWsUrl: string;
  lanIps: string[];
  relayPort: number;
  tunnelStatus: string;
  tunnelProvider: string | null;
  updatedAt: number;
}

declare global {
  var __airlinkMongoClientPromise: Promise<MongoClient> | undefined;
  var __airlinkMongoIndexed: boolean | undefined;
}

function getMongoUri(): string | null {
  const uri = process.env.MONGODB_URI?.trim();
  return uri || null;
}

function getDbName(): string {
  return process.env.MONGODB_DB?.trim() || 'airlink';
}

export async function getAirLinkDb(): Promise<Db | null> {
  const uri = getMongoUri();
  if (!uri) return null;

  if (!globalThis.__airlinkMongoClientPromise) {
    const client = new MongoClient(uri, {
      serverSelectionTimeoutMS: 6000,
      maxPoolSize: 10,
    });
    globalThis.__airlinkMongoClientPromise = client.connect().catch((err) => {
      globalThis.__airlinkMongoClientPromise = undefined;
      throw err;
    });
  }

  const client = await globalThis.__airlinkMongoClientPromise;
  const db = client.db(getDbName());

  if (!globalThis.__airlinkMongoIndexed) {
    globalThis.__airlinkMongoIndexed = true;
    await Promise.all([
      db.collection<SavedDeviceDoc>('devices').createIndex({ deviceId: 1 }, { unique: true }),
      db.collection<ClipboardHistoryItem>('clipboard_history').createIndex({ deviceId: 1, ts: -1 }),
      db.collection<DeviceActivityItem>('device_activity').createIndex({ deviceId: 1, ts: -1 }),
      db.collection<DeviceNotification>('messages').createIndex({ deviceId: 1, postedAt: -1 }),
      db.collection<CommandLogItem>('command_logs').createIndex({ deviceId: 1, ts: -1 }),
      db.collection<ScreenshotItem>('screenshots').createIndex({ deviceId: 1, ts: -1 }),
      db.collection<CallLogEntry>('call_logs').createIndex({ deviceId: 1, date: -1 }),
      db.collection<DeviceContactEntry>('contacts').createIndex({ deviceId: 1, id: 1 }),
      db.collection<VoiceRecordingItem>('voice_recordings').createIndex({ deviceId: 1, ts: -1 }),
      db.collection<DeviceLocationPoint>('location_history').createIndex({ deviceId: 1, ts: -1 }),
    ]).catch(() => {
      globalThis.__airlinkMongoIndexed = false;
    });
  }

  return db;
}

function stripSecret(doc: SavedDeviceDoc): SavedDeviceRecord {
  const { deviceSecret: _secret, ...rest } = doc;
  return rest;
}

export async function listSavedDevices(): Promise<SavedDeviceRecord[]> {
  const db = await getAirLinkDb();
  if (!db) return [];
  const docs = await db
    .collection<SavedDeviceDoc>('devices')
    .find({}, { projection: { _id: 0, deviceSecret: 0 } })
    .sort({ online: -1, lastSeenAt: -1 })
    .toArray();
  return docs;
}

export async function getSavedDevice(deviceId: string): Promise<SavedDeviceRecord | null> {
  const db = await getAirLinkDb();
  if (!db) return null;
  const doc = await db
    .collection<SavedDeviceDoc>('devices')
    .findOne({ deviceId }, { projection: { _id: 0, deviceSecret: 0 } });
  return doc ?? null;
}

export async function updateSavedDevice(
  deviceId: string,
  patch: { alias?: string | null; autoConnect?: boolean }
): Promise<SavedDeviceRecord | null> {
  const db = await getAirLinkDb();
  if (!db) return null;
  const updateFields: Partial<SavedDeviceDoc> = {};
  if ('alias' in patch) {
    updateFields.alias = patch.alias?.trim() || null;
  }
  if (typeof patch.autoConnect === 'boolean') {
    updateFields.autoConnect = patch.autoConnect;
  }
  const result = await db
    .collection<SavedDeviceDoc>('devices')
    .findOneAndUpdate(
      { deviceId },
      { $set: updateFields },
      { returnDocument: 'after', projection: { _id: 0 } }
    );
  return result ? stripSecret(result) : null;
}

export async function deleteSavedDevice(deviceId: string): Promise<boolean> {
  const db = await getAirLinkDb();
  if (!db) return false;
  const res = await db.collection<SavedDeviceDoc>('devices').deleteOne({ deviceId });
  await Promise.all([
    db.collection('clipboard_history').deleteMany({ deviceId }),
    db.collection('device_activity').deleteMany({ deviceId }),
    db.collection('messages').deleteMany({ deviceId }),
    db.collection('command_logs').deleteMany({ deviceId }),
    db.collection('screenshots').deleteMany({ deviceId }),
    db.collection('call_logs').deleteMany({ deviceId }),
    db.collection('contacts').deleteMany({ deviceId }),
    db.collection('voice_recordings').deleteMany({ deviceId }),
    db.collection('location_history').deleteMany({ deviceId }),
  ]).catch(() => {});
  return res.deletedCount > 0;
}

export async function getStoredRelayState(): Promise<RelayStateDoc | null> {
  const db = await getAirLinkDb();
  if (!db) return null;
  return db.collection<RelayStateDoc>('relay_state').findOne({ _id: 'primary' });
}

export interface DateFilterOptions {
  from?: number | null;
  to?: number | null;
}

function buildDateQuery(field: string, filter?: DateFilterOptions): Record<string, unknown> {
  if (!filter) return {};
  const range: Record<string, number> = {};
  if (typeof filter.from === 'number' && Number.isFinite(filter.from)) {
    range.$gte = filter.from;
  }
  if (typeof filter.to === 'number' && Number.isFinite(filter.to)) {
    range.$lte = filter.to;
  }
  return Object.keys(range).length > 0 ? { [field]: range } : {};
}

export async function getDeviceHistory(deviceId: string, dateFilter?: DateFilterOptions) {
  const db = await getAirLinkDb();
  if (!db) {
    return {
      clipboardHistory: [] as ClipboardHistoryItem[],
      messages: [] as DeviceNotification[],
      commandLogs: [] as CommandLogItem[],
      activityLogs: [] as DeviceActivityItem[],
      screenshots: [] as ScreenshotItem[],
      callLogs: [] as CallLogEntry[],
      contacts: [] as DeviceContactEntry[],
      voiceRecordings: [] as VoiceRecordingItem[],
      locationHistory: [] as DeviceLocationPoint[],
    };
  }

  const [
    clipboardHistory,
    messages,
    commandLogs,
    activityLogs,
    screenshots,
    callLogs,
    contacts,
    voiceRecordings,
    locationHistory,
  ] = await Promise.all([
    db
      .collection<ClipboardHistoryItem>('clipboard_history')
      .find({ deviceId, ...buildDateQuery('ts', dateFilter) }, { projection: { _id: 0 } })
      .sort({ ts: -1 })
      .limit(500)
      .toArray(),
    db
      .collection<DeviceNotification>('messages')
      .find({ deviceId, ...buildDateQuery('postedAt', dateFilter) }, { projection: { _id: 0 } })
      .sort({ postedAt: -1 })
      .limit(500)
      .toArray(),
    db
      .collection<CommandLogItem>('command_logs')
      .find({ deviceId, ...buildDateQuery('ts', dateFilter) }, { projection: { _id: 0 } })
      .sort({ ts: -1 })
      .limit(200)
      .toArray(),
    db
      .collection<DeviceActivityItem>('device_activity')
      .find({ deviceId, ...buildDateQuery('ts', dateFilter) }, { projection: { _id: 0 } })
      .sort({ ts: -1 })
      .limit(500)
      .toArray(),
    db
      .collection<ScreenshotItem>('screenshots')
      .find({ deviceId, ...buildDateQuery('ts', dateFilter) }, { projection: { _id: 0 } })
      .sort({ ts: -1 })
      .limit(100)
      .toArray(),
    db
      .collection<CallLogEntry>('call_logs')
      .find({ deviceId, ...buildDateQuery('date', dateFilter) }, { projection: { _id: 0 } })
      .sort({ date: -1 })
      .limit(500)
      .toArray(),
    db
      .collection<DeviceContactEntry>('contacts')
      .find({ deviceId, ...buildDateQuery('syncedAt', dateFilter) }, { projection: { _id: 0 } })
      .sort({ displayName: 1 })
      .limit(2500)
      .toArray(),
    db
      .collection<VoiceRecordingItem>('voice_recordings')
      .find({ deviceId, ...buildDateQuery('ts', dateFilter) }, { projection: { _id: 0 } })
      .sort({ ts: -1 })
      .limit(50)
      .toArray(),
    db
      .collection<DeviceLocationPoint>('location_history')
      .find({ deviceId, ...buildDateQuery('ts', dateFilter) }, { projection: { _id: 0 } })
      .sort({ ts: -1 })
      .limit(1000)
      .toArray(),
  ]);

  return {
    clipboardHistory,
    messages,
    commandLogs,
    activityLogs,
    screenshots,
    callLogs,
    contacts,
    voiceRecordings,
    locationHistory,
  };
}

export async function saveScreenshotRecord(item: ScreenshotItem): Promise<void> {
  const db = await getAirLinkDb();
  if (!db) return;
  const col = db.collection<ScreenshotItem>('screenshots');
  await col.insertOne({ ...item, id: item.id || `${item.ts}-${Math.random().toString(16).slice(2, 8)}` });
}

export type HistoryKind =
  | 'clipboard'
  | 'messages'
  | 'commands'
  | 'activity'
  | 'screenshots'
  | 'calllogs'
  | 'contacts'
  | 'recordings'
  | 'locations'
  | 'all';

export async function clearDeviceHistory(
  deviceId: string,
  kind: HistoryKind,
  dateFilter?: DateFilterOptions
): Promise<{ deletedCount: number; lastLocation: DeviceLocationPoint | null }> {
  const db = await getAirLinkDb();
  if (!db) return { deletedCount: 0, lastLocation: null };

  const tasks: Promise<{ deletedCount?: number }>[] = [];
  if (kind === 'clipboard' || kind === 'all') {
    tasks.push(
      db.collection('clipboard_history').deleteMany({ deviceId, ...buildDateQuery('ts', dateFilter) })
    );
  }
  if (kind === 'messages' || kind === 'all') {
    tasks.push(
      db.collection('messages').deleteMany({ deviceId, ...buildDateQuery('postedAt', dateFilter) })
    );
  }
  if (kind === 'commands' || kind === 'all') {
    tasks.push(
      db.collection('command_logs').deleteMany({ deviceId, ...buildDateQuery('ts', dateFilter) })
    );
  }
  if (kind === 'activity' || kind === 'all') {
    tasks.push(
      db.collection('device_activity').deleteMany({ deviceId, ...buildDateQuery('ts', dateFilter) })
    );
  }
  if (kind === 'screenshots' || kind === 'all') {
    tasks.push(
      db.collection('screenshots').deleteMany({ deviceId, ...buildDateQuery('ts', dateFilter) })
    );
  }
  if (kind === 'calllogs' || kind === 'all') {
    tasks.push(
      db.collection('call_logs').deleteMany({ deviceId, ...buildDateQuery('date', dateFilter) })
    );
  }
  if (kind === 'contacts' || kind === 'all') {
    tasks.push(
      db.collection('contacts').deleteMany({ deviceId, ...buildDateQuery('syncedAt', dateFilter) })
    );
  }
  if (kind === 'recordings' || kind === 'all') {
    tasks.push(
      db.collection('voice_recordings').deleteMany({ deviceId, ...buildDateQuery('ts', dateFilter) })
    );
  }
  if (kind === 'locations' || kind === 'all') {
    tasks.push(
      db.collection('location_history').deleteMany({ deviceId, ...buildDateQuery('ts', dateFilter) })
    );
  }

  const results = await Promise.all(tasks);
  const deletedCount = results.reduce((sum, r) => sum + Number(r.deletedCount || 0), 0);

  let lastLocation: DeviceLocationPoint | null = null;
  if (kind === 'locations' || kind === 'all') {
    const latest = await db
      .collection<DeviceLocationPoint>('location_history')
      .find({ deviceId }, { projection: { _id: 0 } })
      .sort({ ts: -1 })
      .limit(1)
      .toArray();
    lastLocation = latest[0] ?? null;
    await db
      .collection<SavedDeviceDoc>('devices')
      .updateOne({ deviceId }, { $set: { lastLocation } });
  } else {
    const dev = await db
      .collection<SavedDeviceDoc>('devices')
      .findOne({ deviceId }, { projection: { _id: 0, lastLocation: 1 } });
    lastLocation = dev?.lastLocation ?? null;
  }

  return { deletedCount, lastLocation };
}

export async function deleteDeviceMessage(
  deviceId: string,
  key: string,
  postedAt?: number | null
): Promise<number> {
  const db = await getAirLinkDb();
  if (!db || !deviceId || !key) return 0;
  const query: Record<string, unknown> = { deviceId, key };
  if (typeof postedAt === 'number' && Number.isFinite(postedAt)) {
    query.postedAt = postedAt;
  }
  const res = await db.collection('messages').deleteMany(query);
  return Number(res.deletedCount || 0);
}

export interface IngestEventInput {
  queueId?: string;
  event: string;
  data: Record<string, unknown>;
  ts?: number;
}

export async function verifyIngestDeviceSecret(
  deviceId: string,
  deviceSecret: string
): Promise<boolean> {
  if (!deviceId || !deviceSecret) return false;
  const db = await getAirLinkDb();
  if (!db) return false;
  const existing = await db
    .collection<SavedDeviceDoc>('devices')
    .findOne({ deviceId }, { projection: { deviceSecret: 1 } });
  if (!existing?.deviceSecret) return false;
  try {
    const a = Buffer.from(existing.deviceSecret);
    const b = Buffer.from(deviceSecret);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export async function ingestDeviceEvents(params: {
  deviceId: string;
  device?: Partial<DeviceIdentity>;
  events: IngestEventInput[];
}): Promise<{ ackedIds: string[] }> {
  const db = await getAirLinkDb();
  if (!db) {
    throw new Error('MongoDB is not configured');
  }
  const { deviceId, device, events } = params;
  const now = Date.now();

  await db.collection<SavedDeviceDoc>('devices').updateOne(
    { deviceId },
    {
      $set: {
        deviceId,
        name: String(device?.name || device?.model || 'Android Device'),
        model: String(device?.model || 'Unknown'),
        manufacturer: String(device?.manufacturer || 'Android'),
        androidVersion: String(device?.androidVersion || '?'),
        sdkInt: Number(device?.sdkInt || 0),
        ...(device?.appVersion ? { appVersion: String(device.appVersion) } : {}),
        lastSeenAt: now,
      },
      $setOnInsert: {
        deviceSecret: crypto.randomBytes(24).toString('hex'),
        alias: null,
        pairedAt: now,
        online: false,
        autoConnect: true,
        lastTelemetry: null,
      },
    },
    { upsert: true }
  );

  const ackedIds: string[] = [];
  let newestLoc: DeviceLocationPoint | null = null;

  for (const item of events) {
    if (!item || typeof item.event !== 'string' || !item.data || typeof item.data !== 'object') {
      continue;
    }
    const qId = typeof item.queueId === 'string' && item.queueId.trim() ? item.queueId.trim() : null;
    const data = item.data;
    const ts = Number(data.ts || item.ts || now);

    if (item.event === 'location.update') {
      const lat = Number(data.latitude);
      const lon = Number(data.longitude);
      if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
        const id = String(data.id || qId || `${ts}-loc`);
        const entry: DeviceLocationPoint = {
          id,
          deviceId,
          latitude: lat,
          longitude: lon,
          accuracy: Number.isFinite(Number(data.accuracy)) ? Number(data.accuracy) : 0,
          ...(Number.isFinite(Number(data.altitude)) ? { altitude: Number(data.altitude) } : {}),
          ...(Number.isFinite(Number(data.speed)) ? { speed: Number(data.speed) } : {}),
          ...(Number.isFinite(Number(data.bearing)) ? { bearing: Number(data.bearing) } : {}),
          provider: String(data.provider || 'unknown'),
          ...(data.address ? { address: String(data.address) } : {}),
          ...(Number.isFinite(Number(data.batteryLevel)) ? { batteryLevel: Number(data.batteryLevel) } : {}),
          ...(typeof data.isCharging === 'boolean' ? { isCharging: data.isCharging } : {}),
          ...(data.networkType ? { networkType: String(data.networkType) } : {}),
          ...(data.wifiSsid ? { wifiSsid: String(data.wifiSsid) } : {}),
          ...(data.ipAddress ? { ipAddress: String(data.ipAddress) } : {}),
          ...(typeof data.screenOn === 'boolean' ? { screenOn: data.screenOn } : {}),
          ...(typeof data.isFresh === 'boolean' ? { isFresh: data.isFresh } : {}),
          ...(data.source ? { source: String(data.source) } : {}),
          ...(Number.isFinite(Number(data.fixTs)) ? { fixTs: Number(data.fixTs) } : {}),
          ts,
        };
        await db
          .collection<DeviceLocationPoint>('location_history')
          .updateOne({ deviceId, id }, { $set: entry }, { upsert: true });
        if (!newestLoc || newestLoc.ts <= entry.ts) {
          newestLoc = entry;
        }
      }
    } else if (item.event === 'notification.posted') {
      const category = String(data.category || '');
      const ongoing = Boolean(data.ongoing);
      const canReply = Boolean(data.canReply);
      if (
        category !== 'transport' &&
        category !== 'progress' &&
        (!ongoing || category === 'call' || canReply)
      ) {
        const postedAt = Number(data.postedAt || ts);
        const key = String(data.key || qId || `${postedAt}-notif`);
        const msgs = Array.isArray(data.messages) ? (data.messages as Record<string, unknown>[]) : [];
        const lastMsg = msgs.length > 0 ? msgs[msgs.length - 1] : null;
        const chatTitle = String(data.conversationTitle || data.title || '').trim();
        const body = lastMsg
          ? `${String(lastMsg.sender || '')}:${String(lastMsg.text || '')}`
          : String(data.bigText || data.text || '').trim();
        const dedupKey = `${String(data.packageName || '').toLowerCase()}::${chatTitle}::${body}`;
        await db.collection('messages').updateOne(
          { deviceId, key, dedupKey },
          { $set: { ...data, deviceId, key, dedupKey, postedAt } },
          { upsert: true }
        );
      }
    } else if (item.event === 'clipboard.changed' && typeof data.text === 'string' && data.text.trim()) {
      const id = String(qId || `${ts}-clip`);
      await db.collection('clipboard_history').updateOne(
        { deviceId, id },
        {
          $setOnInsert: {
            id,
            deviceId,
            direction: 'in',
            text: String(data.text),
            ts,
          },
        },
        { upsert: true }
      );
    } else if (item.event === 'calllog.sync' && Array.isArray(data.entries)) {
      const ops = (data.entries as Record<string, unknown>[]).slice(0, 300).map((e) => {
        const id = String(e.id || `${e.date || ts}-${e.number || 'unknown'}`);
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
                date: Number(e.date || ts),
                durationSec: Number(e.durationSec || 0),
                ...(e.geocodedLocation ? { geocodedLocation: String(e.geocodedLocation) } : {}),
              },
            },
            upsert: true,
          },
        };
      });
      if (ops.length > 0) {
        await db.collection('call_logs').bulkWrite(ops, { ordered: false });
      }
    } else if (item.event === 'contacts.sync' && Array.isArray(data.entries)) {
      const ops = (data.entries as Record<string, unknown>[]).slice(0, 2500).map((c) => {
        const id = String(c.id || c.primaryNumber || c.displayName || `${ts}-ct`);
        const phones = Array.isArray(c.phones)
          ? c.phones
              .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object' && typeof (p as Record<string, unknown>).number === 'string'))
              .map((p) => ({
                number: String(p.number).trim(),
                ...(typeof p.label === 'string' && p.label ? { label: p.label } : {}),
              }))
          : [];
        const emails = Array.isArray(c.emails)
          ? c.emails.filter((e): e is string => typeof e === 'string' && e.trim().length > 0).map((e) => e.trim())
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
                syncedAt: Number(c.syncedAt || ts),
              },
            },
            upsert: true,
          },
        };
      });
      if (ops.length > 0) {
        await db.collection('contacts').bulkWrite(ops, { ordered: false });
      }
    } else if (item.event === 'device.activity') {
      const id = String(qId || `${ts}-act`);
      await db.collection('device_activity').updateOne(
        { deviceId, id },
        {
          $setOnInsert: {
            id,
            deviceId,
            kind: String(data.kind || 'activity'),
            label: String(data.label || 'Device event'),
            ...(data.detail ? { detail: String(data.detail) } : {}),
            ts,
          },
        },
        { upsert: true }
      );
    }

    if (qId) ackedIds.push(qId);
  }

  if (newestLoc) {
    const dev = await db
      .collection<SavedDeviceDoc>('devices')
      .findOne({ deviceId }, { projection: { lastLocation: 1 } });
    if (!dev?.lastLocation || Number(dev.lastLocation.ts || 0) <= newestLoc.ts) {
      await db
        .collection<SavedDeviceDoc>('devices')
        .updateOne({ deviceId }, { $set: { lastLocation: newestLoc } });
    }
  }

  return { ackedIds };
}
