'use client';

import React, { useMemo, useState } from 'react';
import { ArrowUpRight, Bookmark, Search, Trash2 } from 'lucide-react';
import { useWorkbench } from '@/context/WorkbenchContext';
import { ToolShell } from '@/components/tool/ToolShell';
import { ActivityStatus } from '@/types/workbench';

const STATUS_BADGE: Record<ActivityStatus, string> = {
  ok: 'text-[#4ADE80] border-[#4ADE80]/35 bg-[#4ADE80]/10',
  warn: 'text-[#F5C451] border-[#F5C451]/35 bg-[#F5C451]/10',
  alert: 'text-[#FF5555] border-[#FF5555]/35 bg-[#FF5555]/10',
  info: 'text-[#45D6FF] border-[#45D6FF]/35 bg-[#45D6FF]/10',
};

export const RecentActivityPage: React.FC = () => {
  const {
    activity,
    clearActivity,
    investigations,
    removeInvestigation,
    openTool,
  } = useWorkbench();

  const [tab, setTab] = useState<'activity' | 'saved'>('activity');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ActivityStatus>('all');

  const filteredActivity = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activity.filter((a) => {
      if (statusFilter !== 'all' && a.status !== statusFilter) return false;
      if (!q) return true;
      return (
        a.toolName.toLowerCase().includes(q) ||
        a.target.toLowerCase().includes(q) ||
        a.result.toLowerCase().includes(q)
      );
    });
  }, [activity, search, statusFilter]);

  return (
    <ToolShell
      toolId="recent-activity"
      rightSlot={
        tab === 'activity' && activity.length > 0 ? (
          <button
            type="button"
            onClick={clearActivity}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#1F2A23] bg-[#0C100E] text-[#84958B] hover:text-[#FF5555] hover:border-[#FF5555]/40 transition-colors cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear Log</span>
          </button>
        ) : undefined
      }
    >
      <div className="space-y-4">
        {/* Tabs + search controls */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="inline-flex bg-[#080A09] border border-[#1F2A23] rounded-[3px] p-0.5 font-mono text-xs self-start">
            <button
              type="button"
              onClick={() => setTab('activity')}
              className={`px-3 py-1.5 rounded-[2px] cursor-pointer transition-colors ${
                tab === 'activity'
                  ? 'bg-[#121815] text-[#A3FF6F] border border-[#1F2A23]'
                  : 'text-[#84958B] hover:text-[#E6F0E8] border border-transparent'
              }`}
            >
              Operations ({activity.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('saved')}
              className={`px-3 py-1.5 rounded-[2px] cursor-pointer transition-colors ${
                tab === 'saved'
                  ? 'bg-[#121815] text-[#45D6FF] border border-[#1F2A23]'
                  : 'text-[#84958B] hover:text-[#E6F0E8] border border-transparent'
              }`}
            >
              Saved Investigations ({investigations.length})
            </button>
          </div>

          {tab === 'activity' && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 sm:w-56">
                <Search className="w-3.5 h-3.5 text-[#84958B] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter target or tool..."
                  className="w-full bg-[#080A09] border border-[#1F2A23] rounded-[3px] pl-8 pr-3 py-1.5 text-xs font-mono text-[#E6F0E8] placeholder:text-[#84958B]/70"
                />
              </div>
              <div className="inline-flex gap-1 font-mono text-[10px]">
                {(['all', 'ok', 'warn', 'alert', 'info'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`px-2 py-1.5 rounded-[2px] border uppercase cursor-pointer transition-colors ${
                      statusFilter === st
                        ? 'bg-[#121815] border-[#A3FF6F]/50 text-[#A3FF6F]'
                        : 'bg-[#080A09] border-[#1F2A23] text-[#84958B] hover:text-[#E6F0E8]'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {tab === 'activity' ? (
          <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] overflow-hidden">
            {filteredActivity.length === 0 ? (
              <div className="py-12 px-4 text-center font-mono text-xs text-[#84958B]">
                No matching activity records found.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs min-w-[640px]">
                  <thead>
                    <tr className="bg-[#080A09] border-b border-[#1F2A23] text-[10px] font-mono uppercase tracking-wider text-[#84958B]">
                      <th className="py-2.5 px-4 font-normal">Tool</th>
                      <th className="py-2.5 px-3 font-normal">Target</th>
                      <th className="py-2.5 px-3 font-normal">Timestamp</th>
                      <th className="py-2.5 px-3 font-normal">Result</th>
                      <th className="py-2.5 px-3 font-normal text-right">Duration</th>
                      <th className="py-2.5 px-4 font-normal text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1F2A23]/60">
                    {filteredActivity.map((row) => (
                      <tr
                        key={row.id}
                        onClick={() => openTool(row.toolId, row.target)}
                        className="hover:bg-[#121815] transition-colors cursor-pointer"
                      >
                        <td className="py-3 px-4 font-medium text-[#E6F0E8] whitespace-nowrap">
                          {row.toolName}
                        </td>
                        <td className="py-3 px-3 font-mono text-[11px] text-[#45D6FF] max-w-[200px] truncate">
                          {row.target}
                        </td>
                        <td className="py-3 px-3 font-mono text-[11px] text-[#84958B] tabular-nums">
                          {row.timestamp}
                        </td>
                        <td className="py-3 px-3 font-mono text-[11px] text-[#E6F0E8]/80">
                          {row.result}
                        </td>
                        <td className="py-3 px-3 font-mono text-[11px] text-[#84958B] text-right tabular-nums">
                          {row.durationMs ? `${row.durationMs}ms` : '—'}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <span
                            className={`inline-flex px-1.5 py-0.5 text-[9px] font-mono uppercase border rounded-[2px] ${STATUS_BADGE[row.status]}`}
                          >
                            {row.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : investigations.length === 0 ? (
          <div className="bg-[#0C100E] border border-dashed border-[#1F2A23] rounded-[4px] py-12 px-4 text-center space-y-2">
            <Bookmark className="w-5 h-5 mx-auto text-[#84958B]" />
            <p className="text-xs font-mono text-[#E6F0E8]">No saved investigations</p>
            <p className="text-xs text-[#84958B]">
              Click &quot;Save&quot; in the top-right bar of any tool after running a query to snapshot findings here.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {investigations.map((inv) => (
              <div
                key={inv.id}
                className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-mono text-[#84958B] uppercase tracking-wider">
                      {inv.toolName} · {inv.savedAt}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 text-[9px] font-mono uppercase border rounded-[2px] ${STATUS_BADGE[inv.severity]}`}
                    >
                      {inv.severity}
                    </span>
                  </div>
                  <div className="text-sm font-mono text-[#45D6FF] break-all">
                    {inv.target}
                  </div>
                  <p className="text-xs text-[#84958B] leading-relaxed">{inv.summary}</p>
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-[#1F2A23]/70">
                  <button
                    type="button"
                    onClick={() => openTool(inv.toolId, inv.target.replace(/^hxxp/i, 'http').replace(/\[\.\]/g, '.'))}
                    className="inline-flex items-center gap-1 text-[11px] font-mono text-[#A3FF6F] hover:underline cursor-pointer"
                  >
                    <span>Re-open in tool</span>
                    <ArrowUpRight className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeInvestigation(inv.id)}
                    className="text-[11px] font-mono text-[#84958B] hover:text-[#FF5555] cursor-pointer"
                  >
                    Remove
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </ToolShell>
  );
};
