'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppWindow,
  BarChart3,
  Battery,
  BatteryCharging,
  Bell,
  BellOff,
  Camera,
  ChevronUp,
  Clipboard,
  Clock,
  Download,
  ExternalLink,
  Flashlight,
  HardDrive,
  Image as ImageIcon,
  Loader2,
  MapPin,
  MessageSquare,
  Mic,
  Monitor,
  Music,
  Pause,
  Phone,
  Play,
  QrCode,
  Radio,
  RefreshCw,
  Reply,
  Send,
  ShieldAlert,
  ShieldCheck,
  Signal,
  SkipBack,
  SkipForward,
  Sliders,
  Sun,
  Terminal,
  Trash2,
  Users,
  Vibrate,
  Volume2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { CopyButton } from '@/components/ui/CopyButton';
import { useAirLink } from '@/context/AirLinkContext';
import type {
  DeviceLocationPoint,
  DeviceNotification,
  DeviceTelemetry,
  MediaSessionState,
  PhoneSettingsState,
  SavedDeviceSummary,
} from '@/lib/deviceLink/protocol';
import { formatBytes, formatDateTime, formatDuration, formatLastSeen, formatTime } from './airlinkHelpers';

export type OverviewSectionTarget =
  | 'dashboard'
  | 'location'
  | 'wellbeing'
  | 'media'
  | 'terminal'
  | 'messages'
  | 'whatsapp'
  | 'calllogs'
  | 'contacts'
  | 'clipboard'
  | 'files'
  | 'gallery'
  | 'apps'
  | 'sensors'
  | 'phone-settings'
  | 'activity';

interface AirLinkOverviewPanelProps {
  activeDisplayName: string;
  activeSavedRecord: SavedDeviceSummary | null;
  effectiveTelemetry: DeviceTelemetry | null;
  effectiveLocation: DeviceLocationPoint | null;
  effectiveLostMode: boolean;
  isOnline: boolean;
  isScreenActive: boolean;
  storageUsedPct: number;
  ramUsedPct: number;
  quickBusy: boolean;
  clipboardBusy: boolean;
  onNavigate: (section: OverviewSectionTarget) => void;
  onOpenMedia: (mode: 'screen' | 'camera' | 'audio') => void;
  onQuickLocate: () => void;
  onQuickScreenshot: () => void;
  onCreatePairRoom: () => void;
  onPullClipboard: (forceFocus?: boolean) => void;
  onPushClipboard: (openUrl?: boolean) => void;
}

type ShadeNotification = DeviceNotification & { isLive?: boolean };

interface TelemetrySample {
  ts: number;
  battery: number;
  ramPct: number;
  storagePct: number;
  pingMs: number | null;
}

function BatteryArcGauge({
  level,
  charging,
}: {
  level: number | null;
  charging: boolean;
}) {
  const safe = level === null ? 0 : Math.max(0, Math.min(100, level));
  const r = 20;
  const c = 2 * Math.PI * r;
  const dash = (safe / 100) * c;
  const strokeColor =
    level === null
      ? '#2C3645'
      : safe <= 20
        ? '#FF5555'
        : charging
          ? '#4ADE80'
          : '#34D399';

  return (
    <div className="relative w-12 h-12 shrink-0 flex items-center justify-center">
      <svg className="w-12 h-12 -rotate-90" viewBox="0 0 48 48" aria-hidden="true">
        <circle cx="24" cy="24" r={r} fill="none" stroke="#1C2430" strokeWidth="4" />
        <circle
          cx="24"
          cy="24"
          r={r}
          fill="none"
          stroke={strokeColor}
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray={`${dash} ${c}`}
        />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">
        {charging ? (
          <BatteryCharging className="w-4 h-4 text-[#4ADE80]" />
        ) : (
          <span className="text-[10px] font-mono font-semibold text-[#E8EDF4] tabular-nums">
            {level !== null ? `${safe}%` : '--'}
          </span>
        )}
      </div>
    </div>
  );
}

export const AirLinkOverviewPanel: React.FC<AirLinkOverviewPanelProps> = ({
  activeDisplayName,
  activeSavedRecord,
  effectiveTelemetry,
  effectiveLocation,
  effectiveLostMode,
  isOnline,
  isScreenActive,
  storageUsedPct,
  ramUsedPct,
  quickBusy,
  clipboardBusy,
  onNavigate,
  onOpenMedia,
  onQuickLocate,
  onQuickScreenshot,
  onCreatePairRoom,
  onPullClipboard,
  onPushClipboard,
}) => {
  const {
    client,
    connState,
    device,
    attachedDeviceId,
    selectedDeviceId,
    savedDevices,
    attachSavedDevice,
    detachDevice,
    pingMs,
    telemetryBusy,
    notifications,
    messagesHistory,
    clipboardDraft,
    setClipboardDraft,
    clipboardLogs,
    activityLogs,
    screenshots,
    callLogs,
    contacts,
    voiceRecordings,
    locationBusy,
    apkStatus,
    refreshTelemetry,
    loadNotifications,
    dismissAllMobileNotifications,
    setErrorBanner,
  } = useAirLink();

  const isAttached = connState === 'paired';
  const [feedTab, setFeedTab] = useState<'messages' | 'activity' | 'clipboard'>('messages');
  const [studioView, setStudioView] = useState<'single' | 'multi'>('single');
  const [now, setNow] = useState<Date | null>(null);

  // Rolling live telemetry samples for Overview charts
  const [telemetryHistory, setTelemetryHistory] = useState<TelemetrySample[]>([]);

  // Live Android hardware settings state for Sliders & Quick Toggles
  const [phoneSettings, setPhoneSettings] = useState<PhoneSettingsState | null>(null);
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [mediaSession, setMediaSession] = useState<MediaSessionState | null>(null);
  const [mediaBusy, setMediaBusy] = useState(false);
  const [displayPosMs, setDisplayPosMs] = useState(0);

  // Android Notification Shade state & pointer-drag tracking
  const [shadeOpen, setShadeOpen] = useState(false);
  const [dragPreviewDelta, setDragPreviewDelta] = useState<number | null>(null);
  const dragStartYRef = useRef<number | null>(null);
  const dragOriginOpenRef = useRef<boolean>(false);

  // Quick shade inline reply
  const [shadeBusyKey, setShadeBusyKey] = useState<string | null>(null);
  const [replyTargetKey, setReplyTargetKey] = useState<string | null>(null);
  const [shadeReplyDraft, setShadeReplyDraft] = useState('');
  const [shadeFeedback, setShadeFeedback] = useState<string | null>(null);

  useEffect(() => {
    setNow(new Date());
    const id = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  // Capture live telemetry samples as updates arrive
  useEffect(() => {
    if (!effectiveTelemetry) return;
    const sampleTs = effectiveTelemetry.ts || Date.now();
    setTelemetryHistory((prev) => {
      if (prev.length > 0 && prev[prev.length - 1].ts === sampleTs) return prev;
      const next: TelemetrySample = {
        ts: sampleTs,
        battery: effectiveTelemetry.batteryLevel,
        ramPct: ramUsedPct,
        storagePct: storageUsedPct,
        pingMs,
      };
      return [...prev.slice(-23), next];
    });
  }, [effectiveTelemetry, ramUsedPct, storageUsedPct, pingMs]);

  const loadHardwareSettings = useCallback(async () => {
    if (!client || client.getState() !== 'paired') return;
    setSettingsBusy(true);
    try {
      const res = await client.call<PhoneSettingsState>('settings.get', {}, 12_000);
      setPhoneSettings(res);
    } catch {
      // Silently ignore during background Overview hydrate; manual refresh reports error
    } finally {
      setSettingsBusy(false);
    }
  }, [client]);

  useEffect(() => {
    if (isAttached) {
      void loadHardwareSettings();
    } else {
      setPhoneSettings(null);
      setMediaSession(null);
    }
  }, [isAttached, loadHardwareSettings]);

  const loadNowPlaying = useCallback(async () => {
    if (!client || client.getState() !== 'paired') return;
    try {
      const res = await client.call<MediaSessionState>('media.now_playing', {}, 8_000);
      setMediaSession(res);
      setDisplayPosMs(res?.active?.positionMs ?? 0);
    } catch {
      // Silently ignore during background poll
    }
  }, [client]);

  useEffect(() => {
    if (!isAttached) return;
    void loadNowPlaying();
    const id = window.setInterval(() => {
      void loadNowPlaying();
    }, 5_000);
    return () => window.clearInterval(id);
  }, [isAttached, loadNowPlaying]);

  useEffect(() => {
    const active = mediaSession?.active;
    if (!active || active.state !== 'playing') return;
    const id = window.setInterval(() => {
      setDisplayPosMs((prev) =>
        active.durationMs > 0 ? Math.min(active.durationMs, prev + 1000) : prev + 1000
      );
    }, 1000);
    return () => window.clearInterval(id);
  }, [mediaSession?.active]);

  const sendMediaControl = async (
    action: 'play' | 'pause' | 'toggle' | 'next' | 'previous' | 'stop' | 'seek' | 'volume',
    extra?: { positionMs?: number; volume?: number }
  ) => {
    if (!client || !isAttached) return;
    setMediaBusy(true);
    try {
      const res = await client.call<MediaSessionState>(
        'media.control',
        {
          action,
          packageName: mediaSession?.active?.packageName,
          positionMs: extra?.positionMs,
          volume: extra?.volume,
        },
        10_000
      );
      setMediaSession(res);
      setDisplayPosMs(res?.active?.positionMs ?? 0);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Media control failed');
    } finally {
      setMediaBusy(false);
    }
  };

  const applySetting = async (key: string, payload: Record<string, unknown>) => {
    if (!client || !isAttached) return;
    setSavingKey(key);
    setErrorBanner(null);
    try {
      const res = await client.call<PhoneSettingsState>('settings.set', payload, 12_000);
      setPhoneSettings(res);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to update phone setting');
    } finally {
      setSavingKey(null);
    }
  };

  const mergedNotifications = useMemo<ShadeNotification[]>(() => {
    const map = new Map<string, ShadeNotification>();
    const toSig = (item: DeviceNotification) => {
      const pkg = (item.packageName || item.appName || '').toLowerCase().trim();
      const chat = (item.conversationTitle || item.title || '').trim();
      const last =
        item.messages && item.messages.length > 0
          ? item.messages[item.messages.length - 1]
          : null;
      const body = last
        ? `${last.sender}:${last.text}`
        : (item.bigText || item.text || '').trim();
      return `${pkg}::${chat}::${body}`;
    };
    for (const item of messagesHistory) {
      if (item.category === 'transport' || item.category === 'progress') continue;
      const sig = toSig(item);
      const prev = map.get(sig);
      if (!prev || item.postedAt >= prev.postedAt) {
        map.set(sig, { ...item, isLive: false });
      }
    }
    for (const item of notifications) {
      if (item.category === 'transport' || item.category === 'progress') continue;
      const sig = toSig(item);
      const prev = map.get(sig);
      if (!prev || item.postedAt >= prev.postedAt) {
        map.set(sig, { ...item, isLive: true });
      } else {
        map.set(sig, { ...prev, isLive: true });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.postedAt - a.postedAt);
  }, [messagesHistory, notifications]);

  const liveCount = useMemo(
    () => mergedNotifications.filter((n) => n.isLive).length,
    [mergedNotifications]
  );
  const messageCount = mergedNotifications.length;
  const latestNotification = mergedNotifications[0] ?? null;

  // App distribution breakdown for Overview horizontal bar chart
  const appBreakdown = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of mergedNotifications) {
      const label = (n.appName || n.packageName || 'Unknown').trim();
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);
  }, [mergedNotifications]);

  // Android permissions coverage breakdown
  const permissionList = useMemo(() => {
    const p = effectiveTelemetry?.permissions;
    if (!p) return [];
    return [
      { label: 'Storage', ok: Boolean(p.storage) },
      { label: 'Camera', ok: Boolean(p.camera) },
      { label: 'Mic', ok: Boolean(p.microphone) },
      { label: 'Location', ok: Boolean(p.location) },
      { label: 'Notifications', ok: Boolean(p.notifications) },
      { label: 'Usage Stats', ok: Boolean(p.usageStats) },
      { label: 'Screen', ok: Boolean(p.screenCapture) },
    ];
  }, [effectiveTelemetry?.permissions]);

  const grantedPermCount = permissionList.filter((x) => x.ok).length;
  const permPct = permissionList.length ? Math.round((grantedPermCount / permissionList.length) * 100) : 0;

  const clockStr = now
    ? now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
    : '--:--';
  const dateStr = now
    ? now.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
    : 'Android Device';

  const networkBadge = !isOnline
    ? 'OFF'
    : effectiveTelemetry?.networkType === 'WIFI'
      ? 'WIFI'
      : effectiveTelemetry?.networkType || 'NET';

  // Pointer drag handlers for sliding status bar down / shade up
  const handleStatusPointerDown = (e: React.PointerEvent<HTMLDivElement>, originOpen: boolean) => {
    if ((e.target as HTMLElement).closest('button[data-no-drag="true"]')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartYRef.current = e.clientY;
    dragOriginOpenRef.current = originOpen;
    setDragPreviewDelta(0);
  };

  const handleStatusPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartYRef.current === null) return;
    const delta = e.clientY - dragStartYRef.current;
    setDragPreviewDelta(delta);
  };

  const handleStatusPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartYRef.current === null) return;
    const delta = e.clientY - dragStartYRef.current;
    dragStartYRef.current = null;
    setDragPreviewDelta(null);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    if (Math.abs(delta) < 6) {
      setShadeOpen((prev) => !prev);
      return;
    }
    if (!dragOriginOpenRef.current && delta > 24) {
      setShadeOpen(true);
    } else if (dragOriginOpenRef.current && delta < -24) {
      setShadeOpen(false);
    }
  };

  const handleToggleTorch = async () => {
    if (!client || !isAttached || savingKey) return;
    setSavingKey('torch');
    try {
      const next = !(phoneSettings?.torchOn ?? false);
      const res = await client.call<{ torchOn: boolean }>('settings.torch', { enabled: next });
      setPhoneSettings((prev) => (prev ? { ...prev, torchOn: Boolean(res.torchOn) } : prev));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to toggle flashlight');
    } finally {
      setSavingKey(null);
    }
  };

  const handleBuzzPhone = async () => {
    if (!client || !isAttached || savingKey) return;
    setSavingKey('buzz');
    try {
      await client.call('settings.buzz', { durationMs: 250 });
      setShadeFeedback('Sent vibration pulse');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to vibrate phone');
    } finally {
      setSavingKey(null);
    }
  };

  const handleOpenWifiPanel = async () => {
    if (!client || !isAttached || shadeBusyKey) return;
    setShadeBusyKey('wifi');
    try {
      await client.call('wifi.open_panel', {});
      setShadeFeedback('Opened Wi-Fi panel on phone');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to open Wi-Fi panel');
    } finally {
      setShadeBusyKey(null);
    }
  };

  const handleShadeOpenNotification = async (item: ShadeNotification) => {
    if (!client || !isAttached) return;
    try {
      const res = await client.call<{ opened?: boolean }>('notifications.open', { key: item.key });
      setShadeFeedback(res?.opened === false ? 'Notification no longer in phone shade' : 'Opened app on phone');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to open notification');
    }
  };

  const handleShadeDismiss = async (key: string) => {
    if (!client || !isAttached) return;
    try {
      await client.call('notifications.dismiss', { key });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to dismiss notification');
    }
  };

  const handleShadeAction = async (item: ShadeNotification, index: number, title: string) => {
    if (!client || !isAttached || shadeBusyKey) return;
    setShadeBusyKey(`act-${item.key}-${index}`);
    try {
      const res = await client.call<{ triggered?: boolean }>('notifications.action', {
        key: item.key,
        actionIndex: index,
      });
      setShadeFeedback(res?.triggered === false ? 'Notification expired on phone' : `Triggered "${title}"`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to trigger action');
    } finally {
      setShadeBusyKey(null);
    }
  };

  const handleShadeSendReply = async (item: ShadeNotification) => {
    const clean = shadeReplyDraft.trim();
    if (!client || !isAttached || !clean || shadeBusyKey) return;
    setShadeBusyKey(`reply-${item.key}`);
    try {
      const replyItem = item.actionItems?.find((a) => a.hasRemoteInput);
      const res = await client.call<{ sent?: boolean }>('notifications.reply', {
        key: item.key,
        text: clean,
        actionIndex: replyItem ? replyItem.index : -1,
      });
      if (res?.sent === false) {
        setErrorBanner('Notification no longer accepts quick replies on the phone.');
      } else {
        setShadeReplyDraft('');
        setReplyTargetKey(null);
        setShadeFeedback(`Replied to ${item.conversationTitle || item.title || item.appName}`);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to send reply');
    } finally {
      setShadeBusyKey(null);
    }
  };

  const shadeTransformStyle = useMemo(() => {
    if (dragPreviewDelta !== null) {
      if (!dragOriginOpenRef.current) {
        const pulled = Math.max(0, Math.min(540, dragPreviewDelta));
        return {
          transform: `translateY(calc(-100% + ${pulled}px))`,
          transition: 'none',
          pointerEvents: 'auto' as const,
        };
      }
      const pushedUp = Math.min(0, Math.max(-540, dragPreviewDelta));
      return {
        transform: `translateY(${pushedUp}px)`,
        transition: 'none',
        pointerEvents: 'auto' as const,
      };
    }
    return {
      transform: shadeOpen ? 'translateY(0%)' : 'translateY(-102%)',
      transition: 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1)',
      pointerEvents: shadeOpen ? ('auto' as const) : ('none' as const),
    };
  }, [dragPreviewDelta, shadeOpen]);

  // SVG chart polyline & area points computed cleanly from telemetryHistory
  const chartData = useMemo(() => {
    const samples = telemetryHistory;
    const width = 460;
    const height = 112;
    const padX = 8;
    const padY = 10;
    const plotW = width - padX * 2;
    const plotH = height - padY * 2;

    if (samples.length === 0) {
      return { width, height, ramLine: '', ramArea: '', batLine: '', points: [] as TelemetrySample[] };
    }

    const toX = (idx: number, total: number) =>
      total <= 1 ? padX + plotW : padX + (idx / (total - 1)) * plotW;
    const toY = (pct: number) =>
      padY + ((100 - Math.max(0, Math.min(100, pct))) / 100) * plotH;

    const ramPts =
      samples.length === 1
        ? [
            `${padX},${toY(samples[0].ramPct).toFixed(1)}`,
            `${padX + plotW},${toY(samples[0].ramPct).toFixed(1)}`,
          ]
        : samples.map((s, i) => `${toX(i, samples.length).toFixed(1)},${toY(s.ramPct).toFixed(1)}`);

    const batPts =
      samples.length === 1
        ? [
            `${padX},${toY(samples[0].battery).toFixed(1)}`,
            `${padX + plotW},${toY(samples[0].battery).toFixed(1)}`,
          ]
        : samples.map((s, i) => `${toX(i, samples.length).toFixed(1)},${toY(s.battery).toFixed(1)}`);

    const ramLine = ramPts.join(' ');
    const ramArea = `${padX},${padY + plotH} ${ramLine} ${padX + plotW},${padY + plotH}`;
    const batLine = batPts.join(' ');

    return { width, height, ramLine, ramArea, batLine, points: samples };
  }, [telemetryHistory]);

  const homeApps: {
    id: string;
    label: string;
    Icon: React.FC<{ className?: string }>;
    accent: string;
    bg: string;
    badge?: number;
    onClick: () => void;
  }[] = [
    {
      id: 'messages',
      label: 'Messages',
      Icon: MessageSquare,
      accent: 'text-[#34D399]',
      bg: 'bg-[#34D399]/12 border-[#34D399]/30',
      badge: messageCount || undefined,
      onClick: () => onNavigate('messages'),
    },
    {
      id: 'calls',
      label: 'Calls',
      Icon: Phone,
      accent: 'text-[#45D6FF]',
      bg: 'bg-[#45D6FF]/12 border-[#45D6FF]/30',
      badge: callLogs.length || undefined,
      onClick: () => onNavigate('calllogs'),
    },
    {
      id: 'contacts',
      label: 'Contacts',
      Icon: Users,
      accent: 'text-[#A5B4FC]',
      bg: 'bg-[#6366F1]/12 border-[#6366F1]/30',
      badge: contacts.length || undefined,
      onClick: () => onNavigate('contacts'),
    },
    {
      id: 'camera',
      label: 'Camera',
      Icon: Camera,
      accent: 'text-[#F5C451]',
      bg: 'bg-[#F5C451]/12 border-[#F5C451]/30',
      onClick: () => onOpenMedia('camera'),
    },
    {
      id: 'files',
      label: 'Files',
      Icon: HardDrive,
      accent: 'text-[#F5C451]',
      bg: 'bg-[#F5C451]/12 border-[#F5C451]/25',
      onClick: () => onNavigate('files'),
    },
    {
      id: 'terminal',
      label: 'Terminal',
      Icon: Terminal,
      accent: 'text-[#34D399]',
      bg: 'bg-[#171D26] border-[#2C3645]',
      onClick: () => onNavigate('terminal'),
    },
    {
      id: 'location',
      label: 'GPS Map',
      Icon: MapPin,
      accent: effectiveLostMode ? 'text-[#FF8A8A]' : 'text-[#45D6FF]',
      bg: effectiveLostMode
        ? 'bg-[#FF5555]/15 border-[#FF5555]/40'
        : 'bg-[#45D6FF]/12 border-[#45D6FF]/30',
      onClick: () => onNavigate('location'),
    },
    {
      id: 'sensors',
      label: 'Radio & BT',
      Icon: Radio,
      accent: 'text-[#34D399]',
      bg: 'bg-[#34D399]/10 border-[#222B38]',
      onClick: () => onNavigate('sensors'),
    },
    {
      id: 'apps',
      label: 'Apps',
      Icon: AppWindow,
      accent: 'text-[#C084FC]',
      bg: 'bg-[#C084FC]/12 border-[#C084FC]/30',
      onClick: () => onNavigate('apps'),
    },
    {
      id: 'wellbeing',
      label: 'Wellbeing',
      Icon: Clock,
      accent: 'text-[#F5C451]',
      bg: 'bg-[#171D26] border-[#222B38]',
      onClick: () => onNavigate('wellbeing'),
    },
    {
      id: 'clipboard',
      label: 'Clipboard',
      Icon: Clipboard,
      accent: 'text-[#A5B4FC]',
      bg: 'bg-[#6366F1]/10 border-[#222B38]',
      badge: clipboardLogs.length || undefined,
      onClick: () => onNavigate('clipboard'),
    },
    {
      id: 'settings',
      label: 'Settings',
      Icon: Sliders,
      accent: 'text-[#E8EDF4]',
      bg: 'bg-[#171D26] border-[#2C3645]',
      onClick: () => onNavigate('phone-settings'),
    },
  ];

  return (
    <div className="space-y-5 w-full">
      {/* Offline Connection Onboarding Banner (desktop/tablet only) */}
      {!isOnline && (
        <div className="hidden md:flex rounded-xl border border-[#2C3645] bg-[#11151C] p-4 flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="text-xs font-mono uppercase tracking-wider text-[#34D399] font-semibold">
                No Active Device
              </span>
              <span className="px-2 py-0.5 text-[9px] font-mono rounded-full border border-[#45D6FF]/35 bg-[#45D6FF]/10 text-[#45D6FF]">
                {apkStatus?.exists ? 'APK READY' : 'OFFLINE'}
              </span>
            </div>
            <p className="text-xs text-[#8C96A6] max-w-2xl">
              Pair via QR code or install the companion APK.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onCreatePairRoom}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-mono font-semibold rounded-md bg-[#34D399] text-[#07080B] hover:bg-[#6EE7B7] cursor-pointer"
            >
              <QrCode className="w-3.5 h-3.5" />
              <span>Pair via QR</span>
            </button>
            {apkStatus?.exists && (
              <a
                href="/api/device-link/apk?download=1"
                download="android-companian.apk"
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-mono rounded-md border border-[#2C3645] bg-[#171D26] text-[#E8EDF4] hover:border-[#34D399]/50"
              >
                <Download className="w-3.5 h-3.5 text-[#34D399]" />
                <span>Download APK</span>
              </a>
            )}
            <button
              type="button"
              onClick={() => onNavigate('activity')}
              className="px-3 py-2 text-xs font-mono rounded-md border border-[#222B38] bg-[#0D1015] text-[#8C96A6] hover:text-[#E8EDF4] cursor-pointer"
            >
              Relay &amp; APK Settings
            </button>
          </div>
        </div>
      )}

      {/* Main Split: Full-Screen Android UI on Mobile + Side-by-Side Studio on Desktop */}
      <div className="grid grid-cols-1 lg:grid-cols-[345px_minmax(0,1fr)] xl:grid-cols-[380px_minmax(0,1fr)] 2xl:grid-cols-[410px_minmax(0,1fr)] gap-4 xl:gap-5 items-start w-full">
        {/* LEFT COLUMN: ANDROID HOME SCREEN PHONE (100vw x 100dvh full-screen on mobile) */}
        <div className="fixed inset-0 z-40 w-screen h-[100dvh] overflow-hidden flex flex-col md:static md:inset-auto md:z-auto md:w-full md:h-auto md:items-center">
          <div className="relative w-full h-full md:h-auto md:max-w-[380px] xl:max-w-[405px]">
            {/* Side Hardware Volume + Power Buttons */}
            <div
              aria-hidden="true"
              className="hidden md:block absolute -right-[3px] top-36 w-[3px] h-14 rounded-r bg-[#2C3645]"
            />
            <div
              aria-hidden="true"
              className="hidden md:block absolute -right-[3px] top-56 w-[3px] h-10 rounded-r bg-[#34D399]/40"
            />

            {/* Titanium Bezel Frame (desktop/tablet only; full-bleed on mobile) */}
            <div className="w-full h-full md:h-auto rounded-none p-0 bg-transparent border-0 shadow-none md:rounded-[36px] md:p-2.5 md:bg-gradient-to-b md:from-[#1E2532] md:via-[#10141C] md:to-[#090B10] md:border md:border-[#2C3645] md:shadow-[0_24px_64px_rgba(0,0,0,0.72)]">
              {/* Inner AMOLED Display */}
              <div className="relative w-full h-full md:h-[710px] xl:h-[760px] 2xl:h-[790px] rounded-none md:rounded-[28px] overflow-hidden bg-gradient-to-b from-[#0C101B] via-[#07090F] to-[#040508] border-0 md:border md:border-[#1E2634] flex flex-col select-none">
                {/* Ambient Wallpaper Glow (Neutral Slate-Sky & Indigo, Not Green) */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-24 -right-20 w-64 h-64 rounded-full bg-[#34D399]/12 blur-3xl"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-16 -left-20 w-56 h-56 rounded-full bg-[#6366F1]/10 blur-3xl"
                />

                {/* ANDROID STATUS BAR */}
                <div
                  onPointerDown={(e) => handleStatusPointerDown(e, false)}
                  onPointerMove={handleStatusPointerMove}
                  onPointerUp={handleStatusPointerUp}
                  onPointerCancel={handleStatusPointerUp}
                  title="Notification shade"
                  className="relative z-30 h-9 px-4 shrink-0 touch-none cursor-grab active:cursor-grabbing bg-[#07090E]/90 backdrop-blur-md border-b border-[#1E2634] flex items-center justify-between text-[11px] font-mono text-[#E8EDF4]"
                >
                  {/* Left: Clock + Unread Bell Pill */}
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-semibold tabular-nums">{clockStr}</span>
                    {messageCount > 0 && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-[#34D399]/15 border border-[#34D399]/35 text-[9px] text-[#34D399]">
                        <Bell className="w-2.5 h-2.5" />
                        <span>{liveCount > 0 ? liveCount : messageCount}</span>
                      </span>
                    )}
                    {effectiveLostMode && (
                      <ShieldAlert className="w-3 h-3 text-[#FF5555] animate-pulse" />
                    )}
                  </div>

                  {/* Center Camera Punch Hole (true horizontal/vertical center) */}
                  <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-3 h-3 rounded-full bg-[#020305] ring-1 ring-[#2C3645]" />

                  {/* Right Essential Icons: Network, Active Dot, Battery */}
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="inline-flex items-center gap-1 text-[10px] text-[#45D6FF]">
                      {!isOnline ? (
                        <WifiOff className="w-3 h-3 text-[#8C96A6]" />
                      ) : effectiveTelemetry?.networkType === 'WIFI' ? (
                        <Wifi className="w-3 h-3 text-[#34D399]" />
                      ) : (
                        <Signal className="w-3 h-3 text-[#34D399]" />
                      )}
                      <span className={!isOnline ? 'text-[#8C96A6]' : 'text-[#CBD5E1]'}>
                        {networkBadge}
                      </span>
                    </span>
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        !isOnline
                          ? 'bg-[#8C96A6]/40'
                          : isScreenActive
                            ? 'bg-[#4ADE80]'
                            : 'bg-[#34D399]'
                      }`}
                    />
                    <span className="inline-flex items-center gap-0.5 text-[10px] tabular-nums">
                      {effectiveTelemetry?.isCharging ? (
                        <BatteryCharging className="w-3.5 h-3.5 text-[#4ADE80]" />
                      ) : (
                        <Battery
                          className={`w-3.5 h-3.5 ${
                            (effectiveTelemetry?.batteryLevel ?? 100) <= 20
                              ? 'text-[#FF5555]'
                              : 'text-[#34D399]'
                          }`}
                        />
                      )}
                      <span>{effectiveTelemetry ? `${effectiveTelemetry.batteryLevel}%` : '--'}</span>
                    </span>
                  </div>
                </div>

                {/* SLIDE-DOWN NOTIFICATION SHADE (Starts cleanly at top-9 below status bar — zero overlap) */}
                <div
                  style={shadeTransformStyle}
                  className="absolute inset-x-0 top-9 bottom-0 z-20 bg-[#080B12]/96 backdrop-blur-xl flex flex-col border-t border-[#2C3645]"
                >
                  {/* Shade Header */}
                  <div className="px-4 pt-3 pb-2.5 border-b border-[#1E2634] flex items-center justify-between gap-2 shrink-0">
                    <div>
                      <div className="text-xs font-mono font-semibold text-[#E8EDF4]">
                        {clockStr} <span className="text-[#8C96A6] font-normal">· {dateStr}</span>
                      </div>
                      <div className="text-[10px] font-mono text-[#8C96A6]">
                        {liveCount > 0
                          ? `${liveCount} live · ${messageCount} captured messages`
                          : `${messageCount} captured messages`}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {isAttached && (
                        <>
                          <button
                            type="button"
                            onClick={() => void loadNotifications()}
                            title="Sync notifications from phone"
                            className="p-1.5 rounded-full border border-[#222B38] bg-[#11151C] text-[#34D399] hover:border-[#34D399]/50 cursor-pointer"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                          </button>
                          {messageCount > 0 && (
                            <button
                              type="button"
                              onClick={() => void dismissAllMobileNotifications()}
                              title="Clear all notifications on phone"
                              className="p-1.5 rounded-full border border-[#FF5555]/30 bg-[#FF5555]/10 text-[#FF8A8A] hover:bg-[#FF5555]/20 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => setShadeOpen(false)}
                        title="Close notification shade"
                        className="p-1.5 rounded-full border border-[#222B38] bg-[#11151C] text-[#8C96A6] hover:text-[#E8EDF4] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Android Quick Settings Tiles + Brightness/Media Sliders */}
                  <div className="px-3.5 py-2.5 space-y-2.5 border-b border-[#1E2634] bg-[#0B0E17] shrink-0">
                    <div className="grid grid-cols-4 gap-2">
                      <button
                        type="button"
                        disabled={!isAttached || savingKey !== null}
                        onClick={() => void handleToggleTorch()}
                        className={`flex flex-col items-center justify-center gap-1 py-2 rounded-xl border text-[10px] font-mono cursor-pointer transition-colors disabled:opacity-40 ${
                          phoneSettings?.torchOn
                            ? 'border-[#34D399]/60 bg-[#34D399]/20 text-[#34D399]'
                            : 'border-[#222B38] bg-[#11151C] text-[#E8EDF4] hover:border-[#2C3645]'
                        }`}
                      >
                        <Flashlight className="w-3.5 h-3.5" />
                        <span>Torch</span>
                      </button>
                      <button
                        type="button"
                        disabled={!isAttached || savingKey !== null}
                        onClick={() => void handleBuzzPhone()}
                        className="flex flex-col items-center justify-center gap-1 py-2 rounded-xl border border-[#222B38] bg-[#11151C] text-[#45D6FF] hover:border-[#45D6FF]/40 text-[10px] font-mono cursor-pointer disabled:opacity-40"
                      >
                        <Vibrate className="w-3.5 h-3.5" />
                        <span>Buzz</span>
                      </button>
                      <button
                        type="button"
                        disabled={!isAttached || shadeBusyKey !== null}
                        onClick={() => void handleOpenWifiPanel()}
                        className="flex flex-col items-center justify-center gap-1 py-2 rounded-xl border border-[#222B38] bg-[#11151C] text-[#34D399] hover:border-[#34D399]/40 text-[10px] font-mono cursor-pointer disabled:opacity-40"
                      >
                        <Wifi className="w-3.5 h-3.5" />
                        <span>Wi-Fi</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShadeOpen(false);
                          onNavigate('phone-settings');
                        }}
                        className="flex flex-col items-center justify-center gap-1 py-2 rounded-xl border border-[#222B38] bg-[#11151C] text-[#F5C451] hover:border-[#F5C451]/40 text-[10px] font-mono cursor-pointer"
                      >
                        <Sliders className="w-3.5 h-3.5" />
                        <span>Settings</span>
                      </button>
                    </div>

                    {isAttached && phoneSettings && (
                      <div className="space-y-1.5 pt-0.5">
                        <div className="flex items-center gap-2 text-[10px] font-mono">
                          <Sun className="w-3.5 h-3.5 text-[#F5C451] shrink-0" />
                          <input
                            type="range"
                            min={1}
                            max={100}
                            value={phoneSettings.brightnessPercent}
                            onChange={(e) => {
                              const pct = Number(e.target.value);
                              setPhoneSettings((prev) =>
                                prev ? { ...prev, brightnessPercent: pct, autoBrightness: false } : prev
                              );
                            }}
                            onMouseUp={(e) =>
                              void applySetting('shade-bright', {
                                brightnessPercent: Number((e.target as HTMLInputElement).value),
                              })
                            }
                            onTouchEnd={(e) =>
                              void applySetting('shade-bright', {
                                brightnessPercent: Number((e.target as HTMLInputElement).value),
                              })
                            }
                            className="flex-1 h-1.5 accent-[#34D399] cursor-pointer"
                            aria-label="Phone screen brightness"
                          />
                          <span className="w-8 text-right text-[#8C96A6] tabular-nums">
                            {phoneSettings.brightnessPercent}%
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-[10px] font-mono">
                          <Volume2 className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                          <input
                            type="range"
                            min={0}
                            max={100}
                            value={phoneSettings.volumes.media.percent}
                            onChange={(e) => {
                              const pct = Number(e.target.value);
                              setPhoneSettings((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      volumes: {
                                        ...prev.volumes,
                                        media: { ...prev.volumes.media, percent: pct },
                                      },
                                    }
                                  : prev
                              );
                            }}
                            onMouseUp={(e) =>
                              void applySetting('shade-media', {
                                volumes: { media: Number((e.target as HTMLInputElement).value) },
                              })
                            }
                            onTouchEnd={(e) =>
                              void applySetting('shade-media', {
                                volumes: { media: Number((e.target as HTMLInputElement).value) },
                              })
                            }
                            className="flex-1 h-1.5 accent-[#34D399] cursor-pointer"
                            aria-label="Phone media volume"
                          />
                          <span className="w-8 text-right text-[#8C96A6] tabular-nums">
                            {phoneSettings.volumes.media.percent}%
                          </span>
                        </div>
                      </div>
                    )}
                  </div>

                  {shadeFeedback && (
                    <div className="mx-3.5 mt-2 px-2.5 py-1.5 rounded-lg border border-[#34D399]/35 bg-[#34D399]/10 text-[10px] font-mono text-[#34D399] flex items-center justify-between gap-2 shrink-0">
                      <span className="truncate">{shadeFeedback}</span>
                      <button
                        type="button"
                        onClick={() => setShadeFeedback(null)}
                        className="text-[#8C96A6] hover:text-[#E8EDF4] cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  )}

                  {/* Messages & Notifications Feed Inside Shade */}
                  <div className="flex-1 overflow-y-auto px-3.5 py-2.5 space-y-2.5 min-h-0">
                    {mergedNotifications.length === 0 ? (
                      <div className="h-full min-h-[260px] flex flex-col items-center justify-center text-center gap-2 text-xs font-mono text-[#8C96A6] px-4">
                        <Bell className="w-7 h-7 text-[#8C96A6]/35" />
                        <div>No notifications or messages in shade yet.</div>
                      </div>
                    ) : (
                      mergedNotifications.slice(0, 18).map((item, idx) => {
                        const itemUid = `${item.key}::${item.postedAt}`;
                        const actionItems =
                          item.actionItems && item.actionItems.length > 0
                            ? item.actionItems
                            : (item.actions ?? []).map((title, index) => ({
                                index,
                                title,
                                hasRemoteInput: /reply/i.test(title),
                              }));
                        const nonReplyActions = actionItems.filter((a) => !a.hasRemoteInput).slice(0, 2);
                        const supportsReply =
                          item.canReply || actionItems.some((a) => a.hasRemoteInput);
                        const isReplyingHere = replyTargetKey === itemUid;

                        return (
                          <div
                            key={`${itemUid}-${idx}`}
                            className="rounded-2xl border border-[#222B38] bg-[#11151C] p-3 space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
                              <span className="inline-flex items-center gap-1.5 text-[#34D399] truncate">
                                {item.isLive && (
                                  <span className="w-1.5 h-1.5 rounded-full bg-[#4ADE80] shrink-0" />
                                )}
                                <span className="truncate font-semibold">
                                  {item.appName || item.packageName}
                                </span>
                              </span>
                              <span className="text-[#8C96A6] shrink-0">{formatTime(item.postedAt)}</span>
                            </div>

                            <button
                              type="button"
                              onClick={() => {
                                setShadeOpen(false);
                                onNavigate('messages');
                              }}
                              className="w-full text-left space-y-0.5 cursor-pointer"
                            >
                              <div className="text-xs font-semibold text-[#E8EDF4] truncate">
                                {item.conversationTitle || item.title || '(No title)'}
                              </div>
                              <div className="text-[11px] text-[#98A4B3] line-clamp-2 break-words">
                                {item.bigText || item.text || item.textLines?.[0] || '(Empty payload)'}
                              </div>
                            </button>

                            {isAttached && (
                              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                {supportsReply && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setReplyTargetKey(isReplyingHere ? null : itemUid);
                                      setShadeReplyDraft('');
                                    }}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono rounded-full border border-[#34D399]/40 bg-[#34D399]/10 text-[#34D399] hover:bg-[#34D399]/20 cursor-pointer"
                                  >
                                    <Reply className="w-2.5 h-2.5" />
                                    <span>{item.replyActionTitle || 'Reply'}</span>
                                  </button>
                                )}
                                {nonReplyActions.map((act) => (
                                  <button
                                    key={`${act.index}-${act.title}`}
                                    type="button"
                                    disabled={shadeBusyKey !== null}
                                    onClick={() => void handleShadeAction(item, act.index, act.title)}
                                    className="px-2 py-0.5 text-[10px] font-mono rounded-full border border-[#2C3645] bg-[#171D26] text-[#CBD5E1] hover:border-[#45D6FF]/50 disabled:opacity-40 cursor-pointer"
                                  >
                                    {act.title}
                                  </button>
                                ))}
                                <button
                                  type="button"
                                  onClick={() => void handleShadeOpenNotification(item)}
                                  title="Open app on phone"
                                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono rounded-full border border-[#222B38] bg-[#0D1015] text-[#E8EDF4] hover:border-[#34D399]/40 cursor-pointer ml-auto"
                                >
                                  <ExternalLink className="w-2.5 h-2.5" />
                                  <span>Open</span>
                                </button>
                                {item.isLive && !item.ongoing && (
                                  <button
                                    type="button"
                                    onClick={() => void handleShadeDismiss(item.key)}
                                    title="Dismiss on phone"
                                    className="p-1 rounded-full border border-[#F5C451]/35 bg-[#F5C451]/10 text-[#F5C451] hover:bg-[#F5C451]/20 cursor-pointer"
                                  >
                                    <X className="w-2.5 h-2.5" />
                                  </button>
                                )}
                              </div>
                            )}

                            {isReplyingHere && isAttached && (
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  void handleShadeSendReply(item);
                                }}
                                className="flex items-center gap-1.5 pt-1"
                              >
                                <input
                                  type="text"
                                  value={shadeReplyDraft}
                                  onChange={(e) => setShadeReplyDraft(e.target.value)}
                                  placeholder="Type quick reply..."
                                  autoFocus
                                  className="flex-1 min-w-0 bg-[#07080B] border border-[#2C3645] focus:border-[#34D399] rounded-full px-3 py-1 text-[11px] font-mono text-[#E8EDF4] focus:outline-none"
                                />
                                <button
                                  type="submit"
                                  disabled={!shadeReplyDraft.trim() || shadeBusyKey !== null}
                                  className="p-1.5 rounded-full bg-[#34D399] text-[#07080B] disabled:opacity-40 cursor-pointer shrink-0"
                                >
                                  <Send className="w-3 h-3" />
                                </button>
                              </form>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>

                  {/* Shade Drag-Up Footer */}
                  <div
                    onPointerDown={(e) => handleStatusPointerDown(e, true)}
                    onPointerMove={handleStatusPointerMove}
                    onPointerUp={handleStatusPointerUp}
                    onPointerCancel={handleStatusPointerUp}
                    className="px-4 pt-2.5 pb-3 border-t border-[#1E2634] bg-[#090C13] shrink-0 touch-none cursor-grab active:cursor-grabbing space-y-2"
                  >
                    <div className="flex items-center justify-between text-[11px] font-mono">
                      <button
                        type="button"
                        data-no-drag="true"
                        onClick={() => {
                          setShadeOpen(false);
                          onNavigate('messages');
                        }}
                        className="text-[#34D399] hover:underline cursor-pointer"
                      >
                        Open full Messages inbox →
                      </button>
                      <button
                        type="button"
                        data-no-drag="true"
                        onClick={() => setShadeOpen(false)}
                        className="inline-flex items-center gap-1 text-[#8C96A6] hover:text-[#E8EDF4] cursor-pointer"
                      >
                        <span>Collapse</span>
                        <ChevronUp className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="flex justify-center">
                      <div className="w-24 h-1 rounded-full bg-[#2C3645]" />
                    </div>
                  </div>
                </div>

                {/* ANDROID HOME SCREEN BODY (Flexibly fills screen with zero scrolling) */}
                <div className="relative z-10 flex-1 min-h-0 flex flex-col justify-between px-3.5 py-2.5 md:px-4 md:py-3.5 gap-2 md:gap-3 overflow-hidden">

                  {/* Pixel-Style At-a-Glance Clock & Status Header */}
                  <div className="space-y-2 md:space-y-3 shrink-0">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-3xl sm:text-4xl md:text-[42px] font-extralight tracking-tight text-[#E8EDF4] tabular-nums leading-none">
                          {clockStr}
                        </div>
                        <div className="text-[11px] font-mono text-[#8C96A6] mt-1.5 md:mt-2 flex items-center gap-1.5">
                          <span>{dateStr}</span>
                          {device && <span>· Android {device.androidVersion}</span>}
                        </div>
                      </div>
                      <div className="text-right space-y-1.5">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[10px] font-mono rounded-full border ${
                            !isOnline
                              ? 'border-[#222B38] bg-[#11151C] text-[#8C96A6]'
                              : isScreenActive
                                ? 'border-[#4ADE80]/40 bg-[#4ADE80]/10 text-[#4ADE80]'
                                : 'border-[#34D399]/40 bg-[#34D399]/10 text-[#34D399]'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              !isOnline
                                ? 'bg-[#8C96A6]/50'
                                : isScreenActive
                                  ? 'bg-[#4ADE80]'
                                  : 'bg-[#34D399]'
                            }`}
                          />
                          {!isOnline ? 'Offline' : isScreenActive ? 'Screen On' : 'Idle'}
                        </span>
                        <div className="text-[10px] font-mono text-[#94A3B8] truncate max-w-[140px]">
                          {activeDisplayName}
                        </div>
                      </div>
                    </div>

                    {/* Glass Device Status & Vitals Widget */}
                    <div className="rounded-2xl border border-[#222B38] bg-[#0D111A]/85 backdrop-blur-md p-2.5 md:p-3.5 space-y-2 md:space-y-3">
                      <div className="flex items-center justify-between text-[10px] font-mono gap-2">
                        <span className="text-[#34D399] truncate">
                          {effectiveTelemetry?.currentApp
                            ? `Foreground: ${effectiveTelemetry.currentApp.appName}`
                            : effectiveTelemetry?.wifiSsid
                              ? `Wi-Fi: ${effectiveTelemetry.wifiSsid}`
                              : `Seen ${formatLastSeen(activeSavedRecord?.lastActiveAt || activeSavedRecord?.lastSeenAt)}`}
                        </span>
                        {pingMs !== null && isAttached && (
                          <span className="px-1.5 py-0.5 rounded bg-[#171D26] text-[#CBD5E1] shrink-0">
                            {pingMs}ms
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-3 gap-2.5 text-[10px] font-mono">
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[#8C96A6]">
                            <span>Batt</span>
                            <span className="text-[#E8EDF4] tabular-nums">
                              {effectiveTelemetry ? `${effectiveTelemetry.batteryLevel}%` : '--'}
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full bg-[#07080B] overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[#4ADE80] transition-all"
                              style={{
                                width: `${Math.min(100, Math.max(0, effectiveTelemetry?.batteryLevel ?? 0))}%`,
                              }}
                            />
                          </div>
                        </div>
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[#8C96A6]">
                            <span>Disk</span>
                            <span className="text-[#E8EDF4] tabular-nums">
                              {effectiveTelemetry ? `${storageUsedPct}%` : '--'}
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full bg-[#07080B] overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[#45D6FF] transition-all"
                              style={{ width: `${storageUsedPct}%` }}
                            />
                          </div>
                        </div>
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[#8C96A6]">
                            <span>RAM</span>
                            <span className="text-[#E8EDF4] tabular-nums">
                              {effectiveTelemetry ? `${ramUsedPct}%` : '--'}
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full bg-[#07080B] overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[#34D399] transition-all"
                              style={{ width: `${ramUsedPct}%` }}
                            />
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#1E2634] text-[10px] font-mono">
                        <button
                          type="button"
                          onClick={() => onNavigate('location')}
                          className="inline-flex items-center gap-1 text-[#45D6FF] hover:underline truncate cursor-pointer"
                        >
                          <MapPin className="w-3 h-3 shrink-0" />
                          <span className="truncate">
                            {effectiveLocation
                              ? `${effectiveLocation.latitude.toFixed(4)}, ${effectiveLocation.longitude.toFixed(4)}`
                              : 'Locate GPS'}
                          </span>
                        </button>
                        <span className="text-[#8C96A6] truncate">
                          {effectiveTelemetry?.ipAddress || 'No IP'}
                        </span>
                      </div>
                    </div>

                    {/* Live Message Peek Strip on Home Screen */}
                    <button
                      type="button"
                      onClick={() => setShadeOpen(true)}
                      className="w-full rounded-2xl border border-[#222B38] bg-[#11151C]/90 hover:border-[#34D399]/45 px-3.5 py-2.5 text-left transition-colors cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
                        <span className="inline-flex items-center gap-1.5 text-[#34D399]">
                          <Bell className="w-3 h-3" />
                          <span>
                            {latestNotification
                              ? latestNotification.appName || latestNotification.packageName
                              : 'Notification Shade'}
                          </span>
                        </span>
                        <span className="text-[#8C96A6]">
                          {latestNotification ? formatTime(latestNotification.postedAt) : `${messageCount} msgs`}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-[#CBD5E1] truncate mt-0.5">
                        {latestNotification
                          ? `${latestNotification.conversationTitle || latestNotification.title}: ${
                              latestNotification.bigText || latestNotification.text || ''
                            }`
                          : `Notifications (${messageCount})`}
                      </div>
                    </button>

                    {/* Compact Now Playing Mini Pill inside Android Screen */}
                    {mediaSession?.active && (
                      <div className="w-full rounded-2xl border border-[#45D6FF]/35 bg-[#0D131D]/95 px-3 py-1.5 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          {mediaSession.active.artworkBase64 ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={`data:image/jpeg;base64,${mediaSession.active.artworkBase64}`}
                              alt=""
                              className="w-7 h-7 rounded-md object-cover shrink-0"
                            />
                          ) : (
                            <div className="w-7 h-7 rounded-md bg-[#45D6FF]/15 flex items-center justify-center shrink-0">
                              <Music className="w-3.5 h-3.5 text-[#45D6FF]" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="text-[10px] font-mono text-[#E8EDF4] truncate">
                              {mediaSession.active.title || mediaSession.active.appName}
                            </div>
                            <div className="text-[9px] font-mono text-[#8C96A6] truncate">
                              {mediaSession.active.artist || mediaSession.active.appName}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={mediaBusy}
                            onClick={() => void sendMediaControl('previous')}
                            className="p-1 text-[#CBD5E1] hover:text-white cursor-pointer"
                            title="Previous"
                          >
                            <SkipBack className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={mediaBusy}
                            onClick={() => void sendMediaControl('toggle')}
                            className="p-1.5 rounded-full bg-[#34D399] text-[#07080B] cursor-pointer"
                            title={mediaSession.active.state === 'playing' ? 'Pause' : 'Play'}
                          >
                            {mediaSession.active.state === 'playing' ? (
                              <Pause className="w-3 h-3" />
                            ) : (
                              <Play className="w-3 h-3" />
                            )}
                          </button>
                          <button
                            type="button"
                            disabled={mediaBusy}
                            onClick={() => void sendMediaControl('next')}
                            className="p-1 text-[#CBD5E1] hover:text-white cursor-pointer"
                            title="Next"
                          >
                            <SkipForward className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Android 4x3 App Launcher Grid */}
                  <div className="grid grid-cols-4 gap-x-2 gap-y-2 md:gap-x-2.5 md:gap-y-3.5 py-0.5">
                    {homeApps.map(({ id, label, Icon, accent, bg, badge, onClick }) => (
                      <button
                        key={id}
                        type="button"
                        onClick={onClick}
                        className="group flex flex-col items-center gap-1 md:gap-1.5 cursor-pointer"
                      >
                        <div
                          className={`relative w-11 h-11 md:w-[52px] md:h-[52px] rounded-2xl md:rounded-[18px] border ${bg} flex items-center justify-center transition-transform group-hover:scale-105 group-active:scale-95`}
                        >
                          <Icon className={`w-4.5 h-4.5 md:w-5 md:h-5 ${accent}`} />
                          {badge !== undefined && badge > 0 && (
                            <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#34D399] text-[#07080B] text-[9px] font-mono font-bold flex items-center justify-center shadow">
                              {badge > 99 ? '99+' : badge}
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] font-mono text-[#CBD5E1] group-hover:text-[#E8EDF4] truncate max-w-full">
                          {label}
                        </span>
                      </button>
                    ))}
                  </div>

                  {/* Bottom Dock & Gesture Navigation Pill */}
                  <div className="space-y-2.5 pt-1 shrink-0">
                    <div className="rounded-2xl border border-[#222B38] bg-[#0D111A]/95 backdrop-blur-md px-3 py-2 grid grid-cols-4 gap-2">
                      <button
                        type="button"
                        disabled={quickBusy || locationBusy}
                        onClick={onQuickLocate}
                        title="Locate device"
                        className="flex flex-col items-center gap-1 py-1 rounded-xl hover:bg-[#171D26] text-[#45D6FF] disabled:opacity-40 cursor-pointer"
                      >
                        {locationBusy ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <MapPin className="w-4 h-4" />
                        )}
                        <span className="text-[9px] font-mono text-[#94A3B8]">Locate</span>
                      </button>
                      <button
                        type="button"
                        disabled={!isAttached || quickBusy}
                        onClick={onQuickScreenshot}
                        title="Take screenshot"
                        className="flex flex-col items-center gap-1 py-1 rounded-xl hover:bg-[#171D26] text-[#34D399] disabled:opacity-40 cursor-pointer"
                      >
                        <ImageIcon className="w-4 h-4" />
                        <span className="text-[9px] font-mono text-[#94A3B8]">Shot</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenMedia('screen')}
                        title="Media & Screen Studio"
                        className="flex flex-col items-center gap-1 py-1 rounded-xl hover:bg-[#171D26] text-[#A5B4FC] cursor-pointer"
                      >
                        <Monitor className="w-4 h-4" />
                        <span className="text-[9px] font-mono text-[#94A3B8]">Mirror</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShadeOpen((v) => !v)}
                        title="Toggle notification messages shade"
                        className="flex flex-col items-center gap-1 py-1 rounded-xl hover:bg-[#171D26] text-[#F5C451] cursor-pointer"
                      >
                        <Bell className="w-4 h-4" />
                        <span className="text-[9px] font-mono text-[#94A3B8]">Shade</span>
                      </button>
                    </div>

                    <div className="flex justify-center">
                      <div className="w-24 h-1 rounded-full bg-[#2C3645]" />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: FULL-WIDTH ANALYTICS STUDIO (Desktop/Tablet only) */}
        <div className="hidden md:block space-y-4 min-w-0 w-full">
          {/* Multi-Device Split View Switcher */}
          {savedDevices.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#222B38] bg-[#11151C] px-3.5 py-2">
              <div className="inline-flex items-center gap-1 p-0.5 rounded-lg border border-[#222B38] bg-[#0D1015] text-[11px] font-mono">
                <button
                  type="button"
                  onClick={() => setStudioView('single')}
                  className={`px-2.5 py-1 rounded-md cursor-pointer ${
                    studioView === 'single'
                      ? 'bg-[#34D399]/15 text-[#34D399]'
                      : 'text-[#8C96A6] hover:text-[#E8EDF4]'
                  }`}
                >
                  Studio Analytics
                </button>
                <button
                  type="button"
                  onClick={() => setStudioView('multi')}
                  className={`px-2.5 py-1 rounded-md cursor-pointer ${
                    studioView === 'multi'
                      ? 'bg-[#45D6FF]/15 text-[#45D6FF]'
                      : 'text-[#8C96A6] hover:text-[#E8EDF4]'
                  }`}
                >
                  Multi-Device ({savedDevices.length})
                </button>
              </div>
              <div className="text-[10px] font-mono text-[#8C96A6]">
                {savedDevices.filter((d) => d.online).length}/{savedDevices.length} online
              </div>
            </div>
          )}

          {studioView === 'multi' && savedDevices.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 2xl:grid-cols-3 gap-3.5">
              {savedDevices.map((sd) => {
                const attached = isAttached && attachedDeviceId === sd.deviceId;
                const selected = (attachedDeviceId || selectedDeviceId) === sd.deviceId;
                const sdTelemetry = attached && effectiveTelemetry ? effectiveTelemetry : sd.lastTelemetry;
                const bat = sdTelemetry?.batteryLevel ?? null;
                const sdScreen = attached ? isScreenActive : Boolean(sd.online && sd.lastScreenOn);
                return (
                  <div
                    key={sd.deviceId}
                    className={`rounded-xl border p-4 space-y-3 bg-[#11151C] ${
                      attached
                        ? 'border-[#34D399]/60'
                        : selected
                          ? 'border-[#45D6FF]/45'
                          : 'border-[#222B38]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#E8EDF4] truncate">
                          {sd.alias || sd.name || `${sd.manufacturer} ${sd.model}`}
                        </div>
                        <div className="text-[10px] font-mono text-[#8C96A6] truncate">
                          {sd.manufacturer} {sd.model} · Android {sd.androidVersion}
                        </div>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 text-[9px] font-mono rounded-full border shrink-0 ${
                          !sd.online
                            ? 'border-[#222B38] bg-[#0D1015] text-[#8C96A6]'
                            : sdScreen
                              ? 'border-[#4ADE80]/40 bg-[#4ADE80]/10 text-[#4ADE80]'
                              : 'border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF]'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            !sd.online ? 'bg-[#8C96A6]/40' : sdScreen ? 'bg-[#4ADE80]' : 'bg-[#45D6FF]'
                          }`}
                        />
                        {!sd.online ? 'OFFLINE' : sdScreen ? 'ACTIVE' : 'IDLE'}
                      </span>
                    </div>

                    <div className="space-y-1 text-[10px] font-mono">
                      <div className="flex items-center justify-between text-[#8C96A6]">
                        <span>{sdTelemetry?.currentApp?.appName || sdTelemetry?.networkType || 'Telemetry'}</span>
                        <span className="text-[#E8EDF4] tabular-nums">{bat !== null ? `${bat}%` : '--'}</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-[#07080B] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#34D399]"
                          style={{ width: `${bat !== null ? Math.min(100, Math.max(0, bat)) : 0}%` }}
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1 text-[10px] font-mono">
                      <span className="text-[#8C96A6] truncate">
                        Seen {formatLastSeen(sd.lastActiveAt || sd.lastSeenAt)}
                      </span>
                      {attached ? (
                        <button
                          type="button"
                          onClick={() => detachDevice()}
                          className="px-2.5 py-1 rounded border border-[#222B38] bg-[#0D1015] text-[#8C96A6] hover:text-[#E8EDF4] cursor-pointer"
                        >
                          Detach
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={!sd.online}
                          onClick={() => void attachSavedDevice(sd.deviceId)}
                          className="px-2.5 py-1 rounded bg-[#34D399] text-[#07080B] font-semibold disabled:opacity-40 cursor-pointer"
                        >
                          {sd.online ? 'Attach' : 'Offline'}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* ROW 1: 4 Telemetry Vitals Cards with Radial Gauge & Segmented Bars */}
          <div className="grid grid-cols-1 sm:grid-cols-2 2xl:grid-cols-4 gap-3.5">
            {/* Battery Radial Arc Gauge Card */}
            <div className="rounded-xl border border-[#222B38] bg-[#11151C] p-4 flex items-center justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="text-[11px] font-mono text-[#8C96A6]">Battery &amp; Thermals</div>
                <div className="text-lg font-semibold text-[#E8EDF4] tabular-nums">
                  {effectiveTelemetry ? `${effectiveTelemetry.batteryLevel}%` : '—'}
                </div>
                <div className="text-[10px] font-mono text-[#8C96A6] truncate">
                  {effectiveTelemetry?.isCharging ? 'Charging' : effectiveTelemetry ? 'On Battery' : 'No sample'}
                  {effectiveTelemetry?.batteryTempC
                    ? ` · ${effectiveTelemetry.batteryTempC.toFixed(1)}°C`
                    : ''}
                </div>
              </div>
              <BatteryArcGauge
                level={effectiveTelemetry ? effectiveTelemetry.batteryLevel : null}
                charging={Boolean(effectiveTelemetry?.isCharging)}
              />
            </div>

            {/* Storage Allocation Bar */}
            <div className="rounded-xl border border-[#222B38] bg-[#11151C] p-4 space-y-2.5">
              <div className="flex items-center justify-between text-[11px] font-mono text-[#8C96A6]">
                <span>Storage Used</span>
                <HardDrive className="w-3.5 h-3.5 text-[#45D6FF]" />
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-lg font-semibold text-[#E8EDF4] tabular-nums">
                  {effectiveTelemetry ? `${storageUsedPct}%` : '—'}
                </span>
                <span className="text-[10px] font-mono text-[#8C96A6] tabular-nums">
                  {effectiveTelemetry
                    ? `${formatBytes(effectiveTelemetry.storageFreeBytes)} free`
                    : 'Waiting'}
                </span>
              </div>
              <div className="h-2 rounded-full bg-[#07080B] overflow-hidden border border-[#222B38]/60">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#34D399] to-[#45D6FF] transition-all"
                  style={{ width: `${storageUsedPct}%` }}
                />
              </div>
            </div>

            {/* Memory (RAM) Utilization Bar */}
            <div className="rounded-xl border border-[#222B38] bg-[#11151C] p-4 space-y-2.5">
              <div className="flex items-center justify-between text-[11px] font-mono text-[#8C96A6]">
                <span>Memory (RAM)</span>
                <span className="text-[10px] text-[#8C96A6]">
                  {effectiveTelemetry ? `Up ${formatDuration(effectiveTelemetry.uptimeMs)}` : ''}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-lg font-semibold text-[#E8EDF4] tabular-nums">
                  {effectiveTelemetry ? `${ramUsedPct}%` : '—'}
                </span>
                <span className="text-[10px] font-mono text-[#8C96A6] tabular-nums">
                  {effectiveTelemetry
                    ? `${formatBytes(effectiveTelemetry.ramAvailableBytes)} free`
                    : 'Waiting'}
                </span>
              </div>
              <div className="h-2 rounded-full bg-[#07080B] overflow-hidden border border-[#222B38]/60">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#6366F1] to-[#34D399] transition-all"
                  style={{ width: `${ramUsedPct}%` }}
                />
              </div>
            </div>

            {/* Network, Link Speed & Latency Bar */}
            <div
              onClick={() => onNavigate('location')}
              className="rounded-xl border border-[#222B38] bg-[#11151C] hover:border-[#34D399]/45 p-4 space-y-2.5 cursor-pointer transition-colors"
            >
              <div className="flex items-center justify-between text-[11px] font-mono text-[#8C96A6]">
                <span>Network &amp; Signal</span>
                <Wifi className="w-3.5 h-3.5 text-[#34D399]" />
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-base font-semibold text-[#E8EDF4] truncate">
                  {effectiveTelemetry ? effectiveTelemetry.networkType : '—'}
                  {effectiveTelemetry?.wifiSsid ? ` · ${effectiveTelemetry.wifiSsid}` : ''}
                </span>
                {pingMs !== null && isAttached && (
                  <span className="text-[10px] font-mono text-[#34D399] shrink-0">{pingMs}ms</span>
                )}
              </div>
              <div className="h-2 rounded-full bg-[#07080B] overflow-hidden border border-[#222B38]/60">
                <div
                  className="h-full rounded-full bg-[#34D399] transition-all"
                  style={{
                    width: `${
                      effectiveTelemetry?.linkSpeedMbps
                        ? Math.min(100, Math.max(8, Math.round((effectiveTelemetry.linkSpeedMbps / 866) * 100)))
                        : isOnline
                          ? 25
                          : 0
                    }%`,
                  }}
                />
              </div>
            </div>
          </div>

          {/* ROW 2: ANALYTICS GRAPHS & BREAKDOWN BARS */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Live Telemetry Area Graph */}
            <div className="lg:col-span-7 rounded-xl border border-[#222B38] bg-[#11151C] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <BarChart3 className="w-4 h-4 text-[#34D399]" />
                  <div>
                    <div className="text-xs font-mono uppercase tracking-wider text-[#E8EDF4]">
                      Live Telemetry Trend
                    </div>
                    <div className="text-[10px] font-mono text-[#8C96A6]">
                      RAM % vs Battery % across observed telemetry updates ({telemetryHistory.length} samples)
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-3 text-[10px] font-mono">
                  <span className="inline-flex items-center gap-1.5 text-[#34D399]">
                    <span className="w-2.5 h-0.5 bg-[#34D399] rounded" /> RAM %
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-[#F5C451]">
                    <span className="w-2.5 h-0.5 bg-[#F5C451] rounded" /> Battery %
                  </span>
                  {isAttached && (
                    <button
                      type="button"
                      disabled={telemetryBusy}
                      onClick={() => void refreshTelemetry()}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#222B38] bg-[#0D1015] text-[#CBD5E1] hover:border-[#34D399]/50 cursor-pointer"
                    >
                      <RefreshCw className={`w-3 h-3 ${telemetryBusy ? 'animate-spin' : ''}`} />
                      <span>Sample</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="rounded-lg border border-[#222B38] bg-[#07080B] p-2.5">
                {chartData.points.length === 0 ? (
                  <div className="h-[112px] flex items-center justify-center text-xs font-mono text-[#8C96A6]">
                    No telemetry data
                  </div>
                ) : (
                  <svg
                    viewBox={`0 0 ${chartData.width} ${chartData.height}`}
                    className="w-full h-[112px] overflow-visible"
                    aria-label="RAM and Battery telemetry chart"
                  >
                    <defs>
                      <linearGradient id="airlinkRamFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#34D399" stopOpacity="0.32" />
                        <stop offset="100%" stopColor="#34D399" stopOpacity="0.02" />
                      </linearGradient>
                    </defs>
                    {/* Gridlines 25%, 50%, 75% */}
                    {[28, 56, 84].map((y) => (
                      <line
                        key={y}
                        x1="8"
                        y1={y}
                        x2={chartData.width - 8}
                        y2={y}
                        stroke="#1E2634"
                        strokeDasharray="3 3"
                        strokeWidth="1"
                      />
                    ))}
                    <polygon points={chartData.ramArea} fill="url(#airlinkRamFill)" />
                    <polyline
                      fill="none"
                      stroke="#34D399"
                      strokeWidth="2"
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      points={chartData.ramLine}
                    />
                    <polyline
                      fill="none"
                      stroke="#F5C451"
                      strokeWidth="2"
                      strokeDasharray="4 3"
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      points={chartData.batLine}
                    />
                  </svg>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2 text-[10px] font-mono">
                <div className="p-2 rounded border border-[#222B38] bg-[#0D1015]">
                  <span className="text-[#8C96A6]">Foreground App</span>
                  <div className="text-[#E8EDF4] font-semibold truncate mt-0.5">
                    {effectiveTelemetry?.currentApp?.appName || '—'}
                  </div>
                </div>
                <div className="p-2 rounded border border-[#222B38] bg-[#0D1015]">
                  <span className="text-[#8C96A6]">Last Sample</span>
                  <div className="text-[#34D399] font-semibold truncate mt-0.5">
                    {effectiveTelemetry?.ts ? formatTime(effectiveTelemetry.ts) : '—'}
                  </div>
                </div>
                <div className="p-2 rounded border border-[#222B38] bg-[#0D1015]">
                  <span className="text-[#8C96A6]">GPS Status</span>
                  <div className="text-[#45D6FF] font-semibold truncate mt-0.5">
                    {effectiveLocation
                      ? `${effectiveLocation.latitude.toFixed(3)}, ${effectiveLocation.longitude.toFixed(3)}`
                      : 'Unavailable'}
                  </div>
                </div>
              </div>
            </div>

            {/* Notification Breakdown & Permission Coverage Bars */}
            <div className="lg:col-span-5 rounded-xl border border-[#222B38] bg-[#11151C] p-4 space-y-4">
              {/* Top Apps Bar Chart */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-[11px] font-mono">
                  <span className="uppercase tracking-wider text-[#E8EDF4]">
                    Message Sources Breakdown
                  </span>
                  <span className="text-[#8C96A6]">{messageCount} total</span>
                </div>
                {appBreakdown.length === 0 ? (
                  <div className="p-3 rounded border border-[#222B38] bg-[#0D1015] text-[11px] font-mono text-[#8C96A6]">
                    No notifications
                  </div>
                ) : (
                  <div className="space-y-2">
                    {appBreakdown.map((app) => {
                      const pct = Math.max(8, Math.round((app.count / Math.max(1, messageCount)) * 100));
                      return (
                        <div key={app.name} className="space-y-1 text-[10px] font-mono">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[#CBD5E1] truncate">{app.name}</span>
                            <span className="text-[#34D399] tabular-nums shrink-0">{app.count}</span>
                          </div>
                          <div className="h-1.5 rounded-full bg-[#07080B] overflow-hidden">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-[#34D399] to-[#6366F1]"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Permission Coverage Bar */}
              <div className="space-y-2 pt-2 border-t border-[#222B38]">
                <div className="flex items-center justify-between text-[11px] font-mono">
                  <span className="inline-flex items-center gap-1.5 text-[#E8EDF4]">
                    <ShieldCheck className="w-3.5 h-3.5 text-[#34D399]" />
                    <span>Android Permissions</span>
                  </span>
                  <span className="text-[#34D399] tabular-nums">
                    {permissionList.length ? `${grantedPermCount}/${permissionList.length} (${permPct}%)` : '—'}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-[#07080B] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[#34D399] transition-all"
                    style={{ width: `${permPct}%` }}
                  />
                </div>
                {permissionList.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {permissionList.map((perm) => (
                      <span
                        key={perm.label}
                        className={`px-1.5 py-0.5 text-[9px] font-mono rounded border ${
                          perm.ok
                            ? 'border-[#34D399]/35 bg-[#34D399]/10 text-[#34D399]'
                            : 'border-[#222B38] bg-[#0D1015] text-[#8C96A6]'
                        }`}
                      >
                        {perm.label}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* NOW PLAYING & MEDIA TRANSPORT CARD */}
          <div className="rounded-xl border border-[#222B38] bg-[#11151C] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Music className="w-4 h-4 text-[#45D6FF]" />
                <span className="text-xs font-mono uppercase tracking-wider text-[#E8EDF4]">
                  Now Playing &amp; Media Controls
                </span>
                {mediaSession?.active && (
                  <span
                    className={`px-1.5 py-0.5 text-[9px] font-mono rounded border ${
                      mediaSession.active.state === 'playing'
                        ? 'border-[#4ADE80]/40 bg-[#4ADE80]/10 text-[#4ADE80]'
                        : 'border-[#222B38] bg-[#0D1015] text-[#8C96A6]'
                    }`}
                  >
                    {mediaSession.active.state.toUpperCase()} · {mediaSession.active.appName}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onNavigate('gallery')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[10px] font-mono rounded border border-[#34D399]/40 bg-[#34D399]/10 text-[#34D399] hover:bg-[#34D399]/20 cursor-pointer"
                >
                  <ImageIcon className="w-3 h-3" />
                  <span>Photo Gallery →</span>
                </button>
                <button
                  type="button"
                  disabled={!isAttached || mediaBusy}
                  onClick={() => void loadNowPlaying()}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-mono rounded border border-[#222B38] bg-[#0D1015] text-[#CBD5E1] hover:border-[#45D6FF]/50 disabled:opacity-40 cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${mediaBusy ? 'animate-spin' : ''}`} />
                  <span>Sync</span>
                </button>
              </div>
            </div>

            {!isAttached ? (
              <div className="p-3 rounded border border-[#222B38] bg-[#0D1015] text-xs font-mono text-[#8C96A6]">
                Connect device to control Spotify, YouTube, or active media playback.
              </div>
            ) : mediaSession && !mediaSession.enabled ? (
              <div className="p-3 rounded border border-[#F5C451]/40 bg-[#F5C451]/10 text-xs font-mono text-[#F5C451]">
                {mediaSession.reason || 'Enable Notification Mirroring in the companion app to read Now Playing.'}
              </div>
            ) : !mediaSession?.active ? (
              <div className="p-3 rounded border border-[#222B38] bg-[#0D1015] flex flex-wrap items-center justify-between gap-3 text-xs font-mono text-[#8C96A6]">
                <span>No active media player on phone right now.</span>
                {mediaSession && (
                  <div className="flex items-center gap-2">
                    <Volume2 className="w-3.5 h-3.5 text-[#45D6FF]" />
                    <span>Media Vol {mediaSession.mediaVolume}/{mediaSession.mediaMaxVolume}</span>
                    <input
                      type="range"
                      min={0}
                      max={mediaSession.mediaMaxVolume}
                      value={mediaSession.mediaVolume}
                      onChange={(e) =>
                        void sendMediaControl('volume', { volume: Number(e.target.value) })
                      }
                      className="w-24 accent-[#45D6FF] cursor-pointer"
                    />
                  </div>
                )}
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-3 rounded-lg border border-[#222B38] bg-[#0D1015]">
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  {mediaSession.active.artworkBase64 ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={`data:image/jpeg;base64,${mediaSession.active.artworkBase64}`}
                      alt=""
                      className="w-12 h-12 rounded-md object-cover border border-[#222B38] shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-md bg-[#45D6FF]/15 border border-[#45D6FF]/30 flex items-center justify-center shrink-0">
                      <Music className="w-5 h-5 text-[#45D6FF]" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="text-xs font-semibold text-[#E8EDF4] truncate">
                      {mediaSession.active.title || 'Unknown Track'}
                    </div>
                    <div className="text-[11px] font-mono text-[#8C96A6] truncate">
                      {[mediaSession.active.artist, mediaSession.active.album].filter(Boolean).join(' · ') ||
                        mediaSession.active.appName}
                    </div>
                    {mediaSession.active.durationMs > 0 && (
                      <div className="flex items-center gap-2 text-[10px] font-mono text-[#8C96A6]">
                        <span className="tabular-nums">{formatDuration(displayPosMs)}</span>
                        <input
                          type="range"
                          min={0}
                          max={mediaSession.active.durationMs}
                          value={Math.min(displayPosMs, mediaSession.active.durationMs)}
                          disabled={!mediaSession.active.canSeek}
                          onChange={(e) => {
                            const pos = Number(e.target.value);
                            setDisplayPosMs(pos);
                            void sendMediaControl('seek', { positionMs: pos });
                          }}
                          className="flex-1 h-1 accent-[#34D399] cursor-pointer"
                        />
                        <span className="tabular-nums">{formatDuration(mediaSession.active.durationMs)}</span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 shrink-0">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={mediaBusy || !mediaSession.active.canPrevious}
                      onClick={() => void sendMediaControl('previous')}
                      className="p-2 rounded border border-[#222B38] bg-[#11151C] text-[#E8EDF4] hover:border-[#45D6FF]/50 disabled:opacity-40 cursor-pointer"
                      title="Previous Track"
                    >
                      <SkipBack className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      disabled={mediaBusy}
                      onClick={() => void sendMediaControl('toggle')}
                      className="p-2.5 rounded-full bg-[#34D399] text-[#07080B] hover:bg-[#6EE7B7] disabled:opacity-40 cursor-pointer"
                      title={mediaSession.active.state === 'playing' ? 'Pause' : 'Play'}
                    >
                      {mediaSession.active.state === 'playing' ? (
                        <Pause className="w-4 h-4" />
                      ) : (
                        <Play className="w-4 h-4" />
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={mediaBusy || !mediaSession.active.canNext}
                      onClick={() => void sendMediaControl('next')}
                      className="p-2 rounded border border-[#222B38] bg-[#11151C] text-[#E8EDF4] hover:border-[#45D6FF]/50 disabled:opacity-40 cursor-pointer"
                      title="Next Track"
                    >
                      <SkipForward className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5 text-[10px] font-mono text-[#8C96A6]">
                    <Volume2 className="w-3.5 h-3.5 text-[#45D6FF]" />
                    <input
                      type="range"
                      min={0}
                      max={mediaSession.mediaMaxVolume}
                      value={mediaSession.mediaVolume}
                      onChange={(e) =>
                        void sendMediaControl('volume', { volume: Number(e.target.value) })
                      }
                      className="w-20 accent-[#45D6FF] cursor-pointer"
                      title={`Media Volume ${mediaSession.mediaVolume}/${mediaSession.mediaMaxVolume}`}
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* ROW 3: LIVE HARDWARE SLIDERS + QUICK CLIPBOARD & CAPTURES */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Live Hardware Sliders Component */}
            <div className="lg:col-span-7 rounded-xl border border-[#222B38] bg-[#11151C] p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Sliders className="w-4 h-4 text-[#34D399]" />
                  <div className="text-xs font-mono uppercase tracking-wider text-[#E8EDF4]">
                    Hardware Controls
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!isAttached || settingsBusy}
                    onClick={() => void loadHardwareSettings()}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-mono rounded border border-[#222B38] bg-[#0D1015] text-[#CBD5E1] hover:border-[#34D399]/50 disabled:opacity-40 cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${settingsBusy ? 'animate-spin' : ''}`} />
                    <span>Sync</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('phone-settings')}
                    className="px-2 py-1 text-[10px] font-mono rounded border border-[#222B38] bg-[#0D1015] text-[#34D399] hover:border-[#34D399]/50 cursor-pointer"
                  >
                    All Settings →
                  </button>
                </div>
              </div>

              {!isAttached ? (
                <div className="p-5 rounded-lg border border-[#222B38] bg-[#0D1015] text-xs font-mono text-[#8C96A6] text-center">
                  Device offline
                </div>
              ) : !phoneSettings ? (
                <div className="p-5 rounded-lg border border-[#222B38] bg-[#0D1015] flex items-center justify-center gap-2 text-xs font-mono text-[#8C96A6]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#34D399]" />
                  <span>Loading hardware state...</span>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3">
                    {/* Display Brightness Slider */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] font-mono">
                        <span className="inline-flex items-center gap-1.5 text-[#E8EDF4]">
                          <Sun className="w-3.5 h-3.5 text-[#F5C451]" />
                          <span>Brightness</span>
                        </span>
                        <span className="text-[#34D399] tabular-nums">
                          {phoneSettings.brightnessPercent}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={1}
                        max={100}
                        value={phoneSettings.brightnessPercent}
                        onChange={(e) => {
                          const pct = Number(e.target.value);
                          setPhoneSettings((prev) =>
                            prev ? { ...prev, brightnessPercent: pct, autoBrightness: false } : prev
                          );
                        }}
                        onMouseUp={(e) =>
                          void applySetting('brightness', {
                            brightnessPercent: Number((e.target as HTMLInputElement).value),
                          })
                        }
                        onTouchEnd={(e) =>
                          void applySetting('brightness', {
                            brightnessPercent: Number((e.target as HTMLInputElement).value),
                          })
                        }
                        className="w-full accent-[#34D399] cursor-pointer"
                      />
                    </div>

                    {/* Media Volume Slider */}
                    {(
                      [
                        { key: 'media', label: 'Media Volume' },
                        { key: 'ring', label: 'Ringtone Volume' },
                        { key: 'notification', label: 'Notification Volume' },
                      ] as const
                    ).map(({ key, label }) => {
                      const pct = phoneSettings.volumes[key].percent;
                      return (
                        <div key={key} className="space-y-1">
                          <div className="flex items-center justify-between text-[11px] font-mono">
                            <span className="inline-flex items-center gap-1.5 text-[#E8EDF4]">
                              <Volume2 className="w-3.5 h-3.5 text-[#45D6FF]" />
                              <span>{label}</span>
                            </span>
                            <span className="text-[#34D399] tabular-nums">{pct}%</span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={100}
                            value={pct}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              setPhoneSettings((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      volumes: {
                                        ...prev.volumes,
                                        [key]: { ...prev.volumes[key], percent: val },
                                      },
                                    }
                                  : prev
                              );
                            }}
                            onMouseUp={(e) =>
                              void applySetting(`vol-${key}`, {
                                volumes: { [key]: Number((e.target as HTMLInputElement).value) },
                              })
                            }
                            onTouchEnd={(e) =>
                              void applySetting(`vol-${key}`, {
                                volumes: { [key]: Number((e.target as HTMLInputElement).value) },
                              })
                            }
                            className="w-full accent-[#34D399] cursor-pointer"
                          />
                        </div>
                      );
                    })}
                  </div>

                  {/* Quick Hardware Pills */}
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#222B38] text-[10px] font-mono">
                    {(
                      [
                        { id: 'normal', label: 'Normal', Icon: Bell },
                        { id: 'vibrate', label: 'Vibrate', Icon: Vibrate },
                        { id: 'silent', label: 'Silent', Icon: BellOff },
                      ] as const
                    ).map(({ id, label, Icon }) => (
                      <button
                        key={id}
                        type="button"
                        disabled={savingKey === 'ringer'}
                        onClick={() => void applySetting('ringer', { ringerMode: id })}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border cursor-pointer ${
                          phoneSettings.ringerMode === id
                            ? 'border-[#34D399]/60 bg-[#34D399]/15 text-[#34D399]'
                            : 'border-[#222B38] bg-[#0D1015] text-[#8C96A6] hover:text-[#E8EDF4]'
                        }`}
                      >
                        <Icon className="w-3 h-3" />
                        <span>{label}</span>
                      </button>
                    ))}
                    <button
                      type="button"
                      disabled={savingKey !== null}
                      onClick={() => void handleToggleTorch()}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border cursor-pointer ml-auto ${
                        phoneSettings.torchOn
                          ? 'border-[#F5C451]/60 bg-[#F5C451]/15 text-[#F5C451]'
                          : 'border-[#222B38] bg-[#0D1015] text-[#CBD5E1] hover:border-[#2C3645]'
                      }`}
                    >
                      <Flashlight className="w-3 h-3" />
                      <span>{phoneSettings.torchOn ? 'Torch ON' : 'Torch OFF'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={savingKey !== null}
                      onClick={() => void handleBuzzPhone()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#222B38] bg-[#0D1015] text-[#CBD5E1] hover:border-[#45D6FF]/50 cursor-pointer"
                    >
                      <Vibrate className="w-3 h-3 text-[#45D6FF]" />
                      <span>Buzz</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Instant Clipboard + Studio Captures */}
            <div className="lg:col-span-5 space-y-4">
              <div className="rounded-xl border border-[#222B38] bg-[#11151C] p-4 space-y-3">
                <div className="flex items-center justify-between text-xs font-mono text-[#E8EDF4]">
                  <span>Quick Send to Phone</span>
                  <button
                    type="button"
                    onClick={() => onPullClipboard(true)}
                    disabled={!isAttached || clipboardBusy}
                    className="text-[11px] text-[#34D399] hover:underline disabled:opacity-40 cursor-pointer"
                  >
                    Refresh Clipboard
                  </button>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={clipboardDraft}
                    onChange={(e) => setClipboardDraft(e.target.value)}
                    placeholder="Paste text or https:// URL..."
                    className="flex-1 min-w-0 bg-[#07080B] border border-[#222B38] focus:border-[#34D399]/60 rounded-md px-3 py-2 text-xs font-mono text-[#E8EDF4] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={!isAttached || clipboardBusy || !clipboardDraft.trim()}
                    onClick={() => onPushClipboard(false)}
                    className="px-3.5 py-2 rounded-md bg-[#34D399] text-[#07080B] hover:bg-[#6EE7B7] text-xs font-mono font-semibold disabled:opacity-40 cursor-pointer shrink-0"
                  >
                    Send
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-[#222B38] bg-[#11151C] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-mono text-[#E8EDF4]">
                    Recent Captures ({screenshots.length}) &amp; Voice ({voiceRecordings.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigate('media')}
                    className="text-[11px] font-mono text-[#34D399] hover:underline cursor-pointer"
                  >
                    Media Studio →
                  </button>
                </div>
                {screenshots.length === 0 ? (
                  <div className="p-4 text-xs font-mono text-[#8C96A6] text-center bg-[#0D1015] border border-[#222B38] rounded-lg flex items-center justify-center gap-3">
                    <span>No captures</span>
                    <button
                      type="button"
                      onClick={() => onOpenMedia('audio')}
                      className="inline-flex items-center gap-1 text-[#C084FC] hover:underline cursor-pointer"
                    >
                      <Mic className="w-3 h-3" />
                      <span>Voice</span>
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-3 gap-2">
                    {screenshots.slice(0, 3).map((shot, idx) => (
                      <button
                        key={shot.id || `${shot.ts}-${idx}`}
                        type="button"
                        onClick={() => onNavigate('media')}
                        className="rounded-lg border border-[#222B38] bg-[#07080B] overflow-hidden aspect-video cursor-pointer hover:border-[#34D399]/50"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={`data:image/jpeg;base64,${shot.dataBase64}`}
                          alt={shot.kind}
                          className="w-full h-full object-cover"
                        />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* ROW 4: UNIFIED LIVE FEED */}
          <div className="rounded-xl border border-[#222B38] bg-[#11151C] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1 p-1 rounded-lg border border-[#222B38] bg-[#0D1015]">
                {(
                  [
                    { id: 'messages', label: `Messages (${messageCount})` },
                    { id: 'activity', label: `Activity (${activityLogs.length})` },
                    { id: 'clipboard', label: `Clipboard (${clipboardLogs.length})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFeedTab(tab.id)}
                    className={`px-3 py-1 text-[11px] font-mono rounded-md cursor-pointer transition-colors ${
                      feedTab === tab.id
                        ? 'bg-[#34D399]/15 text-[#34D399]'
                        : 'text-[#8C96A6] hover:text-[#E8EDF4]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => onNavigate(feedTab)}
                className="text-[11px] font-mono text-[#34D399] hover:underline cursor-pointer"
              >
                Open full view →
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5 max-h-60 overflow-y-auto pr-0.5">
              {feedTab === 'messages' &&
                (mergedNotifications.length === 0 ? (
                  <div className="md:col-span-2 xl:col-span-3 p-6 text-xs font-mono text-[#8C96A6] text-center bg-[#0D1015] border border-[#222B38] rounded-lg">
                    No messages
                  </div>
                ) : (
                  mergedNotifications.slice(0, 6).map((m, i) => (
                    <div
                      key={`${m.key}-${m.postedAt}-${i}`}
                      onClick={() => onNavigate('messages')}
                      className="p-3 rounded-lg border border-[#222B38] bg-[#0D1015] hover:border-[#34D399]/40 cursor-pointer space-y-1"
                    >
                      <div className="flex items-center justify-between text-[10px] font-mono">
                        <span className="inline-flex items-center gap-1.5 text-[#34D399] truncate">
                          {m.isLive && <span className="w-1.5 h-1.5 rounded-full bg-[#4ADE80] shrink-0" />}
                          <span className="truncate">{m.appName || m.packageName}</span>
                        </span>
                        <span className="text-[#8C96A6] shrink-0">{formatTime(m.postedAt)}</span>
                      </div>
                      <div className="text-xs font-semibold text-[#E8EDF4] truncate">
                        {m.conversationTitle || m.title}
                      </div>
                      <div className="text-[11px] text-[#8C96A6] truncate">{m.bigText || m.text}</div>
                    </div>
                  ))
                ))}

              {feedTab === 'activity' &&
                (activityLogs.length === 0 ? (
                  <div className="md:col-span-2 xl:col-span-3 p-6 text-xs font-mono text-[#8C96A6] text-center bg-[#0D1015] border border-[#222B38] rounded-lg">
                    No activity logged
                  </div>
                ) : (
                  activityLogs.slice(0, 9).map((act, i) => (
                    <div
                      key={act.id || `${act.ts}-${i}`}
                      className="px-3 py-2.5 rounded-lg border border-[#222B38] bg-[#0D1015] flex items-center justify-between gap-2 text-[11px] font-mono"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            act.kind === 'online' || act.kind === 'screen_on'
                              ? 'bg-[#4ADE80]'
                              : act.kind === 'screen_off' || act.kind === 'charging'
                                ? 'bg-[#34D399]'
                                : 'bg-[#8C96A6]'
                          }`}
                        />
                        <span className="text-[#E8EDF4] truncate">{act.label}</span>
                      </div>
                      <span className="text-[10px] text-[#8C96A6] shrink-0">{formatTime(act.ts)}</span>
                    </div>
                  ))
                ))}

              {feedTab === 'clipboard' &&
                (clipboardLogs.length === 0 ? (
                  <div className="md:col-span-2 xl:col-span-3 p-6 text-xs font-mono text-[#8C96A6] text-center bg-[#0D1015] border border-[#222B38] rounded-lg">
                    No clipboard entries
                  </div>
                ) : (
                  clipboardLogs.slice(0, 6).map((c, idx) => (
                    <div
                      key={`${c.id || c.ts}-${idx}`}
                      className="px-3 py-2.5 rounded-lg border border-[#222B38] bg-[#0D1015] flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-[9px] font-mono text-[#8C96A6]">
                          <span className={c.direction === 'in' ? 'text-[#45D6FF]' : 'text-[#34D399]'}>
                            {c.direction === 'in' ? 'PHONE → WEB' : 'WEB → PHONE'}
                          </span>{' '}
                          · {formatDateTime(c.ts)}
                        </div>
                        <div className="text-xs font-mono text-[#E8EDF4] truncate">{c.text}</div>
                      </div>
                      <CopyButton value={c.text} />
                    </div>
                  ))
                ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
