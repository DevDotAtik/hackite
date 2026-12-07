'use client';

import React, { useEffect, useState } from 'react';
import { Play } from 'lucide-react';
import { useWorkbench } from '@/context/WorkbenchContext';
import { ToolShell } from '@/components/tool/ToolShell';
import { CopyButton } from '@/components/ui/CopyButton';
import { ScanProgress } from '@/components/ui/ScanProgress';
import { EmptyState } from '@/components/ui/EmptyState';
import { ApiErrorBanner } from '@/components/ui/ApiErrorBanner';
import {
  DOH_PROVIDERS,
  DohProviderId,
  LiveDnsRecord,
  isIpv4,
  normalizeDomain,
  queryAllDnsRecords,
  queryDoH,
  toArpaName,
} from '@/lib/api/publicSources';

const RECORD_TYPES = ['ALL', 'A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'SOA', 'CAA', 'SRV', 'PTR', 'DNSKEY', 'DS'];

export const DnsLookupPage: React.FC = () => {
  const { consumePivot, logActivity, saveInvestigation, pushToast } = useWorkbench();
  const [domain, setDomain] = useState('');
  const [recordType, setRecordType] = useState('ALL');
  const [resolver, setResolver] = useState<DohProviderId>('cloudflare');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{
    query: string;
    provider: string;
    statusName: string;
    ad: boolean;
    rttMs: number;
    records: LiveDnsRecord[];
  } | null>(null);

  const run = async (val?: string, rtype?: string) => {
    const raw = (val ?? domain).trim();
    const rt = rtype ?? recordType;
    if (!raw) {
      pushToast('Enter a domain or IP (for PTR)', 'warn');
      return;
    }
    setDomain(raw);
    setRecordType(rt);
    setError('');
    setLoading(true);
    const t0 = performance.now();
    try {
      if (rt === 'PTR' && isIpv4(raw)) {
        const res = await queryDoH(toArpaName(raw), 'PTR', resolver, { skipCache: true });
        setResult({
          query: toArpaName(raw),
          provider: res.provider,
          statusName: res.statusName,
          ad: res.ad,
          rttMs: res.rttMs,
          records: res.records,
        });
        logActivity({ toolId: 'dns-lookup', target: `PTR ${raw}`, result: `${res.records.length} record(s) · ${res.rttMs}ms`, status: 'ok', durationMs: res.rttMs });
      } else if (rt === 'ALL') {
        const dom = normalizeDomain(raw);
        const all = await queryAllDnsRecords(dom, resolver);
        const ms = Math.round(performance.now() - t0);
        setResult({
          query: dom,
          provider: all.provider,
          statusName: all.statusName,
          ad: all.dnssec,
          rttMs: ms,
          records: all.records,
        });
        logActivity({ toolId: 'dns-lookup', target: `${dom} (ALL)`, result: `${all.records.length} records · ${all.statusName}`, status: all.statusName === 'NXDOMAIN' ? 'warn' : 'ok', durationMs: ms });
      } else {
        const dom = normalizeDomain(raw);
        const res = await queryDoH(dom, rt, resolver, { skipCache: true });
        setResult({
          query: dom,
          provider: res.provider,
          statusName: res.statusName,
          ad: res.ad,
          rttMs: res.rttMs,
          records: res.records,
        });
        logActivity({ toolId: 'dns-lookup', target: `${dom} (${rt})`, result: `${res.records.length} record(s) · ${res.statusName}`, status: res.statusName === 'NXDOMAIN' ? 'warn' : 'ok', durationMs: res.rttMs });
      }
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : 'DNS-over-HTTPS query failed.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const pv = consumePivot('dns-lookup');
    if (pv) void run(pv.replace(/\s*\([^)]*\)$/, ''));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <ToolShell
      toolId="dns-lookup"
      onReset={() => {
        setDomain('');
        setResult(null);
        setError('');
      }}
      canSave={Boolean(result)}
      onSave={() =>
        result &&
        saveInvestigation({
          toolId: 'dns-lookup',
          target: result.query,
          summary: `${result.records.length} ${recordType} records via ${result.provider} (${result.statusName}, DNSSEC ${result.ad ? 'AD' : 'unsigned'})`,
          severity: 'ok',
        })
      }
    >
      <div className="space-y-5">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run();
          }}
          className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 space-y-3"
        >
          <div className="flex flex-col sm:flex-row gap-2.5">
            <select
              value={recordType}
              onChange={(e) => setRecordType(e.target.value)}
              aria-label="DNS record type"
              className="bg-[#030404] border border-[#1F2A23] rounded-[3px] px-3 py-2.5 text-xs font-mono text-[#A3FF6F] sm:w-28 cursor-pointer"
            >
              {RECORD_TYPES.map((rt) => (
                <option key={rt} value={rt} className="bg-[#080A09] text-[#E6F0E8]">
                  {rt}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              placeholder="Domain name (or IPv4 with PTR selected)"
              className="flex-1 bg-[#030404] border border-[#1F2A23] focus:border-[#A3FF6F]/60 rounded-[3px] px-3.5 py-2.5 text-sm font-mono text-[#E6F0E8]"
            />
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#A3FF6F] hover:bg-[#b8ff8f] disabled:opacity-50 text-[#030404] font-mono text-xs font-semibold rounded-[3px] cursor-pointer shrink-0"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>{loading ? 'Querying...' : 'Query Live'}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
            <span className="text-[#84958B] uppercase tracking-wider mr-1">Resolver:</span>
            {DOH_PROVIDERS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setResolver(p.id)}
                className={`px-2 py-1 rounded-[2px] border cursor-pointer ${
                  resolver === p.id
                    ? 'bg-[#121815] border-[#45D6FF]/55 text-[#45D6FF]'
                    : 'bg-[#030404] border-[#1F2A23] text-[#84958B] hover:text-[#E6F0E8]'
                }`}
              >
                {p.name} ({p.ip})
              </button>
            ))}
          </div>
        </form>

        {loading && <ScanProgress label={`Querying live ${recordType} records for ${domain}...`} />}
        {!loading && error && <ApiErrorBanner message={error} onRetry={() => void run()} />}

        {!loading && !error && !result && (
          <EmptyState
            icon="Server"
            title="Live DNS-over-HTTPS (DoH) Resolver"
            description="Queries real DNS records across 5 CORS-open public DoH resolvers with DNSSEC AD flag verification and automatic _dmarc lookup."
            samples={[
              { label: 'cloudflare.com', value: 'cloudflare.com' },
              { label: 'github.com', value: 'github.com' },
              { label: 'proton.me', value: 'proton.me' },
              { label: '1.1.1.1 (PTR)', value: 'PTR|1.1.1.1' },
            ]}
            onSelectSample={(v) => {
              if (v.startsWith('PTR|')) void run(v.slice(4), 'PTR');
              else void run(v);
            }}
          />
        )}

        {!loading && result && (
          <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#1F2A23] bg-[#080A09] flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[#E6F0E8]">
                  ;; {result.statusName} · {result.records.length} answer(s) for {result.query}
                </span>
                <span className="text-[#84958B]">· {result.provider} · {result.rttMs}ms</span>
                {result.ad && (
                  <span className="px-1.5 py-0.5 text-[9px] rounded-[2px] border border-[#A3FF6F]/40 bg-[#A3FF6F]/10 text-[#A3FF6F]">
                    DNSSEC AD
                  </span>
                )}
              </div>
              <CopyButton
                value={result.records.map((r) => `${r.host}\t${r.ttl}\tIN\t${r.type}\t${r.value}`).join('\n')}
                label="Copy Zone"
              />
            </div>
            {result.records.length === 0 ? (
              <div className="p-8 text-center font-mono text-xs text-[#84958B]">
                No {recordType} records returned ({result.statusName}).
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse font-mono text-[11px] min-w-[580px]">
                  <thead>
                    <tr className="border-b border-[#1F2A23] text-[10px] text-[#84958B]">
                      <th className="py-2 px-4 font-normal w-20">TYPE</th>
                      <th className="py-2 px-3 font-normal">NAME</th>
                      <th className="py-2 px-3 font-normal">DATA</th>
                      <th className="py-2 px-3 font-normal text-right w-20">TTL</th>
                      <th className="py-2 px-4 font-normal text-right w-14">COPY</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1F2A23]/60">
                    {result.records.map((r, i) => (
                      <tr key={`${r.type}-${i}`} className="hover:bg-[#121815]">
                        <td className="py-2.5 px-4 text-[#A3FF6F]">{r.type}</td>
                        <td className="py-2.5 px-3 text-[#E6F0E8]">{r.host}</td>
                        <td className="py-2.5 px-3 text-[#45D6FF] break-all">
                          {r.priority !== undefined && <span className="text-[#84958B] mr-1.5">{r.priority}</span>}
                          {r.value}
                        </td>
                        <td className="py-2.5 px-3 text-right text-[#84958B] tabular-nums">{r.ttl}s</td>
                        <td className="py-2.5 px-4 text-right"><CopyButton value={r.value} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </ToolShell>
  );
};
