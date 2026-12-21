'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Download,
  ExternalLink,
  FileAudio,
  FileText,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  MessageCircle,
  MessageSquarePlus,
  Phone,
  Plus,
  RefreshCw,
  Reply,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { base64ToUint8Array } from '@/lib/deviceLink/client';
import type {
  DeviceFileEntry,
  DeviceNotification,
  FilesListResult,
  FileThumbnailBatchResult,
  WhatsAppMediaRootsResult,
} from '@/lib/deviceLink/protocol';
import { useAirLink } from '@/context/AirLinkContext';
import { useWorkbench } from '@/context/WorkbenchContext';
import { formatBytes, formatDateTime, formatTime } from './airlinkHelpers';

type StudioTab = 'chats' | 'media' | 'autoreply';
type MediaBucket = 'statuses' | 'images' | 'video' | 'voice' | 'documents';

interface ThreadMessageItem {
  id: string;
  direction: 'in' | 'out';
  sender: string;
  text: string;
  ts: number;
  deletedNotice?: boolean;
  isLive?: boolean;
}

interface WhatsAppThreadSummary {
  chatKey: string;
  packageName: string;
  chatTitle: string;
  isGroup: boolean;
  isBusiness: boolean;
  lastTs: number;
  lastPreview: string;
  hasDeletedNotice: boolean;
  deletedCount: number;
  liveKey: string | null;
  liveNotification: DeviceNotification | null;
  messages: ThreadMessageItem[];
}

const DELETED_TEXT_RE =
  /^(this message was deleted|you deleted this message|waiting for this message\. this may take a while\.?|message deleted)/i;
const SUMMARY_ROLLUP_RE = /^\d+\s+new\s+messages(\s+from\s+\d+\s+chats?)?/i;

function isWhatsAppPkg(pkg: string): boolean {
  return pkg === 'com.whatsapp' || pkg === 'com.whatsapp.w4b';
}

function guessMimeType(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.3gp')) return 'video/3gpp';
  if (lower.endsWith('.opus')) return 'audio/ogg; codecs=opus';
  if (lower.endsWith('.ogg')) return 'audio/ogg';
  if (lower.endsWith('.m4a')) return 'audio/mp4';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  return 'application/octet-stream';
}

export const AirLinkWhatsAppPanel: React.FC = () => {
  const { pushToast } = useWorkbench();
  const {
    client,
    connState,
    notifications,
    messagesHistory,
    loadNotifications,
    sentWhatsAppReplies,
    recordWhatsAppSentReply,
    clearWhatsAppSentReplies,
    automationRules,
    addAutomationRule,
    toggleAutomationRule,
    deleteAutomationRule,
    setErrorBanner,
  } = useAirLink();

  const isAttached = connState === 'paired';
  const [activeTab, setActiveTab] = useState<StudioTab>('chats');

  // Chats & Anti-Delete state
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedChatKey, setSelectedChatKey] = useState<string | null>(null);
  const [antiDeleteOnly, setAntiDeleteOnly] = useState(false);
  const [replyDraft, setReplyDraft] = useState('');
  const [replyBusy, setReplyBusy] = useState(false);
  const [actionBusyIdx, setActionBusyIdx] = useState<number | null>(null);

  // Start New Chat / Auto-Send state
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [newPhone, setNewPhone] = useState('');
  const [newMessage, setNewMessage] = useState('');
  const [newBusiness, setNewBusiness] = useState(false);
  const [newAutoSend, setNewAutoSend] = useState(false);
  const [newChatBusy, setNewChatBusy] = useState(false);

  // Statuses & Media state
  const [mediaRoots, setMediaRoots] = useState<WhatsAppMediaRootsResult | null>(null);
  const [mediaBucket, setMediaBucket] = useState<MediaBucket>('statuses');
  const [mediaFiles, setMediaFiles] = useState<DeviceFileEntry[]>([]);
  const [mediaThumbMap, setMediaThumbMap] = useState<Record<string, string>>({});
  const [mediaBusy, setMediaBusy] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [previewEntry, setPreviewEntry] = useState<DeviceFileEntry | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [downloadingPath, setDownloadingPath] = useState<string | null>(null);

  // Auto-Reply builder state
  const [ruleName, setRuleName] = useState('');
  const [ruleMatchQuery, setRuleMatchQuery] = useState('');
  const [ruleReplyText, setRuleReplyText] = useState('');
  const [ruleScreenOffOnly, setRuleScreenOffOnly] = useState(true);
  const [rulePlayChime, setRulePlayChime] = useState(false);
  const [ruleWebNotify, setRuleWebNotify] = useState(true);

  const liveMap = useMemo(() => {
    const map = new Map<string, DeviceNotification>();
    for (const n of notifications) {
      if (isWhatsAppPkg(n.packageName)) {
        map.set(n.key, n);
      }
    }
    return map;
  }, [notifications]);

  // Build deduplicated two-sided WhatsApp threads with Anti-Delete retention
  const threads = useMemo(() => {
    const combined = new Map<string, DeviceNotification & { isLive: boolean }>();
    for (const n of messagesHistory) {
      if (!isWhatsAppPkg(n.packageName)) continue;
      const body = (n.bigText || n.text || '').trim();
      if (SUMMARY_ROLLUP_RE.test(body) && (!n.messages || n.messages.length === 0)) continue;
      if (n.category === 'call') continue;
      combined.set(`${n.key}-${n.postedAt}`, { ...n, isLive: liveMap.has(n.key) });
    }
    for (const n of notifications) {
      if (!isWhatsAppPkg(n.packageName)) continue;
      const body = (n.bigText || n.text || '').trim();
      if (SUMMARY_ROLLUP_RE.test(body) && (!n.messages || n.messages.length === 0)) continue;
      if (n.category === 'call') continue;
      combined.set(`${n.key}-${n.postedAt}`, { ...n, isLive: true });
    }

    const threadMap = new Map<string, WhatsAppThreadSummary>();

    const ensureThread = (pkg: string, title: string, isGroup: boolean) => {
      const chatKey = `${pkg}:${title.toLowerCase()}`;
      let t = threadMap.get(chatKey);
      if (!t) {
        t = {
          chatKey,
          packageName: pkg,
          chatTitle: title,
          isGroup,
          isBusiness: pkg === 'com.whatsapp.w4b',
          lastTs: 0,
          lastPreview: '',
          hasDeletedNotice: false,
          deletedCount: 0,
          liveKey: null,
          liveNotification: null,
          messages: [],
        };
        threadMap.set(chatKey, t);
      }
      return t;
    };

    const sortedItems = Array.from(combined.values()).sort((a, b) => a.postedAt - b.postedAt);
    const seenFingerprints = new Map<string, Set<string>>();

    for (const item of sortedItems) {
      const chatTitle = (item.conversationTitle || item.title || 'WhatsApp').trim();
      const t = ensureThread(item.packageName, chatTitle, Boolean(item.isGroup || item.conversationTitle));
      if (!seenFingerprints.has(t.chatKey)) seenFingerprints.set(t.chatKey, new Set());
      const fpSet = seenFingerprints.get(t.chatKey)!;

      if (item.isGroup || item.conversationTitle) t.isGroup = true;
      if (item.isLive) {
        if (!t.liveNotification || item.postedAt >= t.liveNotification.postedAt) {
          t.liveNotification = item;
          t.liveKey = item.key;
        }
      }

      if (item.messages && item.messages.length > 0) {
        for (const m of item.messages) {
          const clean = m.text.trim();
          if (!clean) continue;
          const ts = m.ts || item.postedAt;
          const deletedNotice = DELETED_TEXT_RE.test(clean);
          const fp = `${m.sender.toLowerCase()}|${clean}|${Math.floor(ts / 5000)}`;
          if (fpSet.has(fp)) continue;
          fpSet.add(fp);
          if (deletedNotice) {
            t.hasDeletedNotice = true;
            t.deletedCount += 1;
          }
          t.messages.push({
            id: `${t.chatKey}-${ts}-${t.messages.length}`,
            direction: 'in',
            sender: m.sender || chatTitle,
            text: clean,
            ts,
            deletedNotice,
            isLive: item.isLive,
          });
          if (ts >= t.lastTs) {
            t.lastTs = ts;
            t.lastPreview = deletedNotice ? 'Deleted message preserved above' : clean;
          }
        }
      } else {
        const clean = (item.bigText || item.text || '').trim();
        if (!clean) continue;
        const deletedNotice = DELETED_TEXT_RE.test(clean);
        const fp = `${chatTitle.toLowerCase()}|${clean}|${Math.floor(item.postedAt / 5000)}`;
        if (fpSet.has(fp)) continue;
        fpSet.add(fp);
        if (deletedNotice) {
          t.hasDeletedNotice = true;
          t.deletedCount += 1;
        }
        t.messages.push({
          id: `${t.chatKey}-${item.postedAt}-${t.messages.length}`,
          direction: 'in',
          sender: item.title || chatTitle,
          text: clean,
          ts: item.postedAt,
          deletedNotice,
          isLive: item.isLive,
        });
        if (item.postedAt >= t.lastTs) {
          t.lastTs = item.postedAt;
          t.lastPreview = deletedNotice ? 'Deleted message preserved above' : clean;
        }
      }
    }

    // Merge outgoing AirLink replies
    for (const out of sentWhatsAppReplies) {
      const t = ensureThread(
        out.chatKey.startsWith('com.whatsapp.w4b:') ? 'com.whatsapp.w4b' : 'com.whatsapp',
        out.chatTitle,
        false
      );
      t.messages.push({
        id: out.id,
        direction: 'out',
        sender: 'You (AirLink)',
        text: out.text,
        ts: out.ts,
      });
      if (out.ts >= t.lastTs) {
        t.lastTs = out.ts;
        t.lastPreview = `You: ${out.text}`;
      }
    }

    const list = Array.from(threadMap.values()).map((t) => ({
      ...t,
      messages: [...t.messages].sort((a, b) => a.ts - b.ts),
    }));
    list.sort((a, b) => b.lastTs - a.lastTs);
    return list;
  }, [liveMap, messagesHistory, notifications, sentWhatsAppReplies]);

  const filteredThreads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return threads.filter((t) => {
      if (antiDeleteOnly && !t.hasDeletedNotice) return false;
      if (!q) return true;
      if (t.chatTitle.toLowerCase().includes(q)) return true;
      return t.messages.some(
        (m) => m.text.toLowerCase().includes(q) || m.sender.toLowerCase().includes(q)
      );
    });
  }, [antiDeleteOnly, searchQuery, threads]);

  const selectedThread = useMemo(() => {
    if (!selectedChatKey) return filteredThreads[0] ?? null;
    return (
      filteredThreads.find((t) => t.chatKey === selectedChatKey) ??
      threads.find((t) => t.chatKey === selectedChatKey) ??
      filteredThreads[0] ??
      null
    );
  }, [filteredThreads, selectedChatKey, threads]);

  const handleSendQuickReply = async (textOverride?: string) => {
    if (!client || !isAttached || !selectedThread?.liveKey) return;
    const text = (textOverride ?? replyDraft).trim();
    if (!text) return;
    setReplyBusy(true);
    try {
      await client.call('notifications.reply', { key: selectedThread.liveKey, text });
      recordWhatsAppSentReply(selectedThread.chatKey, selectedThread.chatTitle, text);
      if (!textOverride) setReplyDraft('');
      pushToast('WhatsApp reply sent', 'success');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to send WhatsApp reply');
    } finally {
      setReplyBusy(false);
    }
  };

  const handleTriggerAction = async (actionIndex: number, label: string) => {
    if (!client || !isAttached || !selectedThread?.liveKey) return;
    setActionBusyIdx(actionIndex);
    try {
      await client.call('notifications.action', { key: selectedThread.liveKey, actionIndex });
      pushToast(`Triggered "${label}"`, 'success');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Notification action failed');
    } finally {
      setActionBusyIdx(null);
    }
  };

  const handleOpenNotification = async () => {
    if (!client || !isAttached || !selectedThread?.liveKey) return;
    try {
      await client.call('notifications.open', { key: selectedThread.liveKey });
      pushToast('Opened chat on phone', 'info');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to open notification');
    }
  };

  const handleStartNewChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client || !isAttached || !newPhone.trim()) return;
    setNewChatBusy(true);
    try {
      const res = await client.call<{
        opened: boolean;
        packageName: string;
        phone: string;
        autoSendScheduled: boolean;
      }>('whatsapp.open_chat', {
        phone: newPhone.trim(),
        message: newMessage.trim() || undefined,
        business: newBusiness,
        autoSend: newAutoSend,
      });
      if (newMessage.trim()) {
        const cleanDigits = res.phone || newPhone.trim();
        recordWhatsAppSentReply(
          `${res.packageName}:${cleanDigits.toLowerCase()}`,
          cleanDigits,
          newMessage.trim()
        );
      }
      pushToast(
        res.autoSendScheduled ? 'WhatsApp chat opened & auto-send queued' : 'Opened WhatsApp chat on phone',
        'success'
      );
      setNewPhone('');
      setNewMessage('');
      setNewChatOpen(false);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to open WhatsApp chat');
    } finally {
      setNewChatBusy(false);
    }
  };

  // Statuses & Media Loader
  const loadMediaBucket = useCallback(
    async (bucket: MediaBucket, rootsOverride?: WhatsAppMediaRootsResult | null) => {
      if (!client || !isAttached) return;
      setMediaBusy(true);
      setMediaError(null);
      try {
        let roots = rootsOverride ?? mediaRoots;
        if (!roots) {
          roots = await client.call<WhatsAppMediaRootsResult>('whatsapp.media_roots', {});
          setMediaRoots(roots);
        }
        const targetPath = roots.paths[bucket];
        const listing = await client.call<FilesListResult>('files.list', { path: targetPath });
        const sorted = [...(listing.entries || [])]
          .filter((e) => !e.isDir && !e.name.startsWith('.nomedia'))
          .sort((a, b) => (b.modifiedAt || 0) - (a.modifiedAt || 0));
        setMediaFiles(sorted);

        if (bucket === 'statuses' || bucket === 'images' || bucket === 'video') {
          const thumbPaths = sorted.slice(0, 36).map((f) => f.path);
          if (thumbPaths.length > 0) {
            const batch = await client
              .call<FileThumbnailBatchResult>('files.thumbnails_batch', {
                paths: thumbPaths,
                maxSize: 220,
              })
              .catch(() => null);
            if (batch?.thumbnails) {
              const nextMap: Record<string, string> = {};
              for (const t of batch.thumbnails) {
                if (t.dataBase64) nextMap[t.path] = `data:${t.mime};base64,${t.dataBase64}`;
              }
              setMediaThumbMap((prev) => ({ ...prev, ...nextMap }));
            }
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to read WhatsApp media folder';
        setMediaError(msg);
        setMediaFiles([]);
      } finally {
        setMediaBusy(false);
      }
    },
    [client, isAttached, mediaRoots]
  );

  const refreshMediaRoots = useCallback(async () => {
    if (!client || !isAttached) return;
    setMediaBusy(true);
    setMediaError(null);
    try {
      const roots = await client.call<WhatsAppMediaRootsResult>('whatsapp.media_roots', {});
      setMediaRoots(roots);
      await loadMediaBucket(mediaBucket, roots);
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : 'Failed to inspect WhatsApp media roots');
      setMediaBusy(false);
    }
  }, [client, isAttached, loadMediaBucket, mediaBucket]);

  useEffect(() => {
    if (activeTab === 'media' && isAttached && !mediaRoots && !mediaBusy) {
      void refreshMediaRoots();
    }
  }, [activeTab, isAttached, mediaBusy, mediaRoots, refreshMediaRoots]);

  const readWholeFileBlob = async (entry: DeviceFileEntry): Promise<Blob> => {
    if (!client) throw new Error('Not connected');
    const chunkSize = 256 * 1024;
    let offset = 0;
    const chunks: Uint8Array[] = [];
    while (true) {
      const res = await client.call<{
        dataBase64: string;
        bytesRead: number;
        eof: boolean;
      }>('files.read_chunk', { path: entry.path, offset, length: chunkSize });
      if (res.dataBase64) {
        chunks.push(base64ToUint8Array(res.dataBase64));
      }
      offset += res.bytesRead || 0;
      if (res.eof || (res.bytesRead || 0) === 0) break;
    }
    const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
    const merged = new Uint8Array(total);
    let cursor = 0;
    for (const c of chunks) {
      merged.set(c, cursor);
      cursor += c.byteLength;
    }
    return new Blob([merged], { type: guessMimeType(entry.name) });
  };

  const handleSaveMediaFile = async (entry: DeviceFileEntry) => {
    if (!isAttached) return;
    setDownloadingPath(entry.path);
    try {
      const blob = await readWholeFileBlob(entry);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = entry.name;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
      pushToast(`Saved ${entry.name}`, 'success');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : `Failed to download ${entry.name}`);
    } finally {
      setDownloadingPath(null);
    }
  };

  const handlePreviewMediaFile = async (entry: DeviceFileEntry) => {
    if (!isAttached) return;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewEntry(entry);
    setPreviewUrl(null);
    setPreviewLoading(true);
    try {
      const blob = await readWholeFileBlob(entry);
      setPreviewUrl(URL.createObjectURL(blob));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : `Failed to preview ${entry.name}`);
      setPreviewEntry(null);
    } finally {
      setPreviewLoading(false);
    }
  };

  const closeMediaPreview = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewEntry(null);
    setPreviewUrl(null);
  };

  const handleOpenSystemFiles = async () => {
    if (!client || !isAttached) return;
    try {
      await client.call('files.open_system_ui', {
        path: mediaRoots?.paths[mediaBucket] || undefined,
      });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to open phone Files app');
    }
  };

  const handleCreateAutoReplyRule = (e: React.FormEvent) => {
    e.preventDefault();
    const reply = ruleReplyText.trim();
    if (!reply) return;
    addAutomationRule({
      name: ruleName.trim() || (ruleMatchQuery.trim() ? `Auto-Reply: ${ruleMatchQuery.trim()}` : 'WhatsApp Auto-Reply'),
      enabled: true,
      kind: 'whatsapp_auto_reply',
      matchQuery: ruleMatchQuery.trim() || undefined,
      autoReplyText: reply,
      onlyWhenScreenOff: ruleScreenOffOnly,
      playChime: rulePlayChime,
      webNotify: ruleWebNotify,
    });
    setRuleName('');
    setRuleMatchQuery('');
    setRuleReplyText('');
    pushToast('WhatsApp Auto-Reply rule added', 'success');
  };

  const waAutoReplyRules = useMemo(
    () => automationRules.filter((r) => r.kind === 'whatsapp_auto_reply'),
    [automationRules]
  );

  const deletedThreadCount = useMemo(
    () => threads.filter((t) => t.hasDeletedNotice).length,
    [threads]
  );

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3">
      {/* Studio Top Bar */}
      <div className="rounded-[4px] border border-[#222B38] bg-[#11151C] p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-mono font-semibold text-[#E8EDF4]">
            <MessageCircle className="w-4 h-4 text-[#34D399]" />
            <span>WHATSAPP STUDIO</span>
          </span>
          <div className="inline-flex rounded-[3px] border border-[#222B38] bg-[#0D1015] p-0.5 text-[11px] font-mono">
            {(
              [
                { id: 'chats', label: `Chats (${threads.length})` },
                { id: 'media', label: 'Statuses & Media' },
                { id: 'autoreply', label: `Auto-Reply (${waAutoReplyRules.filter((r) => r.enabled).length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-2.5 py-1 rounded-[2px] cursor-pointer transition-colors ${
                  activeTab === tab.id
                    ? 'bg-[#34D399]/20 text-[#34D399]'
                    : 'text-[#8C96A6] hover:text-[#E8EDF4]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          {deletedThreadCount > 0 && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[2px] border border-[#F5C451]/40 bg-[#F5C451]/10 text-[#F5C451] text-[10px] font-mono">
              <ShieldAlert className="w-3 h-3" />
              <span>{deletedThreadCount} Anti-Delete</span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!isAttached}
            onClick={() => setNewChatOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] bg-[#34D399] text-[#07080B] font-semibold hover:bg-[#6EE7B7] disabled:opacity-40 cursor-pointer"
          >
            <MessageSquarePlus className="w-3.5 h-3.5" />
            <span>New Chat</span>
          </button>
          <button
            type="button"
            disabled={!isAttached}
            onClick={() => void loadNotifications()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[#45D6FF] hover:border-[#45D6FF]/50 disabled:opacity-40 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Sync</span>
          </button>
        </div>
      </div>

      {/* Collapsible Start New Chat & Auto-Send Drawer */}
      {newChatOpen && (
        <form
          onSubmit={(e) => void handleStartNewChat(e)}
          className="rounded-[4px] border border-[#34D399]/40 bg-[#11151C] p-3.5 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-mono font-semibold text-[#34D399]">
              Start New WhatsApp Chat / Auto-Send
            </span>
            <button
              type="button"
              onClick={() => setNewChatOpen(false)}
              className="text-[#8C96A6] hover:text-[#E8EDF4] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2">
            <input
              type="text"
              value={newPhone}
              onChange={(e) => setNewPhone(e.target.value)}
              placeholder="Phone with country code (e.g. +919876543210)"
              className="md:col-span-4 bg-[#07080B] border border-[#222B38] focus:border-[#34D399]/60 rounded-[3px] px-2.5 py-1.5 text-xs font-mono text-[#E8EDF4]"
            />
            <input
              type="text"
              value={newMessage}
              onChange={(e) => setNewMessage(e.target.value)}
              placeholder="Pre-fill message (optional)..."
              className="md:col-span-5 bg-[#07080B] border border-[#222B38] focus:border-[#34D399]/60 rounded-[3px] px-2.5 py-1.5 text-xs font-mono text-[#E8EDF4]"
            />
            <button
              type="submit"
              disabled={!isAttached || newChatBusy || !newPhone.trim()}
              className="md:col-span-3 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-[3px] bg-[#34D399] text-[#07080B] font-semibold hover:bg-[#6EE7B7] disabled:opacity-40 cursor-pointer"
            >
              {newChatBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              <span>{newAutoSend ? 'Open & Auto-Send' : 'Open Chat'}</span>
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-[11px] font-mono text-[#8C96A6]">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={newBusiness}
                onChange={(e) => setNewBusiness(e.target.checked)}
                className="accent-[#34D399]"
              />
              <span>Use WhatsApp Business</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={newAutoSend}
                onChange={(e) => setNewAutoSend(e.target.checked)}
                className="accent-[#34D399]"
              />
              <span>Auto-tap Send via AirLink Accessibility (requires AirLink Accessibility enabled on phone)</span>
            </label>
          </div>
        </form>
      )}

      {/* TAB 1: CHATS & ANTI-DELETE ARCHIVE */}
      {activeTab === 'chats' && (
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-3">
          {/* Conversation List */}
          <div className="lg:col-span-4 rounded-[4px] border border-[#222B38] bg-[#11151C] p-3 flex flex-col gap-2.5 min-h-[300px]">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-[#8C96A6] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search chats or deleted messages..."
                  className="w-full bg-[#07080B] border border-[#222B38] rounded-[3px] pl-8 pr-2.5 py-1.5 text-xs font-mono text-[#E8EDF4]"
                />
              </div>
              <button
                type="button"
                onClick={() => setAntiDeleteOnly((v) => !v)}
                title="Show only threads with captured Anti-Delete notices"
                className={`px-2 py-1.5 rounded-[3px] border text-[10px] font-mono cursor-pointer ${
                  antiDeleteOnly
                    ? 'border-[#F5C451]/60 bg-[#F5C451]/15 text-[#F5C451]'
                    : 'border-[#222B38] bg-[#0D1015] text-[#8C96A6]'
                }`}
              >
                <ShieldAlert className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-1.5">
              {filteredThreads.length === 0 ? (
                <div className="p-6 text-center text-xs font-mono text-[#8C96A6] space-y-1.5">
                  <MessageCircle className="w-7 h-7 mx-auto opacity-40" />
                  <p>No WhatsApp chats captured yet.</p>
                  <p className="text-[10px] opacity-75">
                    Incoming WhatsApp notifications are archived automatically while connected.
                  </p>
                </div>
              ) : (
                filteredThreads.map((t) => {
                  const active = selectedThread?.chatKey === t.chatKey;
                  return (
                    <button
                      key={t.chatKey}
                      type="button"
                      onClick={() => setSelectedChatKey(t.chatKey)}
                      className={`w-full text-left p-2.5 rounded-[3px] border transition-colors cursor-pointer space-y-1 ${
                        active
                          ? 'border-[#34D399]/60 bg-[#34D399]/10'
                          : 'border-[#222B38] bg-[#0D1015] hover:border-[#45D6FF]/40'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 min-w-0 text-xs font-semibold text-[#E8EDF4]">
                          {t.liveKey && <span className="w-2 h-2 rounded-full bg-[#4ADE80] shrink-0" />}
                          {t.isGroup && <Users className="w-3 h-3 text-[#45D6FF] shrink-0" />}
                          <span className="truncate">{t.chatTitle}</span>
                        </span>
                        <span className="text-[10px] font-mono text-[#8C96A6] shrink-0">
                          {t.lastTs ? formatTime(t.lastTs) : ''}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px] text-[#8C96A6]">
                        <span className="truncate">{t.lastPreview || 'No preview'}</span>
                        <div className="flex items-center gap-1 shrink-0">
                          {t.isBusiness && (
                            <span className="px-1 py-0.2 text-[9px] font-mono rounded-[2px] border border-[#45D6FF]/40 text-[#45D6FF]">
                              WA BIZ
                            </span>
                          )}
                          {t.hasDeletedNotice && (
                            <span className="px-1 py-0.2 text-[9px] font-mono rounded-[2px] border border-[#F5C451]/40 bg-[#F5C451]/10 text-[#F5C451]">
                              ANTI-DEL
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Two-Sided Thread Inspector */}
          <div className="lg:col-span-8 rounded-[4px] border border-[#222B38] bg-[#11151C] p-3.5 flex flex-col min-h-[340px]">
            {!selectedThread ? (
              <div className="flex-1 flex flex-col items-center justify-center text-xs font-mono text-[#8C96A6] gap-2">
                <MessageCircle className="w-8 h-8 opacity-40" />
                <span>Select a WhatsApp conversation or start a new chat above.</span>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#222B38]">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-sm font-semibold text-[#E8EDF4] truncate">
                        {selectedThread.chatTitle}
                      </h3>
                      <span className="px-1.5 py-0.5 text-[9px] font-mono rounded-[2px] border border-[#222B38] bg-[#0D1015] text-[#8C96A6]">
                        {selectedThread.isBusiness ? 'WhatsApp Business' : 'WhatsApp'}
                      </span>
                      {selectedThread.liveKey ? (
                        <span className="px-1.5 py-0.5 text-[9px] font-mono rounded-[2px] border border-[#4ADE80]/40 bg-[#4ADE80]/10 text-[#4ADE80]">
                          LIVE REPLY READY
                        </span>
                      ) : (
                        <span className="px-1.5 py-0.5 text-[9px] font-mono rounded-[2px] border border-[#222B38] text-[#8C96A6]">
                          ARCHIVED
                        </span>
                      )}
                      {selectedThread.hasDeletedNotice && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[9px] font-mono rounded-[2px] border border-[#F5C451]/40 bg-[#F5C451]/10 text-[#F5C451]">
                          <AlertTriangle className="w-2.5 h-2.5" />
                          <span>{selectedThread.deletedCount} Deleted Preserved</span>
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {selectedThread.liveKey && (
                      <button
                        type="button"
                        disabled={!isAttached}
                        onClick={() => void handleOpenNotification()}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-mono rounded-[2px] border border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF] hover:bg-[#45D6FF]/20 cursor-pointer"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>Open on Phone</span>
                      </button>
                    )}
                    {sentWhatsAppReplies.length > 0 && (
                      <button
                        type="button"
                        onClick={clearWhatsAppSentReplies}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-mono rounded-[2px] border border-[#222B38] bg-[#0D1015] text-[#8C96A6] hover:text-[#FF8A8A] cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Clear Sent Cache</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Chat Timeline */}
                <div className="flex-1 overflow-y-auto py-3 space-y-2">
                  {selectedThread.messages.map((m) => (
                    <div
                      key={m.id}
                      className={`flex flex-col ${m.direction === 'out' ? 'items-end' : 'items-start'}`}
                    >
                      <div
                        className={`max-w-[85%] rounded-[4px] border px-3 py-2 space-y-1 ${
                          m.deletedNotice
                            ? 'border-[#F5C451]/50 bg-[#F5C451]/10'
                            : m.direction === 'out'
                            ? 'border-[#34D399]/40 bg-[#34D399]/12'
                            : 'border-[#222B38] bg-[#0D1015]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3 text-[10px] font-mono">
                          <span
                            className={
                              m.deletedNotice
                                ? 'text-[#F5C451]'
                                : m.direction === 'out'
                                ? 'text-[#34D399]'
                                : 'text-[#45D6FF]'
                            }
                          >
                            {m.deletedNotice ? `${m.sender} · Deleted on WhatsApp` : m.sender}
                          </span>
                          <span className="text-[#8C96A6]">{formatDateTime(m.ts)}</span>
                        </div>
                        <p
                          className={`text-xs whitespace-pre-wrap break-words ${
                            m.deletedNotice ? 'italic text-[#F5C451]' : 'text-[#E8EDF4]'
                          }`}
                        >
                          {m.text}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Action Buttons & Quick Reply Bar */}
                <div className="pt-3 border-t border-[#222B38] space-y-2">
                  {selectedThread.liveNotification?.actionItems &&
                    selectedThread.liveNotification.actionItems.filter((a) => !a.hasRemoteInput).length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {selectedThread.liveNotification.actionItems
                          .filter((a) => !a.hasRemoteInput)
                          .map((act) => (
                            <button
                              key={act.index}
                              type="button"
                              disabled={!isAttached || actionBusyIdx !== null}
                              onClick={() => void handleTriggerAction(act.index, act.title)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-mono rounded-[2px] border border-[#222B38] bg-[#0D1015] text-[#45D6FF] hover:border-[#45D6FF]/50 disabled:opacity-40 cursor-pointer"
                            >
                              <Sparkles className="w-2.5 h-2.5" />
                              <span>{actionBusyIdx === act.index ? 'Sending...' : act.title}</span>
                            </button>
                          ))}
                      </div>
                    )}

                  {selectedThread.liveKey && selectedThread.liveNotification?.canReply ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void handleSendQuickReply();
                      }}
                      className="flex items-center gap-2"
                    >
                      <input
                        type="text"
                        value={replyDraft}
                        onChange={(e) => setReplyDraft(e.target.value)}
                        placeholder={`Reply to ${selectedThread.chatTitle}...`}
                        className="flex-1 bg-[#07080B] border border-[#222B38] focus:border-[#34D399]/60 rounded-[3px] px-3 py-1.5 text-xs font-mono text-[#E8EDF4]"
                      />
                      <button
                        type="submit"
                        disabled={!isAttached || replyBusy || !replyDraft.trim()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-[3px] bg-[#34D399] text-[#07080B] font-semibold hover:bg-[#6EE7B7] disabled:opacity-40 cursor-pointer"
                      >
                        <Reply className="w-3.5 h-3.5" />
                        <span>{replyBusy ? 'Sending...' : 'Send'}</span>
                      </button>
                    </form>
                  ) : (
                    <div className="text-[11px] font-mono text-[#8C96A6] flex items-center justify-between gap-2">
                      <span>
                        Inline reply unlocks automatically when an unread notification from this chat is active on the phone.
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setNewChatOpen(true);
                          setNewMessage('');
                        }}
                        className="text-[#34D399] hover:underline shrink-0 cursor-pointer"
                      >
                        Open via Phone Number
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: STATUSES & MEDIA SAVER */}
      {activeTab === 'media' && (
        <div className="flex-1 min-h-0 flex flex-col gap-3">
          <div className="rounded-[4px] border border-[#222B38] bg-[#11151C] p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
              {(
                [
                  { id: 'statuses', label: 'Statuses', count: mediaRoots?.counts.statuses },
                  { id: 'images', label: 'Images', count: mediaRoots?.counts.images },
                  { id: 'video', label: 'Video', count: mediaRoots?.counts.video },
                  { id: 'voice', label: 'Voice Notes', count: mediaRoots?.counts.voice },
                  { id: 'documents', label: 'Documents', count: mediaRoots?.counts.documents },
                ] as const
              ).map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => {
                    setMediaBucket(b.id);
                    void loadMediaBucket(b.id);
                  }}
                  className={`px-2.5 py-1 rounded-[3px] border cursor-pointer ${
                    mediaBucket === b.id
                      ? 'border-[#34D399]/60 bg-[#34D399]/15 text-[#34D399]'
                      : 'border-[#222B38] bg-[#0D1015] text-[#8C96A6] hover:text-[#E8EDF4]'
                  }`}
                >
                  {b.label}
                  {b.count !== undefined ? ` (${b.count})` : ''}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!isAttached || mediaBusy}
                onClick={() => void handleOpenSystemFiles()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[#45D6FF] hover:border-[#45D6FF]/50 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Open Phone Files</span>
              </button>
              <button
                type="button"
                disabled={!isAttached || mediaBusy}
                onClick={() => void refreshMediaRoots()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[#34D399] cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${mediaBusy ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>
          </div>

          {mediaRoots && (
            <div className="px-3 py-1.5 rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[10px] font-mono text-[#8C96A6] truncate">
              Root: {mediaRoots.paths[mediaBucket]} ({mediaRoots.installedPackage})
            </div>
          )}

          {mediaError ? (
            <div className="rounded-[4px] border border-[#F5C451]/40 bg-[#F5C451]/10 p-4 text-xs font-mono text-[#F5C451] space-y-2">
              <div className="font-semibold">Unable to list {mediaBucket} directly</div>
              <p className="text-[11px] text-[#E8EDF4]/80">{mediaError}</p>
              <p className="text-[11px] text-[#8C96A6]">
                Ensure &quot;All Files Access&quot; is granted to AirLink on the phone, or use Open Phone Files above.
              </p>
            </div>
          ) : mediaBusy && mediaFiles.length === 0 ? (
            <div className="flex-1 flex items-center justify-center py-10 text-xs font-mono text-[#8C96A6] gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-[#34D399]" />
              <span>Scanning WhatsApp {mediaBucket}...</span>
            </div>
          ) : mediaFiles.length === 0 ? (
            <div className="rounded-[4px] border border-[#222B38] bg-[#11151C] p-8 text-center text-xs font-mono text-[#8C96A6]">
              No files found in {mediaBucket}. View a Status on WhatsApp first to cache it on the phone.
            </div>
          ) : (
            <div className="flex-1 min-h-0 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {mediaFiles.map((entry) => {
                const thumb = mediaThumbMap[entry.path];
                const isVideo = /\.(mp4|3gp|mkv)$/i.test(entry.name);
                const isAudio = /\.(opus|ogg|m4a|mp3|wav)$/i.test(entry.name);
                const isImage = /\.(jpg|jpeg|png|webp|gif)$/i.test(entry.name);

                return (
                  <div
                    key={entry.path}
                    className="rounded-[4px] border border-[#222B38] bg-[#11151C] overflow-hidden flex flex-col"
                  >
                    <button
                      type="button"
                      onClick={() => void handlePreviewMediaFile(entry)}
                      className="h-32 bg-[#07080B] flex items-center justify-center relative overflow-hidden cursor-pointer group"
                    >
                      {thumb ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={thumb}
                          alt={entry.name}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                        />
                      ) : isVideo ? (
                        <Film className="w-8 h-8 text-[#45D6FF]/70" />
                      ) : isAudio ? (
                        <FileAudio className="w-8 h-8 text-[#34D399]/70" />
                      ) : isImage ? (
                        <ImageIcon className="w-8 h-8 text-[#34D399]/70" />
                      ) : (
                        <FileText className="w-8 h-8 text-[#8C96A6]" />
                      )}
                      {isVideo && (
                        <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded-[2px] bg-[#07080B]/80 text-[9px] font-mono text-[#45D6FF]">
                          VIDEO
                        </span>
                      )}
                    </button>
                    <div className="p-2.5 space-y-2 flex-1 flex flex-col justify-between">
                      <div>
                        <div className="text-[11px] font-mono text-[#E8EDF4] truncate" title={entry.name}>
                          {entry.name}
                        </div>
                        <div className="text-[10px] font-mono text-[#8C96A6] flex items-center justify-between">
                          <span>{formatBytes(entry.size)}</span>
                          <span>{entry.modifiedAt ? formatTime(entry.modifiedAt) : ''}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handlePreviewMediaFile(entry)}
                          className="flex-1 py-1 text-[10px] font-mono rounded-[2px] border border-[#222B38] bg-[#0D1015] text-[#E8EDF4] hover:border-[#45D6FF]/50 cursor-pointer"
                        >
                          Preview
                        </button>
                        <button
                          type="button"
                          disabled={downloadingPath === entry.path}
                          onClick={() => void handleSaveMediaFile(entry)}
                          className="inline-flex items-center justify-center gap-1 px-2 py-1 text-[10px] font-mono rounded-[2px] bg-[#34D399] text-[#07080B] font-semibold hover:bg-[#6EE7B7] disabled:opacity-40 cursor-pointer"
                        >
                          {downloadingPath === entry.path ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Download className="w-3 h-3" />
                          )}
                          <span>Save</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Media Preview Modal */}
          {previewEntry && (
            <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
              <div className="w-full max-w-2xl rounded-[6px] border border-[#222B38] bg-[#11151C] overflow-hidden flex flex-col max-h-[85vh]">
                <div className="px-4 py-2.5 border-b border-[#222B38] flex items-center justify-between gap-2">
                  <span className="text-xs font-mono text-[#E8EDF4] truncate">{previewEntry.name}</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleSaveMediaFile(previewEntry)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono rounded-[3px] bg-[#34D399] text-[#07080B] font-semibold cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      <span>Download</span>
                    </button>
                    <button
                      type="button"
                      onClick={closeMediaPreview}
                      className="text-[#8C96A6] hover:text-white cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <div className="p-4 flex-1 overflow-auto flex items-center justify-center bg-[#07080B] min-h-[260px]">
                  {previewLoading || !previewUrl ? (
                    <div className="flex items-center gap-2 text-xs font-mono text-[#8C96A6]">
                      <Loader2 className="w-4 h-4 animate-spin text-[#34D399]" />
                      <span>Loading from phone...</span>
                    </div>
                  ) : /\.(mp4|3gp|mkv)$/i.test(previewEntry.name) ? (
                    <video src={previewUrl} controls autoPlay className="max-h-[65vh] max-w-full rounded" />
                  ) : /\.(opus|ogg|m4a|mp3|wav)$/i.test(previewEntry.name) ? (
                    <div className="w-full max-w-md space-y-3 text-center">
                      <FileAudio className="w-10 h-10 text-[#34D399] mx-auto" />
                      <audio src={previewUrl} controls autoPlay className="w-full" />
                    </div>
                  ) : /\.(jpg|jpeg|png|webp|gif)$/i.test(previewEntry.name) ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={previewUrl} alt={previewEntry.name} className="max-h-[65vh] max-w-full object-contain" />
                  ) : (
                    <div className="text-xs font-mono text-[#8C96A6] space-y-2 text-center">
                      <FileText className="w-10 h-10 mx-auto" />
                      <p>Binary document ({formatBytes(previewEntry.size)})</p>
                      <button
                        type="button"
                        onClick={() => void handleSaveMediaFile(previewEntry)}
                        className="px-3 py-1.5 rounded-[3px] bg-[#34D399] text-[#07080B] font-semibold cursor-pointer"
                      >
                        Download File
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: WHATSAPP AUTO-RESPONDER */}
      {activeTab === 'autoreply' && (
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-3">
          <form
            onSubmit={handleCreateAutoReplyRule}
            className="lg:col-span-5 rounded-[4px] border border-[#222B38] bg-[#11151C] p-4 space-y-3"
          >
            <div className="flex items-center gap-2 text-xs font-mono font-semibold text-[#E8EDF4]">
              <Bot className="w-4 h-4 text-[#34D399]" />
              <span>Create WhatsApp Auto-Reply Rule</span>
            </div>

            <div className="space-y-1">
              <label className="text-[10px] font-mono uppercase text-[#8C96A6]">Rule Name</label>
              <input
                type="text"
                value={ruleName}
                onChange={(e) => setRuleName(e.target.value)}
                placeholder="e.g. Driving Reply"
                className="w-full bg-[#07080B] border border-[#222B38] rounded-[3px] px-2.5 py-1.5 text-xs font-mono text-[#E8EDF4]"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[10px] font-mono uppercase text-[#8C96A6]">
                Match Sender / Group / Keyword (leave blank for all chats)
              </label>
              <input
                type="text"
                value={ruleMatchQuery}
                onChange={(e) => setRuleMatchQuery(e.target.value)}
                placeholder="e.g. urgent, otp, Mom..."
                className="w-full bg-[#07080B] border border-[#222B38] rounded-[3px] px-2.5 py-1.5 text-xs font-mono text-[#E8EDF4]"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[10px] font-mono uppercase text-[#8C96A6]">Auto-Reply Text</label>
              <textarea
                rows={3}
                value={ruleReplyText}
                onChange={(e) => setRuleReplyText(e.target.value)}
                placeholder="I'm away from my phone right now. I'll reply shortly!"
                className="w-full bg-[#07080B] border border-[#222B38] rounded-[3px] p-2.5 text-xs font-mono text-[#E8EDF4]"
              />
            </div>

            <div className="space-y-1.5 text-[11px] font-mono text-[#8C96A6]">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ruleScreenOffOnly}
                  onChange={(e) => setRuleScreenOffOnly(e.target.checked)}
                  className="accent-[#34D399]"
                />
                <span>Only reply when phone screen is OFF</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ruleWebNotify}
                  onChange={(e) => setRuleWebNotify(e.target.checked)}
                  className="accent-[#34D399]"
                />
                <span>Show web alert when triggered</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={rulePlayChime}
                  onChange={(e) => setRulePlayChime(e.target.checked)}
                  className="accent-[#34D399]"
                />
                <span>Play chime on auto-reply</span>
              </label>
            </div>

            <button
              type="submit"
              disabled={!ruleReplyText.trim()}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-mono rounded-[3px] bg-[#34D399] text-[#07080B] font-semibold hover:bg-[#6EE7B7] disabled:opacity-40 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Save Auto-Reply Rule</span>
            </button>

            <p className="text-[10px] font-mono text-[#8C96A6]">
              Includes a 60-second cooldown per chat to prevent automated reply loops, and ignores deleted-message notices or calls.
            </p>
          </form>

          <div className="lg:col-span-7 rounded-[4px] border border-[#222B38] bg-[#11151C] p-4 space-y-2.5 overflow-y-auto">
            <div className="text-xs font-mono uppercase tracking-wider text-[#8C96A6]">
              Active &amp; Saved Rules ({waAutoReplyRules.length})
            </div>
            {waAutoReplyRules.length === 0 ? (
              <div className="p-8 text-center text-xs font-mono text-[#8C96A6] space-y-1.5">
                <Phone className="w-7 h-7 mx-auto opacity-40" />
                <p>No WhatsApp auto-reply rules configured yet.</p>
              </div>
            ) : (
              waAutoReplyRules.map((rule) => (
                <div
                  key={rule.id}
                  className="p-3 rounded-[3px] border border-[#222B38] bg-[#0D1015] space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          rule.enabled ? 'bg-[#4ADE80]' : 'bg-[#8C96A6]/40'
                        }`}
                      />
                      <span className="text-xs font-mono font-semibold text-[#E8EDF4] truncate">
                        {rule.name}
                      </span>
                      {rule.matchQuery && (
                        <span className="px-1.5 py-0.2 text-[9px] font-mono rounded-[2px] border border-[#45D6FF]/40 text-[#45D6FF]">
                          Filter: {rule.matchQuery}
                        </span>
                      )}
                      {rule.onlyWhenScreenOff && (
                        <span className="px-1.5 py-0.2 text-[9px] font-mono rounded-[2px] border border-[#222B38] text-[#8C96A6]">
                          Screen Off
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => toggleAutomationRule(rule.id)}
                        className={`px-2 py-0.5 text-[10px] font-mono rounded-[2px] border cursor-pointer ${
                          rule.enabled
                            ? 'border-[#34D399]/50 bg-[#34D399]/15 text-[#34D399]'
                            : 'border-[#222B38] text-[#8C96A6]'
                        }`}
                      >
                        {rule.enabled ? 'ENABLED' : 'PAUSED'}
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteAutomationRule(rule.id)}
                        className="p-1 text-[#8C96A6] hover:text-[#FF8A8A] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <p className="text-xs font-mono text-[#E8EDF4]/90 bg-[#07080B] border border-[#222B38] rounded-[2px] p-2">
                    &ldquo;{rule.autoReplyText}&rdquo;
                  </p>
                  {rule.lastTriggeredAt && (
                    <div className="text-[10px] font-mono text-[#8C96A6]">
                      Last triggered: {formatDateTime(rule.lastTriggeredAt)}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
