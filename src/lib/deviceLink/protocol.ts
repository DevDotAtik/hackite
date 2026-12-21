export type RpcMethod =
  | 'device.ping'
  | 'telemetry.get'
  | 'files.list'
  | 'files.mkdir'
  | 'files.delete'
  | 'files.rename'
  | 'files.copy'
  | 'files.move'
  | 'files.stat'
  | 'files.search'
  | 'files.thumbnail'
  | 'files.thumbnails_batch'
  | 'files.read_chunk'
  | 'files.write_chunk'
  | 'files.open_system_ui'
  | 'files.open_on_phone'
  | 'clipboard.get'
  | 'clipboard.refresh'
  | 'clipboard.set'
  | 'apps.list'
  | 'apps.inspect'
  | 'apps.launch'
  | 'apps.open_info'
  | 'apps.uninstall'
  | 'apps.install_apk'
  | 'usage.stats'
  | 'notifications.list'
  | 'notifications.dismiss'
  | 'notifications.dismiss_all'
  | 'notifications.reply'
  | 'notifications.action'
  | 'notifications.open'
  | 'calllogs.list'
  | 'calls.dial'
  | 'sms.send'
  | 'sms.list'
  | 'contacts.list'
  | 'audio.live.start'
  | 'audio.live.stop'
  | 'audio.start'
  | 'audio.stop'
  | 'audio.record'
  | 'camera.start'
  | 'camera.stop'
  | 'camera.snapshot'
  | 'screen.start'
  | 'screen.stop'
  | 'screen.screenshot'
  | 'shell.exec'
  | 'shell.open'
  | 'shell.input'
  | 'shell.close'
  | 'ssh.status'
  | 'ssh.launch_termux'
  | 'location.get'
  | 'location.start'
  | 'location.stop'
  | 'location.config'
  | 'location.status'
  | 'offline.status'
  | 'offline.flush'
  | 'offline.clear'
  | 'settings.get'
  | 'settings.set'
  | 'settings.torch'
  | 'settings.buzz'
  | 'settings.open'
  | 'wifi.scan'
  | 'wifi.connect'
  | 'wifi.open_panel'
  | 'bluetooth.scan'
  | 'bluetooth.open_panel'
  | 'sensors.read'
  | 'whatsapp.open_chat'
  | 'whatsapp.share_file'
  | 'whatsapp.media_roots'
  | 'media.now_playing'
  | 'media.control'
  | 'gallery.list'
  | 'gallery.delete';

export type DeviceEventName =
  | 'telemetry.update'
  | 'notification.posted'
  | 'notification.removed'
  | 'calllog.sync'
  | 'contacts.sync'
  | 'audio.recorded'
  | 'audio.chunk'
  | 'clipboard.changed'
  | 'camera.frame'
  | 'camera.recorded'
  | 'screen.frame'
  | 'location.update'
  | 'shell.output'
  | 'stream.stopped';

export interface DeviceIdentity {
  id: string;
  name: string;
  model: string;
  manufacturer: string;
  androidVersion: string;
  sdkInt: number;
  appVersion?: string;
}

export interface CurrentForegroundApp {
  packageName: string;
  appName: string;
  activityClass?: string;
  isSystem?: boolean;
  sinceTs: number;
  durationMs: number;
  isInteractive: boolean;
}

export interface AppUsageStatEntry {
  packageName: string;
  appName: string;
  isSystem: boolean;
  totalTimeMs: number;
  launchCount: number;
  lastTimeUsed: number;
  pct: number;
  isCurrent: boolean;
}

export interface RecentAppOpenEvent {
  packageName: string;
  appName: string;
  isSystem?: boolean;
  ts: number;
}

export interface UsageStatsSnapshot {
  granted: boolean;
  range: 'today' | '24h' | '7d' | string;
  startMs: number;
  endMs: number;
  totalScreenTimeMs: number;
  totalLaunches: number;
  unlockCount: number;
  screenInteractive: boolean;
  currentApp?: CurrentForegroundApp | null;
  apps: AppUsageStatEntry[];
  recentEvents: RecentAppOpenEvent[];
  ts: number;
}

export interface DeviceTelemetry {
  batteryLevel: number;
  isCharging: boolean;
  batteryTempC: number;
  batteryHealth: string;
  storageTotalBytes: number;
  storageFreeBytes: number;
  ramTotalBytes: number;
  ramAvailableBytes: number;
  networkType: string;
  wifiSsid: string;
  ipAddress: string;
  linkSpeedMbps: number;
  uptimeMs: number;
  screenOn: boolean;
  permissions: {
    storage: boolean;
    camera: boolean;
    microphone?: boolean;
    callLog?: boolean;
    contacts?: boolean;
    notifications: boolean;
    postNotifications: boolean;
    screenCapture: boolean;
    clipboardIme?: boolean;
    clipboardImeEnabled?: boolean;
    location?: boolean;
    fineLocation?: boolean;
    backgroundLocation?: boolean;
    locationServicesEnabled?: boolean;
    usageStats?: boolean;
  };
  currentApp?: CurrentForegroundApp | null;
  lostMode?: boolean;
  locationStreaming?: boolean;
  ts: number;
}

export interface DeviceLocationPoint {
  id?: string;
  deviceId?: string;
  latitude: number;
  longitude: number;
  accuracy: number;
  altitude?: number | null;
  speed?: number | null;
  bearing?: number | null;
  provider: string;
  address?: string | null;
  batteryLevel?: number | null;
  isCharging?: boolean | null;
  networkType?: string;
  wifiSsid?: string;
  ipAddress?: string;
  screenOn?: boolean | null;
  isFresh?: boolean;
  source?: 'manual' | 'live' | 'auto' | 'lost_mode' | 'boot' | 'phone_push' | string;
  fixTs?: number;
  ts: number;
}

export interface LocationTrackingConfig {
  liveTracking: boolean;
  lostMode: boolean;
  autoBeaconEnabled: boolean;
  intervalSec: number;
  hasLocationPermission: boolean;
  hasFineLocation?: boolean;
  hasBackgroundLocation: boolean;
  locationServicesEnabled: boolean;
  gpsEnabled?: boolean;
  networkEnabled?: boolean;
}

export interface SavedDeviceSummary {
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

export interface DeviceFileEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  modifiedAt: number;
  mime?: string;
  canRead?: boolean;
  canWrite?: boolean;
  isHidden?: boolean;
}

export interface StorageRootEntry {
  label: string;
  path: string;
  writable?: boolean;
}

export interface FilesListResult {
  path: string;
  parent: string | null;
  rootPath: string;
  roots?: StorageRootEntry[];
  safActive?: boolean;
  safRestricted?: boolean;
  totalEntries?: number;
  hasMore?: boolean;
  offset?: number;
  entries: DeviceFileEntry[];
}

export interface FileStatResult extends DeviceFileEntry {
  md5?: string;
  sha256?: string;
  childCount?: number;
}

export interface FileThumbnailResult {
  path: string;
  mime: string;
  width: number;
  height: number;
  dataBase64: string;
}

export interface FileThumbnailBatchResult {
  thumbnails: FileThumbnailResult[];
}

export interface ChatMessageDetail {
  sender: string;
  text: string;
  ts: number;
}

export interface NotificationActionItem {
  index: number;
  title: string;
  hasRemoteInput: boolean;
}

export interface DeviceNotification {
  key: string;
  packageName: string;
  appName: string;
  title: string;
  text: string;
  bigText?: string;
  subText?: string;
  summaryText?: string;
  conversationTitle?: string;
  category?: string;
  channelId?: string;
  isGroup?: boolean;
  textLines?: string[];
  messages?: ChatMessageDetail[];
  actions?: string[];
  actionItems?: NotificationActionItem[];
  canReply?: boolean;
  replyActionTitle?: string;
  postedAt: number;
  ongoing?: boolean;
  deviceId?: string;
}

export interface ClipboardHistoryItem {
  id?: string;
  deviceId: string;
  direction: 'in' | 'out';
  text: string;
  openUrl?: boolean;
  ts: number;
}

export interface ClipboardGetResult {
  text: string;
  ts?: number;
  blocked?: boolean;
  reason?: string;
  imeSelected?: boolean;
  imeEnabled?: boolean;
}

export interface DeviceActivityItem {
  id?: string;
  deviceId: string;
  kind: 'online' | 'offline' | 'screen_on' | 'screen_off' | 'charging' | 'discharging' | 'paired';
  label: string;
  detail?: string;
  ts: number;
}

export interface CommandLogItem {
  id?: string;
  deviceId: string;
  command: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  cwd?: string;
  ts: number;
}

export interface ShellExecResult {
  command: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  cwd: string;
  ts: number;
}

export interface ScreenshotItem {
  id?: string;
  deviceId: string;
  dataBase64: string;
  width: number;
  height: number;
  kind: 'screenshot' | 'camera';
  ts: number;
}

export type CallLogType =
  | 'incoming'
  | 'outgoing'
  | 'missed'
  | 'rejected'
  | 'blocked'
  | 'voicemail'
  | 'unknown';

export interface CallLogEntry {
  id: string;
  deviceId?: string;
  number: string;
  contactName?: string;
  type: CallLogType;
  date: number;
  durationSec: number;
  geocodedLocation?: string;
}

export interface ContactPhoneItem {
  number: string;
  label?: string;
}

export interface DeviceContactEntry {
  id: string;
  deviceId?: string;
  displayName: string;
  primaryNumber?: string;
  phones: ContactPhoneItem[];
  emails?: string[];
  starred?: boolean;
  timesContacted?: number;
  lastUpdatedTs?: number;
  syncedAt: number;
}

export interface VoiceRecordingItem {
  id: string;
  deviceId?: string;
  dataBase64: string;
  mimeType: string;
  durationMs: number;
  sizeBytes: number;
  sampleRate?: number;
  source?: string;
  ts: number;
}

export interface InstalledAppInfo {
  packageName: string;
  label: string;
  versionName: string;
  versionCode?: number;
  isSystem: boolean;
  enabled?: boolean;
  targetSdk?: number;
  firstInstallTime: number;
  lastUpdateTime?: number;
  apkSizeBytes?: number;
}

export interface AppInspectResult extends InstalledAppInfo {
  minSdk: number;
  sourceDir: string;
  dataDir: string;
  permissions: { name: string; granted: boolean }[];
}

export interface SmsMessageEntry {
  id: string;
  address: string;
  contactName?: string;
  body: string;
  date: number;
  direction: 'inbox' | 'sent';
  read: boolean;
}

export interface SmsListResult {
  granted: boolean;
  messages: SmsMessageEntry[];
  count?: number;
  note?: string;
  ts: number;
}

export interface AudioChunkPayload {
  dataBase64: string;
  sampleRate: number;
  channels: number;
  ts: number;
}

export interface CameraRecordingInfo {
  id: string;
  path: string;
  fileName: string;
  sizeBytes: number;
  durationMs: number;
  hasAudio: boolean;
  ts: number;
}

export interface WifiNetworkEntry {
  ssid: string;
  bssid: string;
  rssi: number;
  frequencyMhz: number;
  channel: number;
  capabilities: string;
  security: string;
}

export interface WifiScanResult {
  granted: boolean;
  wifiEnabled?: boolean;
  locationEnabled?: boolean;
  note?: string;
  current?: {
    ssid: string;
    bssid: string;
    rssi: number;
    frequencyMhz: number;
    linkSpeedMbps: number;
  } | null;
  networks: WifiNetworkEntry[];
  ts: number;
}

export interface BluetoothDeviceEntry {
  name: string;
  address: string;
  rssi?: number | null;
  type: string;
  bondState: 'paired' | 'pairing' | 'none';
}

export interface BluetoothScanResult {
  supported: boolean;
  enabled: boolean;
  granted: boolean;
  adapterName?: string;
  note?: string;
  pairedDevices: BluetoothDeviceEntry[];
  nearbyDevices: BluetoothDeviceEntry[];
  ts: number;
}

export interface DeviceSensorReading {
  type: number;
  key: string;
  name: string;
  vendor: string;
  values: number[];
  unit: string;
}

export interface SensorsReadResult {
  sensors: DeviceSensorReading[];
  ts: number;
}

export interface PhoneVolumeStream {
  current: number;
  max: number;
  percent: number;
}

export interface PhoneSettingsState {
  canWriteSettings: boolean;
  hasDndPolicy: boolean;
  ringerMode: 'normal' | 'vibrate' | 'silent';
  volumes: {
    ring: PhoneVolumeStream;
    media: PhoneVolumeStream;
    notification: PhoneVolumeStream;
    alarm: PhoneVolumeStream;
    call: PhoneVolumeStream;
  };
  brightness: number;
  brightnessPercent: number;
  autoBrightness: boolean;
  screenTimeoutMs: number;
  autoRotate: boolean;
  torchOn: boolean;
  ts: number;
}

export interface ShellOutputEvent {
  data: string;
  closed?: boolean;
  exitCode?: number;
  ts: number;
}

export interface SshStatusResult {
  listening: boolean;
  port: number;
  openPorts: number[];
  termuxInstalled: boolean;
  ts: number;
}

export interface MediaFramePayload {
  dataBase64: string;
  width: number;
  height: number;
  facing?: 'back' | 'front';
  ts: number;
}

export interface QrPairingPayload {
  v: 1;
  ws: string;
  pin: string;
  token: string;
}

export interface RpcRequestEnvelope {
  type: 'rpc_req';
  id: string;
  method: RpcMethod;
  params?: Record<string, unknown>;
}

export interface RpcResponseEnvelope {
  type: 'rpc_res';
  id: string;
  ok: boolean;
  result?: unknown;
  error?: string;
}

export interface DeviceEventEnvelope {
  type: 'event';
  event: DeviceEventName;
  data: unknown;
  ts: number;
}

export type RelayInboundMessage =
  | { type: 'create_room'; pin?: string }
  | { type: 'join_room'; pin: string; token?: string; device: DeviceIdentity; relayUrl?: string }
  | { type: 'connect_saved'; deviceId: string; deviceSecret: string; device: DeviceIdentity; relayUrl?: string }
  | { type: 'watch_devices' }
  | { type: 'attach_device'; deviceId: string }
  | { type: 'detach_device' }
  | { type: 'ping' }
  | RpcRequestEnvelope
  | RpcResponseEnvelope
  | DeviceEventEnvelope;

export type RelayOutboundMessage =
  | { type: 'room_created'; pin: string; token: string; createdAt: number }
  | {
      type: 'paired';
      pin?: string;
      relayVersion: string;
      deviceId?: string;
      deviceSecret?: string;
      persistent?: boolean;
      webAttached?: boolean;
    }
  | { type: 'peer_joined'; device: DeviceIdentity; persistent?: boolean }
  | { type: 'peer_left'; reason?: string }
  | { type: 'web_detached'; reason?: string }
  | { type: 'device_offline'; deviceId: string }
  | { type: 'saved_devices_snapshot'; devices: SavedDeviceSummary[] }
  | { type: 'saved_device_status'; deviceId: string; online: boolean; device?: DeviceIdentity; lastSeenAt: number }
  | { type: 'pong'; ts: number }
  | { type: 'relay_error'; code: string; message: string }
  | RpcRequestEnvelope
  | RpcResponseEnvelope
  | DeviceEventEnvelope;

export interface AuditLogEntry {
  id: string;
  ts: number;
  method: RpcMethod;
  deviceId: string | null;
  summary: string;
  ok: boolean;
  error?: string;
}

export type AutomationRuleKind =
  | 'battery_below'
  | 'geofence_leave'
  | 'priority_message'
  | 'device_offline'
  | 'whatsapp_auto_reply';

export interface AutomationRule {
  id: string;
  name: string;
  enabled: boolean;
  kind: AutomationRuleKind;
  batteryThreshold?: number;
  geofenceLat?: number;
  geofenceLng?: number;
  geofenceRadiusMeters?: number;
  autoLostMode?: boolean;
  autoSnapshot?: boolean;
  matchQuery?: string;
  autoReplyText?: string;
  onlyWhenScreenOff?: boolean;
  playChime: boolean;
  webNotify: boolean;
  lastTriggeredAt?: number;
}

export type ScheduledTaskKind =
  | 'gps_ping'
  | 'sync_messages'
  | 'sync_calls'
  | 'refresh_telemetry';

export interface ScheduledTaskConfig {
  id: string;
  label: string;
  kind: ScheduledTaskKind;
  enabled: boolean;
  intervalSec: number;
  lastRunAt?: number;
}

export interface RelayHealthSnapshot {
  url: string;
  ok: boolean;
  latencyMs: number;
  statusText: string;
  relayVersion?: string;
  mongoConnected?: boolean;
  persistentOnline?: number;
  checkedAt: number;
}

export interface WhatsAppSentMessage {
  id: string;
  chatKey: string;
  chatTitle: string;
  text: string;
  ts: number;
}

export interface WhatsAppMediaRootsResult {
  installedPackage: string;
  basePath: string;
  paths: {
    statuses: string;
    images: string;
    video: string;
    voice: string;
    audio: string;
    documents: string;
  };
  counts: {
    statuses: number;
    images: number;
    video: number;
    voice: number;
    audio: number;
    documents: number;
  };
}

export interface MediaSessionItem {
  packageName: string;
  appName: string;
  state: 'playing' | 'paused' | 'buffering' | 'stopped' | 'none';
  title: string;
  artist: string;
  album: string;
  durationMs: number;
  positionMs: number;
  canPlay: boolean;
  canPause: boolean;
  canNext: boolean;
  canPrevious: boolean;
  canSeek: boolean;
  artworkBase64?: string;
}

export interface MediaSessionState {
  supported: boolean;
  enabled: boolean;
  reason?: string;
  mediaVolume: number;
  mediaMaxVolume: number;
  active: MediaSessionItem | null;
  sessions: MediaSessionItem[];
  ts: number;
}

export type GalleryCategory = 'all' | 'camera' | 'screenshots' | 'videos' | 'downloads';

export interface GalleryMediaItem {
  id: number;
  name: string;
  path: string;
  mime: string;
  isVideo: boolean;
  size: number;
  modifiedAt: number;
  width: number;
  height: number;
  durationMs: number;
  album: string;
}

export interface GalleryAlbumSummary {
  name: string;
  count: number;
}

export interface GalleryListResult {
  entries: GalleryMediaItem[];
  albums: GalleryAlbumSummary[];
  totalCount: number;
  offset: number;
  hasMore: boolean;
  ts: number;
}
