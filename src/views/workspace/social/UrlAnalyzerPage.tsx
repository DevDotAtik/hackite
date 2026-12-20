'use client';

import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Globe, Play, ShieldAlert } from 'lucide-react';
import { useWorkbench } from '@/context/WorkbenchContext';
import { ToolShell } from '@/components/tool/ToolShell';
import { CopyButton } from '@/components/ui/CopyButton';
import { EmptyState } from '@/components/ui/EmptyState';
import { ApiErrorBanner } from '@/components/ui/ApiErrorBanner';
import { UrlAnalysisResult, analyzeUrl } from '@/lib/security/analyzers';
import { fetchRdap, queryDoH, queryDoHWithFailover } from '@/lib/api/publicSources';

export const UrlAnalyzerPage: React.FC = () => {
  const { consumePivot, logActivity, saveInvestigation, pushToast } = useWorkbench();
  const [rawUrl, setRawUrl] = useState('');
  const [analysis, setAnalysis] = useState<UrlAnalysisResult | null>(null);
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveCheck, setLiveCheck] = useState<{
    resolvedIps: string[];
    cfMalwareBlocked: boolean;
    domainAgeDays: number | null;
    createdDate: string;
    registrar: string;
    note?: string;
  } | null>(null);

  const runAnalyze = (val?: string) => {
    const q = (val ?? rawUrl).trim();
    if (!q) {
      pushToast('Paste a URL to inspect', 'warn');
      return;
    }
    setRawUrl(q);
    setLiveCheck(null);
    // Support refanging defanged input automatically
    const refanged = q
      .replace(/^hxxps:\/\//i, 'https://')
      .replace(/^hxxp:\/\//i, 'http://')
      .replace(/\[\.\]/g, '.');
    const res = analyzeUrl(refanged);
    setAnalysis(res);
    if (res.valid) {
      logActivity({
        toolId: 'url-analyzer',
        target: res.hostname,
        result: `Score ${res.riskScore}/100 · ${res.verdict}`,
        status: res.verdict === 'HIGH RISK' ? 'alert' : res.verdict === 'SUSPICIOUS' ? 'warn' : 'ok',
        durationMs: 3,
      });
    }
  };

  const runLiveEnrich = async () => {
    if (!analysis?.valid || !analysis.hostname) return;
    setLiveLoading(true);
    try {
      const host = analysis.hostname;
      const parts = host.split('.');
      const apex = parts.length >= 2 ? parts.slice(-2).join('.') : host;
      const [dnsRes, cfSecRes, rdapRes] = await Promise.allSettled([
        queryDoHWithFailover(host, 'A'),
        queryDoH(host, 'A', 'cloudflare-sec'),
        fetchRdap(apex),
      ]);
      const resolvedIps =
        dnsRes.status === 'fulfilled'
          ? dnsRes.value.records.filter((r) => r.type === 'A' || r.type === 'CNAME').map((r) => r.value)
          : [];
      const secIps =
        cfSecRes.status === 'fulfilled' ? cfSecRes.value.records.map((r) => r.value) : [];
      // Cloudflare 1.1.1.2 returns 0.0.0.0 when blocking known malware/phishing domains
      const cfMalwareBlocked = secIps.includes('0.0.0.0') || secIps.includes('::');
      const rdap = rdapRes.status === 'fulfilled' ? rdapRes.value : null;
      setLiveCheck({
        resolvedIps,
        cfMalwareBlocked,
        domainAgeDays: rdap?.domainAgeDays ?? null,
        createdDate: rdap?.createdDate ?? '—',
        registrar: rdap?.registrar ?? 'Unavailable',
        note: 'Only hostname queried via DoH/RDAP — the full URL path & query string were never fetched.',
      });
    } finally {
      setLiveLoading(false);
    }
  };

  useEffect(() => {
    const pv = consumePivot('url-analyzer');
    if (pv) runAnalyze(pv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <ToolShell
      toolId="url-analyzer"
      onReset={() => {
        setRawUrl('');
        setAnalysis(null);
        setLiveCheck(null);
      }}
      canSave={Boolean(analysis?.valid)}
      onSave={() => {
        if (!analysis?.valid) return;
        saveInvestigation({
          toolId: 'url-analyzer',
          target: analysis.defanged,
          summary: `Risk ${analysis.riskScore}/100 (${analysis.verdict})${
            liveCheck?.domainAgeDays !== null && liveCheck?.domainAgeDays !== undefined
              ? ` · Domain age: ${liveCheck.domainAgeDays}d`
              : ''
          }`,
          severity:
            analysis.verdict === 'HIGH RISK' || liveCheck?.cfMalwareBlocked
              ? 'alert'
              : analysis.verdict === 'SUSPICIOUS'
              ? 'warn'
              : 'ok',
        });
      }}
    >
      <div className="space-y-5">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            runAnalyze();
          }}
          className="bg-[#11151C] border border-[#222B38] rounded-[4px] p-4 space-y-2.5"
        >
          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              value={rawUrl}
              onChange={(e) => setRawUrl(e.target.value)}
              placeholder="Paste raw or defanged URL (hxxps://...[.]...) — parsed offline, never opened"
              className="flex-1 bg-[#07080B] border border-[#222B38] focus:border-[#34D399]/60 rounded-[3px] px-3.5 py-2.5 text-sm font-mono text-[#E8EDF4]"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#34D399] hover:bg-[#6EE7B7] text-[#07080B] font-mono text-xs font-semibold rounded-[3px] cursor-pointer shrink-0"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Analyze URL</span>
            </button>
          </div>
          <p className="text-[10px] font-mono text-[#8C96A6]">
            Offline by default. Optional live check queries ONLY the hostname via Cloudflare 1.1.1.2 malware DNS &amp; RDAP domain age.
          </p>
        </form>

        {!analysis && (
          <EmptyState
            icon="Link2"
            title="Offline URL Anatomy + Optional Live Threat/Age Check"
            description="Inspects protocol, @ userinfo tricks, Punycode IDNs, subdomain nesting, suspicious query params, double extensions, and generates defanged links."
            samples={[
              {
                label: 'Phishing lure (.xyz)',
                value:
                  'http://login.microsoft.okta-verify.acme-auth-reset.xyz:8080/signin/Invoice_Q2.pdf.exe?redirect=https://evil-relay.top/steal',
              },
              {
                label: 'Punycode + @ trick',
                value: 'https://apple.com@xn--pple-43d.support/verify?next=https://185.220.101.44',
              },
              {
                label: 'Clean URL (GitHub)',
                value: 'https://docs.github.com/en/code-security/dependabot?ref=nav',
              },
            ]}
            onSelectSample={(v) => runAnalyze(v)}
          />
        )}

        {analysis && !analysis.valid && (
          <ApiErrorBanner message={analysis.error ?? 'Invalid URL'} />
        )}

        {analysis && analysis.valid && (
          <div className="space-y-4">
            <div className="bg-[#11151C] border border-[#222B38] rounded-[4px] p-5 corner-brackets space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <span className="text-[10px] font-mono uppercase tracking-wider text-[#8C96A6]">
                    DEFANGED SAFE REPRESENTATION
                  </span>
                  <div className="flex flex-wrap items-center gap-2 mt-1">
                    <code className="text-xs sm:text-sm font-mono text-[#45D6FF] break-all">
                      {analysis.defanged}
                    </code>
                    <CopyButton value={analysis.defanged} label="Copy Defanged" />
                    <button
                      type="button"
                      onClick={() => void runLiveEnrich()}
                      disabled={liveLoading}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-mono border border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF] hover:bg-[#45D6FF]/20 rounded-[2px] cursor-pointer disabled:opacity-50"
                    >
                      <Globe className="w-3 h-3" />
                      <span>{liveLoading ? 'Checking...' : 'Check Live DNS & Age'}</span>
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0 self-start sm:self-auto">
                  <div className="text-right font-mono">
                    <div className="text-[10px] text-[#8C96A6]">RISK SCORE</div>
                    <div
                      className={`text-xl font-bold tabular-nums ${
                        analysis.verdict === 'HIGH RISK'
                          ? 'text-[#FF5555]'
                          : analysis.verdict === 'SUSPICIOUS'
                          ? 'text-[#F5C451]'
                          : 'text-[#34D399]'
                      }`}
                    >
                      {analysis.riskScore}/100
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-1.5 text-[11px] font-mono font-semibold rounded-[2px] border ${
                      analysis.verdict === 'HIGH RISK'
                        ? 'text-[#FF5555] border-[#FF5555]/45 bg-[#FF5555]/10'
                        : analysis.verdict === 'SUSPICIOUS'
                        ? 'text-[#F5C451] border-[#F5C451]/45 bg-[#F5C451]/10'
                        : 'text-[#34D399] border-[#34D399]/45 bg-[#34D399]/10'
                    }`}
                  >
                    {analysis.verdict}
                  </span>
                </div>
              </div>

              {liveCheck && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-[#222B38] font-mono text-[11px]">
                  <div className="bg-[#0D1015] border border-[#222B38] rounded-[3px] p-2.5">
                    <div className="text-[9px] text-[#8C96A6] uppercase">Live DNS A/CNAME</div>
                    <div className="text-[#45D6FF] mt-0.5 truncate">
                      {liveCheck.resolvedIps.join(', ') || 'NXDOMAIN / unresolved'}
                    </div>
                  </div>
                  <div className={`border rounded-[3px] p-2.5 ${liveCheck.cfMalwareBlocked ? 'bg-[#FF5555]/10 border-[#FF5555]/50 text-[#FF5555]' : 'bg-[#0D1015] border-[#222B38] text-[#4ADE80]'}`}>
                    <div className="text-[9px] text-[#8C96A6] uppercase">Cloudflare 1.1.1.2 Filter</div>
                    <div className="mt-0.5 font-semibold">
                      {liveCheck.cfMalwareBlocked ? 'BLOCKED (0.0.0.0 — MALWARE)' : 'Not blocked'}
                    </div>
                  </div>
                  <div className="bg-[#0D1015] border border-[#222B38] rounded-[3px] p-2.5">
                    <div className="text-[9px] text-[#8C96A6] uppercase">RDAP Domain Age</div>
                    <div className={`mt-0.5 ${liveCheck.domainAgeDays !== null && liveCheck.domainAgeDays < 30 ? 'text-[#FF5555] font-semibold' : 'text-[#E8EDF4]'}`}>
                      {liveCheck.domainAgeDays !== null
                        ? `${liveCheck.domainAgeDays.toLocaleString()} days (${liveCheck.createdDate})`
                        : 'Not returned'}
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-5 space-y-4">
                <div className="bg-[#11151C] border border-[#222B38] rounded-[4px] p-4 space-y-2 text-xs">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-[#8C96A6] pb-2 border-b border-[#222B38]">
                    Parsed Structure
                  </div>
                  {[
                    ['Scheme', analysis.protocol],
                    ['Userinfo (@)', analysis.username || '—'],
                    ['Hostname', analysis.hostname],
                    ['Subdomains', analysis.subdomains.length ? analysis.subdomains.join(' . ') : '—'],
                    ['TLD / Type', `.${analysis.tld}`],
                    ['Port', analysis.port],
                    ['Path', analysis.pathname],
                    ['Fragment (#)', analysis.hash || '—'],
                  ].map(([k, v]) => (
                    <div key={k} className="flex items-start justify-between gap-3 py-1.5 border-b border-[#222B38]/45 last:border-b-0">
                      <span className="text-[#8C96A6] shrink-0">{k}</span>
                      <span className="font-mono text-[11px] text-[#E8EDF4] text-right break-all">{v}</span>
                    </div>
                  ))}
                </div>

                {analysis.params.length > 0 && (
                  <div className="bg-[#11151C] border border-[#222B38] rounded-[4px] p-4 space-y-2">
                    <div className="text-[10px] font-mono uppercase tracking-wider text-[#8C96A6] pb-2 border-b border-[#222B38]">
                      Query Parameters ({analysis.params.length})
                    </div>
                    <div className="space-y-2 font-mono text-[11px]">
                      {analysis.params.map((p, idx) => (
                        <div
                          key={`${p.key}-${idx}`}
                          className={`p-2 rounded-[3px] border break-all ${
                            p.suspicious ? 'bg-[#F5C451]/10 border-[#F5C451]/40' : 'bg-[#0D1015] border-[#222B38]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[#45D6FF]">{p.key}</span>
                            {p.suspicious && <span className="text-[9px] text-[#F5C451] uppercase">REVIEW</span>}
                          </div>
                          <div className="text-[#E8EDF4] mt-0.5">{p.value}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="lg:col-span-7 bg-[#11151C] border border-[#222B38] rounded-[4px] overflow-hidden">
                <div className="px-4 py-2.5 border-b border-[#222B38] bg-[#0D1015] flex items-center justify-between text-[10px] font-mono uppercase tracking-wider">
                  <span className="text-[#E8EDF4]">Suspicious Indicator Checklist</span>
                  <span className="text-[#8C96A6]">
                    {analysis.indicators.filter((i) => i.severity === 'alert').length} alerts ·{' '}
                    {analysis.indicators.filter((i) => i.severity === 'warn').length} warnings
                  </span>
                </div>
                <div className="divide-y divide-[#222B38]/60">
                  {analysis.indicators.map((ind) => (
                    <div key={ind.id} className="p-3.5 flex items-start gap-3">
                      {ind.severity === 'alert' ? (
                        <ShieldAlert className="w-4 h-4 text-[#FF5555] shrink-0 mt-0.5" />
                      ) : ind.severity === 'warn' ? (
                        <AlertTriangle className="w-4 h-4 text-[#F5C451] shrink-0 mt-0.5" />
                      ) : (
                        <CheckCircle2 className="w-4 h-4 text-[#4ADE80] shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-[#E8EDF4]">{ind.label}</span>
                          <span
                            className={`text-[9px] font-mono uppercase px-1.5 py-0.5 rounded-[2px] border shrink-0 ${
                              ind.severity === 'alert'
                                ? 'text-[#FF5555] border-[#FF5555]/40 bg-[#FF5555]/10'
                                : ind.severity === 'warn'
                                ? 'text-[#F5C451] border-[#F5C451]/40 bg-[#F5C451]/10'
                                : 'text-[#4ADE80] border-[#4ADE80]/30 bg-[#4ADE80]/10'
                            }`}
                          >
                            {ind.severity}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#8C96A6] mt-0.5 leading-relaxed">{ind.detail}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </ToolShell>
  );
};
