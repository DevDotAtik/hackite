'use client';

import React, { useMemo, useState } from 'react';
import { ArrowUpRight, Globe, Hash, Link2, Loader2, MapPin, Play, ShieldAlert } from 'lucide-react';
import { useWorkbench } from '@/context/WorkbenchContext';
import { CopyButton } from '@/components/ui/CopyButton';
import { computeHash, analyzeUrl, md5, crc32 } from '@/lib/security/analyzers';
import { fetchIpIntelligence, queryDoHWithFailover } from '@/lib/api/publicSources';

type Tab = 'dns' | 'hash' | 'url' | 'ip';

const TABS: { id: Tab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'dns', label: 'DNS Lookup', icon: Globe },
  { id: 'hash', label: 'SHA-256 Hash', icon: Hash },
  { id: 'url', label: 'URL Risk', icon: Link2 },
  { id: 'ip', label: 'IP Intel', icon: MapPin },
];

const SOURCE_CHIPS = [
  'cloudflare-dns.com',
  'dns.google',
  'rdap.org',
  'internetdb.shodan.io',
  'ipwho.is',
  'stat.ripe.net',
  'api.globalping.io',
  'cveawg.mitre.org',
  'api.osv.dev',
  'api.pwnedpasswords.com',
];

export const LivePlayground: React.FC = () => {
  const { openTool, pushToast } = useWorkbench();
  const [tab, setTab] = useState<Tab>('dns');

  // DNS state
  const [dnsDomain, setDnsDomain] = useState('cloudflare.com');
  const [dnsType, setDnsType] = useState('MX');
  const [dnsLoading, setDnsLoading] = useState(false);
  const [dnsError, setDnsError] = useState('');
  const [dnsResult, setDnsResult] = useState<{
    records: { type: string; host: string; value: string; ttl: number; priority?: number }[];
    provider: string;
    rttMs: number;
    ad: boolean;
    statusName: string;
  } | null>(null);

  // Hash state
  const [hashInput, setHashInput] = useState('Hack.I.T.E — Intelligence Tools Explorer');
  const [digests, setDigests] = useState<{ sha256: string; sha1: string; md5: string; crc32: string } | null>(null);

  // URL state
  const [urlInput, setUrlInput] = useState(
    'http://login.microsoft.okta-verify.acme-reset.xyz:8080/signin/Invoice.pdf.exe?redirect=https://evil-relay.top'
  );
  const urlResult = useMemo(() => (urlInput.trim() ? analyzeUrl(urlInput) : null), [urlInput]);

  // IP state
  const [ipInput, setIpInput] = useState('45.33.32.156');
  const [ipLoading, setIpLoading] = useState(false);
  const [ipError, setIpError] = useState('');
  const [ipResult, setIpResult] = useState<{
    ip: string;
    asn: string;
    org: string;
    city: string;
    country: string;
    prefix: string;
    ptr: string;
    ports: number[];
    vulns: number;
    sources: string[];
  } | null>(null);

  const runDns = async () => {
    if (!dnsDomain.trim()) return;
    setDnsLoading(true);
    setDnsError('');
    try {
      const res = await queryDoHWithFailover(dnsDomain.trim(), dnsType);
      setDnsResult({ ...res, records: res.records.slice(0, 6) });
    } catch (e) {
      setDnsResult(null);
      setDnsError(e instanceof Error ? e.message : 'DoH query failed.');
    } finally {
      setDnsLoading(false);
    }
  };

  const runHash = async () => {
    try {
      const [sha256, sha1] = await Promise.all([
        computeHash(hashInput, 'SHA-256'),
        computeHash(hashInput, 'SHA-1'),
      ]);
      setDigests({ sha256, sha1, md5: md5(hashInput), crc32: crc32(hashInput) });
    } catch {
      pushToast('Hash failed in this browser context', 'error');
    }
  };

  React.useEffect(() => {
    if (tab === 'hash') void runHash();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hashInput, tab]);

  const runIp = async () => {
    if (!ipInput.trim()) return;
    setIpLoading(true);
    setIpError('');
    try {
      const res = await fetchIpIntelligence(ipInput.trim());
      setIpResult({
        ip: res.ip,
        asn: res.asn,
        org: res.org,
        city: res.city,
        country: res.country,
        prefix: res.prefix,
        ptr: res.reversePtrs[0] ?? '—',
        ports: res.internetDb?.ports ?? [],
        vulns: res.internetDb?.vulns.length ?? 0,
        sources: res.sources,
      });
    } catch (e) {
      setIpResult(null);
      setIpError(e instanceof Error ? e.message : 'IP lookup failed.');
    } finally {
      setIpLoading(false);
    }
  };

  const verdictTone = (v?: string) =>
    v === 'HIGH RISK'
      ? 'text-[#FF5555] border-[#FF5555]/45 bg-[#FF5555]/10'
      : v === 'SUSPICIOUS'
      ? 'text-[#F5C451] border-[#F5C451]/45 bg-[#F5C451]/10'
      : 'text-[#A3FF6F] border-[#A3FF6F]/45 bg-[#A3FF6F]/10';

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
      {/* Interactive demo panel */}
      <div className="lg:col-span-7 bg-[#080A09] border border-[#1F2A23] rounded-[4px] overflow-hidden corner-brackets flex flex-col">
        {/* Tabs */}
        <div className="flex items-center border-b border-[#1F2A23] bg-[#0C100E] overflow-x-auto scrollbar-thin">
          {TABS.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-4 py-2.5 font-mono text-xs whitespace-nowrap border-b-2 transition-colors cursor-pointer ${
                  tab === t.id
                    ? 'border-[#A3FF6F] text-[#A3FF6F] bg-[#080A09]'
                    : 'border-transparent text-[#84958B] hover:text-[#E6F0E8]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
          <span className="ml-auto hidden sm:inline-flex items-center gap-1.5 pr-4 font-mono text-[10px] text-[#4ADE80]">
            <span className="w-1.5 h-1.5 rounded-full bg-[#4ADE80] animate-status-dot" />
            LIVE SOURCES
          </span>
        </div>

        <div className="p-4 sm:p-5 flex-1 min-h-[330px] flex flex-col">
          {/* DNS */}
          {tab === 'dns' && (
            <div className="space-y-4 flex-1 flex flex-col">
              <div className="flex flex-col sm:flex-row gap-2">
                <select
                  value={dnsType}
                  onChange={(e) => setDnsType(e.target.value)}
                  aria-label="Record type"
                  className="bg-[#030404] border border-[#1F2A23] rounded-[3px] px-2.5 py-2 text-xs font-mono text-[#A3FF6F] sm:w-24 cursor-pointer"
                >
                  {['A', 'AAAA', 'MX', 'TXT', 'NS', 'CAA'].map((t) => (
                    <option key={t} value={t} className="bg-[#080A09] text-[#E6F0E8]">{t}</option>
                  ))}
                </select>
                <input
                  type="text"
                  value={dnsDomain}
                  onChange={(e) => setDnsDomain(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void runDns()}
                  placeholder="any-domain.com"
                  className="flex-1 bg-[#030404] border border-[#1F2A23] focus:border-[#A3FF6F]/60 rounded-[3px] px-3 py-2 text-xs font-mono text-[#E6F0E8]"
                />
                <button
                  type="button"
                  onClick={() => void runDns()}
                  disabled={dnsLoading}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-[#A3FF6F] hover:bg-[#b8ff8f] disabled:opacity-50 text-[#030404] font-mono text-xs font-semibold rounded-[3px] cursor-pointer"
                >
                  {dnsLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3 h-3 fill-current" />}
                  Query
                </button>
              </div>

              {dnsError && <div className="text-xs font-mono text-[#FF5555]">{dnsError}</div>}

              {!dnsError && (
                <div className="flex-1 bg-[#030404] border border-[#1F2A23] rounded-[3px] overflow-hidden">
                  {dnsLoading && (
                    <div className="p-5 font-mono text-xs text-[#45D6FF] flex items-center gap-2">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Querying DNS-over-HTTPS…
                    </div>
                  )}
                  {!dnsLoading && !dnsResult && (
                    <div className="p-5 font-mono text-xs text-[#84958B]">
                      Records appear here — try <span className="text-[#A3FF6F]">mozilla.org</span> or{' '}
                      <span className="text-[#A3FF6F]">proton.me</span> with MX/TXT.
                    </div>
                  )}
                  {!dnsLoading && dnsResult && (
                    <>
                      <div className="px-3.5 py-2 border-b border-[#1F2A23] font-mono text-[10px] text-[#84958B] flex flex-wrap items-center gap-2">
                        <span className="text-[#45D6FF]">{dnsResult.statusName}</span>
                        <span>· {dnsResult.provider}</span>
                        <span>· {dnsResult.rttMs}ms</span>
                        {dnsResult.ad && <span className="text-[#A3FF6F]">· DNSSEC ✓</span>}
                      </div>
                      <div className="divide-y divide-[#1F2A23]/60 font-mono text-[11px]">
                        {dnsResult.records.length === 0 ? (
                          <div className="p-3.5 text-[#84958B]">No {dnsType} records for this name.</div>
                        ) : (
                          dnsResult.records.map((r, i) => (
                            <div key={i} className="px-3.5 py-2 flex items-start justify-between gap-3">
                              <span className="break-all text-[#E6F0E8]">
                                {r.priority !== undefined && <span className="text-[#84958B] mr-1.5">{r.priority}</span>}
                                {r.value}
                              </span>
                              <span className="text-[#84958B] shrink-0 tabular-nums">{r.ttl}s</span>
                            </div>
                          ))
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-[#84958B]">
                <span>Cloudflare DoH → Google DoH failover · cached 90s</span>
                <button
                  type="button"
                  onClick={() => openTool('dns-lookup', dnsDomain)}
                  className="text-[#A3FF6F] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                >
                  Full DNS tool <ArrowUpRight className="w-3 h-3" />
                </button>
              </div>
            </div>
          )}

          {/* Hash */}
          {tab === 'hash' && (
            <div className="space-y-4 flex-1 flex flex-col">
              <textarea
                rows={2}
                value={hashInput}
                onChange={(e) => setHashInput(e.target.value)}
                placeholder="Type anything — digests update live"
                className="w-full bg-[#030404] border border-[#1F2A23] focus:border-[#A3FF6F]/60 rounded-[3px] p-3 text-xs font-mono text-[#E6F0E8] resize-none"
              />
              <div className="flex-1 space-y-2">
                {digests &&
                  (
                    [
                      ['SHA-256', digests.sha256],
                      ['SHA-1', digests.sha1],
                      ['MD5', digests.md5],
                      ['CRC32', digests.crc32],
                    ] as [string, string][]
                  ).map(([name, value]) => (
                    <div
                      key={name}
                      className="bg-[#030404] border border-[#1F2A23] rounded-[3px] px-3.5 py-2 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="font-mono text-[9px] text-[#84958B] uppercase">{name}</div>
                        <div className="font-mono text-[11px] text-[#A3FF6F] break-all select-all">{value}</div>
                      </div>
                      <CopyButton value={value} toastLabel={`${name} copied`} className="shrink-0" />
                    </div>
                  ))}
              </div>
              <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-[#84958B]">
                <span>Web Crypto + local MD5/CRC32 — nothing leaves your browser</span>
                <button
                  type="button"
                  onClick={() => openTool('hash-generator')}
                  className="text-[#A3FF6F] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                >
                  File hashing <ArrowUpRight className="w-3 h-3" />
                </button>
              </div>
            </div>
          )}

          {/* URL risk */}
          {tab === 'url' && (
            <div className="space-y-3.5 flex-1 flex flex-col">
              <input
                type="text"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="Paste any URL — parsed offline, never fetched"
                className="w-full bg-[#030404] border border-[#1F2A23] focus:border-[#A3FF6F]/60 rounded-[3px] px-3 py-2 text-xs font-mono text-[#E6F0E8]"
              />
              {urlResult && urlResult.valid && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className={`px-2.5 py-1 text-xs font-mono font-bold rounded-[2px] border ${verdictTone(urlResult.verdict)}`}>
                      {urlResult.riskScore}/100 · {urlResult.verdict}
                    </span>
                    <code className="text-[10px] font-mono text-[#45D6FF] break-all">{urlResult.defanged}</code>
                  </div>
                  <div className="flex-1 space-y-1.5 overflow-y-auto scrollbar-thin">
                    {urlResult.indicators
                      .filter((i) => i.severity !== 'pass')
                      .slice(0, 5)
                      .map((i) => (
                        <div
                          key={i.id}
                          className="px-3 py-2 bg-[#030404] border border-[#1F2A23] rounded-[3px] flex items-start gap-2"
                        >
                          <ShieldAlert
                            className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${i.severity === 'alert' ? 'text-[#FF5555]' : 'text-[#F5C451]'}`}
                          />
                          <div className="min-w-0">
                            <div className="text-xs text-[#E6F0E8]">{i.label}</div>
                            <div className="text-[10px] text-[#84958B] mt-0.5">{i.detail}</div>
                          </div>
                        </div>
                      ))}
                    {urlResult.indicators.every((i) => i.severity === 'pass') && (
                      <div className="px-3 py-2.5 bg-[#030404] border border-[#A3FF6F]/35 rounded-[3px] text-xs font-mono text-[#A3FF6F]">
                        All structural checks passed — clean URL anatomy.
                      </div>
                    )}
                  </div>
                </>
              )}
              {urlResult && !urlResult.valid && (
                <div className="flex-1 text-xs font-mono text-[#FF5555]">{urlResult.error}</div>
              )}
              <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-[#84958B]">
                <span>12 offline phishing signals · defang output included</span>
                <button
                  type="button"
                  onClick={() => openTool('url-analyzer', urlInput)}
                  className="text-[#A3FF6F] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                >
                  Full analyzer <ArrowUpRight className="w-3 h-3" />
                </button>
              </div>
            </div>
          )}

          {/* IP intel */}
          {tab === 'ip' && (
            <div className="space-y-3.5 flex-1 flex flex-col">
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={ipInput}
                  onChange={(e) => setIpInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void runIp()}
                  placeholder="1.1.1.1 · 8.8.8.8 · 45.33.32.156"
                  className="flex-1 bg-[#030404] border border-[#1F2A23] focus:border-[#A3FF6F]/60 rounded-[3px] px-3 py-2 text-xs font-mono text-[#E6F0E8]"
                />
                <button
                  type="button"
                  onClick={() => void runIp()}
                  disabled={ipLoading}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-[#A3FF6F] hover:bg-[#b8ff8f] disabled:opacity-50 text-[#030404] font-mono text-xs font-semibold rounded-[3px] cursor-pointer"
                >
                  {ipLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3 h-3 fill-current" />}
                  Lookup
                </button>
              </div>

              {ipError && <div className="text-xs font-mono text-[#FF5555]">{ipError}</div>}

              <div className="flex-1 space-y-2">
                {ipLoading && (
                  <div className="p-5 font-mono text-xs text-[#45D6FF] flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Querying ipwho.is · RIPE Stat · Shodan InternetDB…
                  </div>
                )}
                {!ipLoading && ipResult && (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      {[
                        ['ADDRESS', ipResult.ip],
                        ['ASN / ORG', `${ipResult.asn} ${ipResult.org}`],
                        ['LOCATION', `${ipResult.city}, ${ipResult.country}`],
                        ['BGP PREFIX', ipResult.prefix],
                        ['REVERSE PTR', ipResult.ptr],
                        ['OPEN PORTS', ipResult.ports.length ? ipResult.ports.slice(0, 6).join(', ') : 'none indexed'],
                      ].map(([k, v]) => (
                        <div key={k} className="bg-[#030404] border border-[#1F2A23] rounded-[3px] p-2.5">
                          <div className="font-mono text-[9px] text-[#84958B] uppercase">{k}</div>
                          <div className="font-mono text-[11px] text-[#E6F0E8] mt-0.5 break-all">{v}</div>
                        </div>
                      ))}
                    </div>
                    {ipResult.vulns > 0 && (
                      <div className="px-3 py-2 bg-[#FF5555]/10 border border-[#FF5555]/40 rounded-[3px] text-xs font-mono text-[#FF5555]">
                        ⚠ {ipResult.vulns} CVE(s) associated with this host in Shodan InternetDB
                      </div>
                    )}
                  </>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-[#84958B]">
                <span>ipwho.is + RIPE Stat + Shodan InternetDB</span>
                <button
                  type="button"
                  onClick={() => openTool('ip-lookup', ipInput)}
                  className="text-[#A3FF6F] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                >
                  Full IP intel <ArrowUpRight className="w-3 h-3" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* What's happening explainer */}
      <div className="lg:col-span-5 flex flex-col gap-4">
        <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-5 space-y-3">
          <h3 className="font-mono text-xs uppercase tracking-[0.14em] text-[#E6F0E8]">
            Behind the result
          </h3>
          <ul className="space-y-2.5 text-[13px] text-[#84958B] leading-relaxed">
            <li className="flex gap-2.5">
              <span className="text-[#A3FF6F] font-mono shrink-0">01</span>
              <span>
                Lookups read <strong className="text-[#E6F0E8]">public DNS, registration and security records</strong>. Network tests run from Globalping probes.
              </span>
            </li>
            <li className="flex gap-2.5">
              <span className="text-[#A3FF6F] font-mono shrink-0">02</span>
              <span>
                <strong className="text-[#E6F0E8]">No setup is needed for these lookups.</strong> Paid feeds and scans that need operating-system access are marked unavailable, not simulated.
              </span>
            </li>
            <li className="flex gap-2.5">
              <span className="text-[#A3FF6F] font-mono shrink-0">03</span>
              <span>
                Hashing, JWT decoding, CIDR math and URL triage run <strong className="text-[#E6F0E8]">100% offline in your browser</strong> via Web Crypto.
              </span>
            </li>
          </ul>
        </div>

        <div className="bg-[#080A09] border border-[#1F2A23] rounded-[4px] p-4 flex-1">
          <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#84958B] mb-2.5">
            Public data sources used across the bench
          </div>
          <div className="flex flex-wrap gap-1.5">
            {SOURCE_CHIPS.map((s) => (
              <span
                key={s}
                className="px-2 py-1 text-[10px] font-mono bg-[#0C100E] border border-[#1F2A23] text-[#45D6FF] rounded-[2px]"
              >
                {s}
              </span>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={() => openTool('osint-toolkit')}
          className="group bg-[#A3FF6F] hover:bg-[#b8ff8f] text-[#030404] rounded-[4px] px-5 py-4 flex items-center justify-between gap-3 transition-colors cursor-pointer"
        >
          <span className="font-mono text-sm font-bold">Open the full workspace — 24 tools</span>
          <ArrowUpRight className="w-5 h-5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
        </button>
      </div>
    </div>
  );
};
