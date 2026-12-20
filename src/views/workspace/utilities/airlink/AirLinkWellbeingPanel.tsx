'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AppWindow,
  Clock,
  Loader2,
  LockOpen,
  Play,
  RefreshCw,
  ShieldAlert,
  Smartphone,
} from 'lucide-react';
import { useAirLink } from '@/context/AirLinkContext';
import type { UsageStatsSnapshot } from '@/lib/deviceLink/protocol';
import { formatLastSeen, formatTime } from './airlinkHelpers';

function formatScreenTime(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export const AirLinkWellbeingPanel: React.FC = () => {
  const { client, connState, telemetry, savedDevices, attachedDeviceId, selectedDeviceId, setErrorBanner } =
    useAirLink();

  const [range, setRange] = useState<'today' | '24h' | '7d'>('today');
  const [includeSystem, setIncludeSystem] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [snapshot, setSnapshot] = useState<UsageStatsSnapshot | null>(null);

  const isAttached = connState === 'paired';
  const activeSaved = savedDevices.find((d) => d.deviceId === (attachedDeviceId || selectedDeviceId)) ?? null;
  const effectiveTelemetry = telemetry ?? activeSaved?.lastTelemetry ?? null;
  const usagePermGranted = effectiveTelemetry?.permissions?.usageStats;

  const loadUsageStats = useCallback(
    async (targetRange = range, sys = includeSystem, silent = false) => {
      if (!client || client.getState() !== 'paired') return;
      if (!silent) setBusy(true);
      try {
        const res = await client.call<UsageStatsSnapshot>('usage.stats', {
          range: targetRange,
          includeSystem: sys,
        });
        setSnapshot(res);
      } catch (err) {
        if (!silent) {
          setErrorBanner(err instanceof Error ? err.message : 'Failed to load Digital Wellbeing stats');
        }
      } finally {
        if (!silent) setBusy(false);
      }
    },
    [client, includeSystem, range, setErrorBanner]
  );

  useEffect(() => {
    if (!isAttached) return;
    void loadUsageStats(range, includeSystem, false);
  }, [isAttached, range, includeSystem, loadUsageStats]);

  useEffect(() => {
    if (!isAttached || !autoRefresh) return;
    const id = window.setInterval(() => {
      void loadUsageStats(range, includeSystem, true);
    }, 5000);
    return () => window.clearInterval(id);
  }, [autoRefresh, includeSystem, isAttached, loadUsageStats, range]);

  const currentApp = snapshot?.currentApp ?? effectiveTelemetry?.currentApp ?? null;

  const filteredApps = useMemo(() => {
    const list = snapshot?.apps ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (a) => a.appName.toLowerCase().includes(q) || a.packageName.toLowerCase().includes(q)
    );
  }, [search, snapshot?.apps]);

  const handleLaunchApp = async (packageName: string, label: string) => {
    if (!client || !isAttached) return;
    try {
      await client.call('apps.launch', { packageName });
      window.setTimeout(() => void loadUsageStats(range, includeSystem, true), 900);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : `Failed to launch ${label}`);
    }
  };

  return (
    <div className="space-y-4">
      {usagePermGranted === false && (
        <div className="rounded-[4px] border border-[#F5C451]/45 bg-[#F5C451]/10 px-4 py-3 flex items-start gap-2.5 text-xs font-mono text-[#F5C451]">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            Enable <strong>Digital Wellbeing (Usage Access)</strong> in the{' '}
            <strong>Find My Device</strong> companion app on your phone to see live foreground apps and screen-time statistics.
          </div>
        </div>
      )}

      {/* Live Currently Open App Card */}
      <div className="rounded-[4px] border border-[#222B38] bg-[#11151C] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Smartphone className="w-4 h-4 text-[#34D399]" />
            <span className="text-xs font-mono uppercase tracking-wider text-[#E8EDF4]">
              Currently Open App (Live)
            </span>
            {currentApp && (
              <span
                className={`px-1.5 py-0.5 text-[9px] font-mono rounded-[2px] border ${
                  currentApp.isInteractive
                    ? 'border-[#4ADE80]/50 bg-[#4ADE80]/15 text-[#4ADE80]'
                    : 'border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF]'
                }`}
              >
                {currentApp.isInteractive ? 'OPEN NOW' : 'SCREEN OFF · LAST ACTIVE'}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
            <label className="inline-flex items-center gap-1.5 text-[#8C96A6] cursor-pointer">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(e) => setAutoRefresh(e.target.checked)}
                className="accent-[#34D399]"
              />
              <span>Live 5s</span>
            </label>
            <button
              type="button"
              disabled={!isAttached || busy}
              onClick={() => void loadUsageStats(range, includeSystem, false)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[#E8EDF4] hover:border-[#34D399]/50 disabled:opacity-40 cursor-pointer"
            >
              {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {currentApp ? (
          <div className="p-3 rounded-[3px] border border-[#222B38] bg-[#0D1015] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2">
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    currentApp.isInteractive ? 'bg-[#4ADE80] animate-pulse' : 'bg-[#8C96A6]'
                  }`}
                />
                <span className="text-base font-semibold text-[#E8EDF4] truncate">
                  {currentApp.appName}
                </span>
              </div>
              <div className="text-[11px] font-mono text-[#8C96A6] truncate">
                {currentApp.packageName}
                {currentApp.activityClass ? ` · ${currentApp.activityClass.split('.').pop()}` : ''}
              </div>
            </div>
            <div className="text-left sm:text-right font-mono shrink-0 space-y-0.5">
              <div className="text-sm font-semibold text-[#34D399]">
                {formatScreenTime(currentApp.durationMs)}
              </div>
              <div className="text-[10px] text-[#8C96A6]">
                Opened {formatLastSeen(currentApp.sinceTs)} ({formatTime(currentApp.sinceTs)})
              </div>
            </div>
          </div>
        ) : (
          <div className="p-4 rounded-[3px] border border-[#222B38] bg-[#0D1015] text-xs font-mono text-[#8C96A6]">
            {isAttached
              ? 'Waiting for active foreground app event...'
              : 'Attach an online device to monitor the currently open app.'}
          </div>
        )}
      </div>

      {/* Digital Wellbeing KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-[4px] border border-[#222B38] bg-[#11151C] p-3.5 space-y-1">
          <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-[#8C96A6]">
            <span>Screen Time</span>
            <Clock className="w-3.5 h-3.5 text-[#34D399]" />
          </div>
          <div className="text-lg font-semibold font-mono text-[#34D399]">
            {snapshot ? formatScreenTime(snapshot.totalScreenTimeMs) : '—'}
          </div>
        </div>

        <div className="rounded-[4px] border border-[#222B38] bg-[#11151C] p-3.5 space-y-1">
          <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-[#8C96A6]">
            <span>App Opens</span>
            <Activity className="w-3.5 h-3.5 text-[#45D6FF]" />
          </div>
          <div className="text-lg font-semibold font-mono text-[#E8EDF4]">
            {snapshot ? snapshot.totalLaunches : '—'}
          </div>
        </div>

        <div className="rounded-[4px] border border-[#222B38] bg-[#11151C] p-3.5 space-y-1">
          <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-[#8C96A6]">
            <span>Unlocks</span>
            <LockOpen className="w-3.5 h-3.5 text-[#F5C451]" />
          </div>
          <div className="text-lg font-semibold font-mono text-[#E8EDF4]">
            {snapshot ? snapshot.unlockCount : '—'}
          </div>
        </div>

        <div className="rounded-[4px] border border-[#222B38] bg-[#11151C] p-3.5 space-y-1">
          <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-[#8C96A6]">
            <span>Apps Used</span>
            <AppWindow className="w-3.5 h-3.5 text-[#45D6FF]" />
          </div>
          <div className="text-lg font-semibold font-mono text-[#E8EDF4]">
            {snapshot ? snapshot.apps.length : '—'}
          </div>
        </div>
      </div>

      {/* App Usage Breakdown + Recent Timeline */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-8 rounded-[4px] border border-[#222B38] bg-[#11151C] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-mono uppercase tracking-wider text-[#E8EDF4]">
              App Usage Breakdown ({filteredApps.length})
            </span>
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
              {(['today', '24h', '7d'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRange(r)}
                  className={`px-2 py-1 rounded-[3px] border cursor-pointer ${
                    range === r
                      ? 'border-[#34D399]/55 bg-[#34D399]/15 text-[#34D399]'
                      : 'border-[#222B38] bg-[#0D1015] text-[#8C96A6] hover:text-[#E8EDF4]'
                  }`}
                >
                  {r === 'today' ? 'Today' : r === '24h' ? '24 Hours' : '7 Days'}
                </button>
              ))}
              <label className="inline-flex items-center gap-1.5 text-[#8C96A6] ml-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeSystem}
                  onChange={(e) => setIncludeSystem(e.target.checked)}
                />
                <span>System</span>
              </label>
            </div>
          </div>

          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter app name or package..."
            className="w-full bg-[#07080B] border border-[#222B38] rounded-[3px] px-2.5 py-1.5 text-xs font-mono text-[#E8EDF4]"
          />

          {filteredApps.length === 0 ? (
            <div className="py-8 text-center text-xs font-mono text-[#8C96A6] border border-[#222B38] rounded-[3px] bg-[#0D1015]">
              {busy ? 'Loading Digital Wellbeing usage stats...' : 'No usage stats recorded for this range.'}
            </div>
          ) : (
            <div className="space-y-2 max-h-[520px] overflow-y-auto pr-1">
              {filteredApps.map((app) => (
                <div
                  key={app.packageName}
                  className="p-2.5 rounded-[3px] border border-[#222B38] bg-[#0D1015] space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex items-center gap-2">
                      <span className="text-xs font-medium text-[#E8EDF4] truncate">
                        {app.appName}
                      </span>
                      {app.isCurrent && (
                        <span className="px-1.5 py-0.5 text-[9px] font-mono rounded-[2px] border border-[#4ADE80]/50 bg-[#4ADE80]/15 text-[#4ADE80] shrink-0">
                          OPEN NOW
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-xs font-mono font-semibold text-[#34D399]">
                        {formatScreenTime(app.totalTimeMs)}
                      </span>
                      <button
                        type="button"
                        disabled={!isAttached}
                        onClick={() => void handleLaunchApp(app.packageName, app.appName)}
                        title="Launch app on phone"
                        className="p-1 rounded-[2px] border border-[#222B38] bg-[#11151C] text-[#45D6FF] hover:border-[#45D6FF]/50 disabled:opacity-40 cursor-pointer"
                      >
                        <Play className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-[#07080B] border border-[#222B38] overflow-hidden">
                    <div
                      className={`h-full ${app.isCurrent ? 'bg-[#4ADE80]' : 'bg-[#45D6FF]'}`}
                      style={{ width: `${Math.min(100, Math.max(2, app.pct))}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-[#8C96A6]">
                    <span className="truncate">{app.packageName}</span>
                    <span className="shrink-0">
                      {app.pct}% · {app.launchCount} open{app.launchCount === 1 ? '' : 's'} ·{' '}
                      {app.lastTimeUsed ? formatLastSeen(app.lastTimeUsed) : '—'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Recent App Switch Timeline */}
        <div className="lg:col-span-4 rounded-[4px] border border-[#222B38] bg-[#11151C] p-4 space-y-3">
          <div className="text-xs font-mono uppercase tracking-wider text-[#E8EDF4]">
            Recent App Activity ({snapshot?.recentEvents?.length ?? 0})
          </div>
          {!snapshot || snapshot.recentEvents.length === 0 ? (
            <div className="py-8 text-center text-xs font-mono text-[#8C96A6] border border-[#222B38] rounded-[3px] bg-[#0D1015]">
              No recent app switches recorded.
            </div>
          ) : (
            <div className="space-y-1.5 max-h-[560px] overflow-y-auto pr-1">
              {snapshot.recentEvents.map((ev, idx) => (
                <div
                  key={`${ev.packageName}-${ev.ts}-${idx}`}
                  className="px-2.5 py-2 rounded-[3px] border border-[#222B38] bg-[#0D1015] flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs text-[#E8EDF4] truncate">{ev.appName}</div>
                    <div className="text-[10px] font-mono text-[#8C96A6] truncate">{ev.packageName}</div>
                  </div>
                  <span className="text-[10px] font-mono text-[#45D6FF] shrink-0">
                    {formatTime(ev.ts)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
