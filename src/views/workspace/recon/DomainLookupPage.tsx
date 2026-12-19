'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, ExternalLink, Play } from 'lucide-react';
import { useWorkbench } from '@/context/WorkbenchContext';
import { ToolShell } from '@/components/tool/ToolShell';
import { CopyButton } from '@/components/ui/CopyButton';
import { ScanProgress } from '@/components/ui/ScanProgress';
import { EmptyState } from '@/components/ui/EmptyState';
import { ApiErrorBanner } from '@/components/ui/ApiErrorBanner';
import {
  LiveDnsRecord,
  LiveRdapResult,
  MdnObservatoryResult,
  SpfAnalysis,
  fetchMdnObservatory,
  fetchRdap,
  normalizeDomain,
  queryAllDnsRecords,
} from '@/lib/api/publicSources';

export const DomainLookupPage: React.FC = () => {
  const { consumePivot, logActivity, saveInvestigation, openTool, pushToast } = useWorkbench();
  const [domainInput, setDomainInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'dns' | 'whois' | 'raw'>('dns');
  const [recordFilter, setRecordFilter] = useState<string>('ALL');

  const [data, setData] = useState<{
    domain: string;
    provider: string;
    dnssec: boolean;
    statusName: string;
    records: LiveDnsRecord[];
    spfAnalysis: SpfAnalysis | null;
    dmarcRecord: string | null;
    techStack: string[];
    rdap: LiveRdapResult | null;
    rdapError: string;
    observatory: MdnObservatoryResult | null;
  } | null>(null);

  const runLookup = async (val?: string) => {
    const dom = normalizeDomain(val ?? domainInput);
    if (!dom || !dom.includes('.')) {
      pushToast('Enter a valid domain name (e.g. cloudflare.com)', 'warn');
      return;
    }
    setDomainInput(dom);
    setError('');
    setLoading(true);
    const t0 = performance.now();
    try {
      const [dnsRes, rdapRes, obsRes] = await Promise.allSettled([
        queryAllDnsRecords(dom),
        fetchRdap(dom),
        fetchMdnObservatory(dom),
      ]);

      if (dnsRes.status === 'rejected') throw dnsRes.reason;
      const dns = dnsRes.value;
      const rdap = rdapRes.status === 'fulfilled' ? rdapRes.value : null;
      const rdapError =
        rdapRes.status === 'rejected'
          ? rdapRes.reason instanceof Error
            ? rdapRes.reason.message
            : 'RDAP unavailable'
          : '';
      const observatory = obsRes.status === 'fulfilled' ? obsRes.value : null;

      setData({
        ...dns,
        rdap,
        rdapError,
        observatory,
      });

      const ms = Math.round(performance.now() - t0);
      logActivity({
        toolId: 'domain-lookup',
        target: dom,
        result: `${dns.records.length} DNS · ${dns.dnssec ? 'DNSSEC' : 'unsigned'}${
          observatory ? ` · MDN ${observatory.grade}` : ''
        }`,
        status: dns.statusName === 'NXDOMAIN' ? 'warn' : 'ok',
        durationMs: ms,
      });
    } catch (err) {
      setData(null);
      setError(err instanceof Error ? err.message : 'Domain lookup failed.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const pv = consumePivot('domain-lookup');
    if (pv) void runLookup(pv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const primaryIp = data?.records.find((r) => r.type === 'A')?.value ?? '—';
  const filteredRecords = useMemo(() => {
    if (!data) return [];
    if (recordFilter === 'ALL') return data.records;
    return data.records.filter((r) => r.type === recordFilter);
  }, [data, recordFilter]);

  return (
    <ToolShell
      toolId="domain-lookup"
      onReset={() => {
        setDomainInput('');
        setData(null);
        setError('');
      }}
      canSave={Boolean(data)}
      onSave={() => {
        if (!data) return;
        saveInvestigation({
          toolId: 'domain-lookup',
          target: data.domain,
          summary: `A: ${primaryIp} · ${data.records.length} DNS records · Registrar: ${data.rdap?.registrar ?? 'n/a'} · Stack: ${data.techStack.slice(0, 4).join(', ')}`,
          severity: data.dnssec ? 'ok' : 'warn',
        });
      }}
    >
      <div className="space-y-5">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runLookup();
          }}
          className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 flex flex-col sm:flex-row gap-2.5"
        >
          <input
            type="text"
            value={domainInput}
            onChange={(e) => setDomainInput(e.target.value)}
            placeholder="Enter real domain (e.g. cloudflare.com, github.com, linear.app, github.io)"
            className="flex-1 bg-[#030404] border border-[#1F2A23] focus:border-[#A3FF6F]/60 rounded-[3px] px-3.5 py-2.5 text-sm font-mono text-[#E6F0E8] placeholder:text-[#84958B]/65"
          />
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#A3FF6F] hover:bg-[#b8ff8f] disabled:opacity-50 text-[#030404] font-mono text-xs font-semibold rounded-[3px] cursor-pointer shrink-0"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>{loading ? 'Querying...' : 'Lookup Live'}</span>
          </button>
        </form>

        {loading && (
          <ScanProgress
            label={`Resolving live DNS, RDAP & MDN Observatory for ${domainInput}...`}
            sublabel="Cloudflare/Google DoH · ICANN RDAP (with direct .io/.dev/.app/.ai/.me) · Mozilla Observatory"
          />
        )}

        {!loading && error && <ApiErrorBanner message={error} onRetry={() => void runLookup()} />}

        {!loading && !error && !data && (
          <EmptyState
            icon="Globe"
            title="Live Domain DNS, RDAP & Stack Intelligence"
            description="Queries real authoritative DNS records via DoH, live ICANN RDAP registration, 40+ DNS TXT/MX tech-stack fingerprints, and Mozilla's MDN HTTP Observatory grade."
            samples={[
              { label: 'cloudflare.com', value: 'cloudflare.com' },
              { label: 'github.com', value: 'github.com' },
              { label: 'mozilla.org', value: 'mozilla.org' },
              { label: 'linear.app', value: 'linear.app' },
            ]}
            onSelectSample={(v) => void runLookup(v)}
          />
        )}

        {!loading && data && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4">
                <div className="text-[10px] font-mono text-[#84958B] uppercase tracking-wider">
                  Primary A Record
                </div>
                <div className="flex items-center justify-between mt-1.5 gap-2">
                  {primaryIp !== '—' ? (
                    <button
                      type="button"
                      onClick={() => openTool('ip-lookup', primaryIp)}
                      className="text-sm font-mono font-semibold text-[#45D6FF] hover:underline tabular-nums cursor-pointer"
                    >
                      {primaryIp}
                    </button>
                  ) : (
                    <span className="text-sm font-mono text-[#84958B]">{data.statusName}</span>
                  )}
                  {primaryIp !== '—' && <CopyButton value={primaryIp} />}
                </div>
                <div className="text-[11px] font-mono text-[#84958B] mt-1">
                  via {data.provider} DoH
                </div>
              </div>

              <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4">
                <div className="text-[10px] font-mono text-[#84958B] uppercase tracking-wider">
                  Registrar (RDAP)
                </div>
                <div className="text-sm font-semibold text-[#E6F0E8] mt-1.5 truncate">
                  {data.rdap?.registrar ?? 'Unavailable'}
                </div>
                <div className="text-[11px] font-mono text-[#84958B] mt-1">
                  {data.rdap?.createdDate && data.rdap.createdDate !== '—'
                    ? `Created ${data.rdap.createdDate}`
                    : 'No RDAP CORS response'}
                </div>
              </div>

              <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4">
                <div className="text-[10px] font-mono text-[#84958B] uppercase tracking-wider">
                  Expiry (RDAP)
                </div>
                <div className="text-sm font-mono font-semibold text-[#E6F0E8] mt-1.5 tabular-nums">
                  {data.rdap?.expiresDate ?? '—'}
                </div>
                <div className="text-[11px] font-mono text-[#4ADE80] mt-1 tabular-nums">
                  {data.rdap?.daysUntilExpiry !== null && data.rdap?.daysUntilExpiry !== undefined
                    ? `${data.rdap.daysUntilExpiry} days remaining`
                    : data.rdap?.domainAgeDays
                    ? `Age: ${data.rdap.domainAgeDays}d`
                    : '—'}
                </div>
              </div>

              <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4">
                <div className="text-[10px] font-mono text-[#84958B] uppercase tracking-wider">
                  DNSSEC &amp; MDN Grade
                </div>
                <div className="flex items-center gap-2 mt-1.5">
                  <span
                    className={`text-xs font-mono font-semibold ${
                      data.dnssec || data.rdap?.dnssecSigned ? 'text-[#A3FF6F]' : 'text-[#F5C451]'
                    }`}
                  >
                    {data.dnssec || data.rdap?.dnssecSigned ? 'SIGNED' : 'UNSIGNED'}
                  </span>
                  <span className="text-[#1F2A23]">|</span>
                  {data.observatory ? (
                    <a
                      href={data.observatory.detailsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm font-mono font-bold text-[#45D6FF] hover:underline tabular-nums inline-flex items-center gap-1"
                    >
                      {data.observatory.grade} ({data.observatory.score})
                      <ExternalLink className="w-2.5 h-2.5" />
                    </a>
                  ) : (
                    <span className="text-xs font-mono text-[#84958B]">n/a</span>
                  )}
                </div>
                <div className="text-[11px] font-mono text-[#84958B] mt-1">
                  {data.records.length} records returned
                </div>
              </div>
            </div>

            {/* DNS-fingerprinted stack + pivots */}
            <div className="bg-[#080A09] border border-[#1F2A23] rounded-[4px] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-mono uppercase tracking-wider text-[#84958B] mr-1">
                  DNS-Detected Stack:
                </span>
                {data.techStack.length > 0 ? (
                  data.techStack.map((t) => (
                    <span
                      key={t}
                      className="px-2 py-0.5 text-[10px] font-mono bg-[#0C100E] border border-[#1F2A23] text-[#E6F0E8] rounded-[2px]"
                    >
                      {t}
                    </span>
                  ))
                ) : (
                  <span className="text-[11px] font-mono text-[#84958B]">No known SaaS TXT/MX signatures</span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2.5 text-[11px] font-mono">
                <button type="button" onClick={() => openTool('subdomain-finder', data.domain)} className="text-[#45D6FF] hover:underline inline-flex items-center gap-0.5 cursor-pointer">
                  Subdomains <ArrowUpRight className="w-3 h-3" />
                </button>
                <button type="button" onClick={() => openTool('ssl-checker', data.domain)} className="text-[#45D6FF] hover:underline inline-flex items-center gap-0.5 cursor-pointer">
                  SSL/TLS <ArrowUpRight className="w-3 h-3" />
                </button>
                <button type="button" onClick={() => openTool('security-headers', data.domain)} className="text-[#45D6FF] hover:underline inline-flex items-center gap-0.5 cursor-pointer">
                  Headers <ArrowUpRight className="w-3 h-3" />
                </button>
                {primaryIp !== '—' && (
                  <button type="button" onClick={() => openTool('port-scanner', primaryIp)} className="text-[#A3FF6F] hover:underline inline-flex items-center gap-0.5 cursor-pointer">
                    Ports <ArrowUpRight className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>

            {/* Tabs */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex bg-[#080A09] border border-[#1F2A23] rounded-[3px] p-0.5 font-mono text-xs">
                {(
                  [
                    { id: 'dns', label: `DNS Records (${data.records.length})` },
                    { id: 'whois', label: 'RDAP Summary' },
                    { id: 'raw', label: 'Raw RDAP JSON' },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTab(t.id)}
                    className={`px-3 py-1.5 rounded-[2px] cursor-pointer transition-colors ${
                      tab === t.id
                        ? 'bg-[#121815] text-[#A3FF6F] border border-[#1F2A23]'
                        : 'text-[#84958B] hover:text-[#E6F0E8] border border-transparent'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {tab === 'dns' && (
                <div className="flex flex-wrap gap-1 font-mono text-[10px]">
                  {['ALL', 'A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'SOA', 'CAA'].map((rt) => (
                    <button
                      key={rt}
                      type="button"
                      onClick={() => setRecordFilter(rt)}
                      className={`px-2 py-1 rounded-[2px] border cursor-pointer ${
                        recordFilter === rt
                          ? 'bg-[#121815] border-[#A3FF6F]/50 text-[#A3FF6F]'
                          : 'bg-[#080A09] border-[#1F2A23] text-[#84958B] hover:text-[#E6F0E8]'
                      }`}
                    >
                      {rt}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {tab === 'dns' && (
              <div className="space-y-3">
                {data.spfAnalysis && (
                  <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                    <span className="text-[#84958B]">
                      SPF Policy:{' '}
                      <strong className={data.spfAnalysis.severity === 'ok' ? 'text-[#A3FF6F]' : data.spfAnalysis.severity === 'warn' ? 'text-[#F5C451]' : 'text-[#FF5555]'}>
                        {data.spfAnalysis.policy}
                      </strong>
                    </span>
                    <span className="text-[#84958B] tabular-nums">
                      Direct DNS lookups:{' '}
                      <strong className={data.spfAnalysis.estimatedLookups > 10 ? 'text-[#FF5555]' : 'text-[#E6F0E8]'}>
                        {data.spfAnalysis.estimatedLookups}/10 (RFC 7208)
                      </strong>
                    </span>
                  </div>
                )}

                <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs min-w-[600px]">
                      <thead>
                        <tr className="bg-[#080A09] border-b border-[#1F2A23] text-[10px] font-mono text-[#84958B]">
                          <th className="py-2.5 px-4 font-normal w-20">TYPE</th>
                          <th className="py-2.5 px-3 font-normal">HOST</th>
                          <th className="py-2.5 px-3 font-normal">VALUE</th>
                          <th className="py-2.5 px-3 font-normal text-right w-20">TTL</th>
                          <th className="py-2.5 px-4 font-normal text-right w-14">COPY</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1F2A23]/60 font-mono text-[11px]">
                        {filteredRecords.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="py-6 text-center text-[#84958B]">
                              No {recordFilter} records returned.
                            </td>
                          </tr>
                        ) : (
                          filteredRecords.map((rec, i) => (
                            <tr key={`${rec.type}-${i}`} className="hover:bg-[#121815]">
                              <td className="py-2.5 px-4">
                                <span className="px-1.5 py-0.5 text-[10px] rounded-[2px] bg-[#080A09] border border-[#1F2A23] text-[#A3FF6F]">
                                  {rec.type}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 text-[#E6F0E8]">{rec.host}</td>
                              <td className="py-2.5 px-3 text-[#45D6FF] break-all">
                                {rec.priority !== undefined && (
                                  <span className="text-[#84958B] mr-2">[{rec.priority}]</span>
                                )}
                                {rec.value}
                              </td>
                              <td className="py-2.5 px-3 text-right text-[#84958B] tabular-nums">
                                {rec.ttl}s
                              </td>
                              <td className="py-2.5 px-4 text-right">
                                <CopyButton value={rec.value} />
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {tab === 'whois' &&
              (data.rdap ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 space-y-2.5 text-xs">
                    <div className="text-[10px] font-mono uppercase tracking-wider text-[#84958B] pb-2 border-b border-[#1F2A23]">
                      Live RDAP Registration
                    </div>
                    {[
                      ['Domain', data.rdap.query.toUpperCase()],
                      ['Handle', data.rdap.handle],
                      ['Registrar', data.rdap.registrar],
                      ['Abuse Email', data.rdap.abuseEmail],
                      ['Created', data.rdap.createdDate],
                      ['Updated', data.rdap.updatedDate],
                      ['Expires', data.rdap.expiresDate],
                      ['Domain Age', data.rdap.domainAgeDays !== null ? `${data.rdap.domainAgeDays.toLocaleString()} days` : '—'],
                      ['DNSSEC', data.rdap.dnssecSigned === null ? 'Unknown' : data.rdap.dnssecSigned ? 'signedDelegation' : 'unsigned'],
                    ].map(([k, v]) => (
                      <div key={k} className="flex items-center justify-between gap-4 py-1 border-b border-[#1F2A23]/40 last:border-b-0">
                        <span className="text-[#84958B]">{k}</span>
                        <span className="font-mono text-[11px] text-[#E6F0E8] text-right break-all">{v}</span>
                      </div>
                    ))}
                  </div>
                  <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 space-y-4">
                    <div>
                      <div className="text-[10px] font-mono uppercase tracking-wider text-[#84958B] pb-2 border-b border-[#1F2A23] mb-2.5">
                        Nameservers ({data.rdap.nameservers.length})
                      </div>
                      <div className="space-y-1.5 font-mono text-[11px]">
                        {data.rdap.nameservers.map((ns, idx) => (
                          <div key={`${ns}-${idx}`} className="flex items-center justify-between px-3 py-2 bg-[#080A09] border border-[#1F2A23] rounded-[3px] text-[#45D6FF]">
                            <span>{ns}</span>
                            <CopyButton value={ns} />
                          </div>
                        ))}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] font-mono uppercase tracking-wider text-[#84958B] pb-2 border-b border-[#1F2A23] mb-2.5">
                        EPP Status Flags
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {data.rdap.statusFlags.map((flag, idx) => (
                          <span key={`${flag}-${idx}`} className="px-2 py-1 text-[10px] font-mono bg-[#080A09] border border-[#4ADE80]/30 text-[#4ADE80] rounded-[2px]">
                            {flag}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <ApiErrorBanner
                  message={data.rdapError || 'RDAP data unavailable for this TLD.'}
                  hint="Some country-code TLDs do not publish CORS-enabled RDAP servers. Use ICANN's official web client instead."
                  externalUrl={`https://client.rdap.org/?type=domain&object=${encodeURIComponent(data.domain)}`}
                  externalLabel="client.rdap.org"
                />
              ))}

            {tab === 'raw' &&
              (data.rdap ? (
                <div className="bg-[#030404] border border-[#1F2A23] rounded-[4px] overflow-hidden">
                  <div className="px-4 py-2 border-b border-[#1F2A23] bg-[#0C100E] flex items-center justify-between">
                    <span className="text-[10px] font-mono text-[#84958B] truncate">{data.rdap.sourceUrl}</span>
                    <CopyButton value={data.rdap.rawJson} label="Copy JSON" />
                  </div>
                  <pre className="p-4 font-mono text-[11px] text-[#E6F0E8]/90 overflow-x-auto leading-relaxed max-h-[420px]">
                    {data.rdap.rawJson}
                  </pre>
                </div>
              ) : (
                <div className="p-6 text-center text-xs font-mono text-[#84958B] bg-[#0C100E] border border-[#1F2A23] rounded-[4px]">
                  No raw RDAP JSON returned for {data.domain}.
                </div>
              ))}
          </div>
        )}
      </div>
    </ToolShell>
  );
};
