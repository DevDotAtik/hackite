'use client';

import React, { useEffect, useState } from 'react';
import { Database, Download, LogOut, RotateCcw, ShieldCheck } from 'lucide-react';
import { useWorkbench } from '@/context/WorkbenchContext';
import { ToolShell } from '@/components/tool/ToolShell';
import { clearApiCache, countApiCache } from '@/lib/api/publicSources';

export const SettingsPage: React.FC = () => {
  const {
    settings,
    updateSettings,
    resetAllData,
    favorites,
    activity,
    investigations,
    pushToast,
    session,
    endSession,
  } = useWorkbench();
  const [confirmReset, setConfirmReset] = useState(false);
  const [cacheCount, setCacheCount] = useState(0);

  useEffect(() => {
    setCacheCount(countApiCache());
  }, []);

  const exportSnapshot = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      version: '2.4.0-live-free',
      settings,
      favorites,
      investigations,
      activity,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'hackite-workspace-backup.json';
    a.click();
    URL.revokeObjectURL(url);
    pushToast('Workspace backup exported', 'success');
  };

  return (
    <ToolShell toolId="settings">
      <div className="space-y-5 max-w-3xl">
        {/* Active Session */}
        <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-5 space-y-3">
          <div className="text-xs font-mono uppercase tracking-[0.12em] text-[#E6F0E8]">
            Active Session
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-[3px] bg-[#121815] border border-[#A3FF6F]/40 flex items-center justify-center text-[#A3FF6F] shrink-0">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-medium text-[#E6F0E8] truncate">
                  {session?.handle ?? settings.operatorHandle}
                </div>
                <div className="text-xs font-mono text-[#84958B] truncate">
                  {session
                    ? `${session.role} · ${session.method === 'guest' ? 'Guest access' : 'Passphrase verified'}`
                    : 'No active session'}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={endSession}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-mono border border-[#FF5555]/40 text-[#FF5555] hover:bg-[#FF5555]/10 rounded-[3px] transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>End session</span>
            </button>
          </div>
        </div>

        {/* Operator Identity */}
        <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-5 space-y-3">
          <div className="text-[11px] font-mono uppercase tracking-wider text-[#A3FF6F]">
            Operator Identity
          </div>
          <div className="space-y-1.5">
            <label className="text-xs text-[#84958B] block">
              Display Handle (used in welcome header and terminal prompt)
            </label>
            <input
              type="text"
              value={settings.operatorHandle}
              onChange={(e) => updateSettings({ operatorHandle: e.target.value.slice(0, 24) })}
              className="w-full sm:w-72 bg-[#030404] border border-[#1F2A23] focus:border-[#A3FF6F]/60 rounded-[3px] px-3 py-2 text-sm font-mono text-[#E6F0E8]"
            />
          </div>
        </div>

        {/* Toggles */}
        <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] divide-y divide-[#1F2A23]">
          {(
            [
              {
                key: 'terminalScanlines',
                title: 'Terminal Scanline Overlay',
                desc: 'Apply subtle horizontal CRT lines inside terminal panes.',
              },
              {
                key: 'showModeBadges',
                title: 'Show Execution Mode & Source Badges',
                desc: 'Display LIVE · FREE, LOCAL · OFFLINE, and UNAVAILABLE tags in tool headers.',
              },
              {
                key: 'autoLogActivity',
                title: 'Auto-Log Operations',
                desc: 'Automatically record tool executions to the local Recent Activity audit trail.',
              },
              {
                key: 'compactMode',
                title: 'Compact Vertical Spacing',
                desc: 'Tighter workspace layout spacing on smaller screens.',
              },
            ] as const
          ).map((item) => {
            const on = settings[item.key];
            return (
              <div key={item.key} className="p-4 flex items-center justify-between gap-4">
                <div>
                  <div className="text-xs sm:text-[13px] font-medium text-[#E6F0E8]">{item.title}</div>
                  <div className="text-[11px] text-[#84958B] mt-0.5">{item.desc}</div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={on}
                  onClick={() => updateSettings({ [item.key]: !on })}
                  className={`w-10 h-5 rounded-full border transition-colors relative shrink-0 cursor-pointer ${
                    on ? 'bg-[#A3FF6F]/25 border-[#A3FF6F]' : 'bg-[#030404] border-[#1F2A23]'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 w-3.5 h-3.5 rounded-full transition-all ${
                      on ? 'left-[21px] bg-[#A3FF6F]' : 'left-0.5 bg-[#84958B]'
                    }`}
                  />
                </button>
              </div>
            );
          })}
        </div>

        {/* Local Storage, Live API Cache & Backup */}
        <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-5 space-y-4">
          <div className="text-[11px] font-mono uppercase tracking-wider text-[#E6F0E8]">
            Zero-Cost Architecture &amp; Local Cache
          </div>
          <p className="text-xs text-[#84958B] leading-relaxed">
            HackITE uses <strong className="text-[#A3FF6F]">zero paid APIs, zero external logins, and zero backend servers</strong>.
            Live lookups call free CORS-open public endpoints directly from your browser (Cloudflare/Google DoH, ICANN RDAP, Shodan InternetDB, Globalping, ipwho.is, RIPE Stat, MDN Observatory, Cert Spotter, MITRE CVE, Google OSV.dev, and HIBP k-anonymity). Tools that require paid keys or raw sockets are grayed out rather than faked.
          </p>
          <p className="text-xs font-mono text-[#84958B]">
            Stored locally: <strong className="text-[#E6F0E8]">{favorites.length}</strong> pinned ·{' '}
            <strong className="text-[#E6F0E8]">{activity.length}</strong> activity ·{' '}
            <strong className="text-[#E6F0E8]">{investigations.length}</strong> saved ·{' '}
            <strong className="text-[#45D6FF]">{cacheCount}</strong> cached API responses (session)
          </p>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                const n = clearApiCache();
                setCacheCount(0);
                pushToast(`Cleared ${n} cached API response(s)`, 'info');
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-mono bg-[#080A09] border border-[#1F2A23] hover:border-[#A3FF6F]/55 text-[#E6F0E8] rounded-[3px] cursor-pointer"
            >
              <Database className="w-3.5 h-3.5 text-[#A3FF6F]" />
              <span>Flush API Cache</span>
            </button>
            <button
              type="button"
              onClick={exportSnapshot}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-mono bg-[#080A09] border border-[#1F2A23] hover:border-[#45D6FF]/55 text-[#E6F0E8] hover:text-[#45D6FF] rounded-[3px] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export JSON Backup</span>
            </button>

            {!confirmReset ? (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-mono bg-[#080A09] border border-[#FF5555]/40 text-[#FF5555] hover:bg-[#FF5555]/10 rounded-[3px] cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Workspace</span>
              </button>
            ) : (
              <div className="inline-flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    resetAllData();
                    setConfirmReset(false);
                  }}
                  className="px-3 py-2 text-xs font-mono font-semibold bg-[#FF5555] text-[#030404] rounded-[3px] cursor-pointer"
                >
                  Confirm Reset
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="px-3 py-2 text-xs font-mono border border-[#1F2A23] text-[#84958B] rounded-[3px] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </ToolShell>
  );
};
