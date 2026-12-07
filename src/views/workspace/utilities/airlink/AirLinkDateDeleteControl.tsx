'use client';

import React, { useMemo, useState } from 'react';
import { Calendar, Loader2, Trash2, X } from 'lucide-react';
import { useAirLink } from '@/context/AirLinkContext';
import type { HistoryKind } from '@/lib/db/mongodb';

type DeleteMode = 'on_date' | 'range' | 'before' | 'all';

function localDateInputDefault(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function parseDateStartMs(ymd: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
}

function parseDateEndMs(ymd: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
}

interface AirLinkDateDeleteControlProps {
  deviceId: string | null;
  kind: HistoryKind;
  label?: string;
  compact?: boolean;
  allowKindPicker?: boolean;
}

const KIND_OPTIONS: { value: HistoryKind; label: string }[] = [
  { value: 'all', label: 'All Stored Data' },
  { value: 'locations', label: 'Location Trail' },
  { value: 'messages', label: 'Messages & Alerts' },
  { value: 'calllogs', label: 'Call Logs' },
  { value: 'contacts', label: 'Contacts' },
  { value: 'clipboard', label: 'Clipboard Vault' },
  { value: 'activity', label: 'Activity Logs' },
  { value: 'commands', label: 'Shell Commands' },
  { value: 'screenshots', label: 'Screenshots & Photos' },
  { value: 'recordings', label: 'Voice Recordings' },
];

export const AirLinkDateDeleteControl: React.FC<AirLinkDateDeleteControlProps> = ({
  deviceId,
  kind,
  label = 'Delete by Date',
  compact = true,
  allowKindPicker = false,
}) => {
  const { clearDeviceHistory } = useAirLink();

  const [open, setOpen] = useState(!compact);
  const [selectedKind, setSelectedKind] = useState<HistoryKind>(kind);
  const [mode, setMode] = useState<DeleteMode>('on_date');
  const [singleDate, setSingleDate] = useState<string>(() => localDateInputDefault(0));
  const [fromDate, setFromDate] = useState<string>(() => localDateInputDefault(-7));
  const [toDate, setToDate] = useState<string>(() => localDateInputDefault(0));
  const [beforeDate, setBeforeDate] = useState<string>(() => localDateInputDefault(0));
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const effectiveKind = allowKindPicker ? selectedKind : kind;

  const computedRange = useMemo((): { from: number | null; to: number | null; valid: boolean; desc: string } => {
    if (mode === 'all') {
      return { from: null, to: null, valid: true, desc: 'Deletes all stored records for this category' };
    }
    if (mode === 'on_date') {
      const from = parseDateStartMs(singleDate);
      const to = parseDateEndMs(singleDate);
      return {
        from,
        to,
        valid: from !== null && to !== null,
        desc: singleDate ? `Deletes records captured on ${singleDate}` : 'Select a date',
      };
    }
    if (mode === 'before') {
      const start = parseDateStartMs(beforeDate);
      return {
        from: null,
        to: start !== null ? start - 1 : null,
        valid: start !== null,
        desc: beforeDate ? `Deletes records older than ${beforeDate} (00:00)` : 'Select a cutoff date',
      };
    }
    const from = parseDateStartMs(fromDate);
    const to = parseDateEndMs(toDate);
    const valid = from !== null && to !== null && from <= to;
    return {
      from,
      to,
      valid,
      desc: valid ? `Deletes records from ${fromDate} through ${toDate}` : 'Choose a valid From → To date range',
    };
  }, [beforeDate, fromDate, mode, singleDate, toDate]);

  if (!deviceId) return null;

  const handleDelete = async () => {
    if (!computedRange.valid || busy) return;
    if (!confirming) {
      setConfirming(true);
      return;
    }
    setBusy(true);
    try {
      await clearDeviceHistory(deviceId, effectiveKind, {
        from: computedRange.from,
        to: computedRange.to,
      });
      setConfirming(false);
      if (compact) setOpen(false);
    } finally {
      setBusy(false);
    }
  };

  if (compact && !open) {
    return (
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          setConfirming(false);
        }}
        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[10px] font-mono rounded-[2px] border border-[#1F2A23] bg-[#080A09] text-[#84958B] hover:text-[#FF8A8A] hover:border-[#FF5A5A]/45 cursor-pointer"
      >
        <Calendar className="w-3 h-3" />
        <span>{label}</span>
      </button>
    );
  }

  return (
    <div className="rounded-[3px] border border-[#FF5A5A]/35 bg-[#120A0A] p-3 space-y-2.5 text-[11px] font-mono">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[#FF8A8A] font-semibold">
          <Calendar className="w-3.5 h-3.5" />
          <span>{label}</span>
        </div>
        {compact && (
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              setConfirming(false);
            }}
            className="text-[#84958B] hover:text-[#E6F0E8] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {allowKindPicker && (
          <select
            aria-label="Data category to delete"
            value={selectedKind}
            onChange={(e) => {
              setSelectedKind(e.target.value as HistoryKind);
              setConfirming(false);
            }}
            className="bg-[#030404] border border-[#1F2A23] rounded-[2px] px-2 py-1 text-[11px] text-[#E6F0E8]"
          >
            {KIND_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        )}

        <div className="inline-flex rounded-[2px] border border-[#1F2A23] bg-[#030404] p-0.5">
          {(
            [
              { id: 'on_date', text: 'On Date' },
              { id: 'range', text: 'Range' },
              { id: 'before', text: 'Before' },
              { id: 'all', text: 'All' },
            ] as { id: DeleteMode; text: string }[]
          ).map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => {
                setMode(m.id);
                setConfirming(false);
              }}
              className={`px-2 py-0.5 rounded-[2px] text-[10px] cursor-pointer ${
                mode === m.id ? 'bg-[#FF5A5A]/20 text-[#FF8A8A]' : 'text-[#84958B] hover:text-[#E6F0E8]'
              }`}
            >
              {m.text}
            </button>
          ))}
        </div>

        {mode === 'on_date' && (
          <input
            type="date"
            aria-label="Date to delete"
            value={singleDate}
            onChange={(e) => {
              setSingleDate(e.target.value);
              setConfirming(false);
            }}
            className="bg-[#030404] border border-[#1F2A23] rounded-[2px] px-2 py-1 text-[11px] text-[#E6F0E8]"
          />
        )}

        {mode === 'before' && (
          <input
            type="date"
            aria-label="Delete before date"
            value={beforeDate}
            onChange={(e) => {
              setBeforeDate(e.target.value);
              setConfirming(false);
            }}
            className="bg-[#030404] border border-[#1F2A23] rounded-[2px] px-2 py-1 text-[11px] text-[#E6F0E8]"
          />
        )}

        {mode === 'range' && (
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              type="date"
              aria-label="From date"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                setConfirming(false);
              }}
              className="bg-[#030404] border border-[#1F2A23] rounded-[2px] px-2 py-1 text-[11px] text-[#E6F0E8]"
            />
            <span className="text-[#84958B]">→</span>
            <input
              type="date"
              aria-label="To date"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                setConfirming(false);
              }}
              className="bg-[#030404] border border-[#1F2A23] rounded-[2px] px-2 py-1 text-[11px] text-[#E6F0E8]"
            />
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <span className="text-[10px] text-[#84958B]">{computedRange.desc}</span>
        <div className="flex items-center gap-1.5">
          {confirming && (
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className="px-2 py-1 text-[10px] rounded-[2px] border border-[#1F2A23] bg-[#080A09] text-[#84958B] cursor-pointer"
            >
              Cancel
            </button>
          )}
          <button
            type="button"
            disabled={!computedRange.valid || busy}
            onClick={() => void handleDelete()}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[10px] rounded-[2px] font-semibold disabled:opacity-40 cursor-pointer ${
              confirming
                ? 'bg-[#FF5A5A] text-[#030404] hover:bg-[#ff7373]'
                : 'border border-[#FF5A5A]/50 bg-[#FF5A5A]/15 text-[#FF8A8A] hover:bg-[#FF5A5A]/25'
            }`}
          >
            {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
            <span>{confirming ? 'Confirm Delete' : 'Delete Selected'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
