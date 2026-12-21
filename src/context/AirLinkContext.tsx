'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useWorkbench } from '@/context/WorkbenchContext';
import {
  DeviceLinkClient,
  normalizeRelayWsUrl,
  type LinkConnectionState,
} from '@/lib/deviceLink/client';
import type {
  AudioChunkPayload,
  AuditLogEntry,
  AutomationRule,
  CallLogEntry,
  CameraRecordingInfo,
  ClipboardGetResult,
  ClipboardHistoryItem,
  CommandLogItem,
  DeviceActivityItem,
  DeviceContactEntry,
  DeviceIdentity,
  DeviceLocationPoint,
  DeviceNotification,
  DeviceTelemetry,
  LocationTrackingConfig,
  MediaFramePayload,
  QrPairingPayload,
  RelayHealthSnapshot,
  RpcMethod,
  SavedDeviceSummary,
  ScheduledTaskConfig,
  ScreenshotItem,
  ShellExecResult,
  ShellOutputEvent,
  VoiceRecordingItem,
  WhatsAppSentMessage,
} from '@/lib/deviceLink/protocol';
import type { HistoryKind } from '@/lib/db/mongodb';

export interface RelayInfoResponse {
  lanIps: string[];
  relayPort: number;
  localWsUrl?: string;
  publicWsUrl: string | null;
  tunnelStatus: 'offline' | 'starting' | 'online' | 'error';
  tunnelProvider: string | null;
  tunnelError: string | null;
  recommendedWsUrl: string;
  relayRunning: boolean;
  mongoConnected?: boolean;
}

export interface ApkBuildStatusResponse {
  ok: boolean;
  exists: boolean;
  sizeBytes: number;
  updatedAt: number | null;
  downloadPath: string;
  building: boolean;
  startedAt: number | null;
  finishedAt: number | null;
  lastError: string | null;
  lastOutputTail: string | null;
  bakedConfig: {
    wsUrl: string;
    fallbackUrls: string[];
    bootstrapUrls: string[];
    autoConnect: boolean;
    builtAt: number;
  } | null;
  toolchain: {
    canBuild: boolean;
    gradleFound: boolean;
    javaFound: boolean;
    sdkFound: boolean;
  };
  error?: string;
}

export interface ClipboardLogEntry {
  id: string;
  direction: 'in' | 'out';
  text: string;
  ts: number;
}

interface AirLinkContextValue {
  client: DeviceLinkClient | null;
  relayInfo: RelayInfoResponse | null;
  wsUrl: string;
  setWsUrl: (url: string, markUserEdited?: boolean) => void;
  connState: LinkConnectionState;
  statusNote: string;
  errorBanner: string | null;
  setErrorBanner: (msg: string | null) => void;
  relayActionBusy: boolean;
  roomInfo: { pin: string; token: string; createdAt: number } | null;
  qrPayloadString: string;
  device: DeviceIdentity | null;
  attachedDeviceId: string | null;
  selectedDeviceId: string | null;
  setSelectedDeviceId: (id: string | null) => void;
  savedDevices: SavedDeviceSummary[];
  savedDevicesLoading: boolean;
  historyLoading: boolean;
  pingMs: number | null;
  telemetry: DeviceTelemetry | null;
  telemetryBusy: boolean;
  notifications: DeviceNotification[];
  messagesHistory: DeviceNotification[];
  clipboardDraft: string;
  setClipboardDraft: (v: string) => void;
  clipboardLogs: ClipboardLogEntry[];
  clipboardBlockedReason: string | null;
  appendClipboardLog: (entry: ClipboardLogEntry) => void;
  pullClipboard: (silent?: boolean, forceFocus?: boolean) => Promise<ClipboardGetResult | null>;
  commandLogs: CommandLogItem[];
  activityLogs: DeviceActivityItem[];
  screenshots: ScreenshotItem[];
  callLogs: CallLogEntry[];
  callLogsBusy: boolean;
  contacts: DeviceContactEntry[];
  contactsBusy: boolean;
  voiceRecordings: VoiceRecordingItem[];
  audioRecording: boolean;
  audioRecordingStartedAt: number | null;
  audioLiveActive: boolean;
  setAudioLiveActive: (v: boolean) => void;
  cameraActive: boolean;
  setCameraActive: (v: boolean) => void;
  screenActive: boolean;
  setScreenActive: (v: boolean) => void;
  cameraFrame: MediaFramePayload | null;
  setCameraFrame: (frame: MediaFramePayload | null) => void;
  screenFrame: MediaFramePayload | null;
  setScreenFrame: (frame: MediaFramePayload | null) => void;
  cameraRecordings: CameraRecordingInfo[];
  addCameraRecording: (rec: CameraRecordingInfo) => void;
  subscribeAudioChunks: (listener: (chunk: AudioChunkPayload) => void) => () => void;
  subscribeShellOutput: (listener: (evt: ShellOutputEvent) => void) => () => void;
  locationHistory: DeviceLocationPoint[];
  currentLocation: DeviceLocationPoint | null;
  locationBusy: boolean;
  locationTracking: boolean;
  lostMode: boolean;
  locationConfig: LocationTrackingConfig | null;
  captureLocation: (highAccuracy?: boolean) => Promise<DeviceLocationPoint | null>;
  startLocationTracking: (intervalSec?: number, lostMode?: boolean) => Promise<void>;
  stopLocationTracking: (disableLostMode?: boolean) => Promise<void>;
  updateLocationConfig: (patch: {
    autoBeaconEnabled?: boolean;
    lostMode?: boolean;
    intervalSec?: number;
  }) => Promise<LocationTrackingConfig | null>;
  refreshLocationStatus: () => Promise<LocationTrackingConfig | null>;
  loadRelayInfo: () => Promise<RelayInfoResponse | null>;
  loadSavedDevices: () => Promise<SavedDeviceSummary[]>;
  loadDeviceHistory: (deviceId: string) => Promise<void>;
  clearDeviceHistory: (
    deviceId: string,
    kind: HistoryKind,
    options?: { from?: number | null; to?: number | null }
  ) => Promise<boolean>;
  deleteDeviceMessage: (key: string, postedAt?: number) => Promise<boolean>;
  dismissAllMobileNotifications: () => Promise<number>;
  handleRelayAction: (
    action: 'start_relay' | 'start_tunnel' | 'stop_tunnel'
  ) => Promise<RelayInfoResponse | null>;
  createPairingRoom: () => Promise<void>;
  attachSavedDevice: (deviceId: string) => Promise<void>;
  detachDevice: () => void;
  disconnectRelay: () => void;
  renameSavedDevice: (deviceId: string, alias: string) => Promise<boolean>;
  deleteSavedDevice: (deviceId: string) => Promise<boolean>;
  pingDevice: () => Promise<void>;
  refreshTelemetry: () => Promise<void>;
  loadNotifications: () => Promise<void>;
  loadCallLogs: (limit?: number, silent?: boolean) => Promise<void>;
  loadContacts: (limit?: number, silent?: boolean, query?: string) => Promise<void>;
  startVoiceRecording: (maxDurationSec?: number) => Promise<void>;
  stopVoiceRecording: () => Promise<VoiceRecordingItem | null>;
  recordVoiceClip: (durationSec?: number) => Promise<VoiceRecordingItem | null>;
  runShellCommand: (command: string, timeoutSec?: number) => Promise<ShellExecResult>;
  captureScreenshot: (quality?: number, maxWidth?: number) => Promise<MediaFramePayload>;
  captureCameraSnapshot: (facing?: 'back' | 'front', quality?: number) => Promise<MediaFramePayload>;
  apkStatus: ApkBuildStatusResponse | null;
  apkBuilding: boolean;
  loadApkStatus: () => Promise<ApkBuildStatusResponse | null>;
  buildCompanionApk: (wsUrlOverride?: string) => Promise<ApkBuildStatusResponse | null>;
  auditLogs: AuditLogEntry[];
  clearAuditLogs: () => void;
  automationRules: AutomationRule[];
  addAutomationRule: (rule: Omit<AutomationRule, 'id'>) => void;
  toggleAutomationRule: (id: string) => void;
  deleteAutomationRule: (id: string) => void;
  scheduledTasks: ScheduledTaskConfig[];
  updateScheduledTask: (id: string, patch: Partial<Pick<ScheduledTaskConfig, 'enabled' | 'intervalSec'>>) => void;
  webNotifyEnabled: boolean;
  setWebNotifyEnabled: (v: boolean) => void;
  soundChimeEnabled: boolean;
  setSoundChimeEnabled: (v: boolean) => void;
  requestWebNotifyPermission: () => Promise<NotificationPermission | 'unsupported'>;
  testRuleAlert: () => void;
  relayHealth: RelayHealthSnapshot | null;
  relayHealthBusy: boolean;
  keepAliveEnabled: boolean;
  setKeepAliveEnabled: (v: boolean) => void;
  checkRelayHealth: (wsOverride?: string) => Promise<RelayHealthSnapshot | null>;
  wakeAndReconnectRelay: () => Promise<void>;
  hasSessionPin: boolean;
  isSessionLocked: boolean;
  idleLockMinutes: number;
  setSessionPinConfig: (pin: string | null, idleMinutes: number) => void;
  lockSessionNow: () => void;
  unlockSession: (pin: string) => boolean;
  touchSessionActivity: () => void;
  sentWhatsAppReplies: WhatsAppSentMessage[];
  recordWhatsAppSentReply: (chatKey: string, chatTitle: string, text: string) => void;
  clearWhatsAppSentReplies: () => void;
  activeWhatsAppCall: DeviceNotification | null;
}

const ACTIVE_DEVICE_STORAGE_KEY = 'airlink_active_device_id';
const AUDIT_STORAGE_KEY = 'airlink_audit_logs_v1';
const RULES_STORAGE_KEY = 'airlink_automation_rules_v1';
const SCHEDULES_STORAGE_KEY = 'airlink_scheduled_tasks_v1';
const SESSION_PIN_KEY = 'airlink_session_pin_v1';
const IDLE_LOCK_KEY = 'airlink_idle_lock_min_v1';
const KEEPALIVE_KEY = 'airlink_keepalive_enabled_v1';
const WA_SENT_STORAGE_KEY = 'airlink_wa_sent_v1';

const DEFAULT_SCHEDULES: ScheduledTaskConfig[] = [
  { id: 'sched-telemetry', label: 'Refresh Telemetry', kind: 'refresh_telemetry', enabled: false, intervalSec: 60 },
  { id: 'sched-gps', label: 'Periodic GPS Fix', kind: 'gps_ping', enabled: false, intervalSec: 300 },
  { id: 'sched-messages', label: 'Sync Notifications', kind: 'sync_messages', enabled: false, intervalSec: 120 },
  { id: 'sched-calls', label: 'Sync Call Logs', kind: 'sync_calls', enabled: false, intervalSec: 600 },
];

const AUDITED_METHODS = new Set<RpcMethod>([
  'shell.exec',
  'shell.open',
  'files.delete',
  'files.rename',
  'files.copy',
  'files.move',
  'files.write_chunk',
  'files.open_on_phone',
  'camera.start',
  'camera.snapshot',
  'screen.screenshot',
  'screen.start',
  'audio.live.start',
  'audio.start',
  'audio.record',
  'sms.send',
  'calls.dial',
  'apps.install_apk',
  'apps.uninstall',
  'apps.launch',
  'settings.set',
  'settings.torch',
  'settings.buzz',
  'location.config',
  'location.start',
  'notifications.reply',
  'notifications.action',
  'notifications.dismiss_all',
]);

function summarizeRpcParams(method: RpcMethod, params: Record<string, unknown>): string {
  if (typeof params.command === 'string') return params.command.slice(0, 80);
  if (typeof params.path === 'string') return params.path;
  if (typeof params.packageName === 'string') return params.packageName;
  if (typeof params.number === 'string') return params.number;
  if (typeof params.facing === 'string') return `facing=${params.facing}`;
  if (typeof params.text === 'string') return params.text.slice(0, 60);
  if (typeof params.key === 'string') return params.key.slice(0, 60);
  const keys = Object.keys(params);
  return keys.length ? `${method}(${keys.join(', ')})` : method;
}

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function playAlertChime() {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const freqs = [587.33, 880];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + idx * 0.14);
      gain.gain.setValueAtTime(0.001, now + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.14 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.14 + 0.2);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.22);
    });
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 800);
  } catch {
    // ignore WebAudio blocked before user gesture
  }
}

function readJsonStorage<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

const AirLinkContext = createContext<AirLinkContextValue | null>(null);

export const AirLinkProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { logActivity, pushToast, pushNotification } = useWorkbench();

  const [relayInfo, setRelayInfo] = useState<RelayInfoResponse | null>(null);
  const [wsUrl, setWsUrlState] = useState('ws://127.0.0.1:8787');
  const [connState, setConnState] = useState<LinkConnectionState>('disconnected');
  const [statusNote, setStatusNote] = useState('');
  const [errorBanner, setErrorBannerState] = useState<string | null>(null);

  const setErrorBanner = useCallback(
    (msg: string | null) => {
      setErrorBannerState(msg);
      if (msg && msg.trim()) {
        pushNotification({
          title: 'AirLink Error Alert',
          detail: msg.trim(),
          tone: 'alert',
          toolId: 'device-link',
        });
        pushToast('AirLink Alert', 'error', msg.trim());
      }
    },
    [pushNotification, pushToast]
  );
  const [relayActionBusy, setRelayActionBusy] = useState(false);
  const [apkStatus, setApkStatus] = useState<ApkBuildStatusResponse | null>(null);
  const [apkBuilding, setApkBuilding] = useState(false);

  const [roomInfo, setRoomInfo] = useState<{ pin: string; token: string; createdAt: number } | null>(
    null
  );
  const [device, setDevice] = useState<DeviceIdentity | null>(null);
  const [attachedDeviceId, setAttachedDeviceId] = useState<string | null>(null);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [savedDevices, setSavedDevices] = useState<SavedDeviceSummary[]>([]);
  const [savedDevicesLoading, setSavedDevicesLoading] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [pingMs, setPingMs] = useState<number | null>(null);

  const [telemetry, setTelemetry] = useState<DeviceTelemetry | null>(null);
  const [telemetryBusy, setTelemetryBusy] = useState(false);
  const [notifications, setNotifications] = useState<DeviceNotification[]>([]);
  const [messagesHistory, setMessagesHistory] = useState<DeviceNotification[]>([]);
  const [clipboardDraft, setClipboardDraft] = useState('');
  const [clipboardLogs, setClipboardLogs] = useState<ClipboardLogEntry[]>([]);
  const [clipboardBlockedReason, setClipboardBlockedReason] = useState<string | null>(null);
  const [commandLogs, setCommandLogs] = useState<CommandLogItem[]>([]);
  const [activityLogs, setActivityLogs] = useState<DeviceActivityItem[]>([]);
  const [screenshots, setScreenshots] = useState<ScreenshotItem[]>([]);
  const [callLogs, setCallLogs] = useState<CallLogEntry[]>([]);
  const [callLogsBusy, setCallLogsBusy] = useState(false);
  const [contacts, setContacts] = useState<DeviceContactEntry[]>([]);
  const [contactsBusy, setContactsBusy] = useState(false);
  const [voiceRecordings, setVoiceRecordings] = useState<VoiceRecordingItem[]>([]);
  const [audioRecording, setAudioRecording] = useState(false);
  const [audioRecordingStartedAt, setAudioRecordingStartedAt] = useState<number | null>(null);
  const [audioLiveActive, setAudioLiveActive] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [screenActive, setScreenActive] = useState(false);
  const [cameraFrame, setCameraFrame] = useState<MediaFramePayload | null>(null);
  const [screenFrame, setScreenFrame] = useState<MediaFramePayload | null>(null);
  const [cameraRecordings, setCameraRecordings] = useState<CameraRecordingInfo[]>([]);
  const audioChunkListenersRef = useRef<Set<(chunk: AudioChunkPayload) => void>>(new Set());
  const shellOutputListenersRef = useRef<Set<(evt: ShellOutputEvent) => void>>(new Set());

  const addCameraRecording = useCallback((rec: CameraRecordingInfo) => {
    setCameraRecordings((prev) => [rec, ...prev.filter((r) => r.path !== rec.path)].slice(0, 50));
  }, []);

  const subscribeAudioChunks = useCallback((listener: (chunk: AudioChunkPayload) => void) => {
    audioChunkListenersRef.current.add(listener);
    return () => {
      audioChunkListenersRef.current.delete(listener);
    };
  }, []);

  const subscribeShellOutput = useCallback((listener: (evt: ShellOutputEvent) => void) => {
    shellOutputListenersRef.current.add(listener);
    return () => {
      shellOutputListenersRef.current.delete(listener);
    };
  }, []);
  const [locationHistory, setLocationHistory] = useState<DeviceLocationPoint[]>([]);
  const [currentLocation, setCurrentLocation] = useState<DeviceLocationPoint | null>(null);
  const [locationBusy, setLocationBusy] = useState(false);
  const [locationTracking, setLocationTracking] = useState(false);
  const [lostMode, setLostMode] = useState(false);
  const [locationConfig, setLocationConfig] = useState<LocationTrackingConfig | null>(null);

  // Security Audit, Automation Rules, Schedules, Relay Health, & Session PIN Lock
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>(() => readJsonStorage(AUDIT_STORAGE_KEY, []));
  const [automationRules, setAutomationRules] = useState<AutomationRule[]>(() =>
    readJsonStorage(RULES_STORAGE_KEY, [])
  );
  const [scheduledTasks, setScheduledTasks] = useState<ScheduledTaskConfig[]>(() =>
    readJsonStorage(SCHEDULES_STORAGE_KEY, DEFAULT_SCHEDULES)
  );
  const [webNotifyEnabled, setWebNotifyEnabled] = useState(true);
  const [soundChimeEnabled, setSoundChimeEnabled] = useState(true);
  const [relayHealth, setRelayHealth] = useState<RelayHealthSnapshot | null>(null);
  const [relayHealthBusy, setRelayHealthBusy] = useState(false);
  const [keepAliveEnabled, setKeepAliveEnabledState] = useState<boolean>(() =>
    readJsonStorage(KEEPALIVE_KEY, false)
  );
  const [sessionPin, setSessionPinState] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    return window.localStorage.getItem(SESSION_PIN_KEY) || '';
  });
  const [idleLockMinutes, setIdleLockMinutesState] = useState<number>(() =>
    readJsonStorage(IDLE_LOCK_KEY, 0)
  );
  const [isSessionLocked, setIsSessionLocked] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return Boolean(window.localStorage.getItem(SESSION_PIN_KEY));
  });
  const [sentWhatsAppReplies, setSentWhatsAppReplies] = useState<WhatsAppSentMessage[]>(() =>
    readJsonStorage(WA_SENT_STORAGE_KEY, [])
  );

  const automationRulesRef = useRef<AutomationRule[]>(automationRules);
  automationRulesRef.current = automationRules;
  const webNotifyRef = useRef(webNotifyEnabled);
  webNotifyRef.current = webNotifyEnabled;
  const soundChimeRef = useRef(soundChimeEnabled);
  soundChimeRef.current = soundChimeEnabled;
  const lastActivityTsRef = useRef<number>(Date.now());
  const ruleCooldownsRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(WA_SENT_STORAGE_KEY, JSON.stringify(sentWhatsAppReplies.slice(0, 300)));
      } catch {
        // ignore quota
      }
    }
  }, [sentWhatsAppReplies]);

  const recordWhatsAppSentReply = useCallback((chatKey: string, chatTitle: string, text: string) => {
    const clean = text.trim();
    if (!clean) return;
    const item: WhatsAppSentMessage = {
      id: `wa-out-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
      chatKey,
      chatTitle,
      text: clean,
      ts: Date.now(),
    };
    setSentWhatsAppReplies((prev) => [item, ...prev].slice(0, 300));
  }, []);

  const clearWhatsAppSentReplies = useCallback(() => {
    setSentWhatsAppReplies([]);
  }, []);

  const activeWhatsAppCall = useMemo(() => {
    const waCalls = notifications.filter((n) => {
      if (n.packageName !== 'com.whatsapp' && n.packageName !== 'com.whatsapp.w4b') return false;
      if (n.category === 'call') return true;
      const body = `${n.title || ''} ${n.text || ''}`;
      if (/incoming\s+(voice|video)?\s*call|ongoing\s+(voice|video)?\s*call/i.test(body)) return true;
      return Boolean(
        n.actions?.some((a) => /^(answer|accept|decline|reject|hang up)$/i.test(a.trim())) ||
          n.actionItems?.some((a) => /^(answer|accept|decline|reject|hang up)$/i.test(a.title.trim()))
      );
    });
    return waCalls.sort((a, b) => b.postedAt - a.postedAt)[0] ?? null;
  }, [notifications]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(AUDIT_STORAGE_KEY, JSON.stringify(auditLogs.slice(0, 200)));
      } catch {
        // ignore quota
      }
    }
  }, [auditLogs]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(RULES_STORAGE_KEY, JSON.stringify(automationRules));
      } catch {
        // ignore
      }
    }
  }, [automationRules]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(SCHEDULES_STORAGE_KEY, JSON.stringify(scheduledTasks));
      } catch {
        // ignore
      }
    }
  }, [scheduledTasks]);

  const setKeepAliveEnabled = useCallback((v: boolean) => {
    setKeepAliveEnabledState(v);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(KEEPALIVE_KEY, JSON.stringify(v));
    }
  }, []);

  const clearAuditLogs = useCallback(() => {
    setAuditLogs([]);
  }, []);

  const addAutomationRule = useCallback((rule: Omit<AutomationRule, 'id'>) => {
    const id = `rule-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;
    setAutomationRules((prev) => [{ ...rule, id }, ...prev]);
  }, []);

  const toggleAutomationRule = useCallback((id: string) => {
    setAutomationRules((prev) =>
      prev.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r))
    );
  }, []);

  const deleteAutomationRule = useCallback((id: string) => {
    setAutomationRules((prev) => prev.filter((r) => r.id !== id));
  }, []);

  const updateScheduledTask = useCallback(
    (id: string, patch: Partial<Pick<ScheduledTaskConfig, 'enabled' | 'intervalSec'>>) => {
      setScheduledTasks((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
    },
    []
  );

  const requestWebNotifyPermission = useCallback(async (): Promise<
    NotificationPermission | 'unsupported'
  > => {
    if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
    const perm = await window.Notification.requestPermission();
    return perm;
  }, []);

  const fireRuleAlert = useCallback(
    (rule: AutomationRule | null, title: string, body: string, opts?: { playChime?: boolean; webNotify?: boolean }) => {
      const shouldChime = (opts?.playChime ?? rule?.playChime ?? true) && soundChimeRef.current;
      const shouldNotify = (opts?.webNotify ?? rule?.webNotify ?? true) && webNotifyRef.current;
      if (shouldChime) playAlertChime();
      pushToast(title, 'info', body);
      pushNotification({ title, detail: body, tone: 'warn', toolId: 'device-link' });
      if (shouldNotify && typeof window !== 'undefined' && 'Notification' in window && window.Notification.permission === 'granted') {
        try {
          new window.Notification(title, { body, tag: rule?.id || 'airlink-alert' });
        } catch {
          // ignore
        }
      }
      if (rule) {
        const now = Date.now();
        setAutomationRules((prev) =>
          prev.map((r) => (r.id === rule.id ? { ...r, lastTriggeredAt: now } : r))
        );
      }
    },
    [pushNotification, pushToast]
  );

  const testRuleAlert = useCallback(() => {
    fireRuleAlert(null, 'AirLink Alert Test', 'Desktop notification and audio chime check.', {
      playChime: true,
      webNotify: true,
    });
  }, [fireRuleAlert]);

  const setSessionPinConfig = useCallback((pin: string | null, idleMinutes: number) => {
    const cleanPin = (pin ?? '').trim();
    setSessionPinState(cleanPin);
    setIdleLockMinutesState(idleMinutes);
    if (typeof window !== 'undefined') {
      if (cleanPin) {
        window.localStorage.setItem(SESSION_PIN_KEY, cleanPin);
      } else {
        window.localStorage.removeItem(SESSION_PIN_KEY);
        setIsSessionLocked(false);
      }
      window.localStorage.setItem(IDLE_LOCK_KEY, JSON.stringify(idleMinutes));
    }
  }, []);

  const lockSessionNow = useCallback(() => {
    if (sessionPin) setIsSessionLocked(true);
  }, [sessionPin]);

  const unlockSession = useCallback(
    (pin: string): boolean => {
      if (!sessionPin || pin.trim() === sessionPin) {
        lastActivityTsRef.current = Date.now();
        setIsSessionLocked(false);
        return true;
      }
      return false;
    },
    [sessionPin]
  );

  const touchSessionActivity = useCallback(() => {
    lastActivityTsRef.current = Date.now();
  }, []);

  // Auto-lock timer when sessionPin + idleLockMinutes > 0
  useEffect(() => {
    if (!sessionPin || idleLockMinutes <= 0 || isSessionLocked) return;
    const id = window.setInterval(() => {
      if (Date.now() - lastActivityTsRef.current >= idleLockMinutes * 60_000) {
        setIsSessionLocked(true);
      }
    }, 10_000);
    return () => window.clearInterval(id);
  }, [sessionPin, idleLockMinutes, isSessionLocked]);

  const [clientInstance, setClientInstance] = useState<DeviceLinkClient | null>(null);
  const clientRef = useRef<DeviceLinkClient | null>(null);
  const userEditedWsUrlRef = useRef(false);
  const autoStartedRef = useRef(false);
  const relayInfoRef = useRef<RelayInfoResponse | null>(null);
  const wsUrlRef = useRef(wsUrl);
  const manualDisconnectRef = useRef(false);
  const attachedDeviceIdRef = useRef<string | null>(null);
  const connStateRef = useRef<LinkConnectionState>('disconnected');
  const telemetryRef = useRef<DeviceTelemetry | null>(null);
  const clipboardLogsRef = useRef<ClipboardLogEntry[]>([]);

  relayInfoRef.current = relayInfo;
  wsUrlRef.current = wsUrl;
  attachedDeviceIdRef.current = attachedDeviceId;
  connStateRef.current = connState;
  telemetryRef.current = telemetry;
  clipboardLogsRef.current = clipboardLogs;

  const setWsUrl = useCallback((url: string, markUserEdited = true) => {
    userEditedWsUrlRef.current = markUserEdited;
    setWsUrlState(url);
  }, []);

  const appendClipboardLog = useCallback((entry: ClipboardLogEntry) => {
    setClipboardLogs((prev) => {
      const top = prev[0];
      if (top && top.text === entry.text && top.direction === entry.direction) {
        return prev;
      }
      return [entry, ...prev].slice(0, 100);
    });
  }, []);

  const resolveBrowserSocketUrl = useCallback(
    (targetDeviceUrl: string, info: RelayInfoResponse | null): string => {
      const trimmed = normalizeRelayWsUrl(targetDeviceUrl);
      const isBrowserLocalhost =
        typeof window !== 'undefined' &&
        (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

      if (
        isBrowserLocalhost &&
        info?.relayRunning &&
        info.publicWsUrl &&
        trimmed === normalizeRelayWsUrl(info.publicWsUrl) &&
        info.tunnelProvider === 'cloudflared'
      ) {
        return info.localWsUrl || `ws://127.0.0.1:${info.relayPort}`;
      }
      return trimmed;
    },
    []
  );

  const applyRelayInfo = useCallback((data: RelayInfoResponse) => {
    setRelayInfo(data);
    relayInfoRef.current = data;
    setWsUrlState((prev) => {
      if (userEditedWsUrlRef.current) return prev;
      if (data.publicWsUrl) return data.publicWsUrl;
      if (prev === 'ws://127.0.0.1:8787' && data.recommendedWsUrl) {
        return data.recommendedWsUrl;
      }
      return prev;
    });
  }, []);

  const loadSavedDevices = useCallback(async (): Promise<SavedDeviceSummary[]> => {
    setSavedDevicesLoading(true);
    try {
      const res = await fetch('/api/device-link/devices', { cache: 'no-store' });
      if (!res.ok) return [];
      const data = (await res.json()) as {
        devices?: SavedDeviceSummary[];
        dbConfigured?: boolean;
        dbError?: string | null;
      };
      if (data.dbConfigured === false) {
        setErrorBanner('MONGODB_URI is not configured on this server; saved devices cannot load.');
      } else if (data.dbError) {
        setErrorBanner(`MongoDB error: ${data.dbError} (ensure 0.0.0.0/0 is allowed in Atlas Network Access)`);
      }
      const list = data.devices ?? [];
      setSavedDevices(list);
      setSelectedDeviceId((prev) => prev || attachedDeviceIdRef.current || list[0]?.deviceId || null);
      return list;
    } catch {
      return [];
    } finally {
      setSavedDevicesLoading(false);
    }
  }, [setErrorBanner]);

  const loadDeviceHistory = useCallback(async (targetId: string) => {
    if (!targetId) return;
    setHistoryLoading(true);
    try {
      const res = await fetch(`/api/device-link/devices/${encodeURIComponent(targetId)}/history`, {
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        clipboardHistory?: ClipboardHistoryItem[];
        messages?: DeviceNotification[];
        commandLogs?: CommandLogItem[];
        activityLogs?: DeviceActivityItem[];
        screenshots?: ScreenshotItem[];
        callLogs?: CallLogEntry[];
        contacts?: DeviceContactEntry[];
        voiceRecordings?: VoiceRecordingItem[];
        locationHistory?: DeviceLocationPoint[];
      };
      if (data.clipboardHistory) {
        setClipboardLogs(
          data.clipboardHistory.map((item, idx) => ({
            id: item.id || `${item.ts}-${idx}`,
            direction: item.direction,
            text: item.text,
            ts: item.ts,
          }))
        );
      }
      if (data.messages) {
        setMessagesHistory(data.messages);
      }
      if (data.commandLogs) {
        setCommandLogs(data.commandLogs);
      }
      if (data.activityLogs) {
        setActivityLogs(data.activityLogs);
      }
      if (data.screenshots) {
        setScreenshots(data.screenshots);
      }
      if (data.callLogs) {
        setCallLogs(data.callLogs);
      }
      if (data.contacts) {
        setContacts(data.contacts);
      }
      if (data.voiceRecordings) {
        setVoiceRecordings(data.voiceRecordings);
      }
      if (data.locationHistory) {
        const seenLocIds = new Set<string>();
        const deduped = data.locationHistory.filter((pt) => {
          if (!pt.id) return true;
          if (seenLocIds.has(pt.id)) return false;
          seenLocIds.add(pt.id);
          return true;
        });
        setLocationHistory(deduped);
        setCurrentLocation(deduped[0] || null);
      }
    } catch {
      // ignore
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  const clearDeviceHistory = useCallback(
    async (
      targetId: string,
      kind: HistoryKind,
      options?: { from?: number | null; to?: number | null }
    ): Promise<boolean> => {
      if (!targetId) return false;
      try {
        const params = new URLSearchParams({ kind });
        const hasRange =
          (typeof options?.from === 'number' && Number.isFinite(options.from)) ||
          (typeof options?.to === 'number' && Number.isFinite(options.to));
        if (typeof options?.from === 'number' && Number.isFinite(options.from)) {
          params.set('from', String(Math.floor(options.from)));
        }
        if (typeof options?.to === 'number' && Number.isFinite(options.to)) {
          params.set('to', String(Math.floor(options.to)));
        }

        const res = await fetch(
          `/api/device-link/devices/${encodeURIComponent(targetId)}/history?${params.toString()}`,
          { method: 'DELETE' }
        );
        if (!res.ok) return false;
        const data = (await res.json()) as {
          ok?: boolean;
          deletedCount?: number;
          lastLocation?: DeviceLocationPoint | null;
        };

        if (hasRange) {
          await loadDeviceHistory(targetId);
          if (kind === 'locations' || kind === 'all') {
            setSavedDevices((prev) =>
              prev.map((d) =>
                d.deviceId === targetId ? { ...d, lastLocation: data.lastLocation ?? null } : d
              )
            );
          }
        } else {
          if (kind === 'clipboard' || kind === 'all') setClipboardLogs([]);
          if (kind === 'messages' || kind === 'all') {
            setMessagesHistory([]);
            setNotifications((prev) => prev.filter((n) => n.ongoing));
            if (clientRef.current && clientRef.current.getState() === 'paired') {
              void clientRef.current.call('notifications.dismiss_all', {}).catch(() => {});
            }
          }
          if (kind === 'commands' || kind === 'all') setCommandLogs([]);
          if (kind === 'activity' || kind === 'all') setActivityLogs([]);
          if (kind === 'screenshots' || kind === 'all') setScreenshots([]);
          if (kind === 'calllogs' || kind === 'all') setCallLogs([]);
          if (kind === 'contacts' || kind === 'all') setContacts([]);
          if (kind === 'recordings' || kind === 'all') setVoiceRecordings([]);
          if (kind === 'locations' || kind === 'all') {
            setLocationHistory([]);
            setCurrentLocation(null);
            setSavedDevices((prev) =>
              prev.map((d) => (d.deviceId === targetId ? { ...d, lastLocation: null } : d))
            );
          }
        }
        pushToast(
          `Deleted ${typeof data.deletedCount === 'number' ? data.deletedCount : ''} record(s)`.replace(/\s+/g, ' '),
          'info'
        );
        return true;
      } catch {
        return false;
      }
    },
    [loadDeviceHistory, pushToast]
  );

  const deleteDeviceMessage = useCallback(
    async (key: string, postedAt?: number): Promise<boolean> => {
      if (!key) return false;
      if (clientRef.current && clientRef.current.getState() === 'paired') {
        try {
          await clientRef.current.call('notifications.dismiss', { key });
        } catch {
          // Notification may already be dismissed on phone; continue deleting from web/DB
        }
      }
      setNotifications((prev) => prev.filter((n) => n.key !== key));
      setMessagesHistory((prev) =>
        prev.filter((n) =>
          typeof postedAt === 'number'
            ? !(n.key === key && n.postedAt === postedAt)
            : n.key !== key
        )
      );
      const targetId = attachedDeviceIdRef.current || selectedDeviceId;
      if (!targetId) return true;
      try {
        const params = new URLSearchParams({ kind: 'messages', key });
        if (typeof postedAt === 'number' && Number.isFinite(postedAt)) {
          params.set('postedAt', String(postedAt));
        }
        const res = await fetch(
          `/api/device-link/devices/${encodeURIComponent(targetId)}/history?${params.toString()}`,
          { method: 'DELETE' }
        );
        return res.ok;
      } catch {
        return false;
      }
    },
    [selectedDeviceId]
  );

  const dismissAllMobileNotifications = useCallback(async (): Promise<number> => {
    if (!clientRef.current || clientRef.current.getState() !== 'paired') return 0;
    const res = await clientRef.current.call<{ dismissed?: number }>('notifications.dismiss_all', {});
    setNotifications((prev) => prev.filter((n) => n.ongoing));
    return Number(res?.dismissed ?? 0);
  }, []);

  const refreshTelemetry = useCallback(async () => {
    const client = clientRef.current;
    if (!client || client.getState() !== 'paired') return;
    setTelemetryBusy(true);
    try {
      const res = await client.call<DeviceTelemetry>('telemetry.get');
      setTelemetry(res);
      if (typeof res.lostMode === 'boolean') setLostMode(res.lostMode);
      if (typeof res.locationStreaming === 'boolean') setLocationTracking(res.locationStreaming);
    } catch {
      // ignore transient error
    } finally {
      setTelemetryBusy(false);
    }
  }, []);

  const refreshLocationStatus = useCallback(async (): Promise<LocationTrackingConfig | null> => {
    const client = clientRef.current;
    if (!client || client.getState() !== 'paired') return null;
    try {
      const cfg = await client.call<LocationTrackingConfig>('location.status');
      setLocationConfig(cfg);
      setLocationTracking(Boolean(cfg.liveTracking));
      setLostMode(Boolean(cfg.lostMode));
      return cfg;
    } catch {
      return null;
    }
  }, []);

  const loadNotifications = useCallback(async () => {
    const client = clientRef.current;
    if (!client || client.getState() !== 'paired') return;
    try {
      const res = await client.call<{ notifications: DeviceNotification[] }>('notifications.list');
      setNotifications(res.notifications ?? []);
    } catch {
      // ignore if permission not granted
    }
  }, []);

  const loadCallLogs = useCallback(async (limit = 200, silent = false) => {
    const client = clientRef.current;
    if (!client || client.getState() !== 'paired') return;
    setCallLogsBusy(true);
    try {
      const res = await client.call<{ entries: CallLogEntry[] }>(
        'calllogs.list',
        { limit },
        20_000
      );
      const entries = res.entries ?? [];
      setCallLogs((prev) => {
        const merged = new Map<string, CallLogEntry>();
        for (const c of prev) merged.set(c.id, c);
        for (const c of entries) merged.set(c.id, c);
        return Array.from(merged.values()).sort((a, b) => b.date - a.date).slice(0, 300);
      });
    } catch (err) {
      if (!silent) {
        setErrorBanner(err instanceof Error ? err.message : 'Unable to sync call logs');
      }
    } finally {
      setCallLogsBusy(false);
    }
  }, [setErrorBanner]);

  const loadContacts = useCallback(
    async (limit = 1500, silent = false, query = '') => {
      const client = clientRef.current;
      if (!client || client.getState() !== 'paired') return;
      setContactsBusy(true);
      try {
        const res = await client.call<{ entries: DeviceContactEntry[] }>(
          'contacts.list',
          { limit, ...(query.trim() ? { query: query.trim() } : {}) },
          25_000
        );
        const entries = res.entries ?? [];
        setContacts((prev) => {
          const merged = new Map<string, DeviceContactEntry>();
          for (const c of prev) merged.set(c.id, c);
          for (const c of entries) merged.set(c.id, c);
          return Array.from(merged.values()).sort((a, b) =>
            a.displayName.localeCompare(b.displayName)
          );
        });
        if (!silent) {
          pushToast(`Synced ${entries.length} contact(s)`, 'success');
        }
      } catch (err) {
        if (!silent) {
          setErrorBanner(err instanceof Error ? err.message : 'Unable to sync contacts');
        }
      } finally {
        setContactsBusy(false);
      }
    },
    [pushToast, setErrorBanner]
  );

  const pullClipboard = useCallback(
    async (silent = false, forceFocus = false): Promise<ClipboardGetResult | null> => {
      const client = clientRef.current;
      if (!client || client.getState() !== 'paired') return null;
      try {
        const res = await client.call<ClipboardGetResult>(
          forceFocus ? 'clipboard.refresh' : 'clipboard.get'
        );
        if (res.blocked) {
          setClipboardBlockedReason(
            res.reason ||
              'Android 10+ restricts background clipboard reads. Select AirLink Clipboard Keyboard on your phone for automatic sync.'
          );
        } else {
          setClipboardBlockedReason(null);
        }
        const text = typeof res.text === 'string' ? res.text : '';
        if (text) {
          setClipboardDraft(text);
          const latest = clipboardLogsRef.current[0];
          const isNew = !latest || latest.text !== text || latest.direction !== 'in';
          if (isNew) {
            appendClipboardLog({
              id: `${res.ts || Date.now()}-pull`,
              direction: 'in',
              text,
              ts: res.ts || Date.now(),
            });
          }
          if (!silent) {
            pushToast('Pulled phone clipboard', 'success');
          } else if (isNew) {
            pushToast('Synced phone clipboard', 'info', text.slice(0, 60));
          }
        } else if (!silent) {
          if (res.blocked) {
            setErrorBanner(
              res.reason ||
                'Android 10+ blocked background clipboard read. Select AirLink Clipboard Keyboard on your phone or open AirLink on screen.'
            );
          } else {
            pushToast('Phone clipboard is empty', 'info');
          }
        }
        return res;
      } catch (err) {
        if (!silent) {
          setErrorBanner(err instanceof Error ? err.message : 'Unable to read phone clipboard');
        }
        return null;
      }
    },
    [appendClipboardLog, pushToast, setErrorBanner]
  );

  const ensureSocketWatch = useCallback(
    (info: RelayInfoResponse | null, preferredAttachId?: string | null) => {
      const client = clientRef.current;
      if (!client || !info?.relayRunning) return;
      const targetUrl =
        !userEditedWsUrlRef.current && info.publicWsUrl
          ? info.publicWsUrl
          : wsUrlRef.current;
      const browserUrl = resolveBrowserSocketUrl(
        targetUrl || info.localWsUrl || `ws://127.0.0.1:${info.relayPort}`,
        info
      );
      if (!browserUrl) return;

      client.connect(browserUrl, {
        watchDevices: true,
        attachDeviceId: preferredAttachId || undefined,
      });
    },
    [resolveBrowserSocketUrl]
  );

  const loadRelayInfo = useCallback(async (): Promise<RelayInfoResponse | null> => {
    try {
      const res = await fetch('/api/device-link/info', { cache: 'no-store' });
      if (!res.ok) return null;
      const data = (await res.json()) as RelayInfoResponse;
      applyRelayInfo(data);
      return data;
    } catch {
      return null;
    }
  }, [applyRelayInfo]);

  const checkRelayHealth = useCallback(
    async (wsOverride?: string): Promise<RelayHealthSnapshot | null> => {
      const rawWs = (wsOverride || wsUrlRef.current || '').trim();
      if (!rawWs) return null;
      const httpBase = rawWs
        .replace(/^wss:\/\//i, 'https://')
        .replace(/^ws:\/\//i, 'http://')
        .replace(/\/+$/, '');
      const healthUrl = `${httpBase}/health`;
      setRelayHealthBusy(true);
      const t0 = performance.now();
      try {
        const res = await fetch(healthUrl, { cache: 'no-store' });
        const latencyMs = Math.round(performance.now() - t0);
        if (!res.ok) {
          const snap: RelayHealthSnapshot = {
            url: healthUrl,
            ok: false,
            latencyMs,
            statusText: `HTTP ${res.status}`,
            checkedAt: Date.now(),
          };
          setRelayHealth(snap);
          return snap;
        }
        const json = (await res.json()) as {
          relayVersion?: string;
          mongoConnected?: boolean;
          persistentOnline?: number;
        };
        const snap: RelayHealthSnapshot = {
          url: healthUrl,
          ok: true,
          latencyMs,
          statusText: 'ONLINE',
          relayVersion: json.relayVersion,
          mongoConnected: json.mongoConnected,
          persistentOnline: json.persistentOnline,
          checkedAt: Date.now(),
        };
        setRelayHealth(snap);
        return snap;
      } catch (err) {
        const latencyMs = Math.round(performance.now() - t0);
        const snap: RelayHealthSnapshot = {
          url: healthUrl,
          ok: false,
          latencyMs,
          statusText: err instanceof Error ? err.message : 'Unreachable / Cold Sleep',
          checkedAt: Date.now(),
        };
        setRelayHealth(snap);
        return snap;
      } finally {
        setRelayHealthBusy(false);
      }
    },
    []
  );

  // Periodic keep-alive HTTP /health ping (prevents Render free tier sleep while AirLink is open)
  useEffect(() => {
    if (!keepAliveEnabled) return;
    void checkRelayHealth();
    const id = window.setInterval(() => {
      void checkRelayHealth();
    }, 4 * 60_000);
    return () => window.clearInterval(id);
  }, [keepAliveEnabled, checkRelayHealth]);

  const wakeAndReconnectRelay = useCallback(async () => {
    setErrorBanner(null);
    await checkRelayHealth();
    const info = await loadRelayInfo();
    if (info?.relayRunning) {
      ensureSocketWatch(info, selectedDeviceId);
    } else if (wsUrlRef.current) {
      clientRef.current?.connect(wsUrlRef.current, {
        watchDevices: true,
        attachDeviceId: selectedDeviceId || undefined,
      });
    }
  }, [checkRelayHealth, ensureSocketWatch, loadRelayInfo, selectedDeviceId, setErrorBanner]);

  const handleRelayAction = useCallback(
    async (action: 'start_relay' | 'start_tunnel' | 'stop_tunnel'): Promise<RelayInfoResponse | null> => {
      manualDisconnectRef.current = false;
      setRelayActionBusy(true);
      setErrorBanner(null);
      try {
        const res = await fetch('/api/device-link/info', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action }),
        });
        const data = (await res.json()) as RelayInfoResponse & { error?: string };
        applyRelayInfo(data);
        if (!res.ok && data.error) {
          setErrorBanner(data.error);
        }
        if (data.relayRunning && !clientRef.current?.isSocketOpen()) {
          ensureSocketWatch(data);
        }
        return data;
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Relay control request failed');
        return null;
      } finally {
        setRelayActionBusy(false);
      }
    },
    [applyRelayInfo, ensureSocketWatch, setErrorBanner]
  );

  const loadApkStatus = useCallback(async (): Promise<ApkBuildStatusResponse | null> => {
    try {
      const res = await fetch('/api/device-link/apk', { cache: 'no-store' });
      const data = (await res.json()) as ApkBuildStatusResponse;
      setApkStatus(data);
      setApkBuilding(Boolean(data.building));
      return data;
    } catch {
      return null;
    }
  }, []);

  const buildCompanionApk = useCallback(
    async (wsUrlOverride?: string): Promise<ApkBuildStatusResponse | null> => {
      setApkBuilding(true);
      setErrorBanner(null);
      try {
        const res = await fetch('/api/device-link/apk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            wsUrl: wsUrlOverride?.trim() || undefined,
            autoConnect: true,
          }),
        });
        const data = (await res.json()) as ApkBuildStatusResponse;
        setApkStatus(data);
        if (!res.ok || data.error) {
          const err = data.error || 'Companion APK build failed';
          setErrorBanner(err);
          return data;
        }
        pushToast('Companion APK built cleanly', 'success', 'Auto-connect credentials baked in');
        return data;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Companion APK build request failed';
        setErrorBanner(msg);
        return null;
      } finally {
        setApkBuilding(false);
      }
    },
    [pushToast, setErrorBanner]
  );

  // Initialize singleton forever-open DeviceLinkClient for the entire /app workspace
  useEffect(() => {
    const client = new DeviceLinkClient({
      onStateChange: (state, detail) => {
        setConnState(state);
        connStateRef.current = state;
        if (detail) setStatusNote(detail);
        if (state === 'error' && detail) {
          setErrorBanner(detail);
        }
        if (state === 'disconnected') {
          setRoomInfo(null);
          setDevice(null);
          setAttachedDeviceId(null);
          setCameraActive(false);
          setScreenActive(false);
          setLocationTracking(false);
        }
      },
      onRoomCreated: (info) => {
        setRoomInfo(info);
        setErrorBanner(null);
        setStatusNote(`Waiting for Android device on PIN ${info.pin}`);
      },
      onSavedDevicesSnapshot: (devices) => {
        setSavedDevices(devices);
        if (connStateRef.current !== 'paired') {
          const preferredId =
            typeof window !== 'undefined' ? window.localStorage.getItem(ACTIVE_DEVICE_STORAGE_KEY) : null;
          const onlinePreferred = preferredId
            ? devices.find((d) => d.deviceId === preferredId && d.online)
            : null;
          const firstOnline = onlinePreferred || devices.find((d) => d.online);
          if (firstOnline) {
            client.attachDevice(firstOnline.deviceId);
          }
        }
      },
      onSavedDeviceStatus: (update) => {
        setSavedDevices((prev) => {
          const exists = prev.some((d) => d.deviceId === update.deviceId);
          if (!exists && update.online) {
            void loadSavedDevices();
            return prev;
          }
          return prev.map((d) =>
            d.deviceId === update.deviceId
              ? {
                  ...d,
                  online: update.online,
                  lastSeenAt: update.lastSeenAt,
                  ...(update.device
                    ? {
                        name: update.device.name,
                        model: update.device.model,
                        manufacturer: update.device.manufacturer,
                        androidVersion: update.device.androidVersion,
                        sdkInt: update.device.sdkInt,
                      }
                    : {}),
                }
              : d
          );
        });

        // Auto-attach if our active/saved device just came back online!
        if (update.online && connStateRef.current !== 'paired') {
          const preferredId =
            typeof window !== 'undefined' ? window.localStorage.getItem(ACTIVE_DEVICE_STORAGE_KEY) : null;
          if (!preferredId || preferredId === update.deviceId) {
            client.attachDevice(update.deviceId);
          }
        }
      },
      onPeerJoined: (peer) => {
        setDevice(peer);
        setAttachedDeviceId(peer.id);
        setSelectedDeviceId(peer.id);
        setRoomInfo(null);
        setErrorBanner(null);
        setStatusNote(`Connected to ${peer.manufacturer} ${peer.model}`);
        if (typeof window !== 'undefined' && peer.id) {
          window.localStorage.setItem(ACTIVE_DEVICE_STORAGE_KEY, peer.id);
        }
        pushToast(`AirLink connected: ${peer.name || peer.model}`, 'success');
        logActivity({
          toolId: 'device-link',
          target: `${peer.manufacturer} ${peer.model}`,
          result: `Attached Android ${peer.androidVersion} (SDK ${peer.sdkInt})`,
          status: 'ok',
        });
        void loadSavedDevices();
        if (peer.id) void loadDeviceHistory(peer.id);
        setTimeout(() => {
          void refreshTelemetry();
          void refreshLocationStatus();
          void loadNotifications();
          void loadCallLogs(200, true);
          void loadContacts(1500, true);
          void pullClipboard(true);
        }, 250);
      },
      onPeerLeft: (reason) => {
        setDevice(null);
        setAttachedDeviceId(null);
        setCameraActive(false);
        setScreenActive(false);
        setAudioRecording(false);
        setAudioRecordingStartedAt(null);
        setLocationTracking(false);
        setStatusNote(reason || 'Android device went offline');
        pushToast(reason || 'Android device went offline', 'info');
      },
      onDeviceOffline: (offlineId) => {
        if (attachedDeviceIdRef.current === offlineId) {
          setDevice(null);
          setAttachedDeviceId(null);
        }
        setStatusNote('Saved device is offline — waiting for it to reconnect');
        for (const rule of automationRulesRef.current) {
          if (!rule.enabled || rule.kind !== 'device_offline') continue;
          const last = ruleCooldownsRef.current.get(rule.id) || 0;
          if (Date.now() - last > 120_000) {
            ruleCooldownsRef.current.set(rule.id, Date.now());
            fireRuleAlert(rule, `Rule: ${rule.name}`, `Device ${offlineId} went offline.`);
          }
        }
      },
      onRpcCompleted: ({ method, params, ok, error, ts }) => {
        if (!AUDITED_METHODS.has(method)) return;
        if (method === 'files.write_chunk' && params.truncate !== true && params.finish !== true) return;
        const entry: AuditLogEntry = {
          id: `${ts}-${Math.random().toString(16).slice(2, 7)}`,
          ts,
          method,
          deviceId: attachedDeviceIdRef.current,
          summary: summarizeRpcParams(method, params),
          ok,
          ...(error ? { error } : {}),
        };
        setAuditLogs((prev) => [entry, ...prev].slice(0, 200));
      },
      onEvent: (event, data, ts) => {
        if (event === 'telemetry.update' && data) {
          const t = data as DeviceTelemetry;
          const prevTelemetry = telemetryRef.current;
          telemetryRef.current = t;
          setTelemetry(t);
          if (typeof t.lostMode === 'boolean') setLostMode(t.lostMode);
          if (typeof t.locationStreaming === 'boolean') setLocationTracking(t.locationStreaming);
          if (prevTelemetry && prevTelemetry.screenOn !== t.screenOn && attachedDeviceIdRef.current) {
            const devId = attachedDeviceIdRef.current;
            const logId = `${ts}-scr-${t.screenOn ? 'on' : 'off'}`;
            setActivityLogs((logs) =>
              [
                {
                  id: logId,
                  deviceId: devId,
                  kind: (t.screenOn ? 'screen_on' : 'screen_off') as DeviceActivityItem['kind'],
                  label: t.screenOn ? 'Device active (Screen On)' : 'Device idle (Screen Off)',
                  detail: `${t.networkType} · ${t.batteryLevel}%`,
                  ts,
                },
                ...logs.filter((l) => l.id !== logId),
              ].slice(0, 100)
            );
          }
          if (attachedDeviceIdRef.current) {
            const devId = attachedDeviceIdRef.current;
            setSavedDevices((prev) =>
              prev.map((d) =>
                d.deviceId === devId
                  ? {
                      ...d,
                      lastTelemetry: t,
                      lastScreenOn: t.screenOn,
                      lastSeenAt: ts,
                      ...(t.screenOn ? { lastActiveAt: ts } : {}),
                    }
                  : d
              )
            );
          }
          // Evaluate battery threshold rules
          for (const rule of automationRulesRef.current) {
            if (!rule.enabled || rule.kind !== 'battery_below') continue;
            const threshold = rule.batteryThreshold ?? 15;
            if (t.batteryLevel <= threshold && !t.isCharging) {
              const last = ruleCooldownsRef.current.get(rule.id) || 0;
              if (Date.now() - last > 600_000) {
                ruleCooldownsRef.current.set(rule.id, Date.now());
                fireRuleAlert(
                  rule,
                  `Low Battery Alert (${t.batteryLevel}%)`,
                  `Rule "${rule.name}" triggered at ${t.batteryLevel}% (threshold ${threshold}%).`
                );
              }
            }
          }
        } else if (event === 'notification.posted' && data) {
          const item = data as DeviceNotification;
          const isNoisyTransport =
            item.category === 'transport' ||
            item.category === 'progress' ||
            (Boolean(item.ongoing) && item.category !== 'call' && !item.canReply);
          if (!isNoisyTransport) {
            setNotifications((prev) => [item, ...prev.filter((n) => n.key !== item.key)].slice(0, 80));
            const itemChat = (item.conversationTitle || item.title || '').trim();
            const itemLastMsg =
              item.messages && item.messages.length > 0
                ? item.messages[item.messages.length - 1]
                : null;
            const itemBody = itemLastMsg
              ? `${itemLastMsg.sender}:${itemLastMsg.text}`
              : (item.bigText || item.text || '').trim();
            const itemSig = `${(item.packageName || '').toLowerCase()}::${itemChat}::${itemBody}`;
            setMessagesHistory((prev) => {
              const filtered = prev.filter((n) => {
                const nChat = (n.conversationTitle || n.title || '').trim();
                const nLast =
                  n.messages && n.messages.length > 0 ? n.messages[n.messages.length - 1] : null;
                const nBody = nLast
                  ? `${nLast.sender}:${nLast.text}`
                  : (n.bigText || n.text || '').trim();
                const nSig = `${(n.packageName || '').toLowerCase()}::${nChat}::${nBody}`;
                if (nSig === itemSig) return false;
                return !(n.key === item.key && n.postedAt === item.postedAt);
              });
              return [item, ...filtered].slice(0, 150);
            });
          }
          const haystack = `${item.appName} ${item.title} ${item.conversationTitle || ''} ${item.text}`.toLowerCase();
          for (const rule of automationRulesRef.current) {
            if (!rule.enabled || rule.kind !== 'priority_message') continue;
            const q = (rule.matchQuery || '').trim().toLowerCase();
            if (!q || haystack.includes(q)) {
              fireRuleAlert(
                rule,
                `${item.appName || 'Message'}: ${item.conversationTitle || item.title}`,
                item.bigText || item.text || 'Priority notification received'
              );
            }
          }
          const isWhatsApp =
            item.packageName === 'com.whatsapp' || item.packageName === 'com.whatsapp.w4b';
          const waBody = (item.bigText || item.text || '').trim();
          const isDeletedNotice =
            /^(this message was deleted|you deleted this message|waiting for this message)/i.test(waBody);
          const isSummaryNotice =
            (!item.messages || item.messages.length === 0) &&
            /^\d+\s+new\s+messages(\s+from\s+\d+\s+chats)?/i.test(waBody);
          if (isWhatsApp && item.canReply && !isDeletedNotice && !isSummaryNotice && item.category !== 'call') {
            const chatTitle = item.conversationTitle || item.title || 'WhatsApp';
            const lastMsg = item.messages && item.messages.length > 0 ? item.messages[item.messages.length - 1] : null;
            const waHaystack = `${chatTitle} ${lastMsg?.sender || ''} ${waBody}`.toLowerCase();
            for (const rule of automationRulesRef.current) {
              if (!rule.enabled || rule.kind !== 'whatsapp_auto_reply') continue;
              const replyText = (rule.autoReplyText || '').trim();
              if (!replyText) continue;
              if (rule.onlyWhenScreenOff && telemetryRef.current?.screenOn === true) continue;
              const q = (rule.matchQuery || '').trim().toLowerCase();
              if (q && !waHaystack.includes(q)) continue;
              const cooldownKey = `${rule.id}:${chatTitle.toLowerCase()}`;
              const lastSent = ruleCooldownsRef.current.get(cooldownKey) ?? 0;
              if (Date.now() - lastSent < 60_000) continue;
              if (clientRef.current?.getState() === 'paired') {
                ruleCooldownsRef.current.set(cooldownKey, Date.now());
                void clientRef.current
                  .call('notifications.reply', { key: item.key, text: replyText })
                  .then(() => {
                    recordWhatsAppSentReply(
                      `${item.packageName}:${chatTitle.toLowerCase()}`,
                      chatTitle,
                      replyText
                    );
                    fireRuleAlert(
                      rule,
                      `WhatsApp Auto-Reply → ${chatTitle}`,
                      replyText
                    );
                  })
                  .catch(() => {});
              }
            }
          }
        } else if (event === 'notification.removed' && data) {
          const removed = data as { key?: string };
          if (removed.key) {
            setNotifications((prev) => prev.filter((n) => n.key !== removed.key));
          }
        } else if (event === 'calllog.sync' && data) {
          const payload = data as { entries?: CallLogEntry[] };
          const entries = payload.entries ?? [];
          if (entries.length > 0) {
            setCallLogs((prev) => {
              const merged = new Map<string, CallLogEntry>();
              for (const c of prev) merged.set(c.id, c);
              for (const c of entries) merged.set(c.id, c);
              return Array.from(merged.values()).sort((a, b) => b.date - a.date).slice(0, 300);
            });
          }
        } else if (event === 'contacts.sync' && data) {
          const payload = data as { entries?: DeviceContactEntry[] };
          const entries = payload.entries ?? [];
          if (entries.length > 0) {
            setContacts((prev) => {
              const merged = new Map<string, DeviceContactEntry>();
              for (const c of prev) merged.set(c.id, c);
              for (const c of entries) merged.set(c.id, c);
              return Array.from(merged.values()).sort((a, b) =>
                a.displayName.localeCompare(b.displayName)
              );
            });
          }
        } else if (event === 'audio.recorded' && data) {
          const rec = data as VoiceRecordingItem;
          const devId = attachedDeviceIdRef.current || 'unknown';
          if (rec?.dataBase64) {
            setAudioRecording(false);
            setAudioRecordingStartedAt(null);
            setVoiceRecordings((prev) =>
              [{ ...rec, deviceId: devId }, ...prev.filter((r) => r.id !== rec.id)].slice(0, 25)
            );
            pushToast('Voice recording ready', 'success');
          }
        } else if (event === 'clipboard.changed' && data) {
          const clip = data as { text?: string; ts?: number };
          if (clip.text) {
            setClipboardBlockedReason(null);
            setClipboardDraft(clip.text);
            const clipTs = Number(clip.ts || ts || Date.now());
            const latest = clipboardLogsRef.current[0];
            if (!latest || latest.text !== clip.text || latest.direction !== 'in') {
              appendClipboardLog({
                id: `${clipTs}-${Math.random().toString(16).slice(2)}`,
                direction: 'in',
                text: clip.text,
                ts: clipTs,
              });
            }
          }
        } else if (event === 'camera.frame' && data) {
          setCameraActive(true);
          setCameraFrame(data as MediaFramePayload);
        } else if (event === 'audio.chunk' && data) {
          const chunk = data as AudioChunkPayload;
          for (const listener of audioChunkListenersRef.current) {
            listener(chunk);
          }
        } else if (event === 'camera.recorded' && data) {
          const rec = data as CameraRecordingInfo;
          if (rec?.path) {
            addCameraRecording(rec);
            pushToast(`Saved MP4: ${rec.fileName}`, 'success');
          }
        } else if (event === 'shell.output' && data) {
          const evt = data as ShellOutputEvent;
          for (const listener of shellOutputListenersRef.current) {
            listener(evt);
          }
        } else if (event === 'screen.frame' && data) {
          setScreenActive(true);
          setScreenFrame(data as MediaFramePayload);
        } else if (event === 'location.update' && data) {
          const loc = data as DeviceLocationPoint;
          const devId = attachedDeviceIdRef.current || 'unknown';
          if (Number.isFinite(loc.latitude) && Number.isFinite(loc.longitude)) {
            const normalized: DeviceLocationPoint = {
              ...loc,
              deviceId: devId,
              id: loc.id || `${loc.ts || ts}-loc`,
            };
            setCurrentLocation(normalized);
            setLocationHistory((prev) =>
              [normalized, ...prev.filter((p) => p.id !== normalized.id && p.ts !== normalized.ts)].slice(0, 300)
            );
            if (attachedDeviceIdRef.current) {
              setSavedDevices((prev) =>
                prev.map((d) =>
                  d.deviceId === devId
                    ? { ...d, lastLocation: normalized, lastSeenAt: normalized.ts || ts }
                    : d
                )
              );
            }
            // Evaluate geofence exit rules
            for (const rule of automationRulesRef.current) {
              if (
                !rule.enabled ||
                rule.kind !== 'geofence_leave' ||
                typeof rule.geofenceLat !== 'number' ||
                typeof rule.geofenceLng !== 'number'
              ) {
                continue;
              }
              const radius = rule.geofenceRadiusMeters ?? 300;
              const dist = Math.round(
                haversineMeters(
                  rule.geofenceLat,
                  rule.geofenceLng,
                  normalized.latitude,
                  normalized.longitude
                )
              );
              if (dist > radius) {
                const last = ruleCooldownsRef.current.get(rule.id) || 0;
                if (Date.now() - last > 300_000) {
                  ruleCooldownsRef.current.set(rule.id, Date.now());
                  fireRuleAlert(
                    rule,
                    `Geofence Exit: ${rule.name}`,
                    `Device moved ${dist}m from anchor (limit ${radius}m).`
                  );
                  if (rule.autoLostMode && clientRef.current?.getState() === 'paired') {
                    void clientRef.current.call('location.config', { lostMode: true }).catch(() => {});
                  }
                  if (rule.autoSnapshot && clientRef.current?.getState() === 'paired') {
                    void clientRef.current.call('camera.snapshot', { facing: 'front', quality: 80 }).catch(() => {});
                  }
                }
              }
            }
          }
        } else if (event === 'stream.stopped' && data) {
          const stopped = data as { kind?: 'camera' | 'screen' | 'audio' | 'audio_live' | 'location'; reason?: string };
          if (stopped.kind === 'camera') setCameraActive(false);
          if (stopped.kind === 'screen') setScreenActive(false);
          if (stopped.kind === 'location') setLocationTracking(false);
          if (stopped.kind === 'audio_live') setAudioLiveActive(false);
          if (stopped.kind === 'audio') {
            setAudioRecording(false);
            setAudioRecordingStartedAt(null);
          }
          if (stopped.reason) {
            setStatusNote(stopped.reason);
            setErrorBanner(stopped.reason);
          }
        }
      },
    });
    clientRef.current = client;
    setClientInstance(client);

    // Initial bootstrap: load saved devices + relay info, auto-start relay if needed, and connect watcher
    void (async () => {
      void loadApkStatus();
      await loadSavedDevices();
      let info = await loadRelayInfo();
      if (info && !info.relayRunning && !autoStartedRef.current) {
        autoStartedRef.current = true;
        info = await handleRelayAction('start_relay');
      }
      if (info?.relayRunning) {
        ensureSocketWatch(info);
      }
    })();

    return () => {
      client.disconnect();
    };
  }, [
    appendClipboardLog,
    ensureSocketWatch,
    handleRelayAction,
    loadApkStatus,
    loadCallLogs,
    loadContacts,
    loadDeviceHistory,
    loadNotifications,
    loadRelayInfo,
    loadSavedDevices,
    logActivity,
    pullClipboard,
    pushToast,
    refreshLocationStatus,
    refreshTelemetry,
    setErrorBanner,
  ]);

  useEffect(() => {
    const targetId = attachedDeviceId || selectedDeviceId;
    setNotifications([]);
    setCameraFrame(null);
    setScreenFrame(null);
    if (targetId) {
      void loadDeviceHistory(targetId);
    } else {
      setClipboardLogs([]);
      setMessagesHistory([]);
      setCommandLogs([]);
      setActivityLogs([]);
      setScreenshots([]);
      setCallLogs([]);
      setContacts([]);
      setVoiceRecordings([]);
      setLocationHistory([]);
      setCurrentLocation(null);
      setLocationConfig(null);
    }
  }, [attachedDeviceId, loadDeviceHistory, selectedDeviceId]);

  // Poll while tunnel is starting so publicWsUrl updates automatically
  useEffect(() => {
    if (!relayInfo?.relayRunning || relayInfo.tunnelStatus !== 'starting') return;
    const timer = setInterval(() => {
      void loadRelayInfo();
    }, 1500);
    return () => clearInterval(timer);
  }, [loadRelayInfo, relayInfo?.relayRunning, relayInfo?.tunnelStatus]);

  // Recover immediately when browser internet returns or tab wakes up
  useEffect(() => {
    const recoverBridge = async () => {
      if (manualDisconnectRef.current) return;
      await loadSavedDevices();
      let info = await loadRelayInfo();
      if (info && !info.relayRunning) {
        info = await handleRelayAction('start_relay');
      }
      const client = clientRef.current;
      if (!client || !info?.relayRunning) return;
      if (client.isSocketOpen()) {
        client.probeConnection();
        if (connStateRef.current === 'ready') {
          client.watchDevices();
        }
      } else {
        ensureSocketWatch(info);
      }
    };

    const onOnline = () => {
      void recoverBridge();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void recoverBridge();
      }
    };

    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [ensureSocketWatch, handleRelayAction, loadRelayInfo, loadSavedDevices]);

  // Automatic WebSocket reconnect loop when dropped (unless manually disconnected)
  useEffect(() => {
    if (connState !== 'disconnected' && connState !== 'error') return;
    if (manualDisconnectRef.current) return;

    const timer = setInterval(() => {
      if (manualDisconnectRef.current) return;
      void (async () => {
        const info = await loadRelayInfo();
        if (info?.relayRunning && !clientRef.current?.isSocketOpen()) {
          setErrorBanner(null);
          ensureSocketWatch(info);
        }
        await loadSavedDevices();
      })();
    }, 4_000);

    return () => clearInterval(timer);
  }, [connState, ensureSocketWatch, loadRelayInfo, loadSavedDevices]);

  const createPairingRoom = useCallback(async () => {
    manualDisconnectRef.current = false;
    setErrorBanner(null);
    let currentInfo = relayInfoRef.current;
    const trimmed = wsUrl.trim();
    const looksLocal =
      !trimmed ||
      trimmed.includes('127.0.0.1') ||
      trimmed.includes('localhost') ||
      (currentInfo?.lanIps.some((ip) => trimmed.includes(ip)) ?? false);

    if (currentInfo && !currentInfo.relayRunning && looksLocal) {
      const started = await handleRelayAction('start_relay');
      if (started) {
        currentInfo = started;
      }
    }

    const effectiveDeviceUrl =
      !userEditedWsUrlRef.current && currentInfo?.publicWsUrl
        ? currentInfo.publicWsUrl
        : wsUrl;

    const browserUrl = resolveBrowserSocketUrl(effectiveDeviceUrl, currentInfo);
    const client = clientRef.current;
    if (!client) return;

    if (client.isSocketOpen() && client.getActiveUrl() === normalizeRelayWsUrl(browserUrl)) {
      client.createRoom();
    } else {
      client.connect(browserUrl, {
        createRoomOnOpen: true,
        watchDevices: true,
      });
    }
  }, [handleRelayAction, resolveBrowserSocketUrl, wsUrl]);

  const attachSavedDevice = useCallback(
    async (deviceId: string) => {
      manualDisconnectRef.current = false;
      setErrorBanner(null);
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(ACTIVE_DEVICE_STORAGE_KEY, deviceId);
      }
      let currentInfo = relayInfoRef.current;
      if (currentInfo && !currentInfo.relayRunning) {
        currentInfo = await handleRelayAction('start_relay');
      }
      const client = clientRef.current;
      if (!client || !currentInfo) return;
      if (client.isSocketOpen()) {
        client.attachDevice(deviceId);
      } else {
        ensureSocketWatch(currentInfo, deviceId);
      }
    },
    [ensureSocketWatch, handleRelayAction]
  );

  const detachDevice = useCallback(() => {
    clientRef.current?.detachDevice();
    setDevice(null);
    setAttachedDeviceId(null);
    setTelemetry(null);
    setCameraActive(false);
    setScreenActive(false);
    setAudioRecording(false);
    setAudioRecordingStartedAt(null);
    setAudioLiveActive(false);
    setLocationTracking(false);
  }, []);

  const disconnectRelay = useCallback(() => {
    manualDisconnectRef.current = true;
    clientRef.current?.disconnect();
    setDevice(null);
    setAttachedDeviceId(null);
    setTelemetry(null);
    setRoomInfo(null);
  }, []);

  const renameSavedDevice = useCallback(
    async (deviceId: string, alias: string): Promise<boolean> => {
      try {
        const res = await fetch(`/api/device-link/devices/${encodeURIComponent(deviceId)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ alias }),
        });
        if (!res.ok) return false;
        const data = (await res.json()) as { device?: SavedDeviceSummary };
        if (data.device) {
          setSavedDevices((prev) =>
            prev.map((d) => (d.deviceId === deviceId ? { ...d, alias: data.device!.alias } : d))
          );
        }
        return true;
      } catch {
        return false;
      }
    },
    []
  );

  const deleteSavedDevice = useCallback(
    async (deviceId: string): Promise<boolean> => {
      try {
        const res = await fetch(`/api/device-link/devices/${encodeURIComponent(deviceId)}`, {
          method: 'DELETE',
        });
        if (!res.ok) return false;
        setSavedDevices((prev) => prev.filter((d) => d.deviceId !== deviceId));
        if (attachedDeviceIdRef.current === deviceId) {
          setDevice(null);
          setAttachedDeviceId(null);
          setTelemetry(null);
        }
        setSelectedDeviceId((prev) => (prev === deviceId ? null : prev));
        if (
          typeof window !== 'undefined' &&
          window.localStorage.getItem(ACTIVE_DEVICE_STORAGE_KEY) === deviceId
        ) {
          window.localStorage.removeItem(ACTIVE_DEVICE_STORAGE_KEY);
        }
        return true;
      } catch {
        return false;
      }
    },
    []
  );

  const pingDevice = useCallback(async () => {
    const client = clientRef.current;
    if (!client) return;
    const t0 = performance.now();
    try {
      await client.call('device.ping');
      setPingMs(Math.round(performance.now() - t0));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Ping failed');
    }
  }, []);

  const runShellCommand = useCallback(
    async (command: string, timeoutSec = 15): Promise<ShellExecResult> => {
      const client = clientRef.current;
      if (!client || client.getState() !== 'paired') {
        throw new Error('Attach an online Android device first');
      }
      const res = await client.call<ShellExecResult>(
        'shell.exec',
        { command, timeoutSec },
        (timeoutSec + 6) * 1000
      );
      const devId = attachedDeviceIdRef.current || 'unknown';
      setCommandLogs((prev) => [{ ...res, deviceId: devId, id: `${res.ts}-cmd` }, ...prev].slice(0, 80));
      return res;
    },
    []
  );

  const captureScreenshot = useCallback(
    async (quality = 82, maxWidth = 1080): Promise<MediaFramePayload> => {
      const client = clientRef.current;
      if (!client || client.getState() !== 'paired') {
        throw new Error('Attach an online Android device first');
      }
      const frame = await client.call<MediaFramePayload>(
        'screen.screenshot',
        { quality, maxWidth },
        35_000
      );
      setScreenFrame(frame);
      const devId = attachedDeviceIdRef.current || 'unknown';
      const shotId = `${frame.ts}-scr`;
      setScreenshots((prev) =>
        [
          {
            id: shotId,
            deviceId: devId,
            dataBase64: frame.dataBase64,
            width: frame.width,
            height: frame.height,
            kind: 'screenshot' as const,
            ts: frame.ts,
          },
          ...prev.filter((s) => s.id !== shotId),
        ].slice(0, 12)
      );
      pushToast('Screenshot captured', 'success');
      return frame;
    },
    [pushToast]
  );

  const captureCameraSnapshot = useCallback(
    async (facing: 'back' | 'front' = 'back', quality = 80): Promise<MediaFramePayload> => {
      const client = clientRef.current;
      if (!client || client.getState() !== 'paired') {
        throw new Error('Attach an online Android device first');
      }
      const frame = await client.call<MediaFramePayload>('camera.snapshot', { facing, quality });
      setCameraFrame(frame);
      const devId = attachedDeviceIdRef.current || 'unknown';
      setScreenshots((prev) =>
        [
          {
            id: `${frame.ts}-cam`,
            deviceId: devId,
            dataBase64: frame.dataBase64,
            width: frame.width,
            height: frame.height,
            kind: 'camera' as const,
            ts: frame.ts,
          },
          ...prev,
        ].slice(0, 12)
      );
      pushToast(
        facing === 'front' ? 'Front camera photo captured' : 'Camera snapshot captured',
        'success'
      );
      return frame;
    },
    [pushToast]
  );

  const startVoiceRecording = useCallback(
    async (maxDurationSec = 180) => {
      const client = clientRef.current;
      if (!client || client.getState() !== 'paired') {
        throw new Error('Attach an online Android device first');
      }
      const res = await client.call<{ recording: boolean; startedAt: number }>(
        'audio.start',
        { maxDurationSec }
      );
      setAudioRecording(Boolean(res.recording));
      setAudioRecordingStartedAt(res.startedAt || Date.now());
      pushToast('Microphone recording started on phone', 'info');
    },
    [pushToast]
  );

  const stopVoiceRecording = useCallback(async (): Promise<VoiceRecordingItem | null> => {
    const client = clientRef.current;
    if (!client || client.getState() !== 'paired') {
      throw new Error('Attach an online Android device first');
    }
    const rec = await client.call<VoiceRecordingItem>('audio.stop', {}, 25_000);
    setAudioRecording(false);
    setAudioRecordingStartedAt(null);
    const devId = attachedDeviceIdRef.current || 'unknown';
    if (rec?.dataBase64) {
      const saved: VoiceRecordingItem = { ...rec, deviceId: devId };
      setVoiceRecordings((prev) => [saved, ...prev.filter((r) => r.id !== saved.id)].slice(0, 25));
      pushToast('Voice recording saved', 'success');
      return saved;
    }
    return null;
  }, [pushToast]);

  const recordVoiceClip = useCallback(
    async (durationSec = 10): Promise<VoiceRecordingItem | null> => {
      const client = clientRef.current;
      if (!client || client.getState() !== 'paired') {
        throw new Error('Attach an online Android device first');
      }
      setAudioRecording(true);
      setAudioRecordingStartedAt(Date.now());
      try {
        const rec = await client.call<VoiceRecordingItem>(
          'audio.record',
          { durationSec },
          (durationSec + 15) * 1000
        );
        const devId = attachedDeviceIdRef.current || 'unknown';
        if (rec?.dataBase64) {
          const saved: VoiceRecordingItem = { ...rec, deviceId: devId };
          setVoiceRecordings((prev) => [saved, ...prev.filter((r) => r.id !== saved.id)].slice(0, 25));
          pushToast(`Recorded ${durationSec}s voice clip`, 'success');
          return saved;
        }
        return null;
      } finally {
        setAudioRecording(false);
        setAudioRecordingStartedAt(null);
      }
    },
    [pushToast]
  );

  const captureLocation = useCallback(
    async (highAccuracy = true): Promise<DeviceLocationPoint | null> => {
      const client = clientRef.current;
      if (!client || client.getState() !== 'paired') {
        throw new Error('Attach an online Android device first');
      }
      setLocationBusy(true);
      setErrorBanner(null);
      try {
        const loc = await client.call<DeviceLocationPoint>(
          'location.get',
          { highAccuracy, timeoutSec: 12, source: 'manual' },
          24_000
        );
        const devId = attachedDeviceIdRef.current || 'unknown';
        const normalized: DeviceLocationPoint = {
          ...loc,
          deviceId: devId,
          id: loc.id || `${loc.ts || Date.now()}-loc`,
        };
        setCurrentLocation(normalized);
        setLocationHistory((prev) =>
          [normalized, ...prev.filter((p) => p.id !== normalized.id && p.ts !== normalized.ts)].slice(0, 300)
        );
        setSavedDevices((prev) =>
          prev.map((d) =>
            d.deviceId === devId ? { ...d, lastLocation: normalized, lastSeenAt: normalized.ts } : d
          )
        );
        pushToast(
          'Device location captured',
          'success',
          `${normalized.latitude.toFixed(5)}, ${normalized.longitude.toFixed(5)} (±${Math.round(normalized.accuracy)}m)`
        );
        return normalized;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to capture device location';
        setErrorBanner(msg);
        throw err;
      } finally {
        setLocationBusy(false);
      }
    },
    [pushToast, setErrorBanner]
  );

  const startLocationTracking = useCallback(
    async (intervalSec = 10, enableLostMode?: boolean) => {
      const client = clientRef.current;
      if (!client || client.getState() !== 'paired') {
        throw new Error('Attach an online Android device first');
      }
      setLocationBusy(true);
      setErrorBanner(null);
      try {
        const cfg = await client.call<LocationTrackingConfig>('location.start', {
          intervalSec,
          ...(enableLostMode !== undefined ? { lostMode: enableLostMode } : {}),
        });
        setLocationConfig(cfg);
        setLocationTracking(Boolean(cfg.liveTracking));
        setLostMode(Boolean(cfg.lostMode));
        pushToast(
          cfg.lostMode ? 'Anti-Theft Lost Mode active' : 'Live location tracking started',
          cfg.lostMode ? 'info' : 'success',
          `Updating every ${intervalSec}s`
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to start live location tracking';
        setErrorBanner(msg);
        throw err;
      } finally {
        setLocationBusy(false);
      }
    },
    [pushToast, setErrorBanner]
  );

  const stopLocationTracking = useCallback(
    async (disableLostMode = false) => {
      const client = clientRef.current;
      if (!client || client.getState() !== 'paired') {
        throw new Error('Attach an online Android device first');
      }
      setLocationBusy(true);
      try {
        const cfg = await client.call<LocationTrackingConfig>('location.stop', {
          disableLostMode,
        });
        setLocationConfig(cfg);
        setLocationTracking(Boolean(cfg.liveTracking));
        setLostMode(Boolean(cfg.lostMode));
        pushToast('Live location tracking stopped', 'info');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to stop live location tracking';
        setErrorBanner(msg);
      } finally {
        setLocationBusy(false);
      }
    },
    [pushToast, setErrorBanner]
  );

  const updateLocationConfig = useCallback(
    async (patch: {
      autoBeaconEnabled?: boolean;
      lostMode?: boolean;
      intervalSec?: number;
    }): Promise<LocationTrackingConfig | null> => {
      const client = clientRef.current;
      if (!client || client.getState() !== 'paired') {
        throw new Error('Attach an online Android device first');
      }
      setLocationBusy(true);
      setErrorBanner(null);
      try {
        const cfg = await client.call<LocationTrackingConfig>('location.config', patch);
        setLocationConfig(cfg);
        setLocationTracking(Boolean(cfg.liveTracking));
        setLostMode(Boolean(cfg.lostMode));
        const devId = attachedDeviceIdRef.current;
        if (devId) {
          setSavedDevices((prev) =>
            prev.map((d) => (d.deviceId === devId ? { ...d, lostMode: cfg.lostMode } : d))
          );
        }
        if (patch.lostMode !== undefined) {
          pushToast(
            cfg.lostMode ? 'ANTI-THEFT LOST MODE ENABLED' : 'Lost Mode disabled',
            cfg.lostMode ? 'info' : 'success',
            cfg.lostMode
              ? 'Phone will continuously stream GPS fixes & auto-beacon on reconnect'
              : undefined
          );
        } else {
          pushToast('Location beacon settings updated', 'success');
        }
        return cfg;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to update location config';
        setErrorBanner(msg);
        return null;
      } finally {
        setLocationBusy(false);
      }
    },
    [pushToast, setErrorBanner]
  );

  const qrPayloadString = useMemo(() => {
    if (!roomInfo) return '';
    const payload: QrPairingPayload = {
      v: 1,
      ws: normalizeRelayWsUrl(wsUrl),
      pin: roomInfo.pin,
      token: roomInfo.token,
    };
    return JSON.stringify(payload);
  }, [roomInfo, wsUrl]);

  const value: AirLinkContextValue = {
    client: clientInstance,
    relayInfo,
    wsUrl,
    setWsUrl,
    connState,
    statusNote,
    errorBanner,
    setErrorBanner,
    relayActionBusy,
    roomInfo,
    qrPayloadString,
    device,
    attachedDeviceId,
    selectedDeviceId,
    setSelectedDeviceId,
    savedDevices,
    savedDevicesLoading,
    historyLoading,
    pingMs,
    telemetry,
    telemetryBusy,
    notifications,
    messagesHistory,
    clipboardDraft,
    setClipboardDraft,
    clipboardLogs,
    clipboardBlockedReason,
    appendClipboardLog,
    pullClipboard,
    commandLogs,
    activityLogs,
    screenshots,
    callLogs,
    callLogsBusy,
    contacts,
    contactsBusy,
    voiceRecordings,
    audioRecording,
    audioRecordingStartedAt,
    audioLiveActive,
    setAudioLiveActive,
    cameraActive,
    setCameraActive,
    screenActive,
    setScreenActive,
    cameraFrame,
    setCameraFrame,
    screenFrame,
    setScreenFrame,
    cameraRecordings,
    addCameraRecording,
    subscribeAudioChunks,
    subscribeShellOutput,
    loadRelayInfo,
    loadSavedDevices,
    loadDeviceHistory,
    clearDeviceHistory,
    deleteDeviceMessage,
    dismissAllMobileNotifications,
    handleRelayAction,
    createPairingRoom,
    attachSavedDevice,
    detachDevice,
    disconnectRelay,
    renameSavedDevice,
    deleteSavedDevice,
    pingDevice,
    refreshTelemetry,
    loadNotifications,
    loadCallLogs,
    loadContacts,
    startVoiceRecording,
    stopVoiceRecording,
    recordVoiceClip,
    runShellCommand,
    captureScreenshot,
    captureCameraSnapshot,
    locationHistory,
    currentLocation,
    locationBusy,
    locationTracking,
    lostMode,
    locationConfig,
    captureLocation,
    startLocationTracking,
    stopLocationTracking,
    updateLocationConfig,
    refreshLocationStatus,
    apkStatus,
    apkBuilding,
    loadApkStatus,
    buildCompanionApk,
    auditLogs,
    clearAuditLogs,
    automationRules,
    addAutomationRule,
    toggleAutomationRule,
    deleteAutomationRule,
    scheduledTasks,
    updateScheduledTask,
    webNotifyEnabled,
    setWebNotifyEnabled,
    soundChimeEnabled,
    setSoundChimeEnabled,
    requestWebNotifyPermission,
    testRuleAlert,
    relayHealth,
    relayHealthBusy,
    keepAliveEnabled,
    setKeepAliveEnabled,
    checkRelayHealth,
    wakeAndReconnectRelay,
    hasSessionPin: Boolean(sessionPin),
    isSessionLocked,
    idleLockMinutes,
    setSessionPinConfig,
    lockSessionNow,
    unlockSession,
    touchSessionActivity,
    sentWhatsAppReplies,
    recordWhatsAppSentReply,
    clearWhatsAppSentReplies,
    activeWhatsAppCall,
  };

  // Scheduled periodic task runner when device is attached
  useEffect(() => {
    if (connState !== 'paired') return;
    const id = window.setInterval(() => {
      const now = Date.now();
      setScheduledTasks((prev) => {
        let changed = false;
        const next = prev.map((task) => {
          if (!task.enabled) return task;
          if (now - (task.lastRunAt ?? 0) < task.intervalSec * 1000) return task;
          changed = true;
          if (task.kind === 'refresh_telemetry') void refreshTelemetry();
          if (task.kind === 'gps_ping') void captureLocation(false);
          if (task.kind === 'sync_messages') void loadNotifications();
          if (task.kind === 'sync_calls') void loadCallLogs(200, true);
          return { ...task, lastRunAt: now };
        });
        return changed ? next : prev;
      });
    }, 10_000);
    return () => window.clearInterval(id);
  }, [connState, captureLocation, loadCallLogs, loadNotifications, refreshTelemetry]);

  return <AirLinkContext.Provider value={value}>{children}</AirLinkContext.Provider>;
};

export function useAirLink(): AirLinkContextValue {
  const ctx = useContext(AirLinkContext);
  if (!ctx) {
    throw new Error('useAirLink must be used inside AirLinkProvider');
  }
  return ctx;
}
