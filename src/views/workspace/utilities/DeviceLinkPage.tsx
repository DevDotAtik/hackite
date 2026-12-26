'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AppWindow,
  Bell,
  Check,
  CheckCircle2,
  Clipboard,
  Clock,
  Database,
  Download,
  ExternalLink,
  Globe,
  HardDrive,
  Image as ImageIcon,
  LayoutDashboard,
  Link2,
  Loader2,
  Lock,
  MapPin,
  MessageCircle,
  MessageSquare,
  Monitor,
  Pencil,
  Phone,
  PhoneIncoming,
  Plus,
  QrCode,
  Radio,
  RefreshCw,
  Search,
  Send,
  Sliders,
  Smartphone,
  Terminal,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { CopyButton } from '@/components/ui/CopyButton';
import { QrCodeSvg } from '@/components/ui/QrCodeSvg';
import { arrayBufferToBase64 } from '@/lib/deviceLink/client';
import { useAirLink } from '@/context/AirLinkContext';
import { useWorkbench } from '@/context/WorkbenchContext';
import type {
  DeviceFileEntry,
  FilesListResult,
  StorageRootEntry,
} from '@/lib/deviceLink/protocol';
import { AirLinkAppsPanel } from './airlink/AirLinkAppsPanel';
import { AirLinkAutomationPanel } from './airlink/AirLinkAutomationPanel';
import { AirLinkCallLogsPanel } from './airlink/AirLinkCallLogsPanel';
import { AirLinkContactsPanel } from './airlink/AirLinkContactsPanel';
import { AirLinkDateDeleteControl } from './airlink/AirLinkDateDeleteControl';
import { AirLinkFileExplorer } from './airlink/AirLinkFileExplorer';
import { AirLinkGalleryPanel } from './airlink/AirLinkGalleryPanel';
import { AirLinkLocationPanel } from './airlink/AirLinkLocationPanel';
import { AirLinkMediaPanel } from './airlink/AirLinkMediaPanel';
import { AirLinkMessagesPanel } from './airlink/AirLinkMessagesPanel';
import { AirLinkOverviewPanel } from './airlink/AirLinkOverviewPanel';
import { AirLinkPhoneSettingsPanel } from './airlink/AirLinkPhoneSettingsPanel';
import { AirLinkSensorsPanel } from './airlink/AirLinkSensorsPanel';
import { AirLinkTerminalPanel } from './airlink/AirLinkTerminalPanel';
import { AirLinkWellbeingPanel } from './airlink/AirLinkWellbeingPanel';
import { AirLinkWhatsAppPanel } from './airlink/AirLinkWhatsAppPanel';
import { formatBytes, formatDateTime, formatLastSeen, formatTime } from './airlink/airlinkHelpers';

type SectionId =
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
  | 'automation'
  | 'activity';

export const DeviceLinkPage: React.FC = () => {
  const { pushToast } = useWorkbench();
  const notify = (msg: string, kind: 'ok' | 'info' = 'ok') =>
    pushToast(msg, kind === 'ok' ? 'success' : 'info');

  const {
    client,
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
    contacts,
    voiceRecordings,
    locationHistory,
    currentLocation,
    locationBusy,
    lostMode,
    captureLocation,
    loadRelayInfo,
    loadSavedDevices,
    loadDeviceHistory,
    handleRelayAction,
    createPairingRoom,
    attachSavedDevice,
    detachDevice,
    renameSavedDevice,
    deleteSavedDevice,
    refreshTelemetry,
    loadNotifications,
    loadCallLogs,
    loadContacts,
    captureScreenshot,
    apkStatus,
    apkBuilding,
    loadApkStatus,
    buildCompanionApk,
    automationRules,
    auditLogs,
    relayHealth,
    relayHealthBusy,
    keepAliveEnabled,
    setKeepAliveEnabled,
    checkRelayHealth,
    wakeAndReconnectRelay,
    hasSessionPin,
    isSessionLocked,
    lockSessionNow,
    unlockSession,
    touchSessionActivity,
    activeWhatsAppCall,
  } = useAirLink();

  const [section, setSection] = useState<SectionId>('dashboard');
  const [pinUnlockInput, setPinUnlockInput] = useState('');
  const [pinUnlockError, setPinUnlockError] = useState(false);
  const [mediaStartMode, setMediaStartMode] = useState<'screen' | 'camera' | 'audio'>('screen');
  const [quickBusy, setQuickBusy] = useState(false);
  const [editingAliasId, setEditingAliasId] = useState<string | null>(null);
  const [aliasDraft, setAliasDraft] = useState('');

  // File manager state
  const [currentPath, setCurrentPath] = useState('/sdcard');
  const [parentPath, setParentPath] = useState<string | null>(null);
  const [rootPath, setRootPath] = useState('/sdcard');
  const [storageRoots, setStorageRoots] = useState<StorageRootEntry[]>([]);
  const [fileEntries, setFileEntries] = useState<DeviceFileEntry[]>([]);
  const [filesBusy, setFilesBusy] = useState(false);

  // Clipboard state
  const [clipboardBusy, setClipboardBusy] = useState(false);
  const [clipboardFilter, setClipboardFilter] = useState('');

  // Global drag-and-drop file & deep-link dropzone state
  const dragCounterRef = useRef(0);
  const [dropActive, setDropActive] = useState(false);
  const [dropTargetMode, setDropTargetMode] = useState<'save' | 'open'>('save');
  const [globalDrops, setGlobalDrops] = useState<
    {
      id: string;
      name: string;
      destPath: string;
      size: number;
      sent: number;
      status: 'uploading' | 'done' | 'error';
      error?: string;
    }[]
  >([]);

  const isAttached = connState === 'paired' && Boolean(device);
  const activeSavedRecord = useMemo(
    () =>
      savedDevices.find((d) => d.deviceId === (attachedDeviceId || selectedDeviceId)) ||
      savedDevices[0] ||
      null,
    [attachedDeviceId, savedDevices, selectedDeviceId]
  );

  const activeDisplayName =
    activeSavedRecord?.alias ||
    device?.name ||
    (device ? `${device.manufacturer} ${device.model}` : null) ||
    activeSavedRecord?.name ||
    'No Device Selected';

  const effectiveTelemetry = telemetry || activeSavedRecord?.lastTelemetry || null;
  const effectiveLocation = currentLocation || locationHistory[0] || activeSavedRecord?.lastLocation || null;
  const effectiveLostMode = lostMode || Boolean(activeSavedRecord?.lostMode);
  const isOnline = isAttached || Boolean(activeSavedRecord?.online);
  const isScreenActive = telemetry
    ? telemetry.screenOn
    : activeSavedRecord?.online
      ? Boolean(activeSavedRecord.lastScreenOn)
      : false;

  const dirLoadSeqRef = useRef(0);

  const loadDirectory = useCallback(
    async (targetPath?: string) => {
      if (!client || client.getState() !== 'paired') return;
      const seq = ++dirLoadSeqRef.current;
      setFilesBusy(true);
      setErrorBanner(null);
      try {
        const res = await client.call<FilesListResult>(
          'files.list',
          { path: targetPath ?? '', offset: 0, limit: 250 },
          30_000
        );
        if (dirLoadSeqRef.current !== seq) return;
        setCurrentPath(res.path);
        setParentPath(res.parent);
        if (res.rootPath) setRootPath(res.rootPath);
        if (res.roots) setStorageRoots(res.roots);
        setFileEntries(res.entries ?? []);
        setFilesBusy(false);

        // Stream remaining pages in background for massive directories (e.g. DCIM/Camera)
        let hasMore = Boolean(res.hasMore);
        let nextOffset = (res.offset ?? 0) + (res.entries?.length ?? 0);
        while (hasMore && dirLoadSeqRef.current === seq && client.getState() === 'paired') {
          const page = await client.call<FilesListResult>(
            'files.list',
            { path: res.path, offset: nextOffset, limit: 400 },
            30_000
          );
          if (dirLoadSeqRef.current !== seq) return;
          const moreEntries = page.entries ?? [];
          if (moreEntries.length === 0) break;
          setFileEntries((prev) => [...prev, ...moreEntries]);
          hasMore = Boolean(page.hasMore);
          nextOffset += moreEntries.length;
        }
      } catch (err) {
        if (dirLoadSeqRef.current === seq) {
          setErrorBanner(err instanceof Error ? err.message : 'Failed to list device directory');
        }
      } finally {
        if (dirLoadSeqRef.current === seq) {
          setFilesBusy(false);
        }
      }
    },
    [client, setErrorBanner]
  );

  const currentTargetDeviceId = attachedDeviceId || selectedDeviceId || null;

  useEffect(() => {
    setFileEntries([]);
    setCurrentPath('/sdcard');
    setParentPath(null);
  }, [currentTargetDeviceId]);

  useEffect(() => {
    if (isAttached && attachedDeviceId) {
      void loadDirectory('');
    }
  }, [attachedDeviceId, isAttached, loadDirectory]);

  useEffect(() => {
    if (section !== 'clipboard' || !isAttached) return;
    void pullClipboard(true);
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void pullClipboard(true);
      }
    }, 6000);
    return () => clearInterval(timer);
  }, [isAttached, pullClipboard, section]);

  const apkDownloadAbsoluteUrl = useMemo(() => {
    const path = apkStatus?.downloadPath || '/api/device-link/apk?download=1';
    if (typeof window === 'undefined') return path;
    const { origin, hostname, port, protocol } = window.location;
    if ((hostname === '127.0.0.1' || hostname === 'localhost') && relayInfo?.lanIps?.[0]) {
      const portPart = port ? `:${port}` : '';
      return `${protocol}//${relayInfo.lanIps[0]}${portPart}${path}`;
    }
    return `${origin}${path}`;
  }, [apkStatus?.downloadPath, relayInfo?.lanIps]);

  const handleQuickScreenshot = async () => {
    setQuickBusy(true);
    setErrorBanner(null);
    try {
      await captureScreenshot(82, 1080);
      setMediaStartMode('screen');
      setSection('media');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Screenshot failed');
    } finally {
      setQuickBusy(false);
    }
  };

  const handleQuickLocate = async () => {
    setSection('location');
    if (!isAttached) return;
    try {
      await captureLocation(true);
    } catch {
      // error banner already set in context
    }
  };

  const handleCreatePairRoom = async () => {
    setSection('activity');
    await createPairingRoom();
  };

  // Clipboard operations
  const handlePullClipboard = async (forceFocus = false) => {
    setClipboardBusy(true);
    try {
      await pullClipboard(false, forceFocus);
    } finally {
      setClipboardBusy(false);
    }
  };

  const handlePushClipboard = async (openUrl = false) => {
    if (!client || !clipboardDraft.trim()) return;
    setClipboardBusy(true);
    try {
      await client.call('clipboard.set', { text: clipboardDraft, openUrl });
      appendClipboardLog({
        id: `${Date.now()}-push`,
        direction: 'out',
        text: clipboardDraft,
        ts: Date.now(),
      });
      notify(openUrl ? 'Sent & opened URL on device' : 'Pushed to phone clipboard', 'ok');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to push clipboard');
    } finally {
      setClipboardBusy(false);
    }
  };

  const filteredClipboard = useMemo(() => {
    const q = clipboardFilter.trim().toLowerCase();
    if (!q) return clipboardLogs;
    return clipboardLogs.filter((c) => c.text.toLowerCase().includes(q));
  }, [clipboardFilter, clipboardLogs]);

  const storageUsedPct = effectiveTelemetry?.storageTotalBytes
    ? Math.round(
        ((effectiveTelemetry.storageTotalBytes - effectiveTelemetry.storageFreeBytes) /
          effectiveTelemetry.storageTotalBytes) *
          100
      )
    : 0;
  const ramUsedPct = effectiveTelemetry?.ramTotalBytes
    ? Math.round(
        ((effectiveTelemetry.ramTotalBytes - effectiveTelemetry.ramAvailableBytes) /
          effectiveTelemetry.ramTotalBytes) *
          100
      )
    : 0;

  const messageCount = Math.max(messagesHistory.length, notifications.length);
  const targetHistoryDeviceId = attachedDeviceId || selectedDeviceId || activeSavedRecord?.deviceId || null;

  const navGroups: {
    group: string;
    items: { id: SectionId; label: string; icon: React.FC<{ className?: string }>; badge?: string | number }[];
  }[] = [
    {
      group: 'Studio',
      items: [
        { id: 'dashboard', label: 'Overview', icon: LayoutDashboard },
        { id: 'media', label: 'Media & Audio', icon: Monitor, badge: screenshots.length + voiceRecordings.length || undefined },
        { id: 'files', label: 'File Explorer', icon: HardDrive },
        { id: 'gallery', label: 'Gallery', icon: ImageIcon },
        { id: 'terminal', label: 'Terminal & SSH', icon: Terminal, badge: commandLogs.length || undefined },
      ],
    },
    {
      group: 'Data & Comms',
      items: [
        { id: 'messages', label: 'Messages', icon: MessageSquare, badge: messageCount || undefined },
        {
          id: 'whatsapp',
          label: 'WhatsApp Studio',
          icon: MessageCircle,
          badge:
            notifications.filter(
              (n) => n.packageName === 'com.whatsapp' || n.packageName === 'com.whatsapp.w4b'
            ).length || undefined,
        },
        { id: 'calllogs', label: 'Call Logs', icon: Phone, badge: callLogs.length || undefined },
        { id: 'contacts', label: 'Contacts', icon: Users, badge: contacts.length || undefined },
        { id: 'clipboard', label: 'Clipboard', icon: Clipboard, badge: clipboardLogs.length || undefined },
      ],
    },
    {
      group: 'Device',
      items: [
        { id: 'location', label: 'Location & GPS', icon: MapPin, badge: locationHistory.length || undefined },
        { id: 'wellbeing', label: 'Wellbeing', icon: Clock },
        { id: 'apps', label: 'Apps', icon: AppWindow },
        { id: 'sensors', label: 'Radio & Sensors', icon: Radio },
        { id: 'phone-settings', label: 'Phone Settings', icon: Sliders },
        {
          id: 'automation',
          label: 'Automation & Audit',
          icon: Bell,
          badge: automationRules.filter((r) => r.enabled).length || auditLogs.length || undefined,
        },
        { id: 'activity', label: 'Relay & Pairing', icon: Activity, badge: activityLogs.length || undefined },
      ],
    },
  ];
  const navItems = navGroups.flatMap((g) => g.items);

  const handleSelectSection = useCallback(
    (next: SectionId) => {
      setSection(next);
      if (next === 'files' && isAttached && fileEntries.length === 0) void loadDirectory('');
      if (next === 'messages' && isAttached) void loadNotifications();
      if (next === 'calllogs' && isAttached) void loadCallLogs(200, false);
      if (next === 'contacts' && isAttached && contacts.length === 0) void loadContacts(1500, false);
    },
    [contacts.length, fileEntries.length, isAttached, loadCallLogs, loadContacts, loadDirectory, loadNotifications]
  );

  const handleGlobalDrop = useCallback(
    async (e: React.DragEvent<HTMLDivElement>, modeOverride?: 'save' | 'open') => {
      e.preventDefault();
      e.stopPropagation();
      dragCounterRef.current = 0;
      const mode = modeOverride ?? dropTargetMode;
      setDropActive(false);
      setDropTargetMode('save');

      if (!client || connState !== 'paired') {
        setErrorBanner('Connect a device before dropping files or links.');
        return;
      }

      const files = Array.from(e.dataTransfer.files || []);
      if (files.length > 0) {
        const destBase = `${rootPath.replace(/\/+$/, '')}/Download`;
        const chunkSize = 192 * 1024;
        for (let idx = 0; idx < files.length; idx++) {
          const file = files[idx];
          const jobId = `drop-${Date.now()}-${idx}`;
          const destPath = `${destBase}/${file.name}`;
          setGlobalDrops((prev) => [
            { id: jobId, name: file.name, destPath, size: file.size, sent: 0, status: 'uploading' },
            ...prev.slice(0, 5),
          ]);
          try {
            if (file.size === 0) {
              await client.call('files.write_chunk', {
                path: destPath,
                offset: 0,
                dataBase64: '',
                truncate: true,
                finish: true,
              });
            } else {
              let offset = 0;
              while (offset < file.size) {
                const slice = file.slice(offset, offset + chunkSize);
                const buf = await slice.arrayBuffer();
                const nextOffset = offset + slice.size;
                await client.call('files.write_chunk', {
                  path: destPath,
                  offset,
                  dataBase64: arrayBufferToBase64(buf),
                  truncate: offset === 0,
                  finish: nextOffset >= file.size,
                });
                offset = nextOffset;
                setGlobalDrops((prev) =>
                  prev.map((j) => (j.id === jobId ? { ...j, sent: offset } : j))
                );
              }
            }
            setGlobalDrops((prev) =>
              prev.map((j) => (j.id === jobId ? { ...j, status: 'done', sent: file.size } : j))
            );
            notify(`Uploaded ${file.name} to Download/`, 'ok');

            if (mode === 'open') {
              if (file.name.toLowerCase().endsWith('.apk')) {
                await client.call('apps.install_apk', { path: destPath }).catch(() => {});
              } else {
                await client.call('files.open_on_phone', { path: destPath }).catch(() => {});
              }
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Upload failed';
            setGlobalDrops((prev) =>
              prev.map((j) => (j.id === jobId ? { ...j, status: 'error', error: msg } : j))
            );
          }
        }
        return;
      }

      const rawUri =
        e.dataTransfer.getData('text/uri-list') ||
        e.dataTransfer.getData('text/plain') ||
        '';
      const cleanText = rawUri
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l.length > 0 && !l.startsWith('#'));
      if (!cleanText) return;

      const isDeepLink =
        /^(https?:\/\/|tel:|mailto:|geo:|market:\/\/|whatsapp:\/\/|tg:\/\/|intent:\/\/|magnet:)/i.test(
          cleanText
        );
      try {
        await client.call('clipboard.set', { text: cleanText, openUrl: isDeepLink });
        setClipboardDraft(cleanText);
        appendClipboardLog({
          id: `${Date.now()}-drop`,
          direction: 'out',
          text: cleanText,
          ts: Date.now(),
        });
        notify(
          isDeepLink ? 'Opened link on phone' : 'Pushed dropped text to phone clipboard',
          'ok'
        );
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Failed to send dropped link');
      }
    },
    [appendClipboardLog, client, connState, dropTargetMode, notify, rootPath, setClipboardDraft, setErrorBanner]
  );

  return (
    <div
      onMouseMove={touchSessionActivity}
      onKeyDown={touchSessionActivity}
      onDragEnter={(e) => {
        if (isSessionLocked) return;
        e.preventDefault();
        dragCounterRef.current += 1;
        setDropActive(true);
      }}
      onDragOver={(e) => {
        if (isSessionLocked) return;
        e.preventDefault();
      }}
      onDragLeave={(e) => {
        if (isSessionLocked) return;
        e.preventDefault();
        dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
        if (dragCounterRef.current === 0) {
          setDropActive(false);
          setDropTargetMode('save');
        }
      }}
      onDrop={(e) => void handleGlobalDrop(e)}
      className="relative flex-1 w-full min-h-[calc(100dvh-3.5rem)] lg:min-h-0 lg:h-full bg-[#090B0F] overflow-hidden flex flex-col"
    >
      {isSessionLocked && (
        <div className="absolute inset-0 z-50 bg-[#07080B]/95 backdrop-blur-md flex items-center justify-center p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const ok = unlockSession(pinUnlockInput);
              if (!ok) {
                setPinUnlockError(true);
              } else {
                setPinUnlockError(false);
                setPinUnlockInput('');
              }
            }}
            className="w-full max-w-xs rounded-xl border border-[#222B38] bg-[#11151C] p-6 space-y-4 text-center font-mono"
          >
            <div className="w-11 h-11 mx-auto rounded-full border border-[#F5C451]/40 bg-[#F5C451]/10 flex items-center justify-center text-[#F5C451]">
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-semibold text-[#E8EDF4]">AirLink Session Locked</div>
              <div className="text-[11px] text-[#8C96A6] mt-1">Enter PIN to unlock studio</div>
            </div>
            <input
              type="password"
              value={pinUnlockInput}
              onChange={(e) => {
                setPinUnlockInput(e.target.value);
                setPinUnlockError(false);
              }}
              placeholder="PIN..."
              autoFocus
              className="w-full bg-[#07080B] border border-[#222B38] focus:border-[#34D399] rounded-[3px] px-3 py-2 text-center text-sm tracking-[0.3em] text-[#E8EDF4] focus:outline-none"
            />
            {pinUnlockError && <div className="text-[11px] text-[#FF8A8A]">Incorrect PIN</div>}
            <button
              type="submit"
              className="w-full py-2 rounded-[3px] bg-[#34D399] text-[#07080B] text-xs font-semibold hover:bg-[#6EE7B7] cursor-pointer"
            >
              Unlock
            </button>
          </form>
        </div>
      )}
      {/* STUDIO HEADER BAR */}
      <header
        className={`border-b border-[#1F2733] bg-[#10141B] px-4 py-3 flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0 ${
          section === 'dashboard' ? 'hidden md:flex' : 'flex'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-lg border border-[#34D399]/35 bg-[#34D399]/10 flex items-center justify-center text-[#34D399] shrink-0">
            <Smartphone className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-sm sm:text-base font-semibold text-[#E8EDF4] truncate">
                {activeDisplayName}
              </h1>
              <span
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-mono rounded-full border ${
                  !isOnline
                    ? 'border-[#222B38] bg-[#0D1015] text-[#8C96A6]'
                    : isScreenActive
                      ? 'border-[#4ADE80]/40 bg-[#4ADE80]/10 text-[#4ADE80]'
                      : 'border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF]'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    !isOnline
                      ? 'bg-[#8C96A6]/50'
                      : isScreenActive
                        ? 'bg-[#4ADE80] animate-pulse'
                        : 'bg-[#45D6FF]'
                  }`}
                />
                <span>{!isOnline ? 'Offline' : isScreenActive ? 'Live · Screen On' : 'Online · Idle'}</span>
              </span>
              {device && (
                <span className="hidden sm:inline-block px-2 py-0.5 text-[10px] font-mono rounded-full border border-[#222B38] bg-[#0D1015] text-[#8C96A6]">
                  Android {device.androidVersion}
                  {pingMs !== null && isAttached ? ` · ${pingMs}ms` : ''}
                </span>
              )}
            </div>
            <div className="text-[11px] font-mono text-[#8C96A6] truncate mt-0.5">
              {statusNote || 'AirLink Device Studio'}
            </div>
          </div>
        </div>

        {/* Focused Studio Primary Actions */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={quickBusy || locationBusy}
            onClick={() => void handleQuickLocate()}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-md border cursor-pointer transition-colors ${
              effectiveLostMode
                ? 'border-[#FF5A5A]/50 bg-[#FF5A5A]/15 text-[#FF8A8A]'
                : 'border-[#222B38] bg-[#0D1015] text-[#45D6FF] hover:border-[#45D6FF]/50'
            }`}
          >
            {locationBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <MapPin className="w-3.5 h-3.5" />}
            <span>{effectiveLostMode ? 'Lost Mode' : 'Locate'}</span>
          </button>
          <button
            type="button"
            disabled={!isAttached || quickBusy}
            onClick={() => void handleQuickScreenshot()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-md bg-[#34D399] text-[#07080B] font-semibold hover:bg-[#6EE7B7] disabled:opacity-35 cursor-pointer transition-colors"
          >
            {quickBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImageIcon className="w-3.5 h-3.5" />}
            <span>Screenshot</span>
          </button>
          <button
            type="button"
            onClick={() => void handleCreatePairRoom()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-md border border-[#222B38] bg-[#0D1015] text-[#E8EDF4] hover:border-[#34D399]/50 cursor-pointer transition-colors"
          >
            <QrCode className="w-3.5 h-3.5 text-[#34D399]" />
            <span>Pair</span>
          </button>
          {hasSessionPin && (
            <button
              type="button"
              onClick={lockSessionNow}
              title="Lock AirLink session"
              className="p-2 rounded-md border border-[#222B38] bg-[#0D1015] text-[#F5C451] hover:border-[#F5C451]/50 cursor-pointer transition-colors"
            >
              <Lock className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              void loadRelayInfo();
              void loadSavedDevices();
              if (targetHistoryDeviceId) void loadDeviceHistory(targetHistoryDeviceId);
              if (isAttached) void refreshTelemetry();
            }}
            title="Sync telemetry, devices, and history"
            className="p-2 rounded-md border border-[#222B38] bg-[#0D1015] text-[#8C96A6] hover:text-[#E8EDF4] cursor-pointer transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${telemetryBusy ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </header>

      {/* STUDIO BODY: SIDEBAR + STAGE */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
        {/* MOBILE / TABLET COMPACT STRIP */}
        <div
          className={`lg:hidden border-b border-[#1F2733] bg-[#0D1015] px-3 py-2 space-y-2 shrink-0 ${
            section === 'dashboard' ? 'hidden md:block' : ''
          }`}
        >
          {savedDevices.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {savedDevices.map((sd) => {
                const selected = (attachedDeviceId || selectedDeviceId) === sd.deviceId;
                const attached = connState === 'paired' && attachedDeviceId === sd.deviceId;
                const name = sd.alias || sd.name || `${sd.manufacturer} ${sd.model}`;
                const activeScreen = sd.online && sd.lastScreenOn;
                return (
                  <button
                    key={sd.deviceId}
                    type="button"
                    onClick={() => {
                      setSelectedDeviceId(sd.deviceId);
                      if (sd.online && !attached) void attachSavedDevice(sd.deviceId);
                    }}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-mono whitespace-nowrap cursor-pointer shrink-0 ${
                      selected
                        ? 'border-[#34D399]/60 bg-[#34D399]/15 text-[#34D399]'
                        : 'border-[#222B38] bg-[#11151C] text-[#E8EDF4]'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        !sd.online ? 'bg-[#8C96A6]/50' : activeScreen ? 'bg-[#4ADE80]' : 'bg-[#45D6FF]'
                      }`}
                    />
                    <span className="truncate max-w-[140px]">{name}</span>
                  </button>
                );
              })}
            </div>
          )}
          <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectSection(item.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-[11px] font-mono whitespace-nowrap cursor-pointer shrink-0 ${
                    active
                      ? 'border-[#34D399]/55 bg-[#34D399]/15 text-[#34D399]'
                      : 'border-[#222B38] bg-[#11151C] text-[#8C96A6] hover:text-[#E8EDF4]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* STUDIO DESKTOP SIDEBAR */}
        <aside className="hidden lg:flex lg:w-52 xl:w-56 shrink-0 border-r border-[#222B38] bg-[#0D1015] p-2.5 space-y-4 flex-col min-h-0 overflow-y-auto">
          {/* Device Switcher */}
          <div className="space-y-2">
            <div className="flex items-center justify-between px-1.5">
              <span className="text-[10px] font-mono uppercase tracking-[0.14em] text-[#8C96A6]">
                Devices ({savedDevices.filter((d) => d.online).length}/{savedDevices.length})
              </span>
              <button
                type="button"
                onClick={() => void handleCreatePairRoom()}
                className="text-[10px] font-mono text-[#34D399] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
              >
                <Plus className="w-3 h-3" /> Pair
              </button>
            </div>

            {savedDevicesLoading && savedDevices.length === 0 ? (
              <div className="px-2 py-2.5 text-[11px] font-mono text-[#8C96A6] flex items-center gap-2">
                <Loader2 className="w-3 h-3 animate-spin" />
                <span>Loading devices...</span>
              </div>
            ) : savedDevices.length === 0 ? (
              <div className="p-3 rounded-lg border border-[#222B38] bg-[#11151C] text-[11px] font-mono text-[#8C96A6]">
                No paired devices yet.
              </div>
            ) : (
              <div className="space-y-1.5 max-h-44 overflow-y-auto">
                {savedDevices.map((sd) => {
                  const selected = (attachedDeviceId || selectedDeviceId) === sd.deviceId;
                  const attached = connState === 'paired' && attachedDeviceId === sd.deviceId;
                  const name = sd.alias || sd.name || `${sd.manufacturer} ${sd.model}`;
                  const activeScreen = sd.online && sd.lastScreenOn;
                  return (
                    <button
                      key={sd.deviceId}
                      type="button"
                      onClick={() => {
                        setSelectedDeviceId(sd.deviceId);
                        if (sd.online && !attached) void attachSavedDevice(sd.deviceId);
                      }}
                      className={`w-full text-left px-2.5 py-2 rounded-lg border transition-colors cursor-pointer space-y-0.5 ${
                        selected
                          ? 'border-[#34D399]/50 bg-[#34D399]/10'
                          : 'border-[#1F2733] bg-[#11151C] hover:border-[#2C3645]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#E8EDF4] truncate">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              !sd.online ? 'bg-[#8C96A6]/40' : activeScreen ? 'bg-[#4ADE80]' : 'bg-[#45D6FF]'
                            }`}
                          />
                          <span className="truncate">{name}</span>
                        </span>
                        <span className="text-[10px] font-mono text-[#8C96A6] shrink-0">
                          {sd.lastTelemetry ? `${sd.lastTelemetry.batteryLevel}%` : ''}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[10px] font-mono text-[#8C96A6]">
                        <span>{!sd.online ? 'Offline' : activeScreen ? 'Active' : 'Idle'}</span>
                        <span className={attached ? 'text-[#34D399]' : ''}>
                          {attached ? 'LIVE' : formatLastSeen(sd.lastSeenAt)}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Grouped Navigation */}
          <nav aria-label="AirLink studio modules" className="space-y-4 flex-1">
            {navGroups.map((grp) => (
              <div key={grp.group} className="space-y-1">
                <div className="px-2 text-[10px] font-mono uppercase tracking-[0.14em] text-[#6B7D72]">
                  {grp.group}
                </div>
                {grp.items.map((item) => {
                  const Icon = item.icon;
                  const active = section === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSelectSection(item.id)}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md border text-xs font-mono transition-colors cursor-pointer ${
                        active
                          ? 'border-[#34D399]/35 bg-[#34D399]/12 text-[#34D399]'
                          : 'border-transparent text-[#94A69B] hover:text-[#E8EDF4] hover:bg-[#161B24]'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2 truncate">
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {item.badge !== undefined && (
                        <span className="px-1.5 py-0.2 text-[9px] rounded-full bg-[#07080B] border border-[#1F2733] text-[#8C96A6] shrink-0">
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>

          {/* Compact Infrastructure Strip */}
          <div className="p-2.5 rounded-lg border border-[#1F2733] bg-[#10141B] space-y-1.5 text-[10px] font-mono">
            <div className="flex items-center justify-between">
              <span className="text-[#8C96A6]">Relay</span>
              <span className={relayInfo?.tunnelStatus === 'online' ? 'text-[#4ADE80]' : 'text-[#F5C451]'}>
                {relayInfo?.tunnelStatus?.toUpperCase() || 'OFFLINE'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#8C96A6]">Database</span>
              <span className={relayInfo?.mongoConnected ? 'text-[#34D399]' : 'text-[#8C96A6]'}>
                {relayInfo?.mongoConnected ? 'CONNECTED' : 'OFFLINE'}
              </span>
            </div>
          </div>
        </aside>

        {/* MAIN STUDIO STAGE */}
        <div
          className={`flex-1 space-y-4 min-w-0 min-h-0 flex flex-col ${
            section === 'dashboard'
              ? 'p-0 md:p-4 xl:p-5 overflow-hidden md:overflow-y-auto'
              : 'p-3 sm:p-4 xl:p-5 overflow-y-auto'
          }`}
        >
          {/* GLOBAL INCOMING WHATSAPP CALL BANNER */}
          {activeWhatsAppCall && isAttached && (
            <div className="mx-3 mt-3 md:mx-0 md:mt-0 rounded-[4px] border border-[#4ADE80]/60 bg-[#0D1A14] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-full bg-[#4ADE80]/20 border border-[#4ADE80]/50 flex items-center justify-center shrink-0">
                  <PhoneIncoming className="w-4 h-4 text-[#4ADE80] animate-pulse" />
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-mono font-semibold text-[#4ADE80] truncate">
                    {activeWhatsAppCall.title || 'WhatsApp Call'}
                  </div>
                  <div className="text-[11px] font-mono text-[#E8EDF4] truncate">
                    {activeWhatsAppCall.text || 'Incoming WhatsApp Call'}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {(activeWhatsAppCall.actionItems ?? []).map((act) => {
                  const isDecline = /decline|reject|hang up|end/i.test(act.title);
                  const isAnswer = /answer|accept/i.test(act.title);
                  return (
                    <button
                      key={act.index}
                      type="button"
                      onClick={() => {
                        if (!client) return;
                        void client
                          .call('notifications.action', {
                            key: activeWhatsAppCall.key,
                            actionIndex: act.index,
                          })
                          .then(() => notify(`WhatsApp call: ${act.title}`, 'ok'))
                          .catch((err) =>
                            setErrorBanner(err instanceof Error ? err.message : 'Call action failed')
                          );
                      }}
                      className={`px-2.5 py-1 text-[11px] font-mono rounded-[3px] font-semibold cursor-pointer ${
                        isDecline
                          ? 'bg-[#FF5A5A]/20 border border-[#FF5A5A]/60 text-[#FF8A8A] hover:bg-[#FF5A5A]/30'
                          : isAnswer
                          ? 'bg-[#4ADE80] text-[#07080B] hover:bg-[#6EE7B7]'
                          : 'border border-[#222B38] bg-[#11151C] text-[#E8EDF4]'
                      }`}
                    >
                      {act.title}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => {
                    if (!client) return;
                    void client
                      .call('notifications.open', { key: activeWhatsAppCall.key })
                      .catch((err) =>
                        setErrorBanner(err instanceof Error ? err.message : 'Failed to open call')
                      );
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono rounded-[3px] border border-[#45D6FF]/50 bg-[#45D6FF]/15 text-[#45D6FF] cursor-pointer"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>Open</span>
                </button>
              </div>
            </div>
          )}

          {/* SECTION 1: STUDIO OVERVIEW & ANDROID HOME SCREEN */}
          {section === 'dashboard' && (
            <AirLinkOverviewPanel
              activeDisplayName={activeDisplayName}
              activeSavedRecord={activeSavedRecord}
              effectiveTelemetry={effectiveTelemetry}
              effectiveLocation={effectiveLocation}
              effectiveLostMode={effectiveLostMode}
              isOnline={isOnline}
              isScreenActive={isScreenActive}
              storageUsedPct={storageUsedPct}
              ramUsedPct={ramUsedPct}
              quickBusy={quickBusy}
              clipboardBusy={clipboardBusy}
              onNavigate={handleSelectSection}
              onOpenMedia={(mode) => {
                setMediaStartMode(mode);
                setSection('media');
              }}
              onQuickLocate={() => void handleQuickLocate()}
              onQuickScreenshot={() => void handleQuickScreenshot()}
              onCreatePairRoom={() => void handleCreatePairRoom()}
              onPullClipboard={(forceFocus) => void handlePullClipboard(forceFocus)}
              onPushClipboard={(openUrl) => void handlePushClipboard(openUrl)}
            />
          )}

          {/* SECTION 2: LOCATION & ANTI-THEFT RECOVERY */}
          {section === 'location' && <AirLinkLocationPanel />}

          {/* SECTION 2B: DIGITAL WELLBEING & LIVE FOREGROUND APP */}
          {section === 'wellbeing' && <AirLinkWellbeingPanel />}

          {/* SECTION 3: SCREEN, CAMERA & VOICE RECORDER */}
          {section === 'media' && (
            <AirLinkMediaPanel defaultMode={mediaStartMode} />
          )}

          {/* SECTION 3: ANDROID TERMINAL / COMMAND RUNNER */}
          {section === 'terminal' && <AirLinkTerminalPanel />}

          {/* SECTION 4: DETAILED MESSAGES & ALERTS */}
          {section === 'messages' && <AirLinkMessagesPanel />}

          {/* SECTION 4A: WHATSAPP STUDIO */}
          {section === 'whatsapp' && <AirLinkWhatsAppPanel />}

          {/* SECTION 4B: CALL LOGS INSPECTOR */}
          {section === 'calllogs' && <AirLinkCallLogsPanel />}

          {/* SECTION 4C: CONTACTS DIRECTORY */}
          {section === 'contacts' && <AirLinkContactsPanel />}

          {/* SECTION 5: MONGODB CLIPBOARD VAULT */}
          {section === 'clipboard' && (
            <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-5 rounded-[4px] border border-[#222B38] bg-[#11151C] p-4 space-y-3 flex flex-col">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-mono uppercase tracking-wider text-[#E8EDF4]">
                    Shared Clipboard &amp; URL Push
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handlePullClipboard(true)}
                      disabled={!isAttached || clipboardBusy}
                      title="Briefly focus app on phone to capture latest clipboard and close instantly"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono rounded-[3px] border border-[#34D399]/40 bg-[#34D399]/10 text-[#34D399] hover:bg-[#34D399]/20 disabled:opacity-40 cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${clipboardBusy ? 'animate-spin' : ''}`} />
                      <span>Refresh</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handlePullClipboard(false)}
                      disabled={!isAttached || clipboardBusy}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[#45D6FF] hover:border-[#45D6FF]/50 disabled:opacity-40 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Pull Phone</span>
                    </button>
                  </div>
                </div>

                <div
                  className={`px-2.5 py-2 rounded-[3px] border text-[11px] font-mono ${
                    effectiveTelemetry?.permissions?.clipboardIme
                      ? 'border-[#34D399]/40 bg-[#34D399]/10 text-[#34D399]'
                      : 'border-[#222B38] bg-[#0D1015] text-[#8C96A6]'
                  }`}
                >
                  {effectiveTelemetry?.permissions?.clipboardIme
                    ? 'AUTO SYNC IME ACTIVE · Phone copies sync automatically with date & time.'
                    : clipboardBlockedReason || 'Android 10+ background sync requires AirLink Clipboard Keyboard.'}
                </div>

                <textarea
                  rows={7}
                  value={clipboardDraft}
                  onChange={(e) => setClipboardDraft(e.target.value)}
                  placeholder="Paste text, commands, OTPs, or https:// URLs to send to your Android device..."
                  className="w-full bg-[#07080B] border border-[#222B38] focus:border-[#34D399]/60 rounded-[3px] p-3 text-xs font-mono text-[#E8EDF4]"
                />

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handlePushClipboard(false)}
                    disabled={!isAttached || clipboardBusy || !clipboardDraft.trim()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-[3px] bg-[#34D399] text-[#07080B] font-semibold hover:bg-[#6EE7B7] disabled:opacity-40 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Push to Phone</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handlePushClipboard(true)}
                    disabled={!isAttached || clipboardBusy || !clipboardDraft.trim()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-[3px] border border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF] hover:bg-[#45D6FF]/20 disabled:opacity-40 cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open URL</span>
                  </button>
                  <CopyButton value={clipboardDraft} />
                </div>
              </div>

              <div className="lg:col-span-7 rounded-[4px] border border-[#222B38] bg-[#11151C] p-4 space-y-3 flex flex-col min-h-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Database className="w-4 h-4 text-[#34D399]" />
                    <span className="text-xs font-mono uppercase tracking-wider text-[#E8EDF4]">
                      MongoDB Clipboard History ({filteredClipboard.length})
                    </span>
                  </div>
                  {targetHistoryDeviceId && clipboardLogs.length > 0 && (
                    <AirLinkDateDeleteControl
                      deviceId={targetHistoryDeviceId}
                      kind="clipboard"
                      label="Delete by Date"
                    />
                  )}
                </div>

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#8C96A6] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={clipboardFilter}
                    onChange={(e) => setClipboardFilter(e.target.value)}
                    placeholder="Search saved clipboard entries..."
                    className="w-full bg-[#07080B] border border-[#222B38] rounded-[3px] pl-8 pr-2.5 py-1.5 text-xs font-mono text-[#E8EDF4]"
                  />
                </div>

                <div className="flex-1 min-h-[240px] space-y-2 overflow-y-auto pr-0.5">
                  {filteredClipboard.length === 0 ? (
                    <div className="text-xs font-mono text-[#8C96A6] py-8 text-center border border-[#222B38] rounded-[3px] bg-[#0D1015]">
                      No clipboard entries stored in MongoDB yet.
                    </div>
                  ) : (
                    filteredClipboard.map((item) => (
                      <div
                        key={item.id}
                        className="p-3 rounded-[3px] border border-[#222B38] bg-[#0D1015] space-y-1.5"
                      >
                        <div className="flex items-center justify-between text-[10px] font-mono">
                          <span className={item.direction === 'in' ? 'text-[#45D6FF]' : 'text-[#34D399]'}>
                            {item.direction === 'in' ? 'ANDROID → MONGODB' : 'WEB → ANDROID'}
                          </span>
                          <div className="flex items-center gap-2">
                            <span className="text-[#8C96A6]">{formatDateTime(item.ts)}</span>
                            <button
                              type="button"
                              onClick={() => setClipboardDraft(item.text)}
                              className="text-[#45D6FF] hover:underline cursor-pointer"
                            >
                              Load
                            </button>
                            <CopyButton value={item.text} />
                          </div>
                        </div>
                        <div className="text-xs font-mono text-[#E8EDF4] whitespace-pre-wrap break-all">
                          {item.text}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {/* SECTION 6: FILE EXPLORER */}
          {section === 'files' && (
            <AirLinkFileExplorer
              client={client}
              isAttached={isAttached}
              currentPath={currentPath}
              parentPath={parentPath}
              rootPath={rootPath}
              storageRoots={storageRoots}
              fileEntries={fileEntries}
              filesBusy={filesBusy}
              loadDirectory={loadDirectory}
              setErrorBanner={setErrorBanner}
              notify={notify}
            />
          )}

          {/* SECTION 6B: MEDIASTORE PHOTO & VIDEO GALLERY */}
          {section === 'gallery' && <AirLinkGalleryPanel />}

          {/* SECTION 7: APPS LAUNCHER, INSPECTOR & APK INSTALLER */}
          {section === 'apps' && <AirLinkAppsPanel />}

          {/* SECTION 7A: RADIO & SENSORS */}
          {section === 'sensors' && <AirLinkSensorsPanel />}

          {/* SECTION 7B: PHONE SETTINGS */}
          {section === 'phone-settings' && <AirLinkPhoneSettingsPanel />}

          {/* SECTION 7C: AUTOMATION, SCHEDULES & SECURITY AUDIT */}
          {section === 'automation' && <AirLinkAutomationPanel />}

          {/* SECTION 8: ACTIVITY TIMELINE, SAVED DEVICES & RELAY/QR PAIRING */}
          {section === 'activity' && (
            <div className="space-y-4">
              {/* Relay & Tunnel Controls */}
              <div className="rounded-[4px] border border-[#222B38] bg-[#11151C] p-4 space-y-3">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-mono uppercase tracking-wider text-[#E8EDF4]">
                        Relay Server &amp; Any-Network WSS Tunnel
                      </span>
                      <span
                        className={`px-1.5 py-0.5 text-[9px] font-mono rounded-[2px] border ${
                          relayInfo?.tunnelStatus === 'online'
                            ? 'border-[#4ADE80]/40 bg-[#4ADE80]/10 text-[#4ADE80]'
                            : 'border-[#F5C451]/40 bg-[#F5C451]/10 text-[#F5C451]'
                        }`}
                      >
                        {relayInfo?.tunnelStatus?.toUpperCase() || 'OFFLINE'}
                      </span>
                    </div>
                    {relayInfo?.tunnelError && (
                      <p className="text-[11px] font-mono text-[#FF8A8A] mt-1">{relayInfo.tunnelError}</p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {!relayInfo?.relayRunning && (
                      <button
                        type="button"
                        disabled={relayActionBusy}
                        onClick={() => void handleRelayAction('start_relay')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-[3px] border border-[#45D6FF]/50 bg-[#45D6FF]/15 text-[#45D6FF] cursor-pointer"
                      >
                        <Globe className="w-3.5 h-3.5" />
                        <span>Start Relay + Tunnel</span>
                      </button>
                    )}
                    {relayInfo?.relayRunning && relayInfo.tunnelStatus !== 'online' && (
                      <button
                        type="button"
                        disabled={relayActionBusy}
                        onClick={() => void handleRelayAction('start_tunnel')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-[3px] border border-[#45D6FF]/50 bg-[#45D6FF]/15 text-[#45D6FF] cursor-pointer"
                      >
                        <Globe className="w-3.5 h-3.5" />
                        <span>Enable WSS Tunnel</span>
                      </button>
                    )}
                    <input
                      type="text"
                      value={wsUrl}
                      onChange={(e) => setWsUrl(e.target.value, true)}
                      className="w-64 bg-[#07080B] border border-[#222B38] rounded-[3px] px-2.5 py-1.5 text-xs font-mono text-[#E8EDF4]"
                    />
                    <button
                      type="button"
                      onClick={() => void createPairingRoom()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-[3px] bg-[#34D399] text-[#07080B] font-semibold cursor-pointer"
                    >
                      <QrCode className="w-3.5 h-3.5" />
                      <span>{roomInfo ? 'New PIN' : 'Generate QR'}</span>
                    </button>
                  </div>
                </div>

                {relayInfo && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[#222B38]/60">
                    {relayInfo.publicWsUrl && (
                      <button
                        type="button"
                        onClick={() => setWsUrl(relayInfo.publicWsUrl!, false)}
                        className={`px-2 py-0.5 text-[10px] font-mono rounded-[2px] border cursor-pointer ${
                          wsUrl === relayInfo.publicWsUrl
                            ? 'border-[#34D399]/60 bg-[#34D399]/15 text-[#34D399]'
                            : 'border-[#222B38] bg-[#0D1015] text-[#8C96A6]'
                        }`}
                      >
                        {relayInfo.publicWsUrl} (Any Network)
                      </button>
                    )}
                    {relayInfo.lanIps.map((ip, idx) => {
                      const c = `ws://${ip}:${relayInfo.relayPort}`;
                      return (
                        <button
                          key={`${ip}-${idx}`}
                          type="button"
                          onClick={() => setWsUrl(c, true)}
                          className={`px-2 py-0.5 text-[10px] font-mono rounded-[2px] border cursor-pointer ${
                            wsUrl === c
                              ? 'border-[#34D399]/50 bg-[#34D399]/10 text-[#34D399]'
                              : 'border-[#222B38] bg-[#0D1015] text-[#8C96A6]'
                          }`}
                        >
                          {c} (LAN)
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Relay Cold-Start Keep-Alive & HTTP /health Monitor */}
                <div className="pt-2 border-t border-[#222B38]/60 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[#8C96A6]">HTTP /health:</span>
                    {relayHealth ? (
                      <span
                        className={`px-2 py-0.5 rounded-[2px] border ${
                          relayHealth.ok
                            ? 'border-[#4ADE80]/40 bg-[#4ADE80]/10 text-[#4ADE80]'
                            : 'border-[#FF5A5A]/40 bg-[#FF5A5A]/10 text-[#FF8A8A]'
                        }`}
                      >
                        {relayHealth.statusText} · {relayHealth.latencyMs}ms
                        {typeof relayHealth.persistentOnline === 'number'
                          ? ` · ${relayHealth.persistentOnline} online`
                          : ''}
                      </span>
                    ) : (
                      <span className="text-[#8C96A6]">Not checked</span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={relayHealthBusy}
                      onClick={() => void checkRelayHealth(wsUrl)}
                      className="px-2.5 py-1 rounded-[2px] border border-[#222B38] bg-[#0D1015] text-[#E8EDF4] hover:border-[#45D6FF]/50 cursor-pointer"
                    >
                      {relayHealthBusy ? 'Checking...' : 'Check /health'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void wakeAndReconnectRelay()}
                      className="px-2.5 py-1 rounded-[2px] border border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF] cursor-pointer"
                    >
                      Wake &amp; Reconnect
                    </button>
                    <button
                      type="button"
                      onClick={() => setKeepAliveEnabled(!keepAliveEnabled)}
                      className={`px-2.5 py-1 rounded-[2px] border cursor-pointer ${
                        keepAliveEnabled
                          ? 'border-[#34D399]/50 bg-[#34D399]/15 text-[#34D399]'
                          : 'border-[#222B38] bg-[#0D1015] text-[#8C96A6]'
                      }`}
                    >
                      Keep-Alive {keepAliveEnabled ? 'ON (4m)' : 'OFF'}
                    </button>
                  </div>
                </div>
              </div>

              {/* Website-Built Auto-Connect APK Builder */}
              <div className="rounded-[4px] border border-[#34D399]/30 bg-[#11151C] p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
                <div className="lg:col-span-8 space-y-2.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-mono uppercase tracking-wider text-[#34D399] font-semibold">
                      Build &amp; Download Auto-Connect APK
                    </span>
                    <span
                      className={`px-1.5 py-0.5 text-[9px] font-mono rounded-[2px] border ${
                        apkBuilding
                          ? 'border-[#F5C451]/40 bg-[#F5C451]/10 text-[#F5C451]'
                          : apkStatus?.exists
                            ? 'border-[#4ADE80]/40 bg-[#4ADE80]/10 text-[#4ADE80]'
                            : 'border-[#222B38] bg-[#0D1015] text-[#8C96A6]'
                      }`}
                    >
                      {apkBuilding ? 'BUILDING...' : apkStatus?.exists ? 'SIGNED DEBUG APK READY' : 'NOT BUILT YET'}
                    </span>
                    {apkStatus?.sizeBytes ? (
                      <span className="text-[10px] font-mono text-[#8C96A6]">
                        {formatBytes(apkStatus.sizeBytes)}
                        {apkStatus.updatedAt ? ` · ${formatDateTime(apkStatus.updatedAt)}` : ''}
                      </span>
                    ) : null}
                  </div>
                  <p className="text-xs text-[#8C96A6] leading-relaxed">
                    Compiles <code className="text-[#E8EDF4]">android-companion</code> right from this server and embeds the active relay URL, all LAN fallback URLs, website bootstrap URL, and your relay enrollment key so opening the installed app auto-connects immediately.
                  </p>

                  {apkStatus?.bakedConfig && (
                    <div className="p-2.5 rounded-[3px] border border-[#222B38] bg-[#07080B] space-y-1 text-[11px] font-mono">
                      <div className="truncate">
                        <span className="text-[#8C96A6]">Primary Endpoint: </span>
                        <span className="text-[#45D6FF]">{apkStatus.bakedConfig.wsUrl}</span>
                      </div>
                      <div className="text-[#8C96A6] truncate">
                        Fallbacks: {apkStatus.bakedConfig.fallbackUrls.length} · Bootstrap:{' '}
                        {apkStatus.bakedConfig.bootstrapUrls.length} · Auto-Connect:{' '}
                        <span className="text-[#34D399]">ON</span>
                      </div>
                    </div>
                  )}

                  {apkStatus?.lastError && (
                    <div className="p-2.5 rounded-[3px] border border-[#FF5555]/40 bg-[#FF5555]/10 text-[11px] font-mono text-[#FF8A8A]">
                      {apkStatus.lastError}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={apkBuilding || apkStatus?.toolchain?.canBuild === false}
                      onClick={() => void buildCompanionApk(wsUrl)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-mono font-semibold rounded-[3px] bg-[#34D399] hover:bg-[#6EE7B7] text-[#07080B] disabled:opacity-45 cursor-pointer"
                    >
                      {apkBuilding ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                      <span>{apkBuilding ? 'Compiling APK...' : apkStatus?.exists ? 'Rebuild APK with Current Endpoint' : 'Build Auto-Connect APK'}</span>
                    </button>
                    {apkStatus?.exists && (
                      <a
                        href="/api/device-link/apk?download=1"
                        download="android-companian.apk"
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-mono rounded-[3px] border border-[#45D6FF]/50 bg-[#45D6FF]/15 text-[#45D6FF] hover:bg-[#45D6FF]/25"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download .APK</span>
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => void loadApkStatus()}
                      className="px-2.5 py-2 text-xs font-mono rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[#8C96A6] hover:text-[#E8EDF4] cursor-pointer"
                    >
                      Refresh Status
                    </button>
                  </div>

                  {apkStatus?.exists && (
                    <div className="flex items-center gap-2 pt-1">
                      <code className="flex-1 px-2.5 py-1.5 rounded-[3px] border border-[#222B38] bg-[#07080B] text-[10px] font-mono text-[#E8EDF4] truncate">
                        {apkDownloadAbsoluteUrl}
                      </code>
                      <CopyButton value={apkDownloadAbsoluteUrl} />
                    </div>
                  )}
                </div>

                <div className="lg:col-span-4 flex flex-col items-center justify-center p-3 rounded-[3px] border border-[#222B38] bg-[#0D1015] text-center gap-2">
                  {apkStatus?.exists ? (
                    <>
                      <QrCodeSvg value={apkDownloadAbsoluteUrl} size={140} />
                      <div className="text-[10px] font-mono text-[#8C96A6]">
                        Scan with phone camera to download &amp; install APK directly
                      </div>
                    </>
                  ) : (
                    <div className="py-6 px-3 text-[11px] font-mono text-[#8C96A6] space-y-1.5">
                      <Smartphone className="w-7 h-7 mx-auto text-[#34D399]" />
                      <div>Build APK first to unlock phone download link &amp; camera QR.</div>
                    </div>
                  )}
                </div>
              </div>

              {/* QR Pairing & Saved Devices Manager */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-5 rounded-[4px] border border-[#222B38] bg-[#11151C] p-5 flex flex-col items-center justify-center text-center gap-3">
                  {roomInfo ? (
                    <>
                      <QrCodeSvg value={qrPayloadString} size={184} />
                      <div className="flex items-center gap-2">
                        <span className="text-xl font-mono font-bold tracking-[0.25em] text-[#34D399]">
                          {roomInfo.pin}
                        </span>
                        <CopyButton value={roomInfo.pin} />
                      </div>
                      <div className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[3px] border border-[#222B38] bg-[#07080B]">
                        <code className="text-[10px] font-mono text-[#45D6FF] truncate">{wsUrl.trim()}</code>
                        <CopyButton value={wsUrl.trim()} />
                      </div>
                    </>
                  ) : (
                    <div className="py-6 space-y-2 text-xs text-[#8C96A6]">
                      <QrCode className="w-8 h-8 mx-auto text-[#34D399]" />
                      <div>No active pairing room</div>
                    </div>
                  )}
                </div>

                <div className="lg:col-span-7 rounded-[4px] border border-[#222B38] bg-[#11151C] p-4 space-y-3 flex flex-col min-h-0">
                  <div className="text-xs font-mono uppercase tracking-wider text-[#E8EDF4]">
                    Manage Saved Devices ({savedDevices.length})
                  </div>
                  <div className="space-y-2 max-h-64 overflow-y-auto">
                    {savedDevices.map((sd) => {
                      const attached = connState === 'paired' && attachedDeviceId === sd.deviceId;
                      const editing = editingAliasId === sd.deviceId;
                      return (
                        <div
                          key={sd.deviceId}
                          className="p-3 rounded-[3px] border border-[#222B38] bg-[#0D1015] flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            {editing ? (
                              <div className="flex items-center gap-1">
                                <input
                                  type="text"
                                  value={aliasDraft}
                                  onChange={(e) => setAliasDraft(e.target.value)}
                                  className="bg-[#07080B] border border-[#34D399]/60 rounded-[2px] px-2 py-0.5 text-xs font-mono text-[#E8EDF4]"
                                  autoFocus
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    void renameSavedDevice(sd.deviceId, aliasDraft).then(() => setEditingAliasId(null))
                                  }
                                  className="p-1 text-[#34D399] cursor-pointer"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#E8EDF4]">
                                <span>{sd.alias || sd.name}</span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingAliasId(sd.deviceId);
                                    setAliasDraft(sd.alias || '');
                                  }}
                                  className="text-[#8C96A6] hover:text-[#E8EDF4] cursor-pointer"
                                >
                                  <Pencil className="w-3 h-3" />
                                </button>
                              </div>
                            )}
                            <div className="text-[10px] font-mono text-[#8C96A6]">
                              {sd.manufacturer} {sd.model} · Seen {formatLastSeen(sd.lastSeenAt)}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {attached ? (
                              <button
                                type="button"
                                onClick={detachDevice}
                                className="px-2 py-1 text-[10px] font-mono rounded-[2px] border border-[#222B38] text-[#8C96A6] cursor-pointer"
                              >
                                Detach
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={!sd.online}
                                onClick={() => void attachSavedDevice(sd.deviceId)}
                                className="px-2 py-1 text-[10px] font-mono rounded-[2px] bg-[#34D399] text-[#07080B] font-semibold disabled:opacity-40 cursor-pointer"
                              >
                                {sd.online ? 'Attach' : 'Offline'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void deleteSavedDevice(sd.deviceId)}
                              className="p-1 rounded-[2px] border border-[#222B38] text-[#8C96A6] hover:text-[#FF5A5A] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Stored Data Retention & Date-Based Cleanup */}
              {targetHistoryDeviceId && (
                <div className="rounded-[4px] border border-[#222B38] bg-[#11151C] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#E8EDF4]">
                      <Database className="w-4 h-4 text-[#34D399]" />
                      <span>Stored Data Retention</span>
                    </div>
                  </div>
                  <AirLinkDateDeleteControl
                    deviceId={targetHistoryDeviceId}
                    kind="all"
                    label="Delete Stored Device Data by Date"
                    compact={false}
                    allowKindPicker
                  />
                </div>
              )}

              {/* Full Presence / Activity Timeline */}
              <div className="rounded-[4px] border border-[#222B38] bg-[#11151C] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-mono uppercase tracking-wider text-[#E8EDF4]">
                    Device Active / Screen / Connection Timeline ({activityLogs.length})
                  </span>
                  {targetHistoryDeviceId && activityLogs.length > 0 && (
                    <AirLinkDateDeleteControl
                      deviceId={targetHistoryDeviceId}
                      kind="activity"
                      label="Delete by Date"
                    />
                  )}
                </div>
                <div className="space-y-1.5 max-h-80 overflow-y-auto">
                  {activityLogs.length === 0 ? (
                    <div className="text-xs font-mono text-[#8C96A6] py-6 text-center">
                      No activity logged
                    </div>
                  ) : (
                    activityLogs.map((act, i) => (
                      <div
                        key={`${act.id || act.ts}-${i}`}
                        className="px-3 py-2 rounded-[3px] border border-[#222B38] bg-[#0D1015] flex items-center justify-between gap-2 text-xs font-mono"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <CheckCircle2
                            className={`w-3.5 h-3.5 shrink-0 ${
                              act.kind === 'online' || act.kind === 'screen_on'
                                ? 'text-[#4ADE80]'
                                : act.kind === 'offline'
                                  ? 'text-[#FF5A5A]'
                                  : 'text-[#45D6FF]'
                            }`}
                          />
                          <span className="text-[#E8EDF4]">{act.label}</span>
                          {act.detail && <span className="text-[#8C96A6]">· {act.detail}</span>}
                        </div>
                        <span className="text-[10px] text-[#8C96A6] shrink-0">{formatDateTime(act.ts)}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* GLOBAL DRAG-AND-DROP OVERLAY */}
      {dropActive && !isSessionLocked && (
        <div className="fixed inset-0 z-50 bg-[#07080B]/85 backdrop-blur-sm flex items-center justify-center p-6">
          <div className="w-full max-w-lg rounded-xl border-2 border-dashed border-[#34D399]/70 bg-[#11151C] p-6 text-center space-y-4 shadow-2xl">
            <div className="w-12 h-12 mx-auto rounded-full bg-[#34D399]/15 border border-[#34D399]/40 flex items-center justify-center text-[#34D399]">
              <Upload className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <div className="text-sm font-mono font-semibold text-[#E8EDF4]">
                Drop Files or Links Anywhere to Send to Phone
              </div>
              <div className="text-xs font-mono text-[#8C96A6]">
                Files save to <span className="text-[#45D6FF]">{rootPath}/Download</span> · URLs &amp; deep links open immediately on phone
              </div>
            </div>
            <div
              onDragEnter={(e) => {
                e.preventDefault();
                setDropTargetMode('open');
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setDropTargetMode('open');
              }}
              onDragLeave={() => setDropTargetMode('save')}
              onDrop={(e) => void handleGlobalDrop(e, 'open')}
              className={`rounded-lg border-2 border-dashed px-4 py-3 text-xs font-mono transition-colors ${
                dropTargetMode === 'open'
                  ? 'border-[#45D6FF] bg-[#45D6FF]/15 text-[#45D6FF]'
                  : 'border-[#2C3645] bg-[#0D1015] text-[#8C96A6]'
              }`}
            >
              <span className="inline-flex items-center gap-1.5">
                <Link2 className="w-3.5 h-3.5" />
                <span>Drop here to Upload &amp; Auto-Open / Install APK on Phone</span>
              </span>
            </div>
          </div>
        </div>
      )}

      {/* FLOATING GLOBAL DROP TRANSFER STATUS */}
      {globalDrops.length > 0 && (
        <div className="fixed bottom-11 right-4 z-40 w-80 max-w-[calc(100vw-2rem)] space-y-2">
          {globalDrops.map((job) => {
            const pct = job.size > 0 ? Math.min(100, Math.round((job.sent / job.size) * 100)) : 100;
            const isApk = job.name.toLowerCase().endsWith('.apk');
            return (
              <div
                key={job.id}
                className="rounded-lg border border-[#222B38] bg-[#11151C]/95 backdrop-blur-md p-2.5 shadow-xl space-y-1.5 font-mono"
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-[#E8EDF4] truncate">{job.name}</span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={
                        job.status === 'done'
                          ? 'text-[#4ADE80]'
                          : job.status === 'error'
                            ? 'text-[#FF8A8A]'
                            : 'text-[#45D6FF]'
                      }
                    >
                      {job.status === 'done' ? 'Sent' : job.status === 'error' ? 'Failed' : `${pct}%`}
                    </span>
                    <button
                      type="button"
                      onClick={() => setGlobalDrops((prev) => prev.filter((x) => x.id !== job.id))}
                      className="text-[#8C96A6] hover:text-white cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                </div>
                {job.status === 'uploading' && (
                  <div className="h-1 rounded-full bg-[#07080B] overflow-hidden">
                    <div className="h-full bg-[#34D399] transition-all" style={{ width: `${pct}%` }} />
                  </div>
                )}
                {job.status === 'error' && job.error && (
                  <div className="text-[10px] text-[#FF8A8A] truncate">{job.error}</div>
                )}
                {job.status === 'done' && client && isAttached && (
                  <div className="flex items-center gap-1.5 pt-0.5 text-[10px]">
                    <button
                      type="button"
                      onClick={() => {
                        const rpc = isApk ? 'apps.install_apk' : 'files.open_on_phone';
                        void client
                          .call(rpc, { path: job.destPath })
                          .then(() => notify(isApk ? 'Opened APK installer' : 'Opened on phone', 'ok'))
                          .catch((err) =>
                            setErrorBanner(err instanceof Error ? err.message : 'Action failed')
                          );
                      }}
                      className="px-2 py-0.5 rounded bg-[#34D399]/15 border border-[#34D399]/40 text-[#34D399] hover:bg-[#34D399]/25 cursor-pointer"
                    >
                      {isApk ? 'Install APK' : 'Open on Phone'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void client
                          .call('whatsapp.share_file', { path: job.destPath })
                          .then(() => notify('Opened WhatsApp share sheet', 'ok'))
                          .catch((err) =>
                            setErrorBanner(err instanceof Error ? err.message : 'Share failed')
                          );
                      }}
                      className="px-2 py-0.5 rounded bg-[#45D6FF]/15 border border-[#45D6FF]/40 text-[#45D6FF] hover:bg-[#45D6FF]/25 cursor-pointer"
                    >
                      WhatsApp
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* INTEGRATED AIRLINK STATUS BAR */}
      <footer className="border-t border-[#222B38] bg-[#11151C] px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-[#8C96A6] shrink-0">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 text-[#E8EDF4]">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                isOnline ? (isScreenActive ? 'bg-[#4ADE80]' : 'bg-[#45D6FF]') : 'bg-[#8C96A6]'
              }`}
            />
            {isOnline ? (isScreenActive ? 'DEVICE ACTIVE (SCREEN ON)' : 'DEVICE IDLE (SCREEN OFF)') : 'DEVICE OFFLINE'}
          </span>
          <span>
            RELAY:{' '}
            <span className={relayInfo?.relayRunning ? 'text-[#4ADE80]' : 'text-[#F5C451]'}>
              {relayInfo?.tunnelStatus === 'online' ? 'WSS TUNNEL' : relayInfo?.relayRunning ? 'LOCAL' : 'OFFLINE'}
            </span>
          </span>
          <span>
            DB:{' '}
            <span className={relayInfo?.mongoConnected ? 'text-[#34D399]' : 'text-[#8C96A6]'}>
              {relayInfo?.mongoConnected ? 'ATLAS SYNCED' : 'OFFLINE'}
            </span>
          </span>
          {effectiveTelemetry && (
            <>
              <span>
                BAT: <span className="text-[#E8EDF4]">{effectiveTelemetry.batteryLevel}%</span>
              </span>
              <span>
                NET:{' '}
                <span className="text-[#E8EDF4]">
                  {effectiveTelemetry.networkType} ({effectiveTelemetry.ipAddress || '—'})
                </span>
              </span>
            </>
          )}
        </div>
        <div className="flex items-center gap-3">
          {errorBanner && (
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              title="Latest error sent to Nav Notification Bell — click to clear status"
              className="px-1.5 py-0.5 rounded-[2px] border border-[#FF5555]/40 bg-[#FF5555]/10 text-[#FF5555] hover:bg-[#FF5555]/20 truncate max-w-[220px] cursor-pointer"
            >
              ALERT · {errorBanner}
            </button>
          )}
          {pingMs !== null && isAttached && <span className="text-[#34D399]">RTT {pingMs}ms</span>}
          <span>SYNC: {effectiveTelemetry?.ts ? formatTime(effectiveTelemetry.ts) : '—'}</span>
        </div>
      </footer>
    </div>
  );
};
