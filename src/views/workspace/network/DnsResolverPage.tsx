'use client';

import React, { useState } from 'react';
import { Globe, Play } from 'lucide-react';
import { useWorkbench } from '@/context/WorkbenchContext';
import { ToolShell } from '@/components/tool/ToolShell';
import { ScanProgress } from '@/components/ui/ScanProgress';
import { EmptyState } from '@/components/ui/EmptyState';
import { ApiErrorBanner } from '@/components/ui/ApiErrorBanner';
import {
  DOH_PROVIDERS,
  GlobalpingDnsProbeResult,
  globalpingDns,
  normalizeDomain,
  queryDoH,
} from '@/lib/api/publicSources';

export const DnsResolverPage: React.FC = () => {
  const { logActivity, pushToast } = useWorkbench();
  const [domain, setDomain] = useState('');
  const [qtype, setQtype] = useState('A');
  const [loading, setLoading] = useState(false);
  const [gpLoading, setGpLoading] = useState(false);
  const [gpError, setGpError] = useState('');
  const [rows, setRows] = useState<
    { name: string; ip: string; note: string; answers: string[]; rtt: number; ok: boolean; blocked: boolean; err?: string }[] | null
  >(null);
  const [gpRows, setGpRows] = useState<GlobalpingDnsProbeResult[] | null>(null);

  const run = async (val?: string) => {
    const dom = normalizeDomain(val ?? domain);
    if (!dom || !dom.includes('.')) {
      pushToast('Enter a valid domain', 'warn');
      return;
    }
    setDomain(dom);
    setGpRows(null);
    setGpError('');
    setLoading(true);
    const t0 = performance.now();
    try {
      const settled = await Promise.allSettled(
        DOH_PROVIDERS.map((p) => queryDoH(dom, qtype, p.id, { skipCache: true }))
      );
      const out = DOH_PROVIDERS.map((p, i) => {
        const s = settled[i];
        if (s.status === 'fulfilled') {
          const answers = s.value.records.map((r) => r.value);
          const blocked = p.id === 'cloudflare-sec' && (answers.includes('0.0.0.0') || answers.includes('::'));
          return {
            name: p.name,
            ip: p.ip,
            note: p.note,
            answers: answers.length ? answers : [s.value.statusName],
            rtt: s.value.rttMs,
            ok: true,
            blocked,
          };
        }
        return {
          name: p.name,
          ip: p.ip,
          note: p.note,
          answers: [],
          rtt: 0,
          ok: false,
          blocked: false,
          err: s.reason instanceof Error ? s.reason.message : 'Failed',
        };
      });
      setRows(out);
      const okCount = out.filter((r) => r.ok).length;
      logActivity({
        toolId: 'dns-resolver',
        target: `${dom} (${qtype})`,
        result: `${okCount}/${out.length} DoH resolvers answered`,
        status: out.some((r) => r.blocked) ? 'alert' : okCount > 0 ? 'ok' : 'warn',
        durationMs: Math.round(performance.now() - t0),
      });
    } finally {
      setLoading(false);
    }
  };

  const runGlobalping = async () => {
    const dom = normalizeDomain(domain);
    if (!dom) return;
    setGpLoading(true);
    setGpError('');
    try {
      const res = await globalpingDns(dom, qtype);
      setGpRows(res.results);
    } catch (e) {
      setGpError(e instanceof Error ? e.message : 'Globalping DNS propagation failed.');
    } finally {
      setGpLoading(false);
    }
  };

  return (
    <ToolShell toolId="dns-resolver" onReset={() => { setDomain(''); setRows(null); setGpRows(null); setGpError(''); }}>
      <div className="space-y-5">
        <form
          onSubmit={(e) => { e.preventDefault(); void run(); }}
          className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 flex flex-col sm:flex-row gap-2.5"
        >
          <select
            value={qtype}
            onChange={(e) => setQtype(e.target.value)}
            aria-label="Query record type"
            className="bg-[#030404] border border-[#1F2A23] rounded-[3px] px-3 py-2.5 text-xs font-mono text-[#A3FF6F] sm:w-24 cursor-pointer"
          >
            {['A', 'AAAA', 'MX', 'TXT', 'NS', 'CNAME', 'CAA'].map((t) => (
              <option key={t} value={t} className="bg-[#080A09] text-[#E6F0E8]">{t}</option>
            ))}
          </select>
          <input
            type="text"
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            placeholder="Domain to compare across 5 DoH resolvers (e.g. cloudflare.com)"
            className="flex-1 bg-[#030404] border border-[#1F2A23] rounded-[3px] px-3.5 py-2.5 text-sm font-mono text-[#E6F0E8]"
          />
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#A3FF6F] hover:bg-[#b8ff8f] disabled:opacity-50 text-[#030404] font-mono text-xs font-semibold rounded-[3px] cursor-pointer shrink-0"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>Compare Live</span>
          </button>
        </form>

        {loading && <ScanProgress label={`Timing 5 public DoH resolvers for ${domain} (${qtype})...`} />}

        {!loading && !rows && (
          <EmptyState
            icon="Waypoints"
            title="Live Multi-Resolver DNS Propagation & Malware Filter Check"
            description="Queries Cloudflare (1.1.1.1), Google (8.8.8.8), Cloudflare Security (1.1.1.2 malware filter), DNS.SB, and AliDNS in parallel — plus optional 5-country Globalping dig."
            samples={[
              { label: 'cloudflare.com', value: 'cloudflare.com' },
              { label: 'github.com', value: 'github.com' },
              { label: 'mozilla.org', value: 'mozilla.org' },
            ]}
            onSelectSample={(v) => void run(v)}
          />
        )}

        {!loading && rows && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {rows.map((r) => (
                <div
                  key={r.ip}
                  className={`border rounded-[4px] p-4 font-mono text-xs space-y-2 ${
                    r.blocked
                      ? 'bg-[#FF5555]/10 border-[#FF5555]/50'
                      : r.ok
                      ? 'bg-[#0C100E] border-[#1F2A23]'
                      : 'bg-[#080A09] border-[#1F2A23] opacity-60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-sans font-semibold text-[#E6F0E8] truncate">{r.name}</span>
                    <span
                      className={`text-[9px] px-1.5 py-0.5 rounded-[2px] border shrink-0 ${
                        r.blocked
                          ? 'text-[#FF5555] border-[#FF5555]/45 bg-[#FF5555]/15'
                          : r.ok
                          ? 'text-[#A3FF6F] border-[#A3FF6F]/35 bg-[#A3FF6F]/10'
                          : 'text-[#84958B] border-[#1F2A23]'
                      }`}
                    >
                      {r.blocked ? 'BLOCKED' : r.ok ? `${r.rtt} ms` : 'ERROR'}
                    </span>
                  </div>
                  <div className="text-[10px] text-[#84958B]">{r.ip} · {r.note}</div>
                  <div className="pt-1.5 border-t border-[#1F2A23]/60 text-[11px] text-[#45D6FF] space-y-0.5 break-all">
                    {r.ok ? (
                      r.answers.slice(0, 4).map((a, idx) => <div key={idx}>{a}</div>)
                    ) : (
                      <div className="text-[#84958B]">{r.err}</div>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-[#1F2A23]">
              <span className="text-xs font-mono text-[#84958B]">
                Want true geo-distributed propagation? Run real <code className="text-[#E6F0E8]">dig</code> on 5 remote probes (US, DE, GB, JP, AU):
              </span>
              <button
                type="button"
                onClick={() => void runGlobalping()}
                disabled={gpLoading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-mono bg-[#0C100E] border border-[#45D6FF]/45 text-[#45D6FF] hover:bg-[#45D6FF]/10 rounded-[3px] cursor-pointer disabled:opacity-50 shrink-0"
              >
                <Globe className="w-3.5 h-3.5" />
                <span>{gpLoading ? 'Running 5 probes...' : 'Run 5-Country Probe'}</span>
              </button>
            </div>

            {gpError && <ApiErrorBanner message={gpError} onRetry={() => void runGlobalping()} />}

            {gpRows && (
              <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] overflow-hidden">
                <div className="px-4 py-2 border-b border-[#1F2A23] bg-[#080A09] text-[10px] font-mono text-[#45D6FF] uppercase">
                  Globalping Multi-Continent DNS Propagation ({gpRows.length} probes)
                </div>
                <div className="divide-y divide-[#1F2A23]/60 font-mono text-[11px]">
                  {gpRows.map((g, i) => (
                    <div key={i} className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <span className="text-[#E6F0E8] font-semibold">{g.probe.city}, {g.probe.country}</span>
                        <span className="text-[#84958B] ml-2">({g.probe.network} · resolver {g.resolver})</span>
                      </div>
                      <div className="text-[#A3FF6F] break-all">
                        {g.answers.map((a) => a.value).slice(0, 3).join(', ') || g.statusCodeName}
                        <span className="text-[#84958B] ml-2 tabular-nums">{g.totalMs}ms</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </ToolShell>
  );
};
