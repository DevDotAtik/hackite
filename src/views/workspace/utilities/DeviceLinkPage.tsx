'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AppWindow,
  BatteryCharging,
  Bell,
  Camera,
  Check,
  CheckCircle2,
  Clipboard,
  Clock,
  Database,
  Download,
  ExternalLink,
  File as FileIcon,
  Folder,
  FolderPlus,
  Globe,
  HardDrive,
  Image as ImageIcon,
  LayoutDashboard,
  Loader2,
  MapPin,
  MessageSquare,
  Mic,
  Monitor,
  Pencil,
  Phone,
  Play,
  Plus,
  QrCode,
  Radio,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Smartphone,
  Terminal,
  Trash2,
  Upload,
  Users,
  Wifi,
} from 'lucide-react';
import { CopyButton } from '@/components/ui/CopyButton';
import { QrCodeSvg } from '@/components/ui/QrCodeSvg';
import { useAirLink } from '@/context/AirLinkContext';
import { useWorkbench } from '@/context/WorkbenchContext';
import { arrayBufferToBase64, base64ToUint8Array } from '@/lib/deviceLink/client';
import type {
  DeviceFileEntry,
  FilesListResult,
  InstalledAppInfo,
} from '@/lib/deviceLink/protocol';
import { AirLinkCallLogsPanel } from './airlink/AirLinkCallLogsPanel';
import { AirLinkContactsPanel } from './airlink/AirLinkContactsPanel';
import { AirLinkDateDeleteControl } from './airlink/AirLinkDateDeleteControl';
import { AirLinkLocationPanel } from './airlink/AirLinkLocationPanel';
import { AirLinkMediaPanel } from './airlink/AirLinkMediaPanel';
import { AirLinkMessagesPanel } from './airlink/AirLinkMessagesPanel';
import { AirLinkTerminalPanel } from './airlink/AirLinkTerminalPanel';
import { AirLinkWellbeingPanel } from './airlink/AirLinkWellbeingPanel';
import { formatBytes, formatDateTime, formatDuration, formatLastSeen, formatTime } from './airlink/airlinkHelpers';

type SectionId =
  | 'dashboard'
  | 'location'
  | 'wellbeing'
  | 'media'
  | 'terminal'
  | 'messages'
  | 'calllogs'
  | 'contacts'
  | 'clipboard'
  | 'files'
  | 'apps'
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
    audioRecording,
    locationHistory,
    currentLocation,
    locationBusy,
    locationTracking,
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
    pingDevice,
    refreshTelemetry,
    loadNotifications,
    loadCallLogs,
    loadContacts,
    captureScreenshot,
    captureCameraSnapshot,
    apkStatus,
    apkBuilding,
    loadApkStatus,
    buildCompanionApk,
  } = useAirLink();

  const [section, setSection] = useState<SectionId>('dashboard');
  const [mediaStartMode, setMediaStartMode] = useState<'screen' | 'camera' | 'audio'>('screen');
  const [mediaCameraFacing, setMediaCameraFacing] = useState<'back' | 'front'>('back');
  const [quickBusy, setQuickBusy] = useState(false);
  const [editingAliasId, setEditingAliasId] = useState<string | null>(null);
  const [aliasDraft, setAliasDraft] = useState('');

  // File manager state
  const [currentPath, setCurrentPath] = useState('/sdcard');
  const [parentPath, setParentPath] = useState<string | null>(null);
  const [rootPath, setRootPath] = useState('/sdcard');
  const [fileEntries, setFileEntries] = useState<DeviceFileEntry[]>([]);
  const [filesBusy, setFilesBusy] = useState(false);
  const [fileFilter, setFileFilter] = useState('');
  const [newFolderName, setNewFolderName] = useState('');
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [transferStatus, setTransferStatus] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Clipboard & Apps state
  const [clipboardBusy, setClipboardBusy] = useState(false);
  const [clipboardFilter, setClipboardFilter] = useState('');
  const [apps, setApps] = useState<InstalledAppInfo[]>([]);
  const [appFilter, setAppFilter] = useState('');
  const [includeSystemApps, setIncludeSystemApps] = useState(false);
  const [appsBusy, setAppsBusy] = useState(false);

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

  const loadDirectory = useCallback(
    async (targetPath?: string) => {
      if (!client || client.getState() !== 'paired') return;
      setFilesBusy(true);
      setErrorBanner(null);
      try {
        const res = await client.call<FilesListResult>('files.list', {
          path: targetPath ?? '',
        });
        setCurrentPath(res.path);
        setParentPath(res.parent);
        if (res.rootPath) setRootPath(res.rootPath);
        setFileEntries(res.entries ?? []);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Failed to list device directory');
      } finally {
        setFilesBusy(false);
      }
    },
    [client, setErrorBanner]
  );

  const loadApps = useCallback(
    async (withSystem = includeSystemApps) => {
      if (!client || client.getState() !== 'paired') return;
      setAppsBusy(true);
      try {
        const res = await client.call<{ apps: InstalledAppInfo[] }>(
          'apps.list',
          { includeSystem: withSystem },
          25_000
        );
        setApps(res.apps ?? []);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Failed to load installed apps');
      } finally {
        setAppsBusy(false);
      }
    },
    [client, includeSystemApps, setErrorBanner]
  );

  const currentTargetDeviceId = attachedDeviceId || selectedDeviceId || null;

  useEffect(() => {
    setFileEntries([]);
    setApps([]);
    setTransferStatus(null);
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

  const handleQuickSnapshot = async (facing: 'back' | 'front' = 'back') => {
    setQuickBusy(true);
    setErrorBanner(null);
    try {
      await captureCameraSnapshot(facing, 85);
      setMediaCameraFacing(facing);
      setMediaStartMode('camera');
      setSection('media');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Camera snapshot failed');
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

  // File operations
  const handleDownloadFile = async (entry: DeviceFileEntry) => {
    if (!client) return;
    setErrorBanner(null);
    const chunkSize = 256 * 1024;
    let offset = 0;
    const parts: BlobPart[] = [];

    try {
      setTransferStatus(`Downloading ${entry.name}...`);
      while (true) {
        const res = await client.call<{
          dataBase64: string;
          bytesRead: number;
          totalSize: number;
          eof: boolean;
        }>('files.read_chunk', { path: entry.path, offset, length: chunkSize });
        if (res.dataBase64) {
          const bytes = base64ToUint8Array(res.dataBase64);
          parts.push(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
        }
        offset += res.bytesRead;
        const pct = res.totalSize > 0 ? Math.min(100, Math.round((offset / res.totalSize) * 100)) : 100;
        setTransferStatus(`Downloading ${entry.name} (${pct}%)`);
        if (res.eof || res.bytesRead === 0) break;
      }

      const blob = new Blob(parts, { type: entry.mime || 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = entry.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notify(`Downloaded ${entry.name}`, 'ok');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : `Failed to download ${entry.name}`);
    } finally {
      setTransferStatus(null);
    }
  };

  const handleUploadFiles = async (files: FileList | null) => {
    if (!client || !files || files.length === 0) return;
    setErrorBanner(null);
    const chunkSize = 192 * 1024;

    try {
      for (const file of Array.from(files)) {
        const destPath = `${currentPath.replace(/\/+$/, '')}/${file.name}`;
        let offset = 0;
        if (file.size === 0) {
          await client.call('files.write_chunk', {
            path: destPath,
            offset: 0,
            dataBase64: '',
            truncate: true,
            finish: true,
          });
        } else {
          while (offset < file.size) {
            const slice = file.slice(offset, offset + chunkSize);
            const buf = await slice.arrayBuffer();
            const b64 = arrayBufferToBase64(buf);
            const nextOffset = offset + slice.size;
            await client.call('files.write_chunk', {
              path: destPath,
              offset,
              dataBase64: b64,
              truncate: offset === 0,
              finish: nextOffset >= file.size,
            });
            offset = nextOffset;
            const pct = Math.round((offset / file.size) * 100);
            setTransferStatus(`Uploading ${file.name} (${pct}%)`);
          }
        }
        notify(`Uploaded ${file.name}`, 'ok');
      }
      await loadDirectory(currentPath);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'File upload failed');
    } finally {
      setTransferStatus(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleCreateFolder = async () => {
    const clean = newFolderName.trim().replace(/[/\\]/g, '');
    if (!client || !clean) return;
    try {
      await client.call('files.mkdir', { path: `${currentPath.replace(/\/+$/, '')}/${clean}` });
      setNewFolderName('');
      setShowNewFolder(false);
      await loadDirectory(currentPath);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to create folder');
    }
  };

  const handleDeleteEntry = async (entry: DeviceFileEntry) => {
    if (!client) return;
    try {
      await client.call('files.delete', { path: entry.path });
      notify(`Deleted ${entry.name}`, 'info');
      await loadDirectory(currentPath);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : `Failed to delete ${entry.name}`);
    }
  };

  // Clipboard operations
  const handlePullClipboard = async () => {
    setClipboardBusy(true);
    try {
      await pullClipboard(false);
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

  const handleLaunchApp = async (packageName: string, label: string) => {
    if (!client) return;
    try {
      await client.call('apps.launch', { packageName });
      notify(`Launched ${label} on phone`, 'ok');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : `Failed to launch ${label}`);
    }
  };

  const filteredFiles = useMemo(() => {
    const q = fileFilter.trim().toLowerCase();
    const list = q ? fileEntries.filter((f) => f.name.toLowerCase().includes(q)) : fileEntries;
    return [...list].sort((a, b) => (a.isDir !== b.isDir ? (a.isDir ? -1 : 1) : a.name.localeCompare(b.name)));
  }, [fileEntries, fileFilter]);

  const filteredApps = useMemo(() => {
    const q = appFilter.trim().toLowerCase();
    if (!q) return apps;
    return apps.filter((a) => a.label.toLowerCase().includes(q) || a.packageName.toLowerCase().includes(q));
  }, [apps, appFilter]);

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

  const navItems: { id: SectionId; label: string; icon: React.FC<{ className?: string }>; badge?: string | number }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'location', label: 'Location & GPS', icon: MapPin, badge: locationHistory.length || undefined },
    { id: 'wellbeing', label: 'Digital Wellbeing', icon: Clock },
    { id: 'media', label: 'Media & Audio', icon: Monitor, badge: screenshots.length + voiceRecordings.length || undefined },
    { id: 'terminal', label: 'Android Shell', icon: Terminal, badge: commandLogs.length || undefined },
    { id: 'messages', label: 'Messages & Alerts', icon: MessageSquare, badge: messageCount || undefined },
    { id: 'calllogs', label: 'Call Logs', icon: Phone, badge: callLogs.length || undefined },
    { id: 'contacts', label: 'Contacts', icon: Users, badge: contacts.length || undefined },
    { id: 'clipboard', label: 'Clipboard Vault', icon: Clipboard, badge: clipboardLogs.length || undefined },
    { id: 'files', label: 'File Explorer', icon: HardDrive },
    { id: 'apps', label: 'Apps Launcher', icon: AppWindow, badge: apps.length || undefined },
    { id: 'activity', label: 'Activity & Relay', icon: Activity, badge: activityLogs.length || undefined },
  ];

  const handleSelectSection = useCallback(
    (next: SectionId) => {
      setSection(next);
      if (next === 'files' && isAttached && fileEntries.length === 0) void loadDirectory('');
      if (next === 'apps' && isAttached && apps.length === 0) void loadApps();
      if (next === 'messages' && isAttached) void loadNotifications();
      if (next === 'calllogs' && isAttached) void loadCallLogs(200, false);
      if (next === 'contacts' && isAttached && contacts.length === 0) void loadContacts(1500, false);
    },
    [apps.length, contacts.length, fileEntries.length, isAttached, loadApps, loadCallLogs, loadContacts, loadDirectory, loadNotifications]
  );

  return (
    <div className="flex-1 w-full min-h-[calc(100dvh-3.5rem)] lg:min-h-0 lg:h-full bg-[#060807] overflow-hidden flex flex-col">
      {/* INTEGRATED AIRLINK DASHBOARD TOPBAR */}
      <div className="border-b border-[#1F2A23] bg-[#0C100E] px-3 sm:px-4 py-2.5 flex flex-col xl:flex-row xl:items-center justify-between gap-2.5 shrink-0">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-[4px] border border-[#A3FF6F]/40 bg-[#A3FF6F]/10 flex items-center justify-center text-[#A3FF6F] shrink-0">
            <Smartphone className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-sm sm:text-base font-semibold text-[#E6F0E8] truncate">
                {activeDisplayName}
              </h1>
              <span
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-mono rounded-[2px] border ${
                  !isOnline
                    ? 'border-[#1F2A23] bg-[#080A09] text-[#84958B]'
                    : isScreenActive
                      ? 'border-[#4ADE80]/50 bg-[#4ADE80]/15 text-[#4ADE80]'
                      : 'border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF]'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    !isOnline
                      ? 'bg-[#84958B]/50'
                      : isScreenActive
                        ? 'bg-[#4ADE80] animate-pulse'
                        : 'bg-[#45D6FF]'
                  }`}
                />
                <span>
                  {!isOnline
                    ? 'OFFLINE'
                    : isScreenActive
                      ? 'ACTIVE · SCREEN ON'
                      : 'IDLE · SCREEN OFF'}
                </span>
              </span>
              {device && (
                <span className="px-1.5 py-0.5 text-[10px] font-mono rounded-[2px] border border-[#1F2A23] bg-[#080A09] text-[#84958B]">
                  Android {device.androidVersion}
                </span>
              )}
              {pingMs !== null && isAttached && (
                <span className="px-1.5 py-0.5 text-[10px] font-mono rounded-[2px] border border-[#1F2A23] bg-[#080A09] text-[#A3FF6F]">
                  {pingMs} ms
                </span>
              )}
            </div>
            <div className="text-[11px] font-mono text-[#84958B] truncate mt-0.5">
              {statusNote || 'AirLink Forever-Open Device Command Center'}
            </div>
          </div>
        </div>

        {/* Topbar Quick Actions & Infrastructure Pills */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={quickBusy || locationBusy}
            onClick={() => void handleQuickLocate()}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border cursor-pointer ${
              effectiveLostMode
                ? 'border-[#FF5A5A]/60 bg-[#FF5A5A]/15 text-[#FF8A8A]'
                : 'border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF] hover:bg-[#45D6FF]/20'
            }`}
          >
            {locationBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <MapPin className="w-3.5 h-3.5" />}
            <span>{effectiveLostMode ? 'Lost Mode GPS' : 'Locate'}</span>
          </button>
          <button
            type="button"
            disabled={!isAttached || quickBusy}
            onClick={() => void handleQuickScreenshot()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] bg-[#A3FF6F] text-[#030404] font-semibold hover:bg-[#b8ff91] disabled:opacity-35 cursor-pointer"
          >
            {quickBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImageIcon className="w-3.5 h-3.5" />}
            <span>Screenshot</span>
          </button>
          <button
            type="button"
            disabled={!isAttached || quickBusy}
            onClick={() => void handleQuickSnapshot('front')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#A3FF6F]/50 bg-[#A3FF6F]/15 text-[#A3FF6F] hover:bg-[#A3FF6F]/25 disabled:opacity-35 cursor-pointer"
          >
            <Camera className="w-3.5 h-3.5" />
            <span>Front Photo</span>
          </button>
          <button
            type="button"
            disabled={!isAttached || quickBusy}
            onClick={() => void handleQuickSnapshot('back')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#1F2A23] bg-[#080A09] text-[#E6F0E8] hover:border-[#A3FF6F]/50 disabled:opacity-35 cursor-pointer"
          >
            <Camera className="w-3.5 h-3.5 text-[#A3FF6F]" />
            <span>Back Cam</span>
          </button>
          <button
            type="button"
            disabled={!isAttached}
            onClick={() => void pingDevice()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#1F2A23] bg-[#080A09] text-[#E6F0E8] hover:border-[#45D6FF]/50 disabled:opacity-35 cursor-pointer"
          >
            <Activity className="w-3.5 h-3.5 text-[#45D6FF]" />
            <span>Ping</span>
          </button>
          <button
            type="button"
            onClick={() => void handleCreatePairRoom()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF] hover:bg-[#45D6FF]/20 cursor-pointer"
          >
            <QrCode className="w-3.5 h-3.5" />
            <span>Pair Device</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSection('activity');
              void loadApkStatus();
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#A3FF6F]/40 bg-[#A3FF6F]/10 text-[#A3FF6F] hover:bg-[#A3FF6F]/20 cursor-pointer"
          >
            {apkBuilding ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
            <span>{apkBuilding ? 'Building APK...' : 'Get APK'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void loadRelayInfo();
              void loadSavedDevices();
              if (targetHistoryDeviceId) void loadDeviceHistory(targetHistoryDeviceId);
              if (isAttached) void refreshTelemetry();
            }}
            title="Sync telemetry, saved devices, and MongoDB history"
            className="p-1.5 rounded-[3px] border border-[#1F2A23] bg-[#080A09] text-[#84958B] hover:text-[#E6F0E8] cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${telemetryBusy ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* DASHBOARD BODY: INTEGRATED SIDEBAR + MAIN STAGE */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
        {/* MOBILE / TABLET COMPACT DEVICE & MODULE STRIP */}
        <div className="lg:hidden border-b border-[#1F2A23] bg-[#080A09] px-3 py-2 space-y-2 shrink-0">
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
                      if (sd.online && !attached) {
                        void attachSavedDevice(sd.deviceId);
                      }
                    }}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[3px] border text-[11px] font-mono whitespace-nowrap cursor-pointer shrink-0 ${
                      selected
                        ? 'border-[#A3FF6F]/60 bg-[#A3FF6F]/15 text-[#A3FF6F]'
                        : 'border-[#1F2A23] bg-[#0C100E] text-[#E6F0E8]'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        !sd.online ? 'bg-[#84958B]/50' : activeScreen ? 'bg-[#4ADE80]' : 'bg-[#45D6FF]'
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
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[3px] border text-[11px] font-mono whitespace-nowrap cursor-pointer shrink-0 ${
                    active
                      ? 'border-[#A3FF6F]/55 bg-[#A3FF6F]/15 text-[#A3FF6F]'
                      : 'border-[#1F2A23] bg-[#0C100E] text-[#84958B] hover:text-[#E6F0E8]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{item.label}</span>
                  {item.badge !== undefined && (
                    <span className="px-1 py-0.2 text-[9px] rounded-[2px] bg-[#030404] text-[#84958B]">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* INTEGRATED DESKTOP AIRLINK SIDEBAR */}
        <aside className="hidden lg:flex lg:w-60 xl:w-64 shrink-0 border-r border-[#1F2A23] bg-[#080A09] p-3 space-y-4 flex-col min-h-0 overflow-y-auto">
          {/* Saved Devices Switcher */}
          <div className="space-y-2">
            <div className="flex items-center justify-between px-1">
              <span className="text-[10px] font-mono uppercase tracking-[0.14em] text-[#84958B]">
                Devices ({savedDevices.filter((d) => d.online).length}/{savedDevices.length})
              </span>
              <button
                type="button"
                onClick={() => void handleCreatePairRoom()}
                title="Pair new Android device"
                className="text-[10px] font-mono text-[#A3FF6F] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
              >
                <Plus className="w-3 h-3" /> Add
              </button>
            </div>

            {savedDevicesLoading && savedDevices.length === 0 ? (
              <div className="px-2 py-3 text-[11px] font-mono text-[#84958B] flex items-center gap-2">
                <Loader2 className="w-3 h-3 animate-spin" />
                <span>Syncing Atlas...</span>
              </div>
            ) : savedDevices.length === 0 ? (
              <div className="p-2.5 rounded-[3px] border border-[#1F2A23] bg-[#030404] text-[11px] font-mono text-[#84958B]">
                No saved devices yet.
              </div>
            ) : (
              <div className="space-y-1.5 max-h-52 overflow-y-auto">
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
                        if (sd.online && !attached) {
                          void attachSavedDevice(sd.deviceId);
                        }
                      }}
                      className={`w-full text-left px-2.5 py-2 rounded-[3px] border transition-colors cursor-pointer space-y-1 ${
                        selected
                          ? 'border-[#A3FF6F]/60 bg-[#A3FF6F]/10'
                          : 'border-[#1F2A23] bg-[#0C100E] hover:border-[#2A362E]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#E6F0E8] truncate">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              !sd.online
                                ? 'bg-[#84958B]/40'
                                : activeScreen
                                  ? 'bg-[#4ADE80]'
                                  : 'bg-[#45D6FF]'
                            }`}
                          />
                          <span className="truncate">{name}</span>
                        </span>
                        <span className="text-[9px] font-mono text-[#84958B] shrink-0">
                          {sd.lastTelemetry ? `${sd.lastTelemetry.batteryLevel}%` : ''}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[10px] font-mono text-[#84958B]">
                        <span>
                          {!sd.online ? 'Offline' : activeScreen ? 'Active · Screen On' : 'Idle · Screen Off'}
                        </span>
                        <span>{attached ? 'LIVE' : formatLastSeen(sd.lastSeenAt)}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Dashboard Section Navigation */}
          <nav aria-label="AirLink dashboard sections" className="space-y-1 flex-1">
            <div className="px-1 pb-1 text-[10px] font-mono uppercase tracking-[0.14em] text-[#84958B]">
              Command Modules
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-1 gap-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectSection(item.id)}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-[3px] border text-xs font-mono transition-colors cursor-pointer ${
                      active
                        ? 'border-[#A3FF6F]/55 bg-[#A3FF6F]/12 text-[#A3FF6F]'
                        : 'border-transparent text-[#84958B] hover:text-[#E6F0E8] hover:bg-[#0C100E]'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2 truncate">
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.badge !== undefined && (
                      <span className="px-1.5 py-0.2 text-[9px] rounded-[2px] border border-[#1F2A23] bg-[#030404] text-[#84958B] shrink-0">
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </nav>

          {/* Compact Infrastructure Box inside AirLink Sidebar */}
          <div className="hidden lg:block p-2.5 rounded-[3px] border border-[#1F2A23] bg-[#030404] space-y-1.5 text-[10px] font-mono">
            <div className="flex items-center justify-between">
              <span className="text-[#84958B]">WSS Tunnel</span>
              <span className={relayInfo?.tunnelStatus === 'online' ? 'text-[#4ADE80]' : 'text-[#F5C451]'}>
                {relayInfo?.tunnelStatus?.toUpperCase() || 'OFFLINE'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#84958B]">MongoDB Atlas</span>
              <span className={relayInfo?.mongoConnected ? 'text-[#A3FF6F]' : 'text-[#84958B]'}>
                {relayInfo?.mongoConnected ? 'CONNECTED' : 'OFFLINE'}
              </span>
            </div>
          </div>
        </aside>

        {/* MAIN DASHBOARD STAGE */}
        <div className="flex-1 p-3 sm:p-4 lg:p-5 space-y-4 overflow-y-auto min-w-0 min-h-0 flex flex-col">

          {/* SECTION 1: DASHBOARD OVERVIEW */}
          {section === 'dashboard' && (
            <div className="space-y-4">
              {!isOnline && (
                <div className="rounded-[4px] border border-[#A3FF6F]/35 bg-[#0C100E] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-mono uppercase tracking-wider text-[#A3FF6F] font-semibold">
                        Zero-Touch Website Companion APK
                      </span>
                      <span className="px-1.5 py-0.5 text-[9px] font-mono rounded-[2px] border border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF]">
                        {apkStatus?.exists ? 'READY TO INSTALL' : 'NEEDS BUILD'}
                      </span>
                    </div>
                    <p className="text-xs text-[#84958B] max-w-2xl">
                      Build the Android APK directly from this website with your relay URL, fallback LAN IPs, and auto-enroll key baked in. When installed and opened, your phone automatically appears and attaches here without scanning QR or typing PINs.
                    </p>
                    {apkStatus?.bakedConfig?.wsUrl && (
                      <div className="text-[11px] font-mono text-[#E6F0E8] truncate">
                        Baked primary: <span className="text-[#45D6FF]">{apkStatus.bakedConfig.wsUrl}</span>
                        {apkStatus.sizeBytes > 0 ? ` · ${formatBytes(apkStatus.sizeBytes)}` : ''}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={apkBuilding || apkStatus?.toolchain?.canBuild === false}
                      onClick={() => void buildCompanionApk(wsUrl)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-mono font-semibold rounded-[3px] bg-[#A3FF6F] hover:bg-[#b8ff91] text-[#030404] disabled:opacity-45 cursor-pointer"
                    >
                      {apkBuilding ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                      <span>{apkBuilding ? 'Building APK...' : apkStatus?.exists ? 'Rebuild APK' : 'Build APK'}</span>
                    </button>
                    {apkStatus?.exists && (
                      <a
                        href="/api/device-link/apk?download=1"
                        download="hackite-airlink-companion.apk"
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-mono rounded-[3px] border border-[#45D6FF]/50 bg-[#45D6FF]/15 text-[#45D6FF] hover:bg-[#45D6FF]/25"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download APK</span>
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => setSection('activity')}
                      className="px-2.5 py-2 text-xs font-mono rounded-[3px] border border-[#1F2A23] bg-[#080A09] text-[#84958B] hover:text-[#E6F0E8] cursor-pointer"
                    >
                      Install QR &amp; Details
                    </button>
                  </div>
                </div>
              )}

              {/* Top KPI Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                {/* Presence & Active Status */}
                <div className="rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-4 space-y-2">
                  <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-[#84958B]">
                    <span>Device Activity</span>
                    <Radio className={`w-3.5 h-3.5 ${isOnline ? 'text-[#4ADE80]' : 'text-[#84958B]'}`} />
                  </div>
                  <div className="text-base font-semibold text-[#E6F0E8]">
                    {!isOnline ? 'Offline' : isScreenActive ? 'Active (Screen On)' : 'Idle (Screen Off)'}
                  </div>
                  <div className="text-[11px] font-mono text-[#84958B] truncate">
                    {effectiveTelemetry?.currentApp
                      ? `${effectiveTelemetry.currentApp.isInteractive ? 'Open' : 'Last'}: ${effectiveTelemetry.currentApp.appName}`
                      : `Last active: ${formatLastSeen(activeSavedRecord?.lastActiveAt || activeSavedRecord?.lastSeenAt)}`}
                  </div>
                </div>

                {/* Power & Battery */}
                <div className="rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-4 space-y-2">
                  <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-[#84958B]">
                    <span>Battery &amp; Power</span>
                    <BatteryCharging className="w-3.5 h-3.5 text-[#A3FF6F]" />
                  </div>
                  <div className="text-base font-semibold text-[#A3FF6F]">
                    {effectiveTelemetry ? `${effectiveTelemetry.batteryLevel}%` : '—'}
                    <span className="text-xs font-mono text-[#84958B] ml-2">
                      {effectiveTelemetry?.isCharging ? 'Charging' : effectiveTelemetry ? 'Discharging' : ''}
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-[#030404] border border-[#1F2A23] overflow-hidden">
                    <div
                      className="h-full bg-[#A3FF6F]"
                      style={{ width: `${Math.min(100, Math.max(0, effectiveTelemetry?.batteryLevel ?? 0))}%` }}
                    />
                  </div>
                </div>

                {/* Storage & RAM */}
                <div className="rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-4 space-y-2">
                  <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-[#84958B]">
                    <span>Storage / RAM</span>
                    <HardDrive className="w-3.5 h-3.5 text-[#45D6FF]" />
                  </div>
                  <div className="text-base font-semibold text-[#E6F0E8]">
                    {effectiveTelemetry ? `${storageUsedPct}% disk · ${ramUsedPct}% RAM` : '—'}
                  </div>
                  <div className="text-[11px] font-mono text-[#84958B]">
                    {effectiveTelemetry
                      ? `${formatBytes(effectiveTelemetry.storageFreeBytes)} free`
                      : 'Waiting for telemetry'}
                  </div>
                </div>

                {/* Network & Uptime */}
                <div className="rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-4 space-y-2">
                  <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-[#84958B]">
                    <span>Network &amp; Uptime</span>
                    <Wifi className="w-3.5 h-3.5 text-[#45D6FF]" />
                  </div>
                  <div className="text-base font-semibold text-[#E6F0E8] truncate">
                    {effectiveTelemetry ? `${effectiveTelemetry.networkType} · ${effectiveTelemetry.wifiSsid || '—'}` : '—'}
                  </div>
                  <div className="text-[11px] font-mono text-[#84958B] truncate">
                    {effectiveTelemetry
                      ? `IP ${effectiveTelemetry.ipAddress || '—'} · Up ${formatDuration(effectiveTelemetry.uptimeMs)}`
                      : 'Not connected'}
                  </div>
                </div>
              </div>

              {/* Quick Actions Bar */}
              <div className="rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-3.5 flex flex-wrap items-center gap-2">
                <span className="text-[10px] font-mono uppercase tracking-wider text-[#84958B] mr-2">
                  Quick Actions:
                </span>
                <button
                  type="button"
                  disabled={!isAttached || quickBusy}
                  onClick={() => void handleQuickScreenshot()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-[3px] bg-[#A3FF6F] text-[#030404] font-semibold disabled:opacity-40 cursor-pointer"
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  <span>Capture Screenshot</span>
                </button>
                <button
                  type="button"
                  disabled={!isAttached || quickBusy}
                  onClick={() => void handleQuickSnapshot('front')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-[3px] border border-[#A3FF6F]/50 bg-[#A3FF6F]/15 text-[#A3FF6F] hover:bg-[#A3FF6F]/25 disabled:opacity-40 cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>Instant Front Photo</span>
                </button>
                <button
                  type="button"
                  disabled={!isAttached || quickBusy}
                  onClick={() => void handleQuickSnapshot('back')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-[3px] border border-[#1F2A23] bg-[#080A09] text-[#E6F0E8] hover:border-[#A3FF6F]/50 disabled:opacity-40 cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5 text-[#45D6FF]" />
                  <span>Rear Camera Snapshot</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSection('terminal')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-[3px] border border-[#1F2A23] bg-[#080A09] text-[#45D6FF] hover:border-[#45D6FF]/50 cursor-pointer"
                >
                  <Terminal className="w-3.5 h-3.5" />
                  <span>Run Android Command</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectSection('messages')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-[3px] border border-[#1F2A23] bg-[#080A09] text-[#E6F0E8] hover:border-[#A3FF6F]/50 cursor-pointer"
                >
                  <MessageSquare className="w-3.5 h-3.5 text-[#A3FF6F]" />
                  <span>Inspect Messages ({messageCount})</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectSection('calllogs')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-[3px] border border-[#1F2A23] bg-[#080A09] text-[#E6F0E8] hover:border-[#45D6FF]/50 cursor-pointer"
                >
                  <Phone className="w-3.5 h-3.5 text-[#45D6FF]" />
                  <span>Call Logs ({callLogs.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectSection('contacts')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-[3px] border border-[#1F2A23] bg-[#080A09] text-[#E6F0E8] hover:border-[#A3FF6F]/50 cursor-pointer"
                >
                  <Users className="w-3.5 h-3.5 text-[#A3FF6F]" />
                  <span>Contacts ({contacts.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMediaStartMode('audio');
                    setSection('media');
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-[3px] border cursor-pointer ${
                    audioRecording
                      ? 'border-[#FF6B6B]/60 bg-[#FF6B6B]/15 text-[#FF8A8A]'
                      : 'border-[#1F2A23] bg-[#080A09] text-[#E6F0E8] hover:border-[#A3FF6F]/50'
                  }`}
                >
                  <Mic className={`w-3.5 h-3.5 ${audioRecording ? 'text-[#FF8A8A] animate-pulse' : 'text-[#A3FF6F]'}`} />
                  <span>{audioRecording ? 'Recording Audio...' : `Voice Recorder (${voiceRecordings.length})`}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleQuickLocate()}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-[3px] border cursor-pointer ${
                    effectiveLostMode || locationTracking
                      ? 'border-[#FF5A5A]/55 bg-[#FF5A5A]/15 text-[#FF8A8A]'
                      : 'border-[#45D6FF]/40 bg-[#080A09] text-[#45D6FF] hover:border-[#45D6FF]/70'
                  }`}
                >
                  <MapPin className="w-3.5 h-3.5" />
                  <span>{effectiveLostMode ? 'Lost Mode GPS' : `Locate Phone (${locationHistory.length})`}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSection('clipboard')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-[3px] border border-[#1F2A23] bg-[#080A09] text-[#E6F0E8] hover:border-[#45D6FF]/50 cursor-pointer"
                >
                  <Clipboard className="w-3.5 h-3.5 text-[#45D6FF]" />
                  <span>Clipboard Vault ({clipboardLogs.length})</span>
                </button>
              </div>

              {/* Last Known Location & Anti-Theft Strip */}
              <div
                onClick={() => setSection('location')}
                className={`rounded-[4px] border p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer transition-colors ${
                  effectiveLostMode
                    ? 'border-[#FF5A5A]/55 bg-[#160A0A] hover:border-[#FF5A5A]'
                    : 'border-[#1F2A23] bg-[#0C100E] hover:border-[#45D6FF]/50'
                }`}
              >
                <div className="flex items-start sm:items-center gap-3 min-w-0">
                  <div
                    className={`w-9 h-9 rounded-[3px] border flex items-center justify-center shrink-0 ${
                      effectiveLostMode
                        ? 'border-[#FF5A5A]/50 bg-[#FF5A5A]/15 text-[#FF8A8A]'
                        : 'border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF]'
                    }`}
                  >
                    {effectiveLostMode ? <ShieldAlert className="w-4 h-4" /> : <MapPin className="w-4 h-4" />}
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                      <span className="font-semibold text-[#E6F0E8]">
                        {effectiveLocation
                          ? `${effectiveLocation.latitude.toFixed(5)}, ${effectiveLocation.longitude.toFixed(5)}`
                          : 'No GPS Fix Captured Yet'}
                      </span>
                      {effectiveLocation && (
                        <span className="text-[10px] text-[#A3FF6F]">
                          ±{Math.round(effectiveLocation.accuracy)}m · {effectiveLocation.provider.toUpperCase()}
                        </span>
                      )}
                      {effectiveLostMode && (
                        <span className="px-1.5 py-0.2 text-[9px] rounded-[2px] border border-[#FF5A5A]/50 bg-[#FF5A5A]/15 text-[#FF8A8A]">
                          LOST MODE ON
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-mono text-[#84958B] truncate">
                      {effectiveLocation?.address ||
                        (effectiveLocation
                          ? `Captured ${formatLastSeen(effectiveLocation.ts)} (${formatDateTime(effectiveLocation.ts)})`
                          : 'Open Location & GPS to capture real-time coordinates or enable Anti-Theft Lost Mode.')}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {effectiveLocation && (
                    <a
                      href={`https://www.google.com/maps?q=${effectiveLocation.latitude},${effectiveLocation.longitude}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono rounded-[3px] border border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF] hover:bg-[#45D6FF]/20"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>Maps</span>
                    </a>
                  )}
                  <span className="text-[11px] font-mono text-[#A3FF6F]">Open Tracker →</span>
                </div>
              </div>

              {/* Dashboard Grid: Recent Messages + Clipboard Vault + Device Activity + Latest Captures */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                {/* Recent Messages */}
                <div className="lg:col-span-6 rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#E6F0E8]">
                      <Bell className="w-3.5 h-3.5 text-[#A3FF6F]" />
                      Recent Messages &amp; Alerts
                    </span>
                    <button
                      type="button"
                      onClick={() => setSection('messages')}
                      className="text-[11px] font-mono text-[#45D6FF] hover:underline cursor-pointer"
                    >
                      View all →
                    </button>
                  </div>
                  <div className="space-y-2 max-h-64 overflow-y-auto">
                    {messagesHistory.length === 0 && notifications.length === 0 ? (
                      <div className="p-4 text-xs font-mono text-[#84958B] text-center bg-[#080A09] border border-[#1F2A23] rounded-[3px]">
                        No messages captured yet.
                      </div>
                    ) : (
                      (messagesHistory.length > 0 ? messagesHistory : notifications).slice(0, 5).map((m, i) => (
                        <div
                          key={`${m.key}-${m.postedAt}-${i}`}
                          onClick={() => setSection('messages')}
                          className="p-2.5 rounded-[3px] border border-[#1F2A23] bg-[#080A09] hover:border-[#2A362E] cursor-pointer space-y-0.5"
                        >
                          <div className="flex items-center justify-between text-[10px] font-mono">
                            <span className="text-[#45D6FF]">{m.appName || m.packageName}</span>
                            <span className="text-[#84958B]">{formatTime(m.postedAt)}</span>
                          </div>
                          <div className="text-xs font-semibold text-[#E6F0E8] truncate">
                            {m.conversationTitle || m.title}
                          </div>
                          <div className="text-[11px] text-[#84958B] truncate">
                            {m.bigText || m.text}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Device Active / Screen Timeline */}
                <div className="lg:col-span-6 rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#E6F0E8]">
                      <Activity className="w-3.5 h-3.5 text-[#45D6FF]" />
                      Device Presence &amp; Activity Log
                    </span>
                    <button
                      type="button"
                      onClick={() => setSection('activity')}
                      className="text-[11px] font-mono text-[#45D6FF] hover:underline cursor-pointer"
                    >
                      Timeline →
                    </button>
                  </div>
                  <div className="space-y-1.5 max-h-64 overflow-y-auto">
                    {activityLogs.length === 0 ? (
                      <div className="p-4 text-xs font-mono text-[#84958B] text-center bg-[#080A09] border border-[#1F2A23] rounded-[3px]">
                        Online, offline, and screen active/idle transitions will appear here.
                      </div>
                    ) : (
                      activityLogs.slice(0, 7).map((act, i) => (
                        <div
                          key={act.id || `${act.ts}-${i}`}
                          className="px-3 py-2 rounded-[3px] border border-[#1F2A23] bg-[#080A09] flex items-center justify-between gap-2 text-[11px] font-mono"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${
                                act.kind === 'online' || act.kind === 'screen_on'
                                  ? 'bg-[#4ADE80]'
                                  : act.kind === 'screen_off' || act.kind === 'charging'
                                    ? 'bg-[#45D6FF]'
                                    : 'bg-[#84958B]'
                              }`}
                            />
                            <span className="text-[#E6F0E8] truncate">{act.label}</span>
                            {act.detail && (
                              <span className="text-[#84958B] hidden sm:inline truncate">· {act.detail}</span>
                            )}
                          </div>
                          <span className="text-[10px] text-[#84958B] shrink-0">{formatTime(act.ts)}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Recent Clipboard Vault */}
                <div className="lg:col-span-6 rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#E6F0E8]">
                      <Clipboard className="w-3.5 h-3.5 text-[#A3FF6F]" />
                      MongoDB Clipboard Vault ({clipboardLogs.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => setSection('clipboard')}
                      className="text-[11px] font-mono text-[#45D6FF] hover:underline cursor-pointer"
                    >
                      Open Vault →
                    </button>
                  </div>
                  <div className="space-y-1.5 max-h-52 overflow-y-auto">
                    {clipboardLogs.length === 0 ? (
                      <div className="p-4 text-xs font-mono text-[#84958B] text-center bg-[#080A09] border border-[#1F2A23] rounded-[3px]">
                        Every copied text from phone or pushed from Web is saved here.
                      </div>
                    ) : (
                      clipboardLogs.slice(0, 5).map((c) => (
                        <div
                          key={c.id}
                          className="px-3 py-2 rounded-[3px] border border-[#1F2A23] bg-[#080A09] flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="text-[9px] font-mono text-[#84958B]">
                              <span className={c.direction === 'in' ? 'text-[#45D6FF]' : 'text-[#A3FF6F]'}>
                                {c.direction === 'in' ? 'PHONE → DB' : 'WEB → PHONE'}
                              </span>{' '}
                              · {formatDateTime(c.ts)}
                            </div>
                            <div className="text-xs font-mono text-[#E6F0E8] truncate">{c.text}</div>
                          </div>
                          <CopyButton value={c.text} />
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Latest Captures Preview */}
                <div className="lg:col-span-6 rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#E6F0E8]">
                      <ImageIcon className="w-3.5 h-3.5 text-[#45D6FF]" />
                      Latest Captures ({screenshots.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => setSection('media')}
                      className="text-[11px] font-mono text-[#45D6FF] hover:underline cursor-pointer"
                    >
                      Gallery →
                    </button>
                  </div>
                  {screenshots.length === 0 ? (
                    <div className="p-4 text-xs font-mono text-[#84958B] text-center bg-[#080A09] border border-[#1F2A23] rounded-[3px]">
                      Click Screenshot or Cam Snap in the topbar to capture.
                    </div>
                  ) : (
                    <div className="grid grid-cols-3 gap-2">
                      {screenshots.slice(0, 3).map((shot, idx) => (
                        <button
                          key={shot.id || `${shot.ts}-${idx}`}
                          type="button"
                          onClick={() => setSection('media')}
                          className="rounded-[3px] border border-[#1F2A23] bg-[#030404] overflow-hidden aspect-video cursor-pointer hover:border-[#A3FF6F]/50"
                        >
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
          )}

          {/* SECTION 2: LOCATION & ANTI-THEFT RECOVERY */}
          {section === 'location' && <AirLinkLocationPanel />}

          {/* SECTION 2B: DIGITAL WELLBEING & LIVE FOREGROUND APP */}
          {section === 'wellbeing' && <AirLinkWellbeingPanel />}

          {/* SECTION 3: SCREEN, CAMERA & VOICE RECORDER */}
          {section === 'media' && (
            <AirLinkMediaPanel defaultMode={mediaStartMode} defaultCameraFacing={mediaCameraFacing} />
          )}

          {/* SECTION 3: ANDROID TERMINAL / COMMAND RUNNER */}
          {section === 'terminal' && <AirLinkTerminalPanel />}

          {/* SECTION 4: DETAILED MESSAGES & ALERTS */}
          {section === 'messages' && <AirLinkMessagesPanel />}

          {/* SECTION 4B: CALL LOGS INSPECTOR */}
          {section === 'calllogs' && <AirLinkCallLogsPanel />}

          {/* SECTION 4C: CONTACTS DIRECTORY */}
          {section === 'contacts' && <AirLinkContactsPanel />}

          {/* SECTION 5: MONGODB CLIPBOARD VAULT */}
          {section === 'clipboard' && (
            <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-5 rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-4 space-y-3 flex flex-col">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-mono uppercase tracking-wider text-[#E6F0E8]">
                    Shared Clipboard &amp; URL Push
                  </span>
                  <button
                    type="button"
                    onClick={() => void handlePullClipboard()}
                    disabled={!isAttached || clipboardBusy}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono rounded-[3px] border border-[#1F2A23] bg-[#080A09] text-[#45D6FF] hover:border-[#45D6FF]/50 disabled:opacity-40 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Pull Phone</span>
                  </button>
                </div>

                <div
                  className={`px-2.5 py-2 rounded-[3px] border text-[11px] font-mono ${
                    effectiveTelemetry?.permissions?.clipboardIme
                      ? 'border-[#A3FF6F]/40 bg-[#A3FF6F]/10 text-[#A3FF6F]'
                      : 'border-[#1F2A23] bg-[#080A09] text-[#84958B]'
                  }`}
                >
                  {effectiveTelemetry?.permissions?.clipboardIme
                    ? 'AUTO SYNC IME ACTIVE · Phone copies sync automatically with date & time.'
                    : clipboardBlockedReason ||
                      'Auto-pulls on connect & tab open. For instant background capture on Android 10+, enable "AirLink Clipboard Keyboard" in the phone app or open AirLink on screen.'}
                </div>

                <textarea
                  rows={7}
                  value={clipboardDraft}
                  onChange={(e) => setClipboardDraft(e.target.value)}
                  placeholder="Paste text, commands, OTPs, or https:// URLs to send to your Android device..."
                  className="w-full bg-[#030404] border border-[#1F2A23] focus:border-[#A3FF6F]/60 rounded-[3px] p-3 text-xs font-mono text-[#E6F0E8]"
                />

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handlePushClipboard(false)}
                    disabled={!isAttached || clipboardBusy || !clipboardDraft.trim()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-[3px] bg-[#A3FF6F] text-[#030404] font-semibold hover:bg-[#b8ff91] disabled:opacity-40 cursor-pointer"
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

              <div className="lg:col-span-7 rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-4 space-y-3 flex flex-col min-h-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Database className="w-4 h-4 text-[#A3FF6F]" />
                    <span className="text-xs font-mono uppercase tracking-wider text-[#E6F0E8]">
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
                  <Search className="w-3.5 h-3.5 text-[#84958B] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={clipboardFilter}
                    onChange={(e) => setClipboardFilter(e.target.value)}
                    placeholder="Search saved clipboard entries..."
                    className="w-full bg-[#030404] border border-[#1F2A23] rounded-[3px] pl-8 pr-2.5 py-1.5 text-xs font-mono text-[#E6F0E8]"
                  />
                </div>

                <div className="flex-1 min-h-[240px] space-y-2 overflow-y-auto pr-0.5">
                  {filteredClipboard.length === 0 ? (
                    <div className="text-xs font-mono text-[#84958B] py-8 text-center border border-[#1F2A23] rounded-[3px] bg-[#080A09]">
                      No clipboard entries stored in MongoDB yet.
                    </div>
                  ) : (
                    filteredClipboard.map((item) => (
                      <div
                        key={item.id}
                        className="p-3 rounded-[3px] border border-[#1F2A23] bg-[#080A09] space-y-1.5"
                      >
                        <div className="flex items-center justify-between text-[10px] font-mono">
                          <span className={item.direction === 'in' ? 'text-[#45D6FF]' : 'text-[#A3FF6F]'}>
                            {item.direction === 'in' ? 'ANDROID → MONGODB' : 'WEB → ANDROID'}
                          </span>
                          <div className="flex items-center gap-2">
                            <span className="text-[#84958B]">{formatDateTime(item.ts)}</span>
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
                        <div className="text-xs font-mono text-[#E6F0E8] whitespace-pre-wrap break-all">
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
            <div className="rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-4 space-y-3">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { label: 'Root', path: rootPath },
                    { label: 'Download', path: `${rootPath}/Download` },
                    { label: 'DCIM', path: `${rootPath}/DCIM` },
                    { label: 'Documents', path: `${rootPath}/Documents` },
                    { label: 'Pictures', path: `${rootPath}/Pictures` },
                    { label: 'Android/data', path: `${rootPath}/Android/data` },
                    { label: 'Android/obb', path: `${rootPath}/Android/obb` },
                  ].map((shortcut) => (
                    <button
                      key={shortcut.label}
                      type="button"
                      disabled={!isAttached}
                      onClick={() => void loadDirectory(shortcut.path)}
                      className={`px-2 py-1 text-[11px] font-mono rounded-[3px] border cursor-pointer disabled:opacity-40 ${
                        currentPath === shortcut.path
                          ? 'border-[#A3FF6F]/50 bg-[#A3FF6F]/10 text-[#A3FF6F]'
                          : 'border-[#1F2A23] bg-[#080A09] text-[#84958B] hover:text-[#E6F0E8]'
                      }`}
                    >
                      {shortcut.label}
                    </button>
                  ))}
                  {parentPath && (
                    <button
                      type="button"
                      disabled={!isAttached}
                      onClick={() => void loadDirectory(parentPath)}
                      className="px-2 py-1 text-[11px] font-mono rounded-[3px] border border-[#1F2A23] bg-[#080A09] text-[#45D6FF] cursor-pointer disabled:opacity-40"
                    >
                      .. Up
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    className="hidden"
                    onChange={(e) => void handleUploadFiles(e.target.files)}
                  />
                  <button
                    type="button"
                    disabled={!isAttached}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono rounded-[3px] bg-[#A3FF6F] text-[#030404] font-semibold disabled:opacity-40 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload</span>
                  </button>
                  <button
                    type="button"
                    disabled={!isAttached}
                    onClick={() => setShowNewFolder((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono rounded-[3px] border border-[#1F2A23] bg-[#080A09] text-[#E6F0E8] disabled:opacity-40 cursor-pointer"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                    <span>New Folder</span>
                  </button>
                  <button
                    type="button"
                    disabled={!isAttached}
                    onClick={() => void loadDirectory(currentPath)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono rounded-[3px] border border-[#1F2A23] bg-[#080A09] text-[#84958B] disabled:opacity-40 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${filesBusy ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <div className="flex-1 px-2.5 py-1.5 rounded-[3px] border border-[#1F2A23] bg-[#030404] text-xs font-mono text-[#E6F0E8] truncate">
                  {currentPath}
                </div>
                <input
                  type="text"
                  value={fileFilter}
                  onChange={(e) => setFileFilter(e.target.value)}
                  placeholder="Filter files..."
                  className="sm:w-56 bg-[#030404] border border-[#1F2A23] rounded-[3px] px-2.5 py-1.5 text-xs font-mono text-[#E6F0E8]"
                />
              </div>

              {showNewFolder && (
                <div className="flex items-center gap-2 p-2.5 rounded-[3px] border border-[#1F2A23] bg-[#080A09]">
                  <input
                    type="text"
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    placeholder="Folder name..."
                    className="flex-1 bg-[#030404] border border-[#1F2A23] rounded-[3px] px-2.5 py-1 text-xs font-mono text-[#E6F0E8]"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCreateFolder()}
                    className="px-3 py-1 text-xs font-mono rounded-[3px] bg-[#A3FF6F] text-[#030404] font-semibold cursor-pointer"
                  >
                    Create
                  </button>
                </div>
              )}

              {transferStatus && (
                <div className="px-3 py-2 rounded-[3px] border border-[#45D6FF]/40 bg-[#45D6FF]/10 text-xs font-mono text-[#45D6FF] flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{transferStatus}</span>
                </div>
              )}

              <div className="overflow-x-auto border border-[#1F2A23] rounded-[3px]">
                <table className="w-full text-left text-xs font-mono">
                  <thead className="bg-[#080A09] border-b border-[#1F2A23] text-[#84958B] text-[10px] uppercase">
                    <tr>
                      <th className="py-2 px-3">Name</th>
                      <th className="py-2 px-3">Size</th>
                      <th className="py-2 px-3 hidden sm:table-cell">Modified</th>
                      <th className="py-2 px-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1F2A23]/60">
                    {!isAttached ? (
                      <tr>
                        <td colSpan={4} className="py-6 text-center text-[#84958B]">
                          Attach an online device to browse files.
                        </td>
                      </tr>
                    ) : filteredFiles.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-6 text-center text-[#84958B]">
                          {filesBusy ? 'Reading device directory...' : 'Directory is empty'}
                        </td>
                      </tr>
                    ) : (
                      filteredFiles.map((entry) => (
                        <tr key={entry.path} className="hover:bg-[#121815]/60">
                          <td className="py-2 px-3">
                            {entry.isDir ? (
                              <button
                                type="button"
                                onClick={() => void loadDirectory(entry.path)}
                                className="inline-flex items-center gap-2 text-[#45D6FF] hover:underline cursor-pointer"
                              >
                                <Folder className="w-3.5 h-3.5 shrink-0" />
                                <span>{entry.name}</span>
                              </button>
                            ) : (
                              <span className="inline-flex items-center gap-2 text-[#E6F0E8]">
                                <FileIcon className="w-3.5 h-3.5 text-[#84958B] shrink-0" />
                                <span>{entry.name}</span>
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3 text-[#84958B]">{entry.isDir ? '—' : formatBytes(entry.size)}</td>
                          <td className="py-2 px-3 text-[#84958B] hidden sm:table-cell">
                            {entry.modifiedAt ? formatTime(entry.modifiedAt) : '—'}
                          </td>
                          <td className="py-2 px-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              {!entry.isDir && (
                                <button
                                  type="button"
                                  onClick={() => void handleDownloadFile(entry)}
                                  title="Download file"
                                  className="p-1 rounded-[2px] border border-[#1F2A23] bg-[#080A09] text-[#A3FF6F] cursor-pointer"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => void handleDeleteEntry(entry)}
                                title="Delete"
                                className="p-1 rounded-[2px] border border-[#1F2A23] bg-[#080A09] text-[#FF6B6B] cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* SECTION 7: APPS LAUNCHER */}
          {section === 'apps' && (
            <div className="rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-mono uppercase tracking-wider text-[#E6F0E8]">
                  <AppWindow className="w-4 h-4 text-[#45D6FF]" />
                  Installed Android Packages ({filteredApps.length})
                </span>
                <div className="flex items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 text-[11px] font-mono text-[#84958B] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeSystemApps}
                      onChange={(e) => {
                        const next = e.target.checked;
                        setIncludeSystemApps(next);
                        void loadApps(next);
                      }}
                    />
                    <span>System</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => void loadApps()}
                    disabled={!isAttached || appsBusy}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono rounded-[3px] border border-[#1F2A23] bg-[#080A09] text-[#E6F0E8] disabled:opacity-40 cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${appsBusy ? 'animate-spin' : ''}`} />
                    <span>Load</span>
                  </button>
                </div>
              </div>

              <input
                type="text"
                value={appFilter}
                onChange={(e) => setAppFilter(e.target.value)}
                placeholder="Search app name or package..."
                className="w-full bg-[#030404] border border-[#1F2A23] rounded-[3px] px-2.5 py-1.5 text-xs font-mono text-[#E6F0E8]"
              />

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-[480px] overflow-y-auto">
                {filteredApps.length === 0 ? (
                  <div className="md:col-span-2 p-6 text-center text-xs font-mono text-[#84958B] border border-[#1F2A23] rounded-[3px] bg-[#080A09]">
                    {appsBusy ? 'Enumerating installed packages...' : 'Click Load to fetch installed apps.'}
                  </div>
                ) : (
                  filteredApps.map((app) => (
                    <div
                      key={app.packageName}
                      className="px-3 py-2 rounded-[3px] border border-[#1F2A23] bg-[#080A09] flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-[#E6F0E8] truncate">
                          {app.label}{' '}
                          <span className="text-[10px] font-mono text-[#84958B]">v{app.versionName || '?'}</span>
                        </div>
                        <div className="text-[10px] font-mono text-[#84958B] truncate">{app.packageName}</div>
                      </div>
                      <button
                        type="button"
                        disabled={!isAttached}
                        onClick={() => void handleLaunchApp(app.packageName, app.label)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-mono rounded-[2px] border border-[#1F2A23] bg-[#0C100E] text-[#A3FF6F] hover:border-[#A3FF6F]/50 disabled:opacity-40 cursor-pointer shrink-0"
                      >
                        <Play className="w-3 h-3" />
                        <span>Launch</span>
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* SECTION 8: ACTIVITY TIMELINE, SAVED DEVICES & RELAY/QR PAIRING */}
          {section === 'activity' && (
            <div className="space-y-4">
              {/* Relay & Tunnel Controls */}
              <div className="rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-4 space-y-3">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-mono uppercase tracking-wider text-[#E6F0E8]">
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
                      className="w-64 bg-[#030404] border border-[#1F2A23] rounded-[3px] px-2.5 py-1.5 text-xs font-mono text-[#E6F0E8]"
                    />
                    <button
                      type="button"
                      onClick={() => void createPairingRoom()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-[3px] bg-[#A3FF6F] text-[#030404] font-semibold cursor-pointer"
                    >
                      <QrCode className="w-3.5 h-3.5" />
                      <span>{roomInfo ? 'New PIN' : 'Generate QR'}</span>
                    </button>
                  </div>
                </div>

                {relayInfo && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[#1F2A23]/60">
                    {relayInfo.publicWsUrl && (
                      <button
                        type="button"
                        onClick={() => setWsUrl(relayInfo.publicWsUrl!, false)}
                        className={`px-2 py-0.5 text-[10px] font-mono rounded-[2px] border cursor-pointer ${
                          wsUrl === relayInfo.publicWsUrl
                            ? 'border-[#A3FF6F]/60 bg-[#A3FF6F]/15 text-[#A3FF6F]'
                            : 'border-[#1F2A23] bg-[#080A09] text-[#84958B]'
                        }`}
                      >
                        {relayInfo.publicWsUrl} (Any Network)
                      </button>
                    )}
                    {relayInfo.lanIps.map((ip) => {
                      const c = `ws://${ip}:${relayInfo.relayPort}`;
                      return (
                        <button
                          key={ip}
                          type="button"
                          onClick={() => setWsUrl(c, true)}
                          className={`px-2 py-0.5 text-[10px] font-mono rounded-[2px] border cursor-pointer ${
                            wsUrl === c
                              ? 'border-[#A3FF6F]/50 bg-[#A3FF6F]/10 text-[#A3FF6F]'
                              : 'border-[#1F2A23] bg-[#080A09] text-[#84958B]'
                          }`}
                        >
                          {c} (LAN)
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Website-Built Auto-Connect APK Builder */}
              <div className="rounded-[4px] border border-[#A3FF6F]/30 bg-[#0C100E] p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
                <div className="lg:col-span-8 space-y-2.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-mono uppercase tracking-wider text-[#A3FF6F] font-semibold">
                      Build &amp; Download Auto-Connect APK
                    </span>
                    <span
                      className={`px-1.5 py-0.5 text-[9px] font-mono rounded-[2px] border ${
                        apkBuilding
                          ? 'border-[#F5C451]/40 bg-[#F5C451]/10 text-[#F5C451]'
                          : apkStatus?.exists
                            ? 'border-[#4ADE80]/40 bg-[#4ADE80]/10 text-[#4ADE80]'
                            : 'border-[#1F2A23] bg-[#080A09] text-[#84958B]'
                      }`}
                    >
                      {apkBuilding ? 'BUILDING...' : apkStatus?.exists ? 'SIGNED DEBUG APK READY' : 'NOT BUILT YET'}
                    </span>
                    {apkStatus?.sizeBytes ? (
                      <span className="text-[10px] font-mono text-[#84958B]">
                        {formatBytes(apkStatus.sizeBytes)}
                        {apkStatus.updatedAt ? ` · ${formatDateTime(apkStatus.updatedAt)}` : ''}
                      </span>
                    ) : null}
                  </div>
                  <p className="text-xs text-[#84958B] leading-relaxed">
                    Compiles <code className="text-[#E6F0E8]">android-companion</code> right from this server and embeds the active relay URL, all LAN fallback URLs, website bootstrap URL, and your relay enrollment key so opening the installed app auto-connects immediately.
                  </p>

                  {apkStatus?.bakedConfig && (
                    <div className="p-2.5 rounded-[3px] border border-[#1F2A23] bg-[#030404] space-y-1 text-[11px] font-mono">
                      <div className="truncate">
                        <span className="text-[#84958B]">Primary Endpoint: </span>
                        <span className="text-[#45D6FF]">{apkStatus.bakedConfig.wsUrl}</span>
                      </div>
                      <div className="text-[#84958B] truncate">
                        Fallbacks: {apkStatus.bakedConfig.fallbackUrls.length} · Bootstrap:{' '}
                        {apkStatus.bakedConfig.bootstrapUrls.length} · Auto-Connect:{' '}
                        <span className="text-[#A3FF6F]">ON</span>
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
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-mono font-semibold rounded-[3px] bg-[#A3FF6F] hover:bg-[#b8ff91] text-[#030404] disabled:opacity-45 cursor-pointer"
                    >
                      {apkBuilding ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                      <span>{apkBuilding ? 'Compiling APK...' : apkStatus?.exists ? 'Rebuild APK with Current Endpoint' : 'Build Auto-Connect APK'}</span>
                    </button>
                    {apkStatus?.exists && (
                      <a
                        href="/api/device-link/apk?download=1"
                        download="hackite-airlink-companion.apk"
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-mono rounded-[3px] border border-[#45D6FF]/50 bg-[#45D6FF]/15 text-[#45D6FF] hover:bg-[#45D6FF]/25"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download .APK</span>
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => void loadApkStatus()}
                      className="px-2.5 py-2 text-xs font-mono rounded-[3px] border border-[#1F2A23] bg-[#080A09] text-[#84958B] hover:text-[#E6F0E8] cursor-pointer"
                    >
                      Refresh Status
                    </button>
                  </div>

                  {apkStatus?.exists && (
                    <div className="flex items-center gap-2 pt-1">
                      <code className="flex-1 px-2.5 py-1.5 rounded-[3px] border border-[#1F2A23] bg-[#030404] text-[10px] font-mono text-[#E6F0E8] truncate">
                        {apkDownloadAbsoluteUrl}
                      </code>
                      <CopyButton value={apkDownloadAbsoluteUrl} />
                    </div>
                  )}
                </div>

                <div className="lg:col-span-4 flex flex-col items-center justify-center p-3 rounded-[3px] border border-[#1F2A23] bg-[#080A09] text-center gap-2">
                  {apkStatus?.exists ? (
                    <>
                      <QrCodeSvg value={apkDownloadAbsoluteUrl} size={140} />
                      <div className="text-[10px] font-mono text-[#84958B]">
                        Scan with phone camera to download &amp; install APK directly
                      </div>
                    </>
                  ) : (
                    <div className="py-6 px-3 text-[11px] font-mono text-[#84958B] space-y-1.5">
                      <Smartphone className="w-7 h-7 mx-auto text-[#A3FF6F]" />
                      <div>Build APK first to unlock phone download link &amp; camera QR.</div>
                    </div>
                  )}
                </div>
              </div>

              {/* QR Pairing & Saved Devices Manager */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-5 rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-5 flex flex-col items-center justify-center text-center gap-3">
                  {roomInfo ? (
                    <>
                      <QrCodeSvg value={qrPayloadString} size={184} />
                      <div className="flex items-center gap-2">
                        <span className="text-xl font-mono font-bold tracking-[0.25em] text-[#A3FF6F]">
                          {roomInfo.pin}
                        </span>
                        <CopyButton value={roomInfo.pin} />
                      </div>
                      <div className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[3px] border border-[#1F2A23] bg-[#030404]">
                        <code className="text-[10px] font-mono text-[#45D6FF] truncate">{wsUrl.trim()}</code>
                        <CopyButton value={wsUrl.trim()} />
                      </div>
                    </>
                  ) : (
                    <div className="py-6 space-y-2 text-xs text-[#84958B]">
                      <QrCode className="w-8 h-8 mx-auto text-[#A3FF6F]" />
                      <div>Click Generate QR above to pair another Android phone.</div>
                    </div>
                  )}
                </div>

                <div className="lg:col-span-7 rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-4 space-y-3 flex flex-col min-h-0">
                  <div className="text-xs font-mono uppercase tracking-wider text-[#E6F0E8]">
                    Manage Saved Devices ({savedDevices.length})
                  </div>
                  <div className="space-y-2 max-h-64 overflow-y-auto">
                    {savedDevices.map((sd) => {
                      const attached = connState === 'paired' && attachedDeviceId === sd.deviceId;
                      const editing = editingAliasId === sd.deviceId;
                      return (
                        <div
                          key={sd.deviceId}
                          className="p-3 rounded-[3px] border border-[#1F2A23] bg-[#080A09] flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            {editing ? (
                              <div className="flex items-center gap-1">
                                <input
                                  type="text"
                                  value={aliasDraft}
                                  onChange={(e) => setAliasDraft(e.target.value)}
                                  className="bg-[#030404] border border-[#A3FF6F]/60 rounded-[2px] px-2 py-0.5 text-xs font-mono text-[#E6F0E8]"
                                  autoFocus
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    void renameSavedDevice(sd.deviceId, aliasDraft).then(() => setEditingAliasId(null))
                                  }
                                  className="p-1 text-[#A3FF6F] cursor-pointer"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#E6F0E8]">
                                <span>{sd.alias || sd.name}</span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingAliasId(sd.deviceId);
                                    setAliasDraft(sd.alias || '');
                                  }}
                                  className="text-[#84958B] hover:text-[#E6F0E8] cursor-pointer"
                                >
                                  <Pencil className="w-3 h-3" />
                                </button>
                              </div>
                            )}
                            <div className="text-[10px] font-mono text-[#84958B]">
                              {sd.manufacturer} {sd.model} · Seen {formatLastSeen(sd.lastSeenAt)}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {attached ? (
                              <button
                                type="button"
                                onClick={detachDevice}
                                className="px-2 py-1 text-[10px] font-mono rounded-[2px] border border-[#1F2A23] text-[#84958B] cursor-pointer"
                              >
                                Detach
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={!sd.online}
                                onClick={() => void attachSavedDevice(sd.deviceId)}
                                className="px-2 py-1 text-[10px] font-mono rounded-[2px] bg-[#A3FF6F] text-[#030404] font-semibold disabled:opacity-40 cursor-pointer"
                              >
                                {sd.online ? 'Attach' : 'Offline'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void deleteSavedDevice(sd.deviceId)}
                              className="p-1 rounded-[2px] border border-[#1F2A23] text-[#84958B] hover:text-[#FF5A5A] cursor-pointer"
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
                <div className="rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#E6F0E8]">
                        <Database className="w-4 h-4 text-[#A3FF6F]" />
                        <span>Stored Data Retention &amp; Date Cleanup</span>
                      </div>
                      <p className="text-[11px] font-mono text-[#84958B]">
                        Data captured online or buffered offline on the APK stays saved in MongoDB until you delete it by date, range, or category.
                      </p>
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
              <div className="rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-mono uppercase tracking-wider text-[#E6F0E8]">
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
                    <div className="text-xs font-mono text-[#84958B] py-6 text-center">
                      No activity transitions logged yet.
                    </div>
                  ) : (
                    activityLogs.map((act, i) => (
                      <div
                        key={`${act.id || act.ts}-${i}`}
                        className="px-3 py-2 rounded-[3px] border border-[#1F2A23] bg-[#080A09] flex items-center justify-between gap-2 text-xs font-mono"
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
                          <span className="text-[#E6F0E8]">{act.label}</span>
                          {act.detail && <span className="text-[#84958B]">· {act.detail}</span>}
                        </div>
                        <span className="text-[10px] text-[#84958B] shrink-0">{formatDateTime(act.ts)}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* INTEGRATED AIRLINK STATUS BAR */}
      <footer className="border-t border-[#1F2A23] bg-[#0C100E] px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-[#84958B] shrink-0">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 text-[#E6F0E8]">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                isOnline ? (isScreenActive ? 'bg-[#4ADE80]' : 'bg-[#45D6FF]') : 'bg-[#84958B]'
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
            <span className={relayInfo?.mongoConnected ? 'text-[#A3FF6F]' : 'text-[#84958B]'}>
              {relayInfo?.mongoConnected ? 'ATLAS SYNCED' : 'OFFLINE'}
            </span>
          </span>
          {effectiveTelemetry && (
            <>
              <span>
                BAT: <span className="text-[#E6F0E8]">{effectiveTelemetry.batteryLevel}%</span>
              </span>
              <span>
                NET:{' '}
                <span className="text-[#E6F0E8]">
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
          {pingMs !== null && isAttached && <span className="text-[#A3FF6F]">RTT {pingMs}ms</span>}
          <span>SYNC: {effectiveTelemetry?.ts ? formatTime(effectiveTelemetry.ts) : '—'}</span>
        </div>
      </footer>
    </div>
  );
};
