'use client';

import React, { useEffect, useState } from 'react';
import { Play } from 'lucide-react';
import { useWorkbench } from '@/context/WorkbenchContext';
import { ToolShell } from '@/components/tool/ToolShell';
import { CopyButton } from '@/components/ui/CopyButton';
import { ScanProgress } from '@/components/ui/ScanProgress';
import { EmptyState } from '@/components/ui/EmptyState';
import { ApiErrorBanner } from '@/components/ui/ApiErrorBanner';
import { GLOBALPING_REGIONS, GlobalpingDiagResult, globalpingDiag } from '@/lib/api/publicSources';

export const NetworkDiagnosticsPage: React.FC = () => {
  const { consumePivot, logActivity, pushToast } = useWorkbench();
  const [host, setHost] = useState('1.1.1.1');
  const [mode, setMode] = useState<'ping' | 'traceroute' | 'mtr'>('ping');
  const [region, setRegion] = useState<string>('world');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<GlobalpingDiagResult | null>(null);

  const run = async (overrideHost?: string, overrideMode?: 'ping' | 'traceroute' | 'mtr') => {
    const t = (overrideHost ?? host).trim();
    const m = overrideMode ?? mode;
    if (!t) {
      pushToast('Enter a public IP or hostname', 'warn');
      return;
    }
    setHost(t);
    setMode(m);
    setError('');
    setLoading(true);
    const t0 = performance.now();
    try {
      const res = await globalpingDiag({ target: t, type: m, region });
      setResult(res);
      logActivity({
        toolId: 'network-diagnostics',
        target: `${m} ${t}`,
        result: `${res.probe.city}, ${res.probe.country}${res.stats?.avg !== undefined ? ` · avg ${res.stats.avg.toFixed(1)}ms` : ''}`,
        status: res.stats?.loss && res.stats.loss > 0 ? 'warn' : 'ok',
        durationMs: Math.round(performance.now() - t0),
      });
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : 'Globalping measurement failed.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const pv = consumePivot('network-diagnostics');
    if (pv) void run(pv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <ToolShell toolId="network-diagnostics" onReset={() => { setResult(null); setError(''); }}>
      <div className="space-y-5">
        <form
          onSubmit={(e) => { e.preventDefault(); void run(); }}
          className="bg-[#11151C] border border-[#222B38] rounded-[4px] p-4 space-y-3"
        >
          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="inline-flex bg-[#07080B] border border-[#222B38] rounded-[3px] p-0.5 font-mono text-xs shrink-0 self-start sm:self-auto">
              {(['ping', 'traceroute', 'mtr'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  className={`px-2.5 py-2 rounded-[2px] uppercase cursor-pointer ${
                    mode === m ? 'bg-[#171D26] text-[#34D399] border border-[#222B38]' : 'text-[#8C96A6] border border-transparent'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={host}
              onChange={(e) => setHost(e.target.value)}
              placeholder="Public host or IP (e.g. 1.1.1.1, cloudflare.com, 8.8.8.8)"
              className="flex-1 bg-[#07080B] border border-[#222B38] rounded-[3px] px-3.5 py-2.5 text-sm font-mono text-[#E8EDF4]"
            />
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#34D399] hover:bg-[#6EE7B7] disabled:opacity-50 text-[#07080B] font-mono text-xs font-semibold rounded-[3px] cursor-pointer shrink-0"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>{loading ? 'Probing...' : 'Run Live'}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-[#8C96A6]">
            <div className="flex items-center gap-2">
              <span className="uppercase tracking-wider">Probe Region:</span>
              <select
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                aria-label="Probe location"
                className="bg-[#07080B] border border-[#222B38] rounded-[2px] px-2 py-1 text-[11px] text-[#E8EDF4] cursor-pointer"
              >
                {GLOBALPING_REGIONS.map((r) => (
                  <option key={r.id} value={r.id} className="bg-[#0D1015]">{r.label}</option>
                ))}
              </select>
            </div>
            <span>Powered by open-source Globalping network (250 free tests/hr per IP · no login)</span>
          </div>
        </form>

        {loading && (
          <ScanProgress
            label={`Running real ${mode} → ${host} on Globalping remote probe...`}
            sublabel={mode === 'mtr' || mode === 'traceroute' ? 'Hop-by-hop probes typically take 4–10 seconds' : 'Waiting for probe telemetry...'}
          />
        )}

        {!loading && error && <ApiErrorBanner message={error} onRetry={() => void run()} />}

        {!loading && !error && !result && (
          <EmptyState
            icon="Activity"
            title="Live Global Ping, Traceroute & MTR (Globalping)"
            description="Runs genuine ICMP and route probes from community servers around the world."
            samples={[
              { label: 'ping 1.1.1.1', value: 'ping|1.1.1.1' },
              { label: 'traceroute cloudflare.com', value: 'traceroute|cloudflare.com' },
              { label: 'mtr 8.8.8.8', value: 'mtr|8.8.8.8' },
            ]}
            onSelectSample={(v) => {
              const [m, h] = v.split('|');
              void run(h, m as 'ping' | 'traceroute' | 'mtr');
            }}
          />
        )}

        {!loading && result && (
          <div className="space-y-3">
            {result.stats && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono">
                {[
                  ['Min RTT', result.stats.min !== undefined ? `${result.stats.min.toFixed(2)} ms` : '—', 'text-[#4ADE80]'],
                  ['Avg RTT', result.stats.avg !== undefined ? `${result.stats.avg.toFixed(2)} ms` : '—', 'text-[#34D399]'],
                  ['Max RTT', result.stats.max !== undefined ? `${result.stats.max.toFixed(2)} ms` : '—', 'text-[#45D6FF]'],
                  ['Packet Loss', result.stats.loss !== undefined ? `${result.stats.loss}%` : '0%', result.stats.loss ? 'text-[#FF5555]' : 'text-[#34D399]'],
                ].map(([k, v, tone]) => (
                  <div key={k} className="bg-[#11151C] border border-[#222B38] rounded-[4px] p-3">
                    <div className="text-[10px] text-[#8C96A6] uppercase">{k}</div>
                    <div className={`text-lg font-bold tabular-nums mt-0.5 ${tone}`}>{v}</div>
                  </div>
                ))}
              </div>
            )}

            <div className="bg-[#07080B] border border-[#222B38] rounded-[4px] overflow-hidden">
              <div className="px-4 py-2 border-b border-[#222B38] bg-[#11151C] flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-[#8C96A6]">
                <span>
                  probe: <strong className="text-[#45D6FF]">{result.probe.city}, {result.probe.country}</strong> (AS{result.probe.asn} · {result.probe.network})
                  {result.rateLimitRemaining && <span className="ml-2">· quota left: {result.rateLimitRemaining}</span>}
                </span>
                <CopyButton value={result.rawOutput} label="Copy Output" />
              </div>
              <pre className="p-4 font-mono text-xs text-[#4ADE80] overflow-x-auto leading-relaxed terminal-scanlines">
                {result.rawOutput}
              </pre>
            </div>
          </div>
        )}
      </div>
    </ToolShell>
  );
};
