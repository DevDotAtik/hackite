'use client';

import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  Bell,
  Filter,
  Layers,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { CopyButton } from '@/components/ui/CopyButton';
import { useAirLink } from '@/context/AirLinkContext';
import type { DeviceNotification } from '@/lib/deviceLink/protocol';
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

  const [filterKind, setFilterKind] = useState<FilterKind>('all');
  const [selectedApp, setSelectedApp] = useState<string>('all');
  const [sortBy, setSortBy] = useState<SortMode>('newest');
  const [groupByApp, setGroupByApp] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);

  const isAttached = connState === 'paired';
  const targetDeviceId = attachedDeviceId || selectedDeviceId;

  const mergedList = useMemo<EnrichedNotification[]>(() => {
    const map = new Map<string, EnrichedNotification>();
    for (const item of messagesHistory) {
      map.set(`${item.key}::${item.postedAt}`, { ...item, isLive: false });
    }
    for (const item of notifications) {
      map.set(`${item.key}::${item.postedAt}`, { ...item, isLive: true });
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
            ? 'border-[#A3FF6F]/60 bg-[#A3FF6F]/10'
            : 'border-[#1F2A23] bg-[#080A09] hover:border-[#2A362E]'
        }`}
      >
        <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
          <span className="text-[#45D6FF] truncate flex items-center gap-1.5">
            {n.isLive && <span className="w-1.5 h-1.5 rounded-full bg-[#4ADE80] shrink-0" />}
            <span className="truncate">{appDisplayName(n)}</span>
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            {n.isGroup && (
              <span className="px-1 py-0.2 bg-[#121815] border border-[#1F2A23] text-[#84958B] rounded-[2px] text-[9px]">
                Group
              </span>
            )}
            {msgCount > 0 && (
              <span className="px-1 py-0.2 bg-[#A3FF6F]/15 text-[#A3FF6F] rounded-[2px] text-[9px]">
                {msgCount} msg{msgCount > 1 ? 's' : ''}
              </span>
            )}
            <span className="text-[#84958B]">{formatTime(n.postedAt)}</span>
          </div>
        </div>
        <div className="text-xs font-semibold text-[#E6F0E8] truncate">
          {n.conversationTitle || n.title || '(No title)'}
        </div>
        <div className="text-[11px] text-[#84958B] line-clamp-2 break-words">
          {n.bigText || n.text || n.textLines?.[0] || '(Empty payload)'}
        </div>
      </button>
    );
  };

  return (
    <div className="flex-1 min-h-0 w-full flex flex-col lg:grid lg:grid-cols-12 gap-3 sm:gap-4">
      {/* Left List: Filterable & Sortable Messages */}
      <div
        className={`lg:col-span-5 xl:col-span-4 rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-3 sm:p-4 space-y-2.5 flex flex-col min-h-0 ${
          mobileDetailOpen ? 'hidden lg:flex' : 'flex'
        }`}
      >
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <MessageSquare className="w-4 h-4 text-[#A3FF6F] shrink-0" />
            <span className="text-xs font-mono uppercase tracking-wider text-[#E6F0E8] truncate">
              Messages ({filteredAndSorted.length}/{mergedList.length})
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                title="Reset filters & sorting"
                className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-mono rounded-[2px] border border-[#1F2A23] bg-[#080A09] text-[#F5C451] hover:border-[#F5C451]/50 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span className="hidden sm:inline">Reset</span>
              </button>
            )}
            {isAttached && (
              <>
                <button
                  type="button"
                  onClick={() => void loadNotifications()}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-mono rounded-[2px] border border-[#1F2A23] bg-[#080A09] text-[#E6F0E8] hover:border-[#A3FF6F]/50 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Sync</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleClearMobileShade()}
                  title="Dismiss all notifications on mobile phone"
                  className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-mono rounded-[2px] border border-[#FF5A5A]/35 bg-[#FF5A5A]/10 text-[#FF5A5A] hover:bg-[#FF5A5A]/20 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span className="hidden sm:inline">Clear Mobile</span>
                </button>
              </>
            )}
            {targetDeviceId && messagesHistory.length > 0 && (
              <AirLinkDateDeleteControl
                deviceId={targetDeviceId}
                kind="messages"
                label="Delete"
              />
            )}
          </div>
        </div>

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
                  ? 'border-[#A3FF6F]/50 bg-[#A3FF6F]/15 text-[#A3FF6F]'
                  : 'border-[#1F2A23] bg-[#080A09] text-[#84958B] hover:text-[#E6F0E8]'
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
              className="w-full bg-[#030404] border border-[#1F2A23] focus:border-[#45D6FF]/60 rounded-[3px] pl-6 pr-2 py-1.5 text-[11px] font-mono text-[#E6F0E8] truncate"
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
              <ArrowUpDown className="w-3 h-3 text-[#A3FF6F] absolute left-2 pointer-events-none" />
              <select
                aria-label="Sort messages"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortMode)}
                className="w-full bg-[#030404] border border-[#1F2A23] focus:border-[#A3FF6F]/60 rounded-[3px] pl-6 pr-2 py-1.5 text-[11px] font-mono text-[#E6F0E8] truncate"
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
                  : 'border-[#1F2A23] bg-[#080A09] text-[#84958B] hover:text-[#E6F0E8]'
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
                  : 'border-[#1F2A23] bg-[#080A09] text-[#84958B] hover:text-[#E6F0E8]'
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
                    : 'border-[#1F2A23] bg-[#080A09] text-[#84958B] hover:text-[#E6F0E8]'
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
          <Search className="w-3.5 h-3.5 text-[#84958B] absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search sender, app, or message text..."
            className="w-full bg-[#030404] border border-[#1F2A23] focus:border-[#A3FF6F]/60 rounded-[3px] pl-8 pr-7 py-1.5 text-xs font-mono text-[#E6F0E8]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[#84958B] hover:text-[#E6F0E8] cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        {/* Scrollable Message List */}
        <div className="flex-1 min-h-[260px] lg:min-h-0 overflow-y-auto space-y-2 pr-0.5">
          {filteredAndSorted.length === 0 ? (
            <div className="p-6 text-center text-xs font-mono text-[#84958B] border border-[#1F2A23] rounded-[3px] bg-[#080A09]">
              {mergedList.length === 0
                ? 'No messages or notifications recorded yet. Ensure Notification Mirroring is enabled on Android.'
                : 'No messages match the current filters or search query.'}
            </div>
          ) : groupedSections ? (
            groupedSections.map((group) => (
              <div key={group.key} className="space-y-1.5">
                <div className="sticky top-0 z-10 flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[2px] border border-[#1F2A23] bg-[#060807]/95 backdrop-blur-sm text-[10px] font-mono">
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
                  <span className="px-1.5 py-0.2 rounded-[2px] bg-[#121815] text-[#A3FF6F] shrink-0">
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
      </div>

      {/* Right Detail Inspector */}
      <div
        className={`lg:col-span-7 xl:col-span-8 rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-3 sm:p-5 space-y-4 overflow-y-auto min-h-0 ${
          mobileDetailOpen ? 'flex flex-col' : 'hidden lg:flex lg:flex-col'
        }`}
      >
        {mobileDetailOpen && (
          <button
            type="button"
            onClick={() => setMobileDetailOpen(false)}
            className="lg:hidden inline-flex items-center gap-1.5 self-start px-2.5 py-1 text-xs font-mono rounded-[3px] border border-[#1F2A23] bg-[#080A09] text-[#A3FF6F] cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to messages</span>
          </button>
        )}

        {activeItem ? (
          <>
            <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#1F2A23]">
              <div className="space-y-1 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono">
                  <span className="px-1.5 py-0.5 rounded-[2px] border border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF]">
                    {appDisplayName(activeItem)}
                  </span>
                  {activeItem.category && (
                    <span className="px-1.5 py-0.5 rounded-[2px] border border-[#1F2A23] bg-[#080A09] text-[#A3FF6F] uppercase">
                      {activeItem.category}
                    </span>
                  )}
                  {activeItem.isGroup && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[2px] border border-[#1F2A23] bg-[#080A09] text-[#E6F0E8]">
                      <Users className="w-2.5 h-2.5" /> Group
                    </span>
                  )}
                  <span className="text-[#84958B]">{formatDateTime(activeItem.postedAt)}</span>
                </div>
                <h3 className="text-base sm:text-lg font-semibold text-[#E6F0E8] break-words">
                  {activeItem.conversationTitle || activeItem.title || '(Untitled Notification)'}
                </h3>
                {activeItem.conversationTitle &&
                  activeItem.title &&
                  activeItem.conversationTitle !== activeItem.title && (
                    <div className="text-xs font-mono text-[#84958B]">
                      Sender: <span className="text-[#E6F0E8]">{activeItem.title}</span>
                    </div>
                  )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <CopyButton
                  value={
                    activeItem.messages?.length
                      ? activeItem.messages.map((m) => `${m.sender}: ${m.text}`).join('\n')
                      : activeItem.bigText || activeItem.text || activeItem.title
                  }
                />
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
                <div className="text-[10px] font-mono uppercase tracking-wider text-[#A3FF6F]">
                  Conversation Messages ({activeItem.messages.length})
                </div>
                <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                  {activeItem.messages.map((m, i) => (
                    <div
                      key={`${m.ts}-${i}`}
                      className="p-3 rounded-[3px] border border-[#1F2A23] bg-[#080A09] space-y-1"
                    >
                      <div className="flex items-center justify-between text-[10px] font-mono">
                        <span className="text-[#45D6FF] font-semibold">{m.sender}</span>
                        <span className="text-[#84958B]">{formatTime(m.ts)}</span>
                      </div>
                      <div className="text-xs text-[#E6F0E8] whitespace-pre-wrap break-words">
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
                <div className="text-[10px] font-mono uppercase tracking-wider text-[#84958B]">
                  Full Message Body
                </div>
                <div className="p-3.5 rounded-[3px] border border-[#1F2A23] bg-[#030404] text-xs text-[#E6F0E8] whitespace-pre-wrap break-words leading-relaxed">
                  {activeItem.bigText || activeItem.text}
                </div>
              </div>
            )}

            {/* InboxStyle Text Lines */}
            {activeItem.textLines && activeItem.textLines.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[10px] font-mono uppercase tracking-wider text-[#84958B]">
                  Inbox Lines ({activeItem.textLines.length})
                </div>
                <div className="p-3 rounded-[3px] border border-[#1F2A23] bg-[#080A09] space-y-1 text-xs font-mono text-[#E6F0E8]">
                  {activeItem.textLines.map((line, i) => (
                    <div key={i} className="border-b border-[#1F2A23]/50 last:border-b-0 pb-1 last:pb-0">
                      {line}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Metadata Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2 pt-2 border-t border-[#1F2A23] text-[11px] font-mono mt-auto">
              <div className="p-2.5 rounded-[3px] border border-[#1F2A23] bg-[#080A09]">
                <span className="text-[#84958B]">Package: </span>
                <span className="text-[#E6F0E8] break-all">{activeItem.packageName}</span>
              </div>
              <div className="p-2.5 rounded-[3px] border border-[#1F2A23] bg-[#080A09]">
                <span className="text-[#84958B]">Channel: </span>
                <span className="text-[#E6F0E8] break-all">{activeItem.channelId || '—'}</span>
              </div>
              {activeItem.subText && (
                <div className="p-2.5 rounded-[3px] border border-[#1F2A23] bg-[#080A09]">
                  <span className="text-[#84958B]">Subtext: </span>
                  <span className="text-[#E6F0E8]">{activeItem.subText}</span>
                </div>
              )}
              {activeItem.actions && activeItem.actions.length > 0 && (
                <div className="p-2.5 rounded-[3px] border border-[#1F2A23] bg-[#080A09]">
                  <span className="text-[#84958B]">Actions: </span>
                  <span className="text-[#A3FF6F]">{activeItem.actions.join(', ')}</span>
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="flex-1 min-h-[320px] flex flex-col items-center justify-center text-center text-xs font-mono text-[#84958B] gap-2">
            <Bell className="w-7 h-7 text-[#84958B]/50" />
            <span>Select any notification or message on the left to inspect its full details.</span>
          </div>
        )}
      </div>
    </div>
  );
};
