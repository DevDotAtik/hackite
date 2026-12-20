'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, Bug, Download, ExternalLink, Lock, Play } from 'lucide-react';
import { useWorkbench } from '@/context/WorkbenchContext';
import { ToolShell } from '@/components/tool/ToolShell';
import { CopyButton } from '@/components/ui/CopyButton';
import { ScanProgress } from '@/components/ui/ScanProgress';
import { EmptyState } from '@/components/ui/EmptyState';
import { ApiErrorBanner } from '@/components/ui/ApiErrorBanner';
import {
  CtIssuance,
  LiveEmailIntel,
  LiveIpIntel,
  LiveRdapResult,
  LiveUsernameResult,
  MdnObservatoryResult,
  checkUsernamesLive,
  fetchCertSpotter,
  fetchEmailIntelligence,
  fetchIpIntelligence,
  fetchMdnObservatory,
  fetchRdap,
  isIpv4,
  isIpv6,
  normalizeDomain,
  queryAllDnsRecords,
} from '@/lib/api/publicSources';

function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

interface OsintDossier {
  target: string;
  kind: 'Domain' | 'IP Address' | 'Email' | 'Handle';
  collectedAt: string;
  dns?: Awaited<ReturnType<typeof queryAllDnsRecords>> | null;
  rdap?: LiveRdapResult | null;
  ipIntel?: LiveIpIntel | null;
  certs?: CtIssuance[];
  observatory?: MdnObservatoryResult | null;
  emailIntel?: LiveEmailIntel | null;
  profiles?: LiveUsernameResult[];
  notes: string[];
  sources: string[];
}

export const OsintToolkitPage: React.FC = () => {
  const { consumePivot, logActivity, saveInvestigation, openTool, pushToast } = useWorkbench();
  const [target, setTarget] = useState('');
  const [includeCt, setIncludeCt] = useState(true);
  const [includeObs, setIncludeObs] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [dossier, setDossier] = useState<OsintDossier | null>(null);

  const runScan = async (inputVal?: string) => {
    const raw = (inputVal ?? target).trim();
    if (!raw) {
      pushToast('Enter a domain, IP, email, or handle', 'warn');
      return;
    }
    setTarget(raw);
    setError('');
    setLoading(true);
    const t0 = performance.now();

    try {
      const notes: string[] = [];
      const sources: string[] = [];

      const isIp = isIpv4(raw) || isIpv6(raw);
      const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw);
      const isDomain = !isIp && !isEmail && raw.includes('.');
      const kind: OsintDossier['kind'] = isIp
        ? 'IP Address'
        : isEmail
        ? 'Email'
        : isDomain
        ? 'Domain'
        : 'Handle';

      const out: OsintDossier = {
        target: raw,
        kind,
        collectedAt: new Date().toISOString(),
        notes,
        sources,
      };

      if (kind === 'Domain') {
        const dom = normalizeDomain(raw);
        out.target = dom;
        const [dnsRes, rdapRes, ctRes, obsRes] = await Promise.allSettled([
          queryAllDnsRecords(dom),
          fetchRdap(dom),
          includeCt ? fetchCertSpotter(dom) : Promise.resolve([]),
          includeObs ? fetchMdnObservatory(dom) : Promise.resolve(null),
        ]);

        if (dnsRes.status === 'fulfilled') {
          out.dns = dnsRes.value;
          sources.push(`${dnsRes.value.provider} DoH`);
          const firstA = dnsRes.value.records.find((r) => r.type === 'A')?.value;
          if (firstA) {
            try {
              const ipData = await fetchIpIntelligence(firstA);
              out.ipIntel = ipData;
              ipData.sources.forEach((s) => sources.push(s));
            } catch (e) {
              notes.push(`IP enrichment (${firstA}): ${e instanceof Error ? e.message : 'failed'}`);
            }
          }
        } else {
          notes.push(`DNS: ${dnsRes.reason instanceof Error ? dnsRes.reason.message : 'failed'}`);
        }

        if (rdapRes.status === 'fulfilled') {
          out.rdap = rdapRes.value;
          sources.push('ICANN RDAP');
        } else {
          notes.push(`RDAP: ${rdapRes.reason instanceof Error ? rdapRes.reason.message : 'unavailable'}`);
        }

        if (includeCt) {
          if (ctRes.status === 'fulfilled') {
            out.certs = ctRes.value;
            if (ctRes.value.length > 0) sources.push('Cert Spotter CT');
          } else {
            notes.push(`CT Logs: ${ctRes.reason instanceof Error ? ctRes.reason.message : 'rate limited'}`);
          }
        }

        if (includeObs) {
          if (obsRes.status === 'fulfilled' && obsRes.value) {
            out.observatory = obsRes.value;
            sources.push('MDN Observatory');
          } else if (obsRes.status === 'rejected') {
            notes.push(`MDN Observatory: ${obsRes.reason instanceof Error ? obsRes.reason.message : 'unavailable'}`);
          }
        }
      } else if (kind === 'IP Address') {
        const [ipRes, rdapRes] = await Promise.allSettled([fetchIpIntelligence(raw), fetchRdap(raw)]);
        if (ipRes.status === 'fulfilled') {
          out.ipIntel = ipRes.value;
          ipRes.value.sources.forEach((s) => sources.push(s));
        } else {
          throw ipRes.reason;
        }
        if (rdapRes.status === 'fulfilled') {
          out.rdap = rdapRes.value;
          sources.push('RDAP IP');
        }
      } else if (kind === 'Email') {
        const em = await fetchEmailIntelligence(raw);
        out.emailIntel = em;
        em.sources.forEach((s) => sources.push(s));
        try {
          out.rdap = await fetchRdap(em.domain);
          sources.push('ICANN RDAP');
        } catch {
          // optional
        }
      } else {
        const profs = await checkUsernamesLive(raw);
        out.profiles = profs;
        sources.push('11 Public Profile APIs');
      }

      out.sources = Array.from(new Set(sources));
      if (out.sources.length === 0 && !out.dns && !out.ipIntel && !out.emailIntel && !out.profiles) {
        throw new Error('No public data source returned a record for this target.');
      }

      setDossier(out);
      const ms = Math.round(performance.now() - t0);
      const summary =
        kind === 'Domain'
          ? `${out.dns?.records.length ?? 0} DNS · ${out.ipIntel?.internetDb?.ports.length ?? 0} ports · ${out.ipIntel?.internetDb?.vulns.length ?? 0} CVEs`
          : kind === 'IP Address'
          ? `${out.ipIntel?.asn ?? '—'} · ${out.ipIntel?.internetDb?.ports.length ?? 0} ports · ${out.ipIntel?.internetDb?.vulns.length ?? 0} CVEs`
          : kind === 'Email'
          ? `Score ${out.emailIntel?.deliverabilityScore ?? 0}/100 · ${out.emailIntel?.disposable ? 'DISPOSABLE' : 'valid'}`
          : `${out.profiles?.filter((p) => p.status === 'found').length ?? 0}/11 profiles found`;

      logActivity({
        toolId: 'osint-toolkit',
        target: out.target,
        result: summary,
        status:
          (out.ipIntel?.internetDb?.vulns.length ?? 0) > 0 || out.emailIntel?.disposable
            ? 'warn'
            : 'ok',
        durationMs: ms,
      });
    } catch (err) {
      setDossier(null);
      setError(err instanceof Error ? err.message : 'Live OSINT collection failed.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const pv = consumePivot('osint-toolkit');
    if (pv) void runScan(pv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const uniqueCtHosts = useMemo(() => {
    if (!dossier?.certs) return [];
    const set = new Set<string>();
    for (const c of dossier.certs) {
      for (const n of c.dnsNames) set.add(n.replace(/^\*\./, '').toLowerCase());
    }
    return Array.from(set).sort().slice(0, 30);
  }, [dossier]);

  return (
    <ToolShell
      toolId="osint-toolkit"
      onReset={() => {
        setTarget('');
        setDossier(null);
        setError('');
      }}
      canSave={Boolean(dossier)}
      onSave={() => {
        if (!dossier) return;
        saveInvestigation({
          toolId: 'osint-toolkit',
          target: dossier.target,
          summary: `${dossier.kind} live dossier from ${dossier.sources.join(', ')}`,
          severity: (dossier.ipIntel?.internetDb?.vulns.length ?? 0) > 0 ? 'warn' : 'ok',
        });
      }}
      rightSlot={
        dossier && (
          <button
            type="button"
            onClick={() => {
              downloadJson(`osint-${dossier.target.replace(/[^a-z0-9.-]/gi, '_')}.json`, dossier);
              pushToast('Exported live JSON dossier', 'success');
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#222B38] bg-[#11151C] text-[#8C96A6] hover:text-[#E8EDF4] cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">JSON</span>
          </button>
        )
      }
    >
      <div className="space-y-5">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runScan();
          }}
          className="bg-[#11151C] border border-[#222B38] rounded-[4px] p-4 space-y-3"
        >
          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              placeholder="Domain, public IP, email, or username (e.g. cloudflare.com, 45.33.32.156, torvalds)"
              className="flex-1 bg-[#07080B] border border-[#222B38] focus:border-[#34D399]/60 rounded-[3px] px-3.5 py-2.5 text-sm font-mono text-[#E8EDF4] placeholder:text-[#8C96A6]/65"
            />
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#34D399] hover:bg-[#6EE7B7] disabled:opacity-50 text-[#07080B] font-mono text-xs font-semibold rounded-[3px] cursor-pointer shrink-0"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>{loading ? 'Collecting...' : 'Collect Live Intel'}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
            <span className="text-[10px] uppercase tracking-wider text-[#8C96A6]">Domain feeds:</span>
            <button
              type="button"
              onClick={() => setIncludeCt((v) => !v)}
              className={`px-2 py-1 rounded-[2px] border cursor-pointer ${
                includeCt ? 'bg-[#171D26] border-[#34D399]/50 text-[#34D399]' : 'bg-[#07080B] border-[#222B38] text-[#8C96A6]'
              }`}
            >
              {includeCt ? '✓ ' : '+ '}Cert Spotter CT (10/hr)
            </button>
            <button
              type="button"
              onClick={() => setIncludeObs((v) => !v)}
              className={`px-2 py-1 rounded-[2px] border cursor-pointer ${
                includeObs ? 'bg-[#171D26] border-[#34D399]/50 text-[#34D399]' : 'bg-[#07080B] border-[#222B38] text-[#8C96A6]'
              }`}
            >
              {includeObs ? '✓ ' : '+ '}MDN Observatory Grade
            </button>
            <span className="text-[10px] text-[#8C96A6]/75 ml-auto hidden md:inline">
              Results cached in sessionStorage to conserve free quotas
            </span>
          </div>
        </form>

        {loading && (
          <ScanProgress
            label={`Running live public-source lookups for ${target}...`}
            sublabel="Querying public DoH, RDAP, Shodan InternetDB, RIPE Stat, Cert Spotter & MDN Observatory"
          />
        )}

        {!loading && error && <ApiErrorBanner message={error} onRetry={() => void runScan()} />}

        {!loading && !error && !dossier && (
          <EmptyState
            icon="ScanSearch"
            title="Live Passive OSINT Aggregator"
            description="Auto-detects Domain, IPv4/IPv6, Email, or Username and gathers current records from public DNS, registries and security databases."
            samples={[
              { label: 'cloudflare.com', value: 'cloudflare.com' },
              { label: 'mozilla.org', value: 'mozilla.org' },
              { label: '45.33.32.156 (scanme)', value: '45.33.32.156' },
              { label: 'torvalds (handle)', value: 'torvalds' },
            ]}
            onSelectSample={(v) => void runScan(v)}
          />
        )}

        {!loading && dossier && (
          <div className="space-y-4">
            {/* Dossier header */}
            <div className="bg-[#11151C] border border-[#222B38] rounded-[4px] p-5 corner-brackets space-y-3">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono text-[#8C96A6] uppercase tracking-wider">
                    <span className="text-[#34D399]">● LIVE</span>
                    <span>TYPE: {dossier.kind}</span>
                    <span>//</span>
                    <span>{dossier.sources.join(' · ')}</span>
                  </div>
                  <h2 className="text-xl font-mono font-bold text-[#E8EDF4] mt-1 break-all">
                    {dossier.target}
                  </h2>
                </div>
                <CopyButton value={JSON.stringify(dossier, null, 2)} label="Copy JSON" size="sm" />
              </div>

              {/* Partial warnings (e.g. Cert Spotter 429) */}
              {dossier.notes.length > 0 && (
                <div className="bg-[#0D1015] border border-[#F5C451]/30 rounded-[3px] px-3 py-2 space-y-0.5 text-[11px] font-mono text-[#F5C451]">
                  {dossier.notes.map((n, i) => (
                    <div key={i}>[note] {n}</div>
                  ))}
                </div>
              )}

              {/* Quick Pivot Bar */}
              <div className="pt-2 border-t border-[#222B38] flex flex-wrap items-center gap-2 text-[11px] font-mono">
                <span className="text-[10px] uppercase tracking-wider text-[#8C96A6]">Pivot →</span>
                {dossier.kind === 'Domain' && (
                  <>
                    <button type="button" onClick={() => openTool('domain-lookup', dossier.target)} className="px-2 py-1 bg-[#07080B] border border-[#222B38] hover:border-[#45D6FF]/60 text-[#E8EDF4] hover:text-[#45D6FF] rounded-[2px] cursor-pointer inline-flex items-center gap-1">Domain <ArrowUpRight className="w-3 h-3" /></button>
                    <button type="button" onClick={() => openTool('subdomain-finder', dossier.target)} className="px-2 py-1 bg-[#07080B] border border-[#222B38] hover:border-[#45D6FF]/60 text-[#E8EDF4] hover:text-[#45D6FF] rounded-[2px] cursor-pointer inline-flex items-center gap-1">Subdomains <ArrowUpRight className="w-3 h-3" /></button>
                    <button type="button" onClick={() => openTool('security-headers', dossier.target)} className="px-2 py-1 bg-[#07080B] border border-[#222B38] hover:border-[#45D6FF]/60 text-[#E8EDF4] hover:text-[#45D6FF] rounded-[2px] cursor-pointer inline-flex items-center gap-1">Headers <ArrowUpRight className="w-3 h-3" /></button>
                    <button type="button" onClick={() => openTool('ssl-checker', dossier.target)} className="px-2 py-1 bg-[#07080B] border border-[#222B38] hover:border-[#45D6FF]/60 text-[#E8EDF4] hover:text-[#45D6FF] rounded-[2px] cursor-pointer inline-flex items-center gap-1">SSL/TLS <ArrowUpRight className="w-3 h-3" /></button>
                  </>
                )}
                {dossier.ipIntel && !dossier.ipIntel.isPrivate && (
                  <>
                    <button type="button" onClick={() => openTool('ip-lookup', dossier.ipIntel!.ip)} className="px-2 py-1 bg-[#07080B] border border-[#222B38] hover:border-[#34D399]/60 text-[#E8EDF4] hover:text-[#34D399] rounded-[2px] cursor-pointer inline-flex items-center gap-1">IP {dossier.ipIntel.ip} <ArrowUpRight className="w-3 h-3" /></button>
                    <button type="button" onClick={() => openTool('port-scanner', dossier.ipIntel!.ip)} className="px-2 py-1 bg-[#07080B] border border-[#222B38] hover:border-[#34D399]/60 text-[#E8EDF4] hover:text-[#34D399] rounded-[2px] cursor-pointer inline-flex items-center gap-1">Ports &amp; CVEs <ArrowUpRight className="w-3 h-3" /></button>
                  </>
                )}
              </div>
            </div>

            {/* Domain / IP cards */}
            {(dossier.dns || dossier.ipIntel || dossier.rdap) && (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 font-mono">
                <div className="bg-[#11151C] border border-[#222B38] rounded-[4px] p-3.5">
                  <div className="text-[10px] text-[#8C96A6] uppercase">Primary IP / ASN</div>
                  <div className="text-sm font-bold text-[#45D6FF] mt-1 truncate">
                    {dossier.ipIntel?.ip ?? '—'}
                  </div>
                  <div className="text-[10px] text-[#8C96A6] mt-0.5 truncate">
                    {dossier.ipIntel?.asn ?? '—'} {dossier.ipIntel?.org !== '—' ? `· ${dossier.ipIntel?.org}` : ''}
                  </div>
                </div>
                <div className="bg-[#11151C] border border-[#222B38] rounded-[4px] p-3.5">
                  <div className="text-[10px] text-[#8C96A6] uppercase">Open Ports (Shodan)</div>
                  <div className="text-xl font-bold text-[#34D399] mt-1 tabular-nums">
                    {dossier.ipIntel?.internetDb?.ports.length ?? 0}
                  </div>
                  <div className="text-[10px] text-[#8C96A6] truncate">
                    {dossier.ipIntel?.internetDb?.ports.slice(0, 5).join(', ') || 'None indexed'}
                  </div>
                </div>
                <div className="bg-[#11151C] border border-[#222B38] rounded-[4px] p-3.5">
                  <div className="text-[10px] text-[#8C96A6] uppercase">Indexed CVEs</div>
                  <div
                    className={`text-xl font-bold mt-1 tabular-nums ${
                      (dossier.ipIntel?.internetDb?.vulns.length ?? 0) > 0 ? 'text-[#FF5555]' : 'text-[#4ADE80]'
                    }`}
                  >
                    {dossier.ipIntel?.internetDb?.vulns.length ?? 0}
                  </div>
                  <div className="text-[10px] text-[#8C96A6]">from InternetDB</div>
                </div>
                <div className="bg-[#11151C] border border-[#222B38] rounded-[4px] p-3.5">
                  <div className="text-[10px] text-[#8C96A6] uppercase">
                    {dossier.observatory ? 'MDN Security Grade' : 'DNS Records'}
                  </div>
                  <div className="text-xl font-bold text-[#E8EDF4] mt-1 tabular-nums">
                    {dossier.observatory
                      ? `${dossier.observatory.grade} (${dossier.observatory.score})`
                      : dossier.dns?.records.length ?? '—'}
                  </div>
                  <div className="text-[10px] text-[#8C96A6] truncate">
                    {dossier.rdap?.registrar && dossier.rdap.registrar !== '—'
                      ? dossier.rdap.registrar
                      : dossier.ipIntel?.country ?? '—'}
                  </div>
                </div>
              </div>
            )}

            {/* Tech Stack detected from real DNS */}
            {dossier.dns && dossier.dns.techStack.length > 0 && (
              <div className="bg-[#11151C] border border-[#222B38] rounded-[4px] p-4 flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-mono uppercase tracking-wider text-[#8C96A6] mr-1">
                  DNS-Verified Stack:
                </span>
                {dossier.dns.techStack.map((t, idx) => (
                  <span key={`${t}-${idx}`} className="px-2 py-0.5 text-[10px] font-mono bg-[#0D1015] border border-[#222B38] text-[#E8EDF4] rounded-[2px]">
                    {t}
                  </span>
                ))}
              </div>
            )}

            {/* Shodan CVEs clickable to MITRE CVE Lookup */}
            {dossier.ipIntel?.internetDb && dossier.ipIntel.internetDb.vulns.length > 0 && (
              <div className="bg-[#11151C] border border-[#FF5555]/35 rounded-[4px] p-4 space-y-2.5">
                <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-[#FF5555]">
                  <span className="inline-flex items-center gap-1.5">
                    <Bug className="w-3.5 h-3.5" />
                    Shodan InternetDB Indexed CVEs ({dossier.ipIntel.internetDb.vulns.length}) — click to inspect via MITRE
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {dossier.ipIntel.internetDb.vulns.slice(0, 24).map((cve, idx) => (
                    <button
                      key={`${cve}-${idx}`}
                      type="button"
                      onClick={() => openTool('cve-lookup', cve)}
                      className="px-2 py-1 text-[10px] font-mono bg-[#FF5555]/10 border border-[#FF5555]/35 text-[#FF5555] hover:bg-[#FF5555]/20 rounded-[2px] cursor-pointer"
                    >
                      {cve}
                    </button>
                  ))}
                  {dossier.ipIntel.internetDb.vulns.length > 24 && (
                    <span className="text-[10px] font-mono text-[#8C96A6] self-center px-2">
                      +{dossier.ipIntel.internetDb.vulns.length - 24} more in Port Scanner
                    </span>
                  )}
                </div>
              </div>
            )}

            {/* Unexpired CT hostnames */}
            {uniqueCtHosts.length > 0 && (
              <div className="bg-[#11151C] border border-[#222B38] rounded-[4px] p-4 space-y-2.5">
                <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-[#8C96A6]">
                  <span>Unexpired CT Log Hostnames ({uniqueCtHosts.length} shown)</span>
                  <CopyButton value={uniqueCtHosts.join('\n')} label="Copy hosts" />
                </div>
                <div className="flex flex-wrap gap-1.5 font-mono text-[11px]">
                  {uniqueCtHosts.map((h, idx) => (
                    <span key={`${h}-${idx}`} className="px-2 py-0.5 bg-[#0D1015] border border-[#222B38] text-[#45D6FF] rounded-[2px]">
                      {h}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Email Intel summary */}
            {dossier.emailIntel && (
              <div className="bg-[#11151C] border border-[#222B38] rounded-[4px] p-4 space-y-2 text-xs">
                <div className="text-[10px] font-mono uppercase tracking-wider text-[#8C96A6] pb-2 border-b border-[#222B38]">
                  Live Email Intelligence
                </div>
                {[
                  ['Deliverability Score', `${dossier.emailIntel.deliverabilityScore}/100`],
                  ['Disposable', dossier.emailIntel.disposable ? 'YES (HIGH RISK)' : 'No'],
                  ['MX Hosts', dossier.emailIntel.mxRecords.map((m) => m.host).join(', ') || 'None'],
                  ['SPF', dossier.emailIntel.spfRecord ?? 'Missing'],
                  ['DMARC Policy', dossier.emailIntel.dmarcPolicy],
                  ['Gravatar Profile', dossier.emailIntel.gravatar.found ? dossier.emailIntel.gravatar.displayName || 'Found' : 'Not found'],
                ].map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-3 py-1 border-b border-[#222B38]/45 last:border-b-0">
                    <span className="text-[#8C96A6] shrink-0">{k}</span>
                    <span className="font-mono text-[11px] text-[#E8EDF4] text-right break-all">{v}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Handle profiles */}
            {dossier.profiles && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {dossier.profiles.map((p) => (
                  <div
                    key={p.platform}
                    className={`p-3 rounded-[4px] border text-xs ${
                      p.status === 'found' ? 'bg-[#11151C] border-[#34D399]/35' : 'bg-[#0D1015] border-[#222B38] opacity-55'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-[#E8EDF4]">{p.platform}</span>
                      <span className={`text-[9px] font-mono ${p.status === 'found' ? 'text-[#34D399]' : 'text-[#8C96A6]'}`}>
                        {p.status.toUpperCase()}
                      </span>
                    </div>
                    <p className="text-[11px] font-mono text-[#8C96A6] mt-1 truncate">{p.detail}</p>
                    {p.status === 'found' && p.url && (
                      <a href={p.url} target="_blank" rel="noopener noreferrer" className="mt-1.5 inline-flex items-center gap-1 text-[10px] font-mono text-[#45D6FF] hover:underline">
                        Open profile <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Grayed-out paid OSINT feeds strip */}
            <div className="bg-[#0D1015] border border-dashed border-[#222B38] rounded-[4px] p-3.5 flex flex-wrap items-center justify-between gap-2 opacity-60 text-[11px] font-mono text-[#8C96A6]">
              <span className="inline-flex items-center gap-2">
                <Lock className="w-3.5 h-3.5" />
                Dark-web leak dumps, HIBP v3 email breaches, and VirusTotal multi-AV APIs require paid API keys (disabled).
              </span>
              <button
                type="button"
                onClick={() => openTool('breach-lookup')}
                className="underline hover:text-[#E8EDF4] cursor-pointer"
              >
                Why?
              </button>
            </div>
          </div>
        )}
      </div>
    </ToolShell>
  );
};
