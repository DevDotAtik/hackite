'use client';

import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  Clock,
  MessageCircle,
  MessageSquare,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOff,
  PhoneOutgoing,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Users,
  X,
} from 'lucide-react';
import { CopyButton } from '@/components/ui/CopyButton';
import { useAirLink } from '@/context/AirLinkContext';
import { useWorkbench } from '@/context/WorkbenchContext';
import type { CallLogEntry, CallLogType } from '@/lib/deviceLink/protocol';
import { AirLinkDateDeleteControl } from './AirLinkDateDeleteControl';
import { formatDateTime, formatTime } from './airlinkHelpers';

type CallFilterKind = 'all' | 'incoming' | 'outgoing' | 'missed' | 'rejected';
type CallSortMode = 'newest' | 'oldest' | 'duration_desc' | 'frequent' | 'caller_asc';

function callerKey(entry: CallLogEntry): string {
  return (entry.number || entry.contactName || 'unknown').replace(/[\s\-()]/g, '').toLowerCase();
}

function callerDisplay(entry: CallLogEntry): string {
  return (entry.contactName || entry.number || 'Unknown').trim();
}

function formatCallDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0s';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function callTypeBadge(type: CallLogType): {
  label: string;
  tone: string;
  Icon: React.FC<{ className?: string }>;
} {
  switch (type) {
    case 'incoming':
      return {
        label: 'INCOMING',
        tone: 'border-[#4ADE80]/40 bg-[#4ADE80]/10 text-[#4ADE80]',
        Icon: PhoneIncoming,
      };
    case 'outgoing':
      return {
        label: 'OUTGOING',
        tone: 'border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF]',
        Icon: PhoneOutgoing,
      };
    case 'missed':
      return {
        label: 'MISSED',
        tone: 'border-[#FF5A5A]/50 bg-[#FF5A5A]/15 text-[#FF8A8A]',
        Icon: PhoneMissed,
      };
    case 'rejected':
    case 'blocked':
      return {
        label: type.toUpperCase(),
        tone: 'border-[#F5C451]/40 bg-[#F5C451]/10 text-[#F5C451]',
        Icon: PhoneOff,
      };
    default:
      return {
        label: type.toUpperCase(),
        tone: 'border-[#222B38] bg-[#0D1015] text-[#8C96A6]',
        Icon: Phone,
      };
  }
}

export const AirLinkCallLogsPanel: React.FC = () => {
  const { pushToast } = useWorkbench();
  const {
    client,
    connState,
    callLogs,
    callLogsBusy,
    attachedDeviceId,
    selectedDeviceId,
    loadCallLogs,
    setErrorBanner,
  } = useAirLink();

  const [filterKind, setFilterKind] = useState<CallFilterKind>('all');
  const [selectedCaller, setSelectedCaller] = useState<string>('all');
  const [sortBy, setSortBy] = useState<CallSortMode>('newest');
  const [groupByCaller, setGroupByCaller] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const [dialInput, setDialInput] = useState('');
  const [smsOpen, setSmsOpen] = useState(false);
  const [smsText, setSmsText] = useState('');
  const [commsBusy, setCommsBusy] = useState(false);

  const isAttached = connState === 'paired';
  const targetDeviceId = attachedDeviceId || selectedDeviceId;

  const triggerCall = async (number: string) => {
    const clean = number.trim();
    if (!client || !isAttached || !clean || commsBusy) return;
    setCommsBusy(true);
    setErrorBanner(null);
    try {
      const res = await client.call<{ message?: string }>('calls.dial', {
        number: clean,
        directCall: true,
      });
      pushToast(res?.message || `Dialing ${clean}`, 'success');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to initiate call');
    } finally {
      setCommsBusy(false);
    }
  };

  const triggerSms = async (number: string, text: string) => {
    const cleanNum = number.trim();
    const cleanMsg = text.trim();
    if (!client || !isAttached || !cleanNum || !cleanMsg || commsBusy) return;
    setCommsBusy(true);
    setErrorBanner(null);
    try {
      const res = await client.call<{ sent?: boolean; message?: string }>('sms.send', {
        number: cleanNum,
        message: cleanMsg,
      });
      pushToast(res?.message || `SMS sent to ${cleanNum}`, res?.sent ? 'success' : 'info');
      setSmsText('');
      setSmsOpen(false);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to send SMS');
    } finally {
      setCommsBusy(false);
    }
  };

  const callerStats = useMemo(() => {
    const map = new Map<
      string,
      { key: string; label: string; number: string; count: number; totalSec: number; latestDate: number }
    >();
    for (const c of callLogs) {
      const k = callerKey(c);
      const label = callerDisplay(c);
      const prev = map.get(k);
      if (prev) {
        prev.count += 1;
        prev.totalSec += c.durationSec || 0;
        if (c.date > prev.latestDate) prev.latestDate = c.date;
        if (c.contactName && prev.label === prev.number) prev.label = c.contactName;
      } else {
        map.set(k, {
          key: k,
          label,
          number: c.number,
          count: 1,
          totalSec: c.durationSec || 0,
          latestDate: c.date,
        });
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => b.count - a.count || b.latestDate - a.latestDate
    );
  }, [callLogs]);

  const callerCountLookup = useMemo(() => {
    const m = new Map<string, number>();
    for (const st of callerStats) m.set(st.key, st.count);
    return m;
  }, [callerStats]);

  const filteredAndSorted = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = callLogs.filter((c) => {
      if (filterKind === 'rejected') {
        if (c.type !== 'rejected' && c.type !== 'blocked') return false;
      } else if (filterKind !== 'all' && c.type !== filterKind) {
        return false;
      }
      if (selectedCaller !== 'all' && callerKey(c) !== selectedCaller) return false;
      if (!q) return true;
      return (
        c.number.toLowerCase().includes(q) ||
        (c.contactName || '').toLowerCase().includes(q) ||
        c.type.toLowerCase().includes(q) ||
        (c.geocodedLocation || '').toLowerCase().includes(q)
      );
    });

    const sorted = [...filtered];
    sorted.sort((a, b) => {
      switch (sortBy) {
        case 'oldest':
          return a.date - b.date;
        case 'duration_desc':
          return (b.durationSec || 0) - (a.durationSec || 0) || b.date - a.date;
        case 'frequent': {
          const diff =
            (callerCountLookup.get(callerKey(b)) ?? 0) -
            (callerCountLookup.get(callerKey(a)) ?? 0);
          return diff !== 0 ? diff : b.date - a.date;
        }
        case 'caller_asc': {
          const cmp = callerDisplay(a).localeCompare(callerDisplay(b));
          return cmp !== 0 ? cmp : b.date - a.date;
        }
        case 'newest':
        default:
          return b.date - a.date;
      }
    });
    return sorted;
  }, [callLogs, callerCountLookup, filterKind, searchQuery, selectedCaller, sortBy]);

  const groupedByCaller = useMemo(() => {
    if (!groupByCaller) return [];
    const groups = new Map<
      string,
      { key: string; label: string; number: string; items: CallLogEntry[]; totalSec: number; latestDate: number }
    >();
    for (const c of filteredAndSorted) {
      const k = callerKey(c);
      const existing = groups.get(k);
      if (existing) {
        existing.items.push(c);
        existing.totalSec += c.durationSec || 0;
        if (c.date > existing.latestDate) existing.latestDate = c.date;
      } else {
        groups.set(k, {
          key: k,
          label: callerDisplay(c),
          number: c.number,
          items: [c],
          totalSec: c.durationSec || 0,
          latestDate: c.date,
        });
      }
    }
    const arr = Array.from(groups.values());
    if (sortBy === 'frequent') {
      arr.sort((a, b) => b.items.length - a.items.length || b.latestDate - a.latestDate);
    } else if (sortBy === 'caller_asc') {
      arr.sort((a, b) => a.label.localeCompare(b.label));
    } else if (sortBy === 'duration_desc') {
      arr.sort((a, b) => b.totalSec - a.totalSec || b.latestDate - a.latestDate);
    } else if (sortBy === 'oldest') {
      arr.sort((a, b) => a.latestDate - b.latestDate);
    } else {
      arr.sort((a, b) => b.latestDate - a.latestDate);
    }
    return arr;
  }, [filteredAndSorted, groupByCaller, sortBy]);

  const selectedCall = useMemo(() => {
    if (selectedId) {
      const found = filteredAndSorted.find((c) => c.id === selectedId);
      if (found) return found;
    }
    return filteredAndSorted[0] ?? null;
  }, [filteredAndSorted, selectedId]);

  const relatedCalls = useMemo(() => {
    if (!selectedCall) return [];
    const key = callerKey(selectedCall);
    return callLogs.filter((c) => callerKey(c) === key).sort((a, b) => b.date - a.date);
  }, [callLogs, selectedCall]);

  const counts = useMemo(
    () => ({
      all: callLogs.length,
      incoming: callLogs.filter((c) => c.type === 'incoming').length,
      outgoing: callLogs.filter((c) => c.type === 'outgoing').length,
      missed: callLogs.filter((c) => c.type === 'missed').length,
      rejected: callLogs.filter((c) => c.type === 'rejected' || c.type === 'blocked').length,
    }),
    [callLogs]
  );

  const hasActiveFilter =
    filterKind !== 'all' ||
    selectedCaller !== 'all' ||
    searchQuery.trim().length > 0 ||
    sortBy !== 'newest';

  const resetFilters = () => {
    setFilterKind('all');
    setSelectedCaller('all');
    setSearchQuery('');
    setSortBy('newest');
  };

  const handleSelectCall = (id: string) => {
    setSelectedId(id);
    setMobileDetailOpen(true);
  };

  const renderCallRow = (entry: CallLogEntry, idx: number) => {
    const active = selectedCall?.id === entry.id;
    const badge = callTypeBadge(entry.type);
    const TypeIcon = badge.Icon;
    const label = callerDisplay(entry);

    return (
      <button
        key={`${entry.id || entry.date}-${idx}`}
        type="button"
        onClick={() => handleSelectCall(entry.id)}
        className={`w-full text-left p-2.5 sm:p-3 rounded-[4px] border transition-colors cursor-pointer space-y-1.5 ${
          active
            ? 'border-[#34D399]/60 bg-[#34D399]/10'
            : 'border-[#222B38] bg-[#0D1015] hover:border-[#45D6FF]/40'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <TypeIcon className="w-3.5 h-3.5 shrink-0 text-[#8C96A6]" />
            <span className="text-xs font-semibold text-[#E8EDF4] truncate">{label}</span>
            <span className={`px-1.5 py-0.2 text-[9px] font-mono rounded-[2px] border shrink-0 ${badge.tone}`}>
              {badge.label}
            </span>
          </div>
          <span className="text-[10px] font-mono text-[#8C96A6] shrink-0">{formatTime(entry.date)}</span>
        </div>

        <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-[#8C96A6]">
          <span className="truncate">{entry.number}</span>
          <span className="inline-flex items-center gap-1 text-[#34D399] shrink-0">
            <Clock className="w-3 h-3" />
            {formatCallDuration(entry.durationSec)}
          </span>
        </div>
      </button>
    );
  };

  const renderInspector = (entry: CallLogEntry) => {
    const badge = callTypeBadge(entry.type);
    const TypeIcon = badge.Icon;
    const totalTalkSec = relatedCalls.reduce((acc, c) => acc + (c.durationSec || 0), 0);

    return (
      <div className="flex-1 flex flex-col min-h-0 overflow-y-auto space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#222B38] pb-3">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono rounded-[2px] border ${badge.tone}`}>
                <TypeIcon className="w-3 h-3" />
                <span>{badge.label}</span>
              </span>
              {entry.geocodedLocation && (
                <span className="text-[11px] font-mono text-[#45D6FF]">{entry.geocodedLocation}</span>
              )}
              <span className="text-[11px] font-mono text-[#8C96A6]">{formatDateTime(entry.date)}</span>
            </div>
            <h3 className="text-base font-semibold text-[#E8EDF4] break-words">
              {callerDisplay(entry)}
            </h3>
            <div className="flex items-center gap-2 text-xs font-mono text-[#8C96A6]">
              <span>{entry.number}</span>
              <CopyButton value={entry.number} />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {isAttached && entry.number && entry.number !== 'Unknown' && entry.number !== 'Private / Unknown' && (
              <>
                <button
                  type="button"
                  disabled={commsBusy}
                  onClick={() => void triggerCall(entry.number)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] bg-[#34D399] text-[#07080B] font-semibold hover:bg-[#6EE7B7] disabled:opacity-40 cursor-pointer"
                >
                  <Phone className="w-3 h-3" />
                  <span>Call</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDialInput(entry.number);
                    setSmsOpen((v) => !v);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF] hover:bg-[#45D6FF]/20 cursor-pointer"
                >
                  <MessageSquare className="w-3 h-3" />
                  <span>SMS</span>
                </button>
                <button
                  type="button"
                  disabled={commsBusy}
                  onClick={async () => {
                    if (!client || !isAttached) return;
                    setCommsBusy(true);
                    try {
                      await client.call('whatsapp.open_chat', { phone: entry.number });
                      pushToast(`Opened WhatsApp chat for ${entry.number}`, 'success');
                    } catch (err) {
                      setErrorBanner(err instanceof Error ? err.message : 'Failed to open WhatsApp');
                    } finally {
                      setCommsBusy(false);
                    }
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#34D399]/40 bg-[#34D399]/10 text-[#34D399] hover:bg-[#34D399]/20 disabled:opacity-40 cursor-pointer"
                >
                  <MessageCircle className="w-3 h-3" />
                  <span>WA</span>
                </button>
              </>
            )}
            <div className="px-2.5 py-1.5 rounded-[3px] border border-[#222B38] bg-[#0D1015] text-right font-mono shrink-0">
              <div className="text-xs font-semibold text-[#34D399]">
                {formatCallDuration(entry.durationSec)}
              </div>
              <div className="text-[10px] text-[#8C96A6]">
                {relatedCalls.length} total call{relatedCalls.length === 1 ? '' : 's'} ({formatCallDuration(totalTalkSec)})
              </div>
            </div>
          </div>
        </div>

        {isAttached && smsOpen && dialInput === entry.number && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void triggerSms(entry.number, smsText);
            }}
            className="flex items-center gap-2 p-2.5 rounded-[3px] border border-[#45D6FF]/35 bg-[#0D1015]"
          >
            <input
              type="text"
              value={smsText}
              onChange={(e) => setSmsText(e.target.value)}
              placeholder={`Send SMS to ${entry.number}...`}
              autoFocus
              className="flex-1 min-w-0 bg-[#07080B] border border-[#222B38] focus:border-[#45D6FF]/60 rounded-[2px] px-2.5 py-1 text-xs font-mono text-[#E8EDF4] focus:outline-none"
            />
            <button
              type="submit"
              disabled={commsBusy || !smsText.trim()}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-mono rounded-[2px] bg-[#34D399] text-[#07080B] font-semibold disabled:opacity-40 cursor-pointer"
            >
              <Send className="w-3 h-3" />
              <span>Send</span>
            </button>
          </form>
        )}

        <div className="text-[10px] font-mono uppercase tracking-wider text-[#8C96A6]">
          Call Timeline for {callerDisplay(entry)}
        </div>

        <div className="space-y-2">
          {relatedCalls.map((item, idx) => {
            const b = callTypeBadge(item.type);
            const Icon = b.Icon;
            return (
              <div
                key={`${item.id || item.date}-${idx}`}
                className={`p-2.5 rounded-[3px] border bg-[#0D1015] flex items-center justify-between gap-2 text-xs font-mono ${
                  item.id === entry.id ? 'border-[#34D399]/50' : 'border-[#222B38]'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Icon className="w-3.5 h-3.5 shrink-0 text-[#8C96A6]" />
                  <span className={`px-1.5 py-0.2 text-[9px] rounded-[2px] border ${b.tone}`}>
                    {b.label}
                  </span>
                  <span className="text-[#E8EDF4] truncate">{formatDateTime(item.date)}</span>
                </div>
                <span className="text-[#34D399] shrink-0">{formatCallDuration(item.durationSec)}</span>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className="flex-1 flex flex-col gap-3 min-h-0">
      {/* Toolbar */}
      <div className="rounded-[4px] border border-[#222B38] bg-[#11151C] p-3 space-y-2.5 shrink-0">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: `All (${counts.all})` },
                { id: 'incoming', label: `Incoming (${counts.incoming})` },
                { id: 'outgoing', label: `Outgoing (${counts.outgoing})` },
                { id: 'missed', label: `Missed (${counts.missed})` },
                { id: 'rejected', label: `Rejected (${counts.rejected})` },
              ] as { id: CallFilterKind; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterKind(tab.id)}
                className={`px-2.5 py-1 text-[11px] font-mono rounded-[3px] border cursor-pointer ${
                  filterKind === tab.id
                    ? 'border-[#34D399]/60 bg-[#34D399]/15 text-[#34D399]'
                    : 'border-[#222B38] bg-[#0D1015] text-[#8C96A6] hover:text-[#E8EDF4]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 sm:w-52 sm:flex-none">
              <Search className="w-3.5 h-3.5 text-[#8C96A6] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search contact, number, region..."
                className="w-full bg-[#07080B] border border-[#222B38] focus:border-[#34D399]/60 rounded-[3px] pl-8 pr-7 py-1.5 text-xs font-mono text-[#E8EDF4]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#8C96A6] hover:text-[#E8EDF4] cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <label className="inline-flex items-center gap-1.5 px-2 py-1.5 rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[11px] font-mono text-[#8C96A6]">
              <ArrowUpDown className="w-3 h-3 text-[#45D6FF]" />
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as CallSortMode)}
                className="bg-transparent text-[#E8EDF4] focus:outline-none cursor-pointer"
              >
                <option value="newest" className="bg-[#0D1015]">Newest First</option>
                <option value="oldest" className="bg-[#0D1015]">Oldest First</option>
                <option value="duration_desc" className="bg-[#0D1015]">Longest Duration</option>
                <option value="frequent" className="bg-[#0D1015]">Most Frequent</option>
                <option value="caller_asc" className="bg-[#0D1015]">Caller A–Z</option>
              </select>
            </label>

            <button
              type="button"
              onClick={() => setGroupByCaller((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border cursor-pointer ${
                groupByCaller
                  ? 'border-[#45D6FF]/60 bg-[#45D6FF]/15 text-[#45D6FF]'
                  : 'border-[#222B38] bg-[#0D1015] text-[#8C96A6] hover:text-[#E8EDF4]'
              }`}
            >
              <Users className="w-3 h-3" />
              <span>Group Contact</span>
            </button>

            <button
              type="button"
              onClick={() => void loadCallLogs(200, false)}
              disabled={!isAttached || callLogsBusy}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[#34D399] hover:border-[#34D399]/50 disabled:opacity-40 cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${callLogsBusy ? 'animate-spin' : ''}`} />
              <span>{callLogsBusy ? 'Syncing...' : 'Sync Phone'}</span>
            </button>

            {targetDeviceId && callLogs.length > 0 && (
              <AirLinkDateDeleteControl
                deviceId={targetDeviceId}
                kind="calllogs"
                label="Delete by Date"
              />
            )}
          </div>
        </div>

        {/* Quick Dialer & SMS Composer */}
        {isAttached && (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#222B38]/70">
            <input
              type="tel"
              value={dialInput}
              onChange={(e) => setDialInput(e.target.value)}
              placeholder="Dial or SMS phone number..."
              className="w-48 sm:w-56 bg-[#07080B] border border-[#222B38] focus:border-[#34D399]/60 rounded-[3px] px-2.5 py-1 text-xs font-mono text-[#E8EDF4]"
            />
            <button
              type="button"
              disabled={commsBusy || !dialInput.trim()}
              onClick={() => void triggerCall(dialInput)}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono rounded-[3px] bg-[#34D399] text-[#07080B] font-semibold hover:bg-[#6EE7B7] disabled:opacity-40 cursor-pointer"
            >
              <Phone className="w-3 h-3" />
              <span>Call</span>
            </button>
            <button
              type="button"
              disabled={!dialInput.trim()}
              onClick={() => setSmsOpen((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono rounded-[3px] border border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF] hover:bg-[#45D6FF]/20 disabled:opacity-40 cursor-pointer"
            >
              <MessageSquare className="w-3 h-3" />
              <span>SMS</span>
            </button>
            <button
              type="button"
              disabled={commsBusy || !dialInput.trim()}
              onClick={async () => {
                if (!client || !dialInput.trim()) return;
                setCommsBusy(true);
                try {
                  await client.call('whatsapp.open_chat', { phone: dialInput.trim() });
                  pushToast(`Opened WhatsApp chat for ${dialInput.trim()}`, 'success');
                } catch (err) {
                  setErrorBanner(err instanceof Error ? err.message : 'Failed to open WhatsApp');
                } finally {
                  setCommsBusy(false);
                }
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono rounded-[3px] border border-[#34D399]/40 bg-[#34D399]/10 text-[#34D399] hover:bg-[#34D399]/20 disabled:opacity-40 cursor-pointer"
            >
              <MessageCircle className="w-3 h-3" />
              <span>WA</span>
            </button>
            {smsOpen && dialInput.trim() && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void triggerSms(dialInput, smsText);
                }}
                className="flex-1 min-w-[220px] flex items-center gap-1.5"
              >
                <input
                  type="text"
                  value={smsText}
                  onChange={(e) => setSmsText(e.target.value)}
                  placeholder={`SMS to ${dialInput}...`}
                  className="flex-1 bg-[#07080B] border border-[#222B38] focus:border-[#45D6FF]/60 rounded-[3px] px-2.5 py-1 text-xs font-mono text-[#E8EDF4]"
                />
                <button
                  type="submit"
                  disabled={commsBusy || !smsText.trim()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono rounded-[3px] bg-[#34D399] text-[#07080B] font-semibold disabled:opacity-40 cursor-pointer"
                >
                  <Send className="w-3 h-3" />
                  <span>Send</span>
                </button>
              </form>
            )}
          </div>
        )}

        {/* Caller / Contact Filter Strip */}
        {callerStats.length > 0 && (
          <div className="flex items-center gap-1.5 pt-2 border-t border-[#222B38]/70 overflow-x-auto pb-0.5">
            <span className="inline-flex items-center gap-1 text-[10px] font-mono text-[#8C96A6] uppercase tracking-wider shrink-0 mr-1">
              <Phone className="w-3 h-3 text-[#45D6FF]" />
              Callers ({callerStats.length}):
            </span>
            <button
              type="button"
              onClick={() => setSelectedCaller('all')}
              className={`px-2 py-0.5 text-[10px] font-mono rounded-[2px] border whitespace-nowrap cursor-pointer shrink-0 ${
                selectedCaller === 'all'
                  ? 'border-[#34D399]/60 bg-[#34D399]/15 text-[#34D399]'
                  : 'border-[#222B38] bg-[#0D1015] text-[#8C96A6] hover:text-[#E8EDF4]'
              }`}
            >
              All ({callLogs.length})
            </button>
            {callerStats.slice(0, 20).map((c) => {
              const active = selectedCaller === c.key;
              return (
                <button
                  key={c.key}
                  type="button"
                  onClick={() => setSelectedCaller(active ? 'all' : c.key)}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono rounded-[2px] border whitespace-nowrap cursor-pointer shrink-0 ${
                    active
                      ? 'border-[#45D6FF]/60 bg-[#45D6FF]/15 text-[#45D6FF]'
                      : 'border-[#222B38] bg-[#0D1015] text-[#8C96A6] hover:text-[#E8EDF4]'
                  }`}
                >
                  <span>{c.label}</span>
                  <span className="text-[9px] opacity-75">({c.count})</span>
                </button>
              );
            })}
            {hasActiveFilter && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono rounded-[2px] border border-[#FF5A5A]/40 bg-[#FF5A5A]/10 text-[#FF8A8A] whitespace-nowrap cursor-pointer shrink-0 ml-auto"
              >
                <RotateCcw className="w-2.5 h-2.5" />
                <span>Reset</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Master-Detail View */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-3 sm:gap-4">
        {/* Call List */}
        <div
          className={`lg:col-span-5 rounded-[4px] border border-[#222B38] bg-[#11151C] p-3 overflow-y-auto space-y-2 min-h-[280px] ${
            mobileDetailOpen ? 'hidden lg:block' : 'block'
          }`}
        >
          {filteredAndSorted.length === 0 ? (
            <div className="p-8 text-center text-xs font-mono text-[#8C96A6] space-y-2">
              <Phone className="w-7 h-7 mx-auto text-[#8C96A6]/50" />
              <p>No call log entries synced yet.</p>
              <p className="text-[11px] opacity-80">
                Enable &quot;Call Logs &amp; Contacts Sync&quot; in the AirLink Android app, then click Sync Phone.
              </p>
            </div>
          ) : groupByCaller ? (
            <div className="space-y-3">
              {groupedByCaller.map((grp) => (
                <div
                  key={grp.key}
                  className="rounded-[4px] border border-[#222B38] bg-[#090B0F] overflow-hidden"
                >
                  <div className="px-3 py-1.5 bg-[#0D1015] border-b border-[#222B38] flex items-center justify-between gap-2">
                    <span className="text-[11px] font-mono font-semibold text-[#45D6FF] truncate">
                      {grp.label}
                    </span>
                    <span className="text-[10px] font-mono text-[#8C96A6] shrink-0">
                      {grp.items.length} calls · {formatCallDuration(grp.totalSec)}
                    </span>
                  </div>
                  <div className="p-2 space-y-1.5">
                    {grp.items.map((item, idx) => renderCallRow(item, idx))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            filteredAndSorted.map((entry, idx) => renderCallRow(entry, idx))
          )}
        </div>

        {/* Call Inspector */}
        <div
          className={`lg:col-span-7 rounded-[4px] border border-[#222B38] bg-[#11151C] p-3.5 sm:p-4 flex flex-col min-h-[280px] ${
            mobileDetailOpen ? 'flex' : 'hidden lg:flex'
          }`}
        >
          {selectedCall ? (
            <>
              <div className="lg:hidden mb-3 pb-2 border-b border-[#222B38] flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setMobileDetailOpen(false)}
                  className="inline-flex items-center gap-1.5 text-xs font-mono text-[#45D6FF] cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back to Call Logs</span>
                </button>
                <span className="text-[10px] font-mono text-[#8C96A6]">
                  {formatTime(selectedCall.date)}
                </span>
              </div>
              {renderInspector(selectedCall)}
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-center text-xs font-mono text-[#8C96A6] gap-2">
              <Phone className="w-8 h-8 text-[#8C96A6]/50" />
              <span>Select any call log entry to view caller details and history</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
