'use client';

import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Bookmark,
  History,
  Search,
  Star,
  Wrench,
} from 'lucide-react';
import { useWorkbench } from '@/context/WorkbenchContext';
import { ACTIVE_TOOLS, QUICK_LAUNCH_ORDER, UNAVAILABLE_TOOLS, getToolById } from '@/config/tools';
import { ToolIcon } from '@/components/ui/ToolIcon';
import { TerminalWidget } from '@/components/terminal/TerminalWidget';
import { ActivityStatus } from '@/types/workbench';

function StatusPill({ status }: { status: ActivityStatus }) {
  const styles: Record<ActivityStatus, string> = {
    ok: 'text-[#4ADE80] border-[#4ADE80]/35 bg-[#4ADE80]/10',
    warn: 'text-[#F5C451] border-[#F5C451]/35 bg-[#F5C451]/10',
    alert: 'text-[#FF5555] border-[#FF5555]/35 bg-[#FF5555]/10',
    info: 'text-[#45D6FF] border-[#45D6FF]/35 bg-[#45D6FF]/10',
  };
  const label: Record<ActivityStatus, string> = {
    ok: 'OK',
    warn: 'WARN',
    alert: 'ALERT',
    info: 'INFO',
  };
  return (
    <span
      className={`inline-flex items-center px-1.5 py-0.5 text-[9px] font-mono tracking-wider rounded-[2px] border ${styles[status]}`}
    >
      {label[status]}
    </span>
  );
}

export const OverviewPage: React.FC = () => {
  const {
    openTool,
    activity,
    investigations,
    favorites,
    setPaletteOpen,
    settings,
  } = useWorkbench();

  const [uptimeSec, setUptimeSec] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setUptimeSec((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, []);

  const fmtUptime = `${String(Math.floor(uptimeSec / 3600)).padStart(2, '0')}:${String(
    Math.floor((uptimeSec % 3600) / 60)
  ).padStart(2, '0')}:${String(uptimeSec % 60).padStart(2, '0')}`;

  const quickTools = QUICK_LAUNCH_ORDER.map((id) => getToolById(id));
  const recentRows = activity.slice(0, 6);

  return (
    <div className="space-y-6">
      {/* Welcome Panel */}
      <section className="relative bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-5 sm:p-6 overflow-hidden corner-brackets">
        <div className="absolute inset-0 bg-tactical-grid-sm opacity-35 pointer-events-none" />
        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 text-[10px] font-mono tracking-[0.14em] uppercase">
              <span className="w-2 h-2 rounded-full bg-[#A3FF6F] animate-status-dot" />
              <span className="text-[#A3FF6F]">SYSTEM ONLINE</span>
              <span className="text-[#1F2A23]">//</span>
              <span className="text-[#84958B] tabular-nums">SESSION {fmtUptime}</span>
            </div>
            <h1 className="text-2xl sm:text-[1.7rem] font-bold tracking-tight text-[#E6F0E8]">
              Welcome back, {settings.operatorHandle}.
            </h1>
            <p className="text-xs sm:text-sm text-[#84958B]">
              Your security workspace is ready.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-mono bg-[#080A09] border border-[#1F2A23] hover:border-[#2F3D33] text-[#E6F0E8] rounded-[3px] transition-colors cursor-pointer"
            >
              <Search className="w-3.5 h-3.5 text-[#84958B]" />
              <span>Command Palette</span>
              <kbd className="text-[9px] text-[#84958B] border border-[#1F2A23] px-1 rounded-[2px]">
                Ctrl+K
              </kbd>
            </button>
            <button
              type="button"
              onClick={() => openTool('osint-toolkit')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-mono font-semibold bg-[#A3FF6F] text-[#030404] hover:bg-[#b8ff8f] rounded-[3px] transition-colors cursor-pointer"
            >
              <span>New Recon</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </section>

      {/* Workspace Overview Stats */}
      <section aria-label="Workspace statistics" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          {
            label: 'Free Live/Local Tools',
            value: ACTIVE_TOOLS.length,
            sub: `+ ${UNAVAILABLE_TOOLS.length} grayed (paid/CLI)`,
            icon: Wrench,
            accent: 'text-[#A3FF6F]',
            onClick: () => setPaletteOpen(true),
          },
          {
            label: 'Recent Operations',
            value: activity.length,
            sub: 'logged locally',
            icon: History,
            accent: 'text-[#45D6FF]',
            onClick: () => openTool('recent-activity'),
          },
          {
            label: 'Saved Investigations',
            value: investigations.length,
            sub: 'pinned snapshots',
            icon: Bookmark,
            accent: 'text-[#E6F0E8]',
            onClick: () => openTool('recent-activity'),
          },
          {
            label: 'Favorites',
            value: favorites.length,
            sub: 'quick access tools',
            icon: Star,
            accent: 'text-[#A3FF6F]',
            onClick: () => openTool('favorites'),
          },
        ].map((stat) => {
          const Icon = stat.icon;
          return (
            <button
              key={stat.label}
              type="button"
              onClick={stat.onClick}
              className="group text-left bg-[#0C100E] hover:bg-[#121815] border border-[#1F2A23] hover:border-[#2A362E] rounded-[4px] p-4 transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2 text-[#84958B] mb-2">
                <span className="text-[10px] font-mono uppercase tracking-[0.12em] truncate">
                  {stat.label}
                </span>
                <Icon className="w-3.5 h-3.5 shrink-0 opacity-75 group-hover:text-[#A3FF6F] transition-colors" />
              </div>
              <div className={`text-2xl font-mono font-bold tabular-nums ${stat.accent}`}>
                {stat.value}
              </div>
              <div className="text-[11px] text-[#84958B] mt-0.5 truncate">{stat.sub}</div>
            </button>
          );
        })}
      </section>

      {/* Quick Launch (6 compact tool shortcuts) */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-[11px] font-mono font-semibold uppercase tracking-[0.14em] text-[#84958B]">
            Quick Launch
          </h2>
          <span className="text-[10px] font-mono text-[#84958B]">6 core shortcuts</span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2.5">
          {quickTools.map((tool) => (
            <button
              key={tool.id}
              type="button"
              onClick={() => openTool(tool.id)}
              className="group text-left bg-[#0C100E] hover:bg-[#121815] border border-[#1F2A23] hover:border-[#A3FF6F]/55 rounded-[4px] p-3.5 transition-all cursor-pointer flex flex-col justify-between min-h-[92px]"
            >
              <div className="flex items-center justify-between">
                <div className="w-7 h-7 rounded-[3px] bg-[#080A09] border border-[#1F2A23] group-hover:border-[#A3FF6F]/45 flex items-center justify-center text-[#84958B] group-hover:text-[#A3FF6F] transition-colors">
                  <ToolIcon name={tool.icon} className="w-3.5 h-3.5" />
                </div>
                <ArrowUpRight className="w-3.5 h-3.5 text-[#84958B] opacity-0 group-hover:opacity-100 group-hover:text-[#A3FF6F] transition-opacity" />
              </div>
              <div className="mt-3">
                <div className="text-xs font-medium text-[#E6F0E8] group-hover:text-[#A3FF6F] transition-colors truncate">
                  {tool.shortName}
                </div>
                <div className="text-[10px] font-mono text-[#84958B] mt-0.5">
                  {tool.shortcutCode}
                </div>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Main Split: Recent Activity Table + Interactive Terminal Preview */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        {/* Recent Activity Table */}
        <div className="xl:col-span-7 bg-[#0C100E] border border-[#1F2A23] rounded-[4px] flex flex-col overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#1F2A23] bg-[#080A09] flex items-center justify-between gap-2">
            <h2 className="text-[11px] font-mono font-semibold uppercase tracking-[0.14em] text-[#E6F0E8]">
              Recent Activity
            </h2>
            <button
              type="button"
              onClick={() => openTool('recent-activity')}
              className="text-[10px] font-mono text-[#84958B] hover:text-[#A3FF6F] inline-flex items-center gap-1 transition-colors cursor-pointer"
            >
              <span>View all</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>

          {recentRows.length === 0 ? (
            <div className="p-8 text-center font-mono text-xs text-[#84958B]">
              No operations logged yet. Launch a tool or run a command in the terminal.
            </div>
          ) : (
            <div className="overflow-x-auto flex-1">
              <table className="w-full text-left border-collapse text-xs min-w-[540px]">
                <thead>
                  <tr className="border-b border-[#1F2A23] text-[10px] font-mono uppercase tracking-wider text-[#84958B] bg-[#080A09]/50">
                    <th className="py-2.5 px-4 font-normal">Tool</th>
                    <th className="py-2.5 px-3 font-normal">Target</th>
                    <th className="py-2.5 px-3 font-normal">Time</th>
                    <th className="py-2.5 px-3 font-normal">Result</th>
                    <th className="py-2.5 px-4 font-normal text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1F2A23]/60">
                  {recentRows.map((row) => (
                    <tr
                      key={row.id}
                      onClick={() => openTool(row.toolId, row.target)}
                      className="hover:bg-[#121815] transition-colors cursor-pointer"
                    >
                      <td className="py-2.5 px-4 font-medium text-[#E6F0E8] whitespace-nowrap">
                        {row.toolName}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-[#45D6FF] max-w-[165px] truncate">
                        {row.target}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-[#84958B] tabular-nums whitespace-nowrap">
                        {row.timestamp}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-[#84958B] max-w-[180px] truncate">
                        {row.result}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <StatusPill status={row.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Interactive Terminal */}
        <div className="xl:col-span-5">
          <TerminalWidget />
        </div>
      </section>
    </div>
  );
};
