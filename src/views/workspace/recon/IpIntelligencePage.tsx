'use client';

import React, { useEffect, useState } from 'react';
import { ArrowUpRight, Compass, Lock, Play } from 'lucide-react';
import { useWorkbench } from '@/context/WorkbenchContext';
import { ToolShell } from '@/components/tool/ToolShell';
import { CopyButton } from '@/components/ui/CopyButton';
import { ScanProgress } from '@/components/ui/ScanProgress';
import { EmptyState } from '@/components/ui/EmptyState';
import { ApiErrorBanner } from '@/components/ui/ApiErrorBanner';
import {
  LiveIpIntel,
  PORT_SERVICE_NAMES,
  fetchIpIntelligence,
  fetchMyPublicIp,
} from '@/lib/api/publicSources';

export const IpIntelligencePage: React.FC = () => {
  const { consumePivot, logActivity, saveInvestigation, openTool, pushToast } = useWorkbench();
  const [ipInput, setIpInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [intel, setIntel] = useState<LiveIpIntel | null>(null);

  const runLookup = async (val?: string) => {
    const q = (val ?? ipInput).trim();
    if (!q) {
      pushToast('Enter an IPv4/IPv6 address or hostname', 'warn');
      return;
    }
    setIpInput(q);
    setError('');
    setLoading(true);
    const t0 = performance.now();
    try {
      const res = await fetchIpIntelligence(q);
      setIntel(res);
      const ms = Math.round(performance.now() - t0);
      logActivity({
        toolId: 'ip-lookup',
        target: res.ip,
        result: `${res.asn} · ${res.city}, ${res.countryCode} · ${res.internetDb?.ports.length ?? 0} ports`,
        status: (res.internetDb?.vulns.length ?? 0) > 0 ? 'warn' : 'ok',
        durationMs: ms,
      });
    } catch (err) {
      setIntel(null);
      setError(err instanceof Error ? err.message : 'IP lookup failed.');
    } finally {
      setLoading(false);
    }
  };

  const detectMine = async () => {
    setLoading(true);
    setError('');
    try {
      const myIp = await fetchMyPublicIp();
      await runLookup(myIp);
    } catch (err) {
      setLoading(false);
      setError(err instanceof Error ? err.message : 'Could not detect public IP.');
    }
  };

  useEffect(() => {
    const pv = consumePivot('ip-lookup');
    if (pv) void runLookup(pv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <ToolShell
      toolId="ip-lookup"
      onReset={() => {
        setIpInput('');
        setIntel(null);
        setError('');
      }}
      canSave={Boolean(intel)}
      onSave={() => {
        if (!intel) return;
        saveInvestigation({
          toolId: 'ip-lookup',
          target: intel.ip,
          summary: `${intel.asn} (${intel.org}) · ${intel.city}, ${intel.country} · Prefix ${intel.prefix} · ${intel.internetDb?.ports.length ?? 0} open ports`,
          severity: (intel.internetDb?.vulns.length ?? 0) > 0 ? 'warn' : 'ok',
        });
      }}
      rightSlot={
        <button
          type="button"
          onClick={() => void detectMine()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#222B38] bg-[#11151C] text-[#45D6FF] hover:border-[#45D6FF]/50 cursor-pointer"
        >
          <Compass className="w-3.5 h-3.5" />
          <span>My Public IP</span>
        </button>
      }
    >
      <div className="space-y-5">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runLookup();
          }}
          className="bg-[#11151C] border border-[#222B38] rounded-[4px] p-4 flex flex-col sm:flex-row gap-2.5"
        >
          <input
            type="text"
            value={ipInput}
            onChange={(e) => setIpInput(e.target.value)}
            placeholder="IP address or hostname (e.g. 1.1.1.1, 8.8.8.8, 45.33.32.156, github.com)"
            className="flex-1 bg-[#07080B] border border-[#222B38] focus:border-[#34D399]/60 rounded-[3px] px-3.5 py-2.5 text-sm font-mono text-[#E8EDF4] placeholder:text-[#8C96A6]/65"
          />
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#34D399] hover:bg-[#6EE7B7] disabled:opacity-50 text-[#07080B] font-mono text-xs font-semibold rounded-[3px] cursor-pointer shrink-0"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>{loading ? 'Resolving...' : 'Inspect Live'}</span>
          </button>
        </form>

        {loading && (
          <ScanProgress
            label={`Querying live GeoIP, RIPE BGP & Shodan InternetDB for ${ipInput || 'your IP'}...`}
            sublabel="ipwho.is / GeoJS · stat.ripe.net · internetdb.shodan.io"
          />
        )}

        {!loading && error && <ApiErrorBanner message={error} onRetry={() => void runLookup()} />}

        {!loading && !error && !intel && (
          <EmptyState
            icon="MapPin"
            title="Live IP Intelligence, BGP Routing & Shodan Exposure"
            description="Accepts any IPv4, IPv6, or hostname (auto-resolved via DoH). Combines live geolocation, RIPE Stat BGP prefix & abuse contacts, reverse PTR, and Shodan InternetDB ports/CPEs/CVEs."
            samples={[
              { label: '1.1.1.1 (Cloudflare)', value: '1.1.1.1' },
              { label: '8.8.8.8 (Google DNS)', value: '8.8.8.8' },
              { label: '45.33.32.156 (scanme.nmap)', value: '45.33.32.156' },
              { label: '10.14.0.25 (RFC 1918)', value: '10.14.0.25' },
            ]}
            onSelectSample={(v) => void runLookup(v)}
          />
        )}

        {!loading && intel && (
          <div className="space-y-4">
            <div className="bg-[#11151C] border border-[#222B38] rounded-[4px] p-5 corner-brackets flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono text-[#8C96A6] uppercase tracking-wider">
                  <span className="text-[#34D399]">● LIVE</span>
                  <span className="text-[#45D6FF]">{intel.version}</span>
                  <span>//</span>
                  <span>{intel.sources.join(' · ')}</span>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="text-2xl font-mono font-bold text-[#E8EDF4] tabular-nums">{intel.ip}</h2>
                  <CopyButton value={intel.ip} label="Copy IP" />
                </div>
                <p className="text-xs font-mono text-[#8C96A6]">
                  {intel.asn} — {intel.org}
                  {intel.reversePtrs[0] && (
                    <>
                      {' '}· PTR: <span className="text-[#E8EDF4]">{intel.reversePtrs[0]}</span>
                    </>
                  )}
                </p>
              </div>

              {intel.internetDb && (
                <div className="flex items-center gap-3 font-mono shrink-0">
                  <div className="bg-[#0D1015] border border-[#222B38] rounded-[3px] px-4 py-2.5 text-center">
                    <div className="text-[9px] text-[#8C96A6] uppercase">Open Ports</div>
                    <div className="text-xl font-bold text-[#34D399] tabular-nums">
                      {intel.internetDb.ports.length}
                    </div>
                  </div>
                  <div className="bg-[#0D1015] border border-[#222B38] rounded-[3px] px-4 py-2.5 text-center">
                    <div className="text-[9px] text-[#8C96A6] uppercase">CVEs</div>
                    <div
                      className={`text-xl font-bold tabular-nums ${
                        intel.internetDb.vulns.length > 0 ? 'text-[#FF5555]' : 'text-[#4ADE80]'
                      }`}
                    >
                      {intel.internetDb.vulns.length}
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-7 bg-[#11151C] border border-[#222B38] rounded-[4px] p-4 space-y-2 text-xs">
                <div className="text-[10px] font-mono uppercase tracking-wider text-[#8C96A6] pb-2 border-b border-[#222B38]">
                  Live Routing, Ownership &amp; Geolocation
                </div>
                {[
                  ['Autonomous System', intel.asn],
                  ['Organization', intel.org],
                  ['ISP', intel.isp],
                  ['Org Domain', intel.domain],
                  ['Routed BGP Prefix', intel.prefix],
                  ['Reverse DNS (PTR)', intel.reversePtrs.join(', ') || 'None'],
                  ['Abuse Contact(s)', intel.abuseContacts.join(', ') || 'Not listed in RIPE Stat'],
                  ['Location', `${intel.city}, ${intel.region}, ${intel.country} (${intel.countryCode})`],
                  ['Timezone', intel.timezone],
                  ['Coordinates', intel.coords],
                ].map(([k, v]) => (
                  <div key={k} className="flex items-start justify-between gap-4 py-1.5 border-b border-[#222B38]/45 last:border-b-0">
                    <span className="text-[#8C96A6] shrink-0">{k}</span>
                    <span className="font-mono text-[11px] text-[#E8EDF4] text-right tabular-nums break-all">{v}</span>
                  </div>
                ))}
              </div>

              <div className="lg:col-span-5 space-y-4">
                <div className="bg-[#11151C] border border-[#222B38] rounded-[4px] p-4 space-y-3">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-[#8C96A6] pb-2 border-b border-[#222B38]">
                    Shodan InternetDB (Weekly Public Index)
                  </div>
                  {intel.isPrivate ? (
                    <p className="text-xs text-[#8C96A6]">Private address — not indexed publicly.</p>
                  ) : !intel.internetDb || intel.internetDb.notIndexed ? (
                    <p className="text-xs font-mono text-[#4ADE80]">No open ports indexed by Shodan for this IP.</p>
                  ) : (
                    <div className="space-y-3">
                      <div className="flex flex-wrap gap-1.5 font-mono text-[11px]">
                        {intel.internetDb.ports.map((p, idx) => (
                          <span key={`${p}-${idx}`} className="px-2 py-0.5 bg-[#0D1015] border border-[#222B38] text-[#34D399] rounded-[2px] tabular-nums">
                            {p}/{PORT_SERVICE_NAMES[p]?.service ?? 'tcp'}
                          </span>
                        ))}
                      </div>
                      {intel.internetDb.tags.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 font-mono text-[10px]">
                          {intel.internetDb.tags.map((t, idx) => (
                            <span key={`${t}-${idx}`} className="px-2 py-0.5 bg-[#45D6FF]/10 border border-[#45D6FF]/35 text-[#45D6FF] rounded-[2px]">
                              #{t}
                            </span>
                          ))}
                        </div>
                      )}
                      {intel.internetDb.cpes.length > 0 && (
                        <div className="space-y-1 font-mono text-[10px] text-[#8C96A6]">
                          {intel.internetDb.cpes.slice(0, 5).map((c, idx) => (
                            <div key={`${c}-${idx}`} className="truncate text-[#E8EDF4]/85">{c}</div>
                          ))}
                        </div>
                      )}
                      {intel.internetDb.vulns.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-1">
                          {intel.internetDb.vulns.slice(0, 8).map((v, idx) => (
                            <button
                              key={`${v}-${idx}`}
                              type="button"
                              onClick={() => openTool('cve-lookup', v)}
                              className="px-1.5 py-0.5 text-[9px] font-mono bg-[#FF5555]/10 border border-[#FF5555]/35 text-[#FF5555] rounded-[2px] cursor-pointer hover:underline"
                            >
                              {v}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="pt-2 flex flex-wrap gap-2 border-t border-[#222B38]">
                    {!intel.isPrivate && (
                      <button
                        type="button"
                        onClick={() => openTool('port-scanner', intel.ip)}
                        className="flex-1 py-2 px-3 rounded-[3px] bg-[#0D1015] border border-[#222B38] hover:border-[#34D399]/55 text-[11px] font-mono text-[#E8EDF4] hover:text-[#34D399] inline-flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <span>Full Ports/CVEs</span>
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                    )}
                    {intel.prefix !== '—' && intel.version === 'IPv4' && (
                      <button
                        type="button"
                        onClick={() => openTool('ip-calculator', intel.prefix)}
                        className="flex-1 py-2 px-3 rounded-[3px] bg-[#0D1015] border border-[#222B38] hover:border-[#45D6FF]/55 text-[11px] font-mono text-[#E8EDF4] hover:text-[#45D6FF] inline-flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <span>Calc CIDR</span>
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                    )}
                    {!intel.isPrivate && (
                      <button
                        type="button"
                        onClick={() => openTool('network-diagnostics', intel.ip)}
                        className="flex-1 py-2 px-3 rounded-[3px] bg-[#0D1015] border border-[#222B38] hover:border-[#45D6FF]/55 text-[11px] font-mono text-[#E8EDF4] hover:text-[#45D6FF] inline-flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <span>Ping / Trace</span>
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Honestly grayed-out commercial abuse score widget */}
                <div className="bg-[#0D1015] border border-dashed border-[#222B38] rounded-[4px] p-3.5 opacity-60 space-y-1.5">
                  <div className="flex items-center justify-between text-[10px] font-mono text-[#8C96A6] uppercase">
                    <span className="inline-flex items-center gap-1.5">
                      <Lock className="w-3 h-3" />
                      AbuseIPDB / VPN Risk Score
                    </span>
                    <span className="px-1 border border-[#2C3645] rounded-[2px] text-[9px]">KEY REQ</span>
                  </div>
                  <p className="text-[11px] text-[#8C96A6] leading-snug">
                    Commercial VPN/proxy/abuse confidence scores require an authenticated API key. Check directly on{' '}
                    <a
                      href={`https://www.abuseipdb.com/check/${encodeURIComponent(intel.ip)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#45D6FF] underline"
                    >
                      abuseipdb.com
                    </a>
                    .
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </ToolShell>
  );
};
