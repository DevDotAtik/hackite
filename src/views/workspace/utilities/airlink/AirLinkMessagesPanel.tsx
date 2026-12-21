'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  Bell,
  ExternalLink,
  Filter,
  Layers,
  MessageSquare,
  Phone,
  RefreshCw,
  Reply,
  RotateCcw,
  Search,
  Send,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { CopyButton } from '@/components/ui/CopyButton';
import { useAirLink } from '@/context/AirLinkContext';
import { useWorkbench } from '@/context/WorkbenchContext';
import type { DeviceNotification, SmsListResult, SmsMessageEntry } from '@/lib/deviceLink/protocol';
import { AirLinkDateDeleteControl } from './AirLinkDateDeleteControl';
import { formatDateTime, formatTime } from './airlinkHelpers';

type FilterKind = 'all' | 'messages' | 'group' | 'direct' | 'live';
type SortMode = 'newest' | 'oldest' | 'app_asc' | 'app_desc' | 'app_count' | 'sender_asc';

type EnrichedNotification = DeviceNotification & { isLive?: boolean };

function appDisplayName(item: DeviceNotification): string {
  return (item.appName || item.packageName || 'Unknown App').trim();
}

function appGroupKey(item: DeviceNotification): string {
  return (item.packageName || item.appName || 'unknown').toLowerCase();
}

function isChatMessage(item: DeviceNotification): boolean {
  return (
    item.category === 'msg' ||
    (item.messages !== undefined && item.messages.length > 0) ||
    Boolean(item.conversationTitle)
  );
}

export const AirLinkMessagesPanel: React.FC = () => {
  const { pushToast } = useWorkbench();
  const {
    client,
    connState,
    notifications,
    messagesHistory,
    attachedDeviceId,
    selectedDeviceId,
    loadNotifications,
    deleteDeviceMessage,
    dismissAllMobileNotifications,
    setErrorBanner,
  } = useAirLink();

  const [inboxMode, setInboxMode] = useState<'notifications' | 'sms'>('notifications');
  const [smsData, setSmsData] = useState<SmsListResult | null>(null);
  const [smsBusy, setSmsBusy] = useState(false);
  const [selectedSmsThread, setSelectedSmsThread] = useState<string | null>(null);
  const [smsComposeTo, setSmsComposeTo] = useState('');
  const [smsComposeBody, setSmsComposeBody] = useState('');
  const [smsThreadReply, setSmsThreadReply] = useState('');
  const [smsSending, setSmsSending] = useState(false);

  const [filterKind, setFilterKind] = useState<FilterKind>('all');
  const [selectedApp, setSelectedApp] = useState<string>('all');
  const [sortBy, setSortBy] = useState<SortMode>('newest');
  const [groupByApp, setGroupByApp] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const [replyDraft, setReplyDraft] = useState('');
  const [replyBusy, setReplyBusy] = useState(false);
  const [replySentNote, setReplySentNote] = useState<string | null>(null);
  const [actionBusyIdx, setActionBusyIdx] = useState<number | null>(null);
  const [openBusy, setOpenBusy] = useState(false);

  const isAttached = connState === 'paired';
  const targetDeviceId = attachedDeviceId || selectedDeviceId;

  const loadSmsMessages = useCallback(async () => {
    if (!client || client.getState() !== 'paired') return;
    setSmsBusy(true);
    setErrorBanner(null);
    try {
      const res = await client.call<SmsListResult>('sms.list', { limit: 150 }, 15_000);
      setSmsData(res);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to load SMS inbox');
    } finally {
      setSmsBusy(false);
    }
  }, [client, setErrorBanner]);

  useEffect(() => {
    if (inboxMode === 'sms' && isAttached && !smsData) {
      void loadSmsMessages();
    }
  }, [inboxMode, isAttached, smsData, loadSmsMessages]);

  const smsThreads = useMemo(() => {
    const msgs = smsData?.messages ?? [];
    const q = searchQuery.trim().toLowerCase();
    const map = new Map<
      string,
      { address: string; label: string; messages: SmsMessageEntry[]; latestTs: number }
    >();
    for (const m of msgs) {
      const key = m.address.replace(/[\s\-()]/g, '').toLowerCase() || m.address;
      const label = (m.contactName || m.address || 'Unknown').trim();
      const existing = map.get(key);
      if (existing) {
        existing.messages.push(m);
        if (m.date > existing.latestTs) existing.latestTs = m.date;
      } else {
        map.set(key, { address: m.address, label, messages: [m], latestTs: m.date });
      }
    }
    let arr = Array.from(map.values()).sort((a, b) => b.latestTs - a.latestTs);
    if (q) {
      arr = arr.filter(
        (t) =>
          t.label.toLowerCase().includes(q) ||
          t.address.toLowerCase().includes(q) ||
          t.messages.some((m) => m.body.toLowerCase().includes(q))
      );
    }
    for (const t of arr) {
      t.messages.sort((a, b) => a.date - b.date);
    }
    return arr;
  }, [smsData?.messages, searchQuery]);

  const activeSmsThread = useMemo(() => {
    if (!smsThreads.length) return null;
    if (selectedSmsThread) {
      return smsThreads.find((t) => t.address === selectedSmsThread) || smsThreads[0];
    }
    return smsThreads[0];
  }, [smsThreads, selectedSmsThread]);

  const sendSmsFromPanel = async (to: string, body: string, clearComposer: boolean) => {
    const num = to.trim();
    const txt = body.trim();
    if (!client || !isAttached || !num || !txt || smsSending) return;
    setSmsSending(true);
    setErrorBanner(null);
    try {
      const res = await client.call<{ sent?: boolean; message?: string }>('sms.send', {
        number: num,
        message: txt,
      });
      pushToast(res?.message || `SMS sent to ${num}`, res?.sent ? 'success' : 'info');
      if (clearComposer) {
        setSmsComposeBody('');
      } else {
        setSmsThreadReply('');
      }
      window.setTimeout(() => void loadSmsMessages(), 900);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to send SMS');
    } finally {
      setSmsSending(false);
    }
  };

  const dialSmsContact = async (num: string) => {
    if (!client || !isAttached) return;
    try {
      const res = await client.call<{ message?: string }>('calls.dial', {
        number: num,
        directCall: true,
      });
      pushToast(res?.message || `Calling ${num}`, 'success');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to initiate call');
    }
  };

  const mergedList = useMemo<EnrichedNotification[]>(() => {
    const map = new Map<string, EnrichedNotification>();
    const toSig = (item: DeviceNotification) => {
      const pkg = (item.packageName || item.appName || '').toLowerCase().trim();
      const chat = (item.conversationTitle || item.title || '').trim();
      const last =
        item.messages && item.messages.length > 0
          ? item.messages[item.messages.length - 1]
          : null;
      const body = last
        ? `${last.sender}:${last.text}`
        : (item.bigText || item.text || (item.textLines ?? []).join('|') || '').trim();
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

  // Unique apps & counts computed from merged list
  const appStats = useMemo(() => {
    const counts = new Map<
      string,
      { key: string; label: string; packageName: string; count: number; latestTs: number }
    >();
    for (const item of mergedList) {
      const key = appGroupKey(item);
      const label = appDisplayName(item);
      const existing = counts.get(key);
      if (existing) {
        existing.count += 1;
        if (item.postedAt > existing.latestTs) existing.latestTs = item.postedAt;
      } else {
        counts.set(key, {
          key,
          label,
          packageName: item.packageName,
          count: 1,
          latestTs: item.postedAt,
        });
      }
    }
    return Array.from(counts.values()).sort(
      (a, b) => b.count - a.count || a.label.localeCompare(b.label)
    );
  }, [mergedList]);

  const appCountLookup = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of appStats) m.set(a.key, a.count);
    return m;
  }, [appStats]);

  const filteredAndSorted = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = mergedList.filter((item) => {
      const isMsg = isChatMessage(item);
      if (filterKind === 'messages' && !isMsg) return false;
      if (filterKind === 'group' && !item.isGroup) return false;
      if (filterKind === 'direct' && (!isMsg || Boolean(item.isGroup))) return false;
      if (filterKind === 'live' && !item.isLive) return false;
      if (selectedApp !== 'all' && appGroupKey(item) !== selectedApp) return false;

      if (!q) return true;
      const haystack = [
        item.appName,
        item.packageName,
        item.title,
        item.text,
        item.bigText,
        item.subText,
        item.conversationTitle,
        item.category,
        ...(item.textLines || []),
        ...(item.messages?.map((m) => `${m.sender} ${m.text}`) || []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });

    const sorted = [...filtered];
    sorted.sort((a, b) => {
      if (sortBy === 'oldest') {
        return a.postedAt - b.postedAt;
      }
      if (sortBy === 'app_asc') {
        const cmp = appDisplayName(a).localeCompare(appDisplayName(b), undefined, {
          sensitivity: 'base',
        });
        return cmp !== 0 ? cmp : b.postedAt - a.postedAt;
      }
      if (sortBy === 'app_desc') {
        const cmp = appDisplayName(b).localeCompare(appDisplayName(a), undefined, {
          sensitivity: 'base',
        });
        return cmp !== 0 ? cmp : b.postedAt - a.postedAt;
      }
      if (sortBy === 'app_count') {
        const ca = appCountLookup.get(appGroupKey(a)) ?? 0;
        const cb = appCountLookup.get(appGroupKey(b)) ?? 0;
        if (cb !== ca) return cb - ca;
        const cmp = appDisplayName(a).localeCompare(appDisplayName(b), undefined, {
          sensitivity: 'base',
        });
        return cmp !== 0 ? cmp : b.postedAt - a.postedAt;
      }
      if (sortBy === 'sender_asc') {
        const sa = (a.conversationTitle || a.title || '').trim();
        const sb = (b.conversationTitle || b.title || '').trim();
        const cmp = sa.localeCompare(sb, undefined, { sensitivity: 'base' });
        return cmp !== 0 ? cmp : b.postedAt - a.postedAt;
      }
      // newest
      return b.postedAt - a.postedAt;
    });

    return sorted;
  }, [appCountLookup, filterKind, mergedList, searchQuery, selectedApp, sortBy]);

  const showGroupedHeaders =
    groupByApp || sortBy === 'app_asc' || sortBy === 'app_desc' || sortBy === 'app_count';

  const groupedSections = useMemo(() => {
    if (!showGroupedHeaders) return null;
    const sections: {
      key: string;
      label: string;
      packageName: string;
      items: EnrichedNotification[];
    }[] = [];
    const byKey = new Map<string, number>();

    for (const item of filteredAndSorted) {
      const key = appGroupKey(item);
      const existingIdx = byKey.get(key);
      if (existingIdx !== undefined) {
        sections[existingIdx].items.push(item);
      } else {
        byKey.set(key, sections.length);
        sections.push({
          key,
          label: appDisplayName(item),
          packageName: item.packageName,
          items: [item],
        });
      }
    }
    return sections;
  }, [filteredAndSorted, showGroupedHeaders]);

  const activeItem = useMemo(() => {
    if (!filteredAndSorted.length) return null;
    if (selectedKey) {
      const found = filteredAndSorted.find((i) => `${i.key}::${i.postedAt}` === selectedKey);
      if (found) return found;
    }
    return filteredAndSorted[0];
  }, [filteredAndSorted, selectedKey]);

  const hasActiveFilters =
    filterKind !== 'all' || selectedApp !== 'all' || sortBy !== 'newest' || groupByApp || Boolean(searchQuery.trim());

  useEffect(() => {
    setReplyDraft('');
    setReplySentNote(null);
  }, [activeItem?.key, activeItem?.postedAt]);

  const resetFilters = () => {
    setFilterKind('all');
    setSelectedApp('all');
    setSortBy('newest');
    setGroupByApp(false);
    setSearchQuery('');
  };

  const handleDismiss = async (key: string) => {
    if (!client || !isAttached) return;
    try {
      await client.call('notifications.dismiss', { key });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to dismiss notification');
    }
  };

  const handleDeleteFromMobileAndWeb = async (item: EnrichedNotification) => {
    const ok = await deleteDeviceMessage(item.key, item.postedAt);
    if (!ok) {
      setErrorBanner('Failed to delete message from database');
    }
  };

  const handleClearMobileShade = async () => {
    if (!isAttached) return;
    try {
      await dismissAllMobileNotifications();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to clear mobile notifications');
    }
  };

  const handleSendReply = async (item: EnrichedNotification) => {
    const clean = replyDraft.trim();
    if (!client || !isAttached || !clean || replyBusy) return;
    setReplyBusy(true);
    setReplySentNote(null);
    setErrorBanner(null);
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
        setReplyDraft('');
        setReplySentNote(`Replied: "${clean.slice(0, 48)}${clean.length > 48 ? '…' : ''}"`);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to send quick reply');
    } finally {
      setReplyBusy(false);
    }
  };

  const handleTriggerAction = async (item: EnrichedNotification, index: number, title: string) => {
    if (!client || !isAttached || actionBusyIdx !== null) return;
    setActionBusyIdx(index);
    setReplySentNote(null);
    setErrorBanner(null);
    try {
      const res = await client.call<{ ok?: boolean }>('notifications.action', {
        key: item.key,
        actionIndex: index,
        title,
      });
      if (res?.ok === false) {
        setErrorBanner(`Action "${title}" is no longer available on the phone.`);
      } else {
        setReplySentNote(`Action triggered: ${title}`);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : `Failed to run "${title}"`);
    } finally {
      setActionBusyIdx(null);
    }
  };

  const handleOpenApp = async (item: EnrichedNotification) => {
    if (!client || !isAttached || openBusy) return;
    setOpenBusy(true);
    setReplySentNote(null);
    setErrorBanner(null);
    try {
      const res = await client.call<{ opened?: boolean }>('notifications.open', {
        key: item.key,
      });
      if (res?.opened === false) {
        setErrorBanner('Notification cannot be opened (it may have expired from the phone shade).');
      } else {
        setReplySentNote('Opened notification on phone');
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to open notification on phone');
    } finally {
      setOpenBusy(false);
    }
  };

  const renderMessageCard = (n: EnrichedNotification, idx: number) => {
    const id = `${n.key}::${n.postedAt}`;
    const isSelected = activeItem && `${activeItem.key}::${activeItem.postedAt}` === id;
    const msgCount = n.messages?.length || 0;
    return (
      <button
        key={`${id}::${idx}`}
        type="button"
        onClick={() => {
          setSelectedKey(id);
          setMobileDetailOpen(true);
        }}
        className={`w-full text-left p-3 rounded-[3px] border transition-colors cursor-pointer space-y-1 ${
          isSelected
            ? 'border-[#34D399]/60 bg-[#34D399]/10'
            : 'border-[#222B38] bg-[#0D1015] hover:border-[#2C3645]'
        }`}
      >
        <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
          <span className="text-[#45D6FF] truncate flex items-center gap-1.5">
            {n.isLive && <span className="w-1.5 h-1.5 rounded-full bg-[#4ADE80] shrink-0" />}
            <span className="truncate">{appDisplayName(n)}</span>
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            {n.isGroup && (
              <span className="px-1 py-0.2 bg-[#171D26] border border-[#222B38] text-[#8C96A6] rounded-[2px] text-[9px]">
                Group
              </span>
            )}
            {(n.canReply || n.actionItems?.some((a) => a.hasRemoteInput)) && (
              <span className="inline-flex items-center gap-0.5 px-1 py-0.2 bg-[#45D6FF]/15 text-[#45D6FF] rounded-[2px] text-[9px]">
                <Reply className="w-2.5 h-2.5" />
                Reply
              </span>
            )}
            {msgCount > 0 && (
              <span className="px-1 py-0.2 bg-[#34D399]/15 text-[#34D399] rounded-[2px] text-[9px]">
                {msgCount} msg{msgCount > 1 ? 's' : ''}
              </span>
            )}
            <span className="text-[#8C96A6]">{formatTime(n.postedAt)}</span>
          </div>
        </div>
        <div className="text-xs font-semibold text-[#E8EDF4] truncate">
          {n.conversationTitle || n.title || '(No title)'}
        </div>
        <div className="text-[11px] text-[#8C96A6] line-clamp-2 break-words">
          {n.bigText || n.text || n.textLines?.[0] || '(Empty payload)'}
        </div>
      </button>
    );
  };

  return (
    <div className="flex-1 min-h-0 w-full flex flex-col lg:grid lg:grid-cols-12 gap-3 sm:gap-4">
      {/* Left List: Filterable & Sortable Messages */}
      <div
        className={`lg:col-span-5 xl:col-span-4 min-w-0 rounded-[4px] border border-[#222B38] bg-[#11151C] p-3 sm:p-4 space-y-2.5 flex flex-col min-h-0 ${
          mobileDetailOpen ? 'hidden lg:flex' : 'flex'
        }`}
      >
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="inline-flex items-center rounded-[3px] border border-[#222B38] bg-[#0D1015] p-0.5 text-[10px] font-mono">
              <button
                type="button"
                onClick={() => setInboxMode('notifications')}
                className={`px-2 py-1 rounded-[2px] cursor-pointer ${
                  inboxMode === 'notifications'
                    ? 'bg-[#34D399]/15 text-[#34D399]'
                    : 'text-[#8C96A6] hover:text-[#E8EDF4]'
                }`}
              >
                Alerts ({mergedList.length})
              </button>
              <button
                type="button"
                onClick={() => setInboxMode('sms')}
                className={`px-2 py-1 rounded-[2px] cursor-pointer ${
                  inboxMode === 'sms'
                    ? 'bg-[#45D6FF]/15 text-[#45D6FF]'
                    : 'text-[#8C96A6] hover:text-[#E8EDF4]'
                }`}
              >
                SMS ({smsData?.messages?.length ?? 0})
              </button>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {inboxMode === 'notifications' && hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                title="Reset filters & sorting"
                className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-mono rounded-[2px] border border-[#222B38] bg-[#0D1015] text-[#F5C451] hover:border-[#F5C451]/50 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span className="hidden sm:inline">Reset</span>
              </button>
            )}
            {isAttached && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    inboxMode === 'sms' ? void loadSmsMessages() : void loadNotifications()
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-mono rounded-[2px] border border-[#222B38] bg-[#0D1015] text-[#E8EDF4] hover:border-[#34D399]/50 cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${smsBusy ? 'animate-spin' : ''}`} />
                  <span>Sync</span>
                </button>
                {inboxMode === 'notifications' && (
                  <button
                    type="button"
                    onClick={() => void handleClearMobileShade()}
                    title="Dismiss all notifications on mobile phone"
                    className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-mono rounded-[2px] border border-[#FF5A5A]/35 bg-[#FF5A5A]/10 text-[#FF5A5A] hover:bg-[#FF5A5A]/20 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span className="hidden sm:inline">Clear Mobile</span>
                  </button>
                )}
              </>
            )}
            {inboxMode === 'notifications' && targetDeviceId && messagesHistory.length > 0 && (
              <AirLinkDateDeleteControl
                deviceId={targetDeviceId}
                kind="messages"
                label="Delete"
              />
            )}
          </div>
        </div>

        {inboxMode === 'sms' ? (
          <>
            {/* New SMS Composer */}
            {isAttached && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendSmsFromPanel(smsComposeTo, smsComposeBody, true);
                }}
                className="p-2.5 rounded-[3px] border border-[#222B38] bg-[#0D1015] space-y-1.5 shrink-0"
              >
                <input
                  type="tel"
                  value={smsComposeTo}
                  onChange={(e) => setSmsComposeTo(e.target.value)}
                  placeholder="New SMS: recipient number..."
                  className="w-full bg-[#07080B] border border-[#222B38] focus:border-[#45D6FF]/60 rounded-[2px] px-2.5 py-1 text-xs font-mono text-[#E8EDF4]"
                />
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={smsComposeBody}
                    onChange={(e) => setSmsComposeBody(e.target.value)}
                    placeholder="Type SMS message..."
                    className="flex-1 min-w-0 bg-[#07080B] border border-[#222B38] focus:border-[#34D399]/60 rounded-[2px] px-2.5 py-1 text-xs font-mono text-[#E8EDF4]"
                  />
                  <button
                    type="submit"
                    disabled={smsSending || !smsComposeTo.trim() || !smsComposeBody.trim()}
                    className="px-2.5 py-1 text-[11px] font-mono rounded-[2px] bg-[#34D399] text-[#07080B] font-semibold disabled:opacity-40 cursor-pointer shrink-0"
                  >
                    Send
                  </button>
                </div>
              </form>
            )}

            <div className="relative shrink-0">
              <Search className="w-3.5 h-3.5 text-[#8C96A6] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search SMS threads..."
                className="w-full bg-[#07080B] border border-[#222B38] focus:border-[#45D6FF]/60 rounded-[3px] pl-8 pr-7 py-1.5 text-xs font-mono text-[#E8EDF4]"
              />
            </div>

            {smsData && !smsData.granted && (
              <div className="p-2.5 rounded-[3px] border border-[#F5C451]/40 bg-[#F5C451]/10 text-[11px] font-mono text-[#F5C451]">
                {smsData.note || 'READ_SMS permission required on phone to sync inbox.'}
              </div>
            )}

            <div className="flex-1 min-h-[260px] lg:min-h-0 overflow-y-auto space-y-1.5 pr-0.5">
              {smsThreads.length === 0 ? (
                <div className="p-6 text-center text-xs font-mono text-[#8C96A6] border border-[#222B38] rounded-[3px] bg-[#0D1015]">
                  {smsBusy ? 'Loading SMS threads...' : 'No SMS threads'}
                </div>
              ) : (
                smsThreads.map((t) => {
                  const last = t.messages[t.messages.length - 1];
                  const active = activeSmsThread?.address === t.address;
                  return (
                    <button
                      key={t.address}
                      type="button"
                      onClick={() => {
                        setSelectedSmsThread(t.address);
                        setMobileDetailOpen(true);
                      }}
                      className={`w-full text-left p-3 rounded-[3px] border transition-colors cursor-pointer space-y-1 ${
                        active
                          ? 'border-[#45D6FF]/60 bg-[#45D6FF]/10'
                          : 'border-[#222B38] bg-[#0D1015] hover:border-[#2C3645]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
                        <span className="text-[#45D6FF] font-semibold truncate">{t.label}</span>
                        <span className="text-[#8C96A6] shrink-0">{formatTime(t.latestTs)}</span>
                      </div>
                      <div className="text-[11px] text-[#8C96A6] truncate">
                        {last?.direction === 'sent' ? 'You: ' : ''}
                        {last?.body}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </>
        ) : (
          <>

        {/* Type Filters */}
        <div className="flex flex-wrap items-center gap-1 shrink-0">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'messages', label: 'Chats' },
              { id: 'group', label: 'Groups' },
              { id: 'direct', label: 'Direct' },
              { id: 'live', label: `Live (${notifications.length})` },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilterKind(f.id)}
              className={`px-2 py-1 text-[10px] font-mono rounded-[2px] border cursor-pointer transition-colors ${
                filterKind === f.id
                  ? 'border-[#34D399]/50 bg-[#34D399]/15 text-[#34D399]'
                  : 'border-[#222B38] bg-[#0D1015] text-[#8C96A6] hover:text-[#E8EDF4]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {/* App Filter + Sort Controls Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 shrink-0">
          <div className="relative flex items-center">
            <Filter className="w-3 h-3 text-[#45D6FF] absolute left-2 pointer-events-none" />
            <select
              aria-label="Filter by app"
              value={selectedApp}
              onChange={(e) => setSelectedApp(e.target.value)}
              className="w-full bg-[#07080B] border border-[#222B38] focus:border-[#45D6FF]/60 rounded-[3px] pl-6 pr-2 py-1.5 text-[11px] font-mono text-[#E8EDF4] truncate"
            >
              <option value="all">All Apps ({mergedList.length})</option>
              {appStats.map((app) => (
                <option key={app.key} value={app.key}>
                  {app.label} ({app.count})
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1">
            <div className="relative flex-1 flex items-center min-w-0">
              <ArrowUpDown className="w-3 h-3 text-[#34D399] absolute left-2 pointer-events-none" />
              <select
                aria-label="Sort messages"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortMode)}
                className="w-full bg-[#07080B] border border-[#222B38] focus:border-[#34D399]/60 rounded-[3px] pl-6 pr-2 py-1.5 text-[11px] font-mono text-[#E8EDF4] truncate"
              >
                <option value="newest">Sort: Newest First</option>
                <option value="oldest">Sort: Oldest First</option>
                <option value="app_asc">Sort: App (A → Z)</option>
                <option value="app_desc">Sort: App (Z → A)</option>
                <option value="app_count">Sort: Most Active Apps</option>
                <option value="sender_asc">Sort: Sender (A → Z)</option>
              </select>
            </div>
            <button
              type="button"
              onClick={() => setGroupByApp((v) => !v)}
              title="Group messages under app headers"
              className={`px-2 py-1.5 rounded-[3px] border text-[10px] font-mono inline-flex items-center gap-1 cursor-pointer shrink-0 ${
                showGroupedHeaders
                  ? 'border-[#45D6FF]/50 bg-[#45D6FF]/15 text-[#45D6FF]'
                  : 'border-[#222B38] bg-[#0D1015] text-[#8C96A6] hover:text-[#E8EDF4]'
              }`}
            >
              <Layers className="w-3 h-3" />
              <span className="hidden xl:inline">Apps</span>
            </button>
          </div>
        </div>

        {/* Quick App Filter Strip */}
        {appStats.length > 1 && (
          <div className="flex items-center gap-1 overflow-x-auto pb-1 shrink-0">
            <button
              type="button"
              onClick={() => setSelectedApp('all')}
              className={`px-2 py-0.5 text-[10px] font-mono rounded-[2px] border whitespace-nowrap cursor-pointer ${
                selectedApp === 'all'
                  ? 'border-[#45D6FF]/60 bg-[#45D6FF]/15 text-[#45D6FF]'
                  : 'border-[#222B38] bg-[#0D1015] text-[#8C96A6] hover:text-[#E8EDF4]'
              }`}
            >
              All Apps
            </button>
            {appStats.map((app) => (
              <button
                key={app.key}
                type="button"
                onClick={() => setSelectedApp((cur) => (cur === app.key ? 'all' : app.key))}
                className={`px-2 py-0.5 text-[10px] font-mono rounded-[2px] border whitespace-nowrap cursor-pointer inline-flex items-center gap-1 ${
                  selectedApp === app.key
                    ? 'border-[#45D6FF]/60 bg-[#45D6FF]/15 text-[#45D6FF]'
                    : 'border-[#222B38] bg-[#0D1015] text-[#8C96A6] hover:text-[#E8EDF4]'
                }`}
              >
                <span>{app.label}</span>
                <span className="text-[9px] opacity-75">· {app.count}</span>
              </button>
            ))}
          </div>
        )}

        {/* Search Input */}
        <div className="relative shrink-0">
          <Search className="w-3.5 h-3.5 text-[#8C96A6] absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search sender, app, or message text..."
            className="w-full bg-[#07080B] border border-[#222B38] focus:border-[#34D399]/60 rounded-[3px] pl-8 pr-7 py-1.5 text-xs font-mono text-[#E8EDF4]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[#8C96A6] hover:text-[#E8EDF4] cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        {/* Scrollable Message List */}
        <div className="flex-1 min-h-[260px] lg:min-h-0 overflow-y-auto space-y-2 pr-0.5">
          {filteredAndSorted.length === 0 ? (
            <div className="p-6 text-center text-xs font-mono text-[#8C96A6] border border-[#222B38] rounded-[3px] bg-[#0D1015]">
              {mergedList.length === 0
                ? 'No messages'
                : 'No messages match the current filters.'}
            </div>
          ) : groupedSections ? (
            groupedSections.map((group) => (
              <div key={group.key} className="space-y-1.5">
                <div className="sticky top-0 z-10 flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[2px] border border-[#222B38] bg-[#090B0F]/95 backdrop-blur-sm text-[10px] font-mono">
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedApp((cur) => (cur === group.key ? 'all' : group.key))
                    }
                    className="flex items-center gap-1.5 text-[#45D6FF] hover:underline truncate cursor-pointer"
                    title={group.packageName}
                  >
                    <span className="font-semibold truncate">{group.label}</span>
                  </button>
                  <span className="px-1.5 py-0.2 rounded-[2px] bg-[#171D26] text-[#34D399] shrink-0">
                    {group.items.length}
                  </span>
                </div>
                <div className="space-y-1.5">{group.items.map((item, idx) => renderMessageCard(item, idx))}</div>
              </div>
            ))
          ) : (
            <div className="space-y-1.5">{filteredAndSorted.map((item, idx) => renderMessageCard(item, idx))}</div>
          )}
        </div>
          </>
        )}
      </div>

      {/* Right Detail Inspector */}
      <div
        className={`lg:col-span-7 xl:col-span-8 min-w-0 rounded-[4px] border border-[#222B38] bg-[#11151C] p-3 sm:p-5 space-y-4 overflow-y-auto min-h-0 ${
          mobileDetailOpen ? 'flex flex-col' : 'hidden lg:flex lg:flex-col'
        }`}
      >
        {mobileDetailOpen && (
          <button
            type="button"
            onClick={() => setMobileDetailOpen(false)}
            className="lg:hidden inline-flex items-center gap-1.5 self-start px-2.5 py-1 text-xs font-mono rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[#34D399] cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to messages</span>
          </button>
        )}

        {inboxMode === 'sms' ? (
          activeSmsThread ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#222B38]">
                <div>
                  <h3 className="text-base font-semibold text-[#E8EDF4]">{activeSmsThread.label}</h3>
                  <div className="text-xs font-mono text-[#8C96A6]">{activeSmsThread.address}</div>
                </div>
                <div className="flex items-center gap-2">
                  {isAttached && (
                    <button
                      type="button"
                      onClick={() => void dialSmsContact(activeSmsThread.address)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono rounded-[3px] border border-[#34D399]/40 bg-[#34D399]/10 text-[#34D399] hover:bg-[#34D399]/20 cursor-pointer"
                    >
                      <Phone className="w-3 h-3" />
                      <span>Call</span>
                    </button>
                  )}
                  <CopyButton value={activeSmsThread.address} />
                </div>
              </div>

              <div className="flex-1 overflow-y-auto space-y-2 pr-1">
                {activeSmsThread.messages.map((m) => (
                  <div
                    key={m.id}
                    className={`p-3 rounded-[4px] border text-xs font-mono space-y-1 max-w-[88%] ${
                      m.direction === 'sent'
                        ? 'ml-auto border-[#34D399]/40 bg-[#34D399]/10 text-[#E8EDF4]'
                        : 'border-[#222B38] bg-[#0D1015] text-[#E8EDF4]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3 text-[10px] text-[#8C96A6]">
                      <span className={m.direction === 'sent' ? 'text-[#34D399]' : 'text-[#45D6FF]'}>
                        {m.direction === 'sent' ? 'Sent' : activeSmsThread.label}
                      </span>
                      <span>{formatDateTime(m.date)}</span>
                    </div>
                    <div className="whitespace-pre-wrap break-words leading-relaxed">{m.body}</div>
                  </div>
                ))}
              </div>

              {isAttached && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void sendSmsFromPanel(activeSmsThread.address, smsThreadReply, false);
                  }}
                  className="flex items-center gap-2 pt-2 border-t border-[#222B38]"
                >
                  <input
                    type="text"
                    value={smsThreadReply}
                    onChange={(e) => setSmsThreadReply(e.target.value)}
                    placeholder={`SMS reply to ${activeSmsThread.label}...`}
                    className="flex-1 bg-[#07080B] border border-[#222B38] focus:border-[#34D399]/60 rounded-[3px] px-3 py-1.5 text-xs font-mono text-[#E8EDF4] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={smsSending || !smsThreadReply.trim()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono font-semibold rounded-[3px] bg-[#34D399] text-[#07080B] disabled:opacity-40 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{smsSending ? 'Sending...' : 'Send SMS'}</span>
                  </button>
                </form>
              )}
            </>
          ) : (
            <div className="flex-1 min-h-[320px] flex flex-col items-center justify-center text-center text-xs font-mono text-[#8C96A6] gap-2">
              <MessageSquare className="w-7 h-7 text-[#8C96A6]/50" />
              <span>Select an SMS thread or send a new SMS on the left.</span>
            </div>
          )
        ) : activeItem ? (
          <>
            <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#222B38]">
              <div className="space-y-1 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono">
                  <span className="px-1.5 py-0.5 rounded-[2px] border border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF]">
                    {appDisplayName(activeItem)}
                  </span>
                  {activeItem.category && (
                    <span className="px-1.5 py-0.5 rounded-[2px] border border-[#222B38] bg-[#0D1015] text-[#34D399] uppercase">
                      {activeItem.category}
                    </span>
                  )}
                  {activeItem.isGroup && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[2px] border border-[#222B38] bg-[#0D1015] text-[#E8EDF4]">
                      <Users className="w-2.5 h-2.5" /> Group
                    </span>
                  )}
                  <span className="text-[#8C96A6]">{formatDateTime(activeItem.postedAt)}</span>
                </div>
                <h3 className="text-base sm:text-lg font-semibold text-[#E8EDF4] break-words">
                  {activeItem.conversationTitle || activeItem.title || '(Untitled Notification)'}
                </h3>
                {activeItem.conversationTitle &&
                  activeItem.title &&
                  activeItem.conversationTitle !== activeItem.title && (
                    <div className="text-xs font-mono text-[#8C96A6]">
                      Sender: <span className="text-[#E8EDF4]">{activeItem.title}</span>
                    </div>
                  )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <CopyButton
                  value={
                    activeItem.messages?.length
                      ? activeItem.messages.map((m) => `${m.sender}: ${m.text}`).join('\n')
                      : activeItem.bigText || activeItem.text || activeItem.title
                  }
                />
                {isAttached && (
                  <button
                    type="button"
                    disabled={openBusy}
                    onClick={() => void handleOpenApp(activeItem)}
                    title="Trigger notification intent and open app on phone"
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono rounded-[3px] border border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF] hover:bg-[#45D6FF]/20 disabled:opacity-40 cursor-pointer"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>{openBusy ? 'Opening...' : 'Open App'}</span>
                  </button>
                )}
                {activeItem.isLive && !activeItem.ongoing && isAttached && (
                  <button
                    type="button"
                    onClick={() => void handleDismiss(activeItem.key)}
                    title="Dismiss from phone notification shade"
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono rounded-[3px] border border-[#F5C451]/40 bg-[#F5C451]/10 text-[#F5C451] hover:bg-[#F5C451]/20 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                    <span>Dismiss</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleDeleteFromMobileAndWeb(activeItem)}
                  title={isAttached ? 'Delete from mobile and web history' : 'Delete from web history'}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono rounded-[3px] border border-[#FF5A5A]/40 bg-[#FF5A5A]/10 text-[#FF5A5A] hover:bg-[#FF5A5A]/20 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Delete</span>
                </button>
              </div>
            </div>

            {/* MessagingStyle Conversation Thread */}
            {activeItem.messages && activeItem.messages.length > 0 && (
              <div className="space-y-2">
                <div className="text-[10px] font-mono uppercase tracking-wider text-[#34D399]">
                  Conversation Messages ({activeItem.messages.length})
                </div>
                <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                  {activeItem.messages.map((m, i) => (
                    <div
                      key={`${m.ts}-${i}`}
                      className="p-3 rounded-[3px] border border-[#222B38] bg-[#0D1015] space-y-1"
                    >
                      <div className="flex items-center justify-between text-[10px] font-mono">
                        <span className="text-[#45D6FF] font-semibold">{m.sender}</span>
                        <span className="text-[#8C96A6]">{formatTime(m.ts)}</span>
                      </div>
                      <div className="text-xs text-[#E8EDF4] whitespace-pre-wrap break-words">
                        {m.text}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Expanded Body / BigText */}
            {(activeItem.bigText || activeItem.text) && (
              <div className="space-y-1.5">
                <div className="text-[10px] font-mono uppercase tracking-wider text-[#8C96A6]">
                  Full Message Body
                </div>
                <div className="p-3.5 rounded-[3px] border border-[#222B38] bg-[#07080B] text-xs text-[#E8EDF4] whitespace-pre-wrap break-words leading-relaxed">
                  {activeItem.bigText || activeItem.text}
                </div>
              </div>
            )}

            {/* InboxStyle Text Lines */}
            {activeItem.textLines && activeItem.textLines.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[10px] font-mono uppercase tracking-wider text-[#8C96A6]">
                  Inbox Lines ({activeItem.textLines.length})
                </div>
                <div className="p-3 rounded-[3px] border border-[#222B38] bg-[#0D1015] space-y-1 text-xs font-mono text-[#E8EDF4]">
                  {activeItem.textLines.map((line, i) => (
                    <div key={i} className="border-b border-[#222B38]/50 last:border-b-0 pb-1 last:pb-0">
                      {line}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Quick Reply & Notification Action Buttons */}
            {isAttached && (
              activeItem.isLive ||
              activeItem.canReply ||
              (activeItem.actionItems && activeItem.actionItems.length > 0) ||
              (activeItem.actions && activeItem.actions.length > 0)
            ) && (
              <div className="p-3 rounded-[3px] border border-[#34D399]/35 bg-[#0D1015] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono">
                  <div className="flex items-center gap-2">
                    <span className="text-[#34D399] uppercase tracking-wider">
                      Android Notification Actions &amp; Quick Reply
                    </span>
                    {!activeItem.isLive && (
                      <span className="px-1.5 py-0.2 rounded-[2px] border border-[#F5C451]/35 bg-[#F5C451]/10 text-[#F5C451]">
                        History (active if still in shade)
                      </span>
                    )}
                  </div>
                  {replySentNote && <span className="text-[#4ADE80] truncate">{replySentNote}</span>}
                </div>

                {/* Clickable action buttons (Mark as read, Mute, Archive, Delete, etc.) */}
                {(() => {
                  const items =
                    activeItem.actionItems && activeItem.actionItems.length > 0
                      ? activeItem.actionItems
                      : (activeItem.actions ?? []).map((title, index) => ({
                          index,
                          title,
                          hasRemoteInput: /reply/i.test(title),
                        }));
                  const nonReplyItems = items.filter((a) => !a.hasRemoteInput);
                  if (nonReplyItems.length === 0) return null;
                  return (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {nonReplyItems.map((act) => (
                        <button
                          key={`${act.index}-${act.title}`}
                          type="button"
                          disabled={actionBusyIdx !== null}
                          onClick={() => void handleTriggerAction(activeItem, act.index, act.title)}
                          className="px-2.5 py-1 text-[11px] font-mono rounded-[3px] border border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF] hover:bg-[#45D6FF]/20 disabled:opacity-40 cursor-pointer"
                        >
                          {actionBusyIdx === act.index ? 'Running...' : act.title}
                        </button>
                      ))}
                    </div>
                  );
                })()}

                {/* Inline Quick Reply composer + Smart Reply chips */}
                {(activeItem.canReply ||
                  activeItem.actionItems?.some((a) => a.hasRemoteInput) ||
                  activeItem.actions?.some((t) => /reply/i.test(t))) && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] font-mono text-[#8C96A6]">Quick chips:</span>
                      {['OK', 'Yes', 'On my way', 'Call you later', 'Thanks'].map((chip) => (
                        <button
                          key={chip}
                          type="button"
                          disabled={replyBusy}
                          onClick={() => setReplyDraft(chip)}
                          className="px-2 py-0.5 text-[10px] font-mono rounded-[2px] border border-[#222B38] bg-[#11151C] text-[#E8EDF4] hover:border-[#34D399]/50 hover:text-[#34D399] disabled:opacity-40 cursor-pointer"
                        >
                          {chip}
                        </button>
                      ))}
                    </div>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void handleSendReply(activeItem);
                      }}
                      className="flex items-center gap-2"
                    >
                      <input
                        type="text"
                        value={replyDraft}
                        onChange={(e) => setReplyDraft(e.target.value)}
                        disabled={replyBusy}
                        placeholder={`Reply to ${activeItem.conversationTitle || activeItem.title || 'sender'}...`}
                        className="flex-1 bg-[#07080B] border border-[#222B38] focus:border-[#34D399]/60 rounded-[3px] px-3 py-1.5 text-xs font-mono text-[#E8EDF4] focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={replyBusy || !replyDraft.trim()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono font-semibold rounded-[3px] bg-[#34D399] text-[#07080B] hover:bg-[#6EE7B7] disabled:opacity-40 cursor-pointer shrink-0"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>{replyBusy ? 'Sending...' : activeItem.replyActionTitle || 'Reply'}</span>
                      </button>
                    </form>
                  </div>
                )}
              </div>
            )}

            {/* Metadata Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2 pt-2 border-t border-[#222B38] text-[11px] font-mono mt-auto">
              <div className="p-2.5 rounded-[3px] border border-[#222B38] bg-[#0D1015]">
                <span className="text-[#8C96A6]">Package: </span>
                <span className="text-[#E8EDF4] break-all">{activeItem.packageName}</span>
              </div>
              <div className="p-2.5 rounded-[3px] border border-[#222B38] bg-[#0D1015]">
                <span className="text-[#8C96A6]">Channel: </span>
                <span className="text-[#E8EDF4] break-all">{activeItem.channelId || '—'}</span>
              </div>
              {activeItem.subText && (
                <div className="p-2.5 rounded-[3px] border border-[#222B38] bg-[#0D1015]">
                  <span className="text-[#8C96A6]">Subtext: </span>
                  <span className="text-[#E8EDF4]">{activeItem.subText}</span>
                </div>
              )}
              {activeItem.actions && activeItem.actions.length > 0 && (
                <div className="p-2.5 rounded-[3px] border border-[#222B38] bg-[#0D1015]">
                  <span className="text-[#8C96A6]">Actions: </span>
                  <span className="text-[#34D399]">{activeItem.actions.join(', ')}</span>
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="flex-1 min-h-[320px] flex flex-col items-center justify-center text-center text-xs font-mono text-[#8C96A6] gap-2">
            <Bell className="w-7 h-7 text-[#8C96A6]/50" />
            <span>Select any notification or message on the left to inspect its full details.</span>
          </div>
        )}
      </div>
    </div>
  );
};
