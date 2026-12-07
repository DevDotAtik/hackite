'use client';

import React, { useEffect, useState } from 'react';
import { AlertTriangle, ArrowUpRight, ExternalLink, Play, Radar } from 'lucide-react';
import { useWorkbench } from '@/context/WorkbenchContext';
import { ToolShell } from '@/components/tool/ToolShell';
import { CopyButton } from '@/components/ui/CopyButton';
import { ScanProgress } from '@/components/ui/ScanProgress';
import { EmptyState } from '@/components/ui/EmptyState';
import {
  LiveSubdomainRow,
  fetchSubdomainsLive,
  isIpv4,
  normalizeDomain,
  probeCommonSubdomainsDoH,
  queryDoHWithFailover,
} from '@/lib/api/publicSources';

export const SubdomainFinderPage: React.FC = () => {
  const { consumePivot, logActivity, openTool, pushToast } = useWorkbench();
  const [domain, setDomain] = useState('');
  const [loading, setLoading] = useState(false);
  const [probing, setProbing] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [rows, setRows] = useState<LiveSubdomainRow[] | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [sources, setSources] = useState<string[]>([]);

  const mergeRows = (existing: LiveSubdomainRow[], incoming: LiveSubdomainRow[]): LiveSubdomainRow[] => {
    const map = new Map<string, LiveSubdomainRow>();
    for (const r of existing) map.set(r.subdomain, { ...r });
    for (const r of incoming) {
      const prev = map.get(r.subdomain);
      if (prev) {
        if (prev.ip === '—' && r.ip !== '—') prev.ip = r.ip;
        if (!prev.source.includes(r.source)) prev.source = `${prev.source} + ${r.source}`;
      } else {
        map.set(r.subdomain, { ...r });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.subdomain.localeCompare(b.subdomain));
  };

  const run = async (val?: string) => {
    const dom = normalizeDomain(val ?? domain);
    if (!dom || !dom.includes('.')) {
      pushToast('Enter a valid root domain', 'warn');
      return;
    }
    setDomain(dom);
    setLoading(true);
    setWarnings([]);
    const t0 = performance.now();
    try {
      const res = await fetchSubdomainsLive(dom);
      setRows(res.rows);
      setWarnings(res.warnings);
      setSources(res.sources);
      logActivity({
        toolId: 'subdomain-finder',
        target: dom,
        result: `${res.rows.length} subdomains (${res.sources.join(' + ') || 'none'})`,
        status: res.rows.length > 0 ? 'ok' : 'info',
        durationMs: Math.round(performance.now() - t0),
      });
    } finally {
      setLoading(false);
    }
  };

  const runCommonProbe = async () => {
    const dom = normalizeDomain(domain);
    if (!dom) return;
    setProbing(true);
    try {
      const hits = await probeCommonSubdomainsDoH(dom);
      setRows((prev) => mergeRows(prev ?? [], hits));
      setSources((prev) => Array.from(new Set([...prev, 'Live DoH Probe'])));
      pushToast(`DoH probe resolved ${hits.length} common hosts`, 'success');
    } finally {
      setProbing(false);
    }
  };

  const resolveMissingIps = async () => {
    if (!rows) return;
    const missing = rows.filter((r) => r.ip === '—').slice(0, 25);
    if (missing.length === 0) {
      pushToast('All visible hosts already have IPs', 'info');
      return;
    }
    setResolving(true);
    try {
      const updates = new Map<string, string>();
      for (let i = 0; i < missing.length; i += 6) {
        const batch = missing.slice(i, i + 6);
        await Promise.allSettled(
          batch.map(async (item) => {
            const ans = await queryDoHWithFailover(item.subdomain, 'A');
            const rec = ans.records.find((r) => r.type === 'A' || r.type === 'CNAME');
            updates.set(item.subdomain, rec ? rec.value : 'NXDOMAIN');
          })
        );
      }
      setRows((prev) =>
        (prev ?? []).map((r) => (updates.has(r.subdomain) ? { ...r, ip: updates.get(r.subdomain)! } : r))
      );
      pushToast(`Resolved ${updates.size} host(s) via DoH`, 'success');
    } finally {
      setResolving(false);
    }
  };

  useEffect(() => {
    const pv = consumePivot('subdomain-finder');
    if (pv) void run(pv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <ToolShell
      toolId="subdomain-finder"
      onReset={() => { setDomain(''); setRows(null); setWarnings([]); setSources([]); }}
      rightSlot={
        domain && (
          <a
            href={`https://crt.sh/?q=%25.${encodeURIComponent(normalizeDomain(domain))}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#1F2A23] bg-[#0C100E] text-[#45D6FF] hover:border-[#45D6FF]/50"
          >
            crt.sh history <ExternalLink className="w-3 h-3" />
          </a>
        )
      }
    >
      <div className="space-y-5">
        <form
          onSubmit={(e) => { e.preventDefault(); void run(); }}
          className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 space-y-2.5"
        >
          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              placeholder="Root domain (e.g. example.com, mozilla.org, hackerone.com)"
              className="flex-1 bg-[#030404] border border-[#1F2A23] rounded-[3px] px-3.5 py-2.5 text-sm font-mono text-[#E6F0E8]"
            />
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#A3FF6F] hover:bg-[#b8ff8f] disabled:opacity-50 text-[#030404] font-mono text-xs font-semibold rounded-[3px] cursor-pointer shrink-0"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>{loading ? 'Searching...' : 'Enumerate Live'}</span>
            </button>
          </div>
          <p className="text-[10px] font-mono text-[#84958B]">
            Queries unexpired CT logs (Cert Spotter, 10/hr free) + HackerTarget hostsearch (cached 15m). Add a 25-prefix live DoH scan if passive feeds rate-limit.
          </p>
        </form>

        {loading && <ScanProgress label={`Querying Cert Spotter CT & HackerTarget for *.${domain}...`} />}

        {warnings.length > 0 && (
          <div className="bg-[#F5C451]/10 border border-[#F5C451]/35 rounded-[4px] px-4 py-2.5 space-y-1 font-mono text-[11px] text-[#F5C451]">
            {warnings.map((w, i) => (
              <div key={i} className="flex items-start gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{w}</span>
              </div>
            ))}
          </div>
        )}

        {!loading && rows === null && (
          <EmptyState
            icon="GitBranch"
            title="Live Passive Subdomain Enumeration + DoH Probe"
            description="Discovers real subdomains from SSLMate Cert Spotter Certificate Transparency logs and HackerTarget, with optional live DNS resolution and 25-word prefix probing."
            samples={[
              { label: 'example.com', value: 'example.com' },
              { label: 'mozilla.org', value: 'mozilla.org' },
              { label: 'cloudflare.com', value: 'cloudflare.com' },
            ]}
            onSelectSample={(v) => void run(v)}
          />
        )}

        {!loading && rows !== null && (
          <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#1F2A23] bg-[#080A09] flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
              <span className="text-[#E6F0E8]">
                {rows.length} unique host{rows.length === 1 ? '' : 's'}
                {sources.length > 0 && <span className="text-[#84958B]"> · {sources.join(', ')}</span>}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void runCommonProbe()}
                  disabled={probing}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[10px] border border-[#A3FF6F]/40 bg-[#A3FF6F]/10 text-[#A3FF6F] rounded-[2px] cursor-pointer disabled:opacity-50"
                >
                  <Radar className="w-3 h-3" />
                  <span>{probing ? 'Probing 25...' : '+ Probe 25 Common (DoH)'}</span>
                </button>
                {rows.some((r) => r.ip === '—') && (
                  <button
                    type="button"
                    onClick={() => void resolveMissingIps()}
                    disabled={resolving}
                    className="px-2 py-1 text-[10px] border border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF] rounded-[2px] cursor-pointer disabled:opacity-50"
                  >
                    {resolving ? 'Resolving...' : 'Resolve IPs (DoH)'}
                  </button>
                )}
                {rows.length > 0 && (
                  <CopyButton value={rows.map((r) => r.subdomain).join('\n')} label="Copy Hostlist" />
                )}
              </div>
            </div>
            {rows.length === 0 ? (
              <div className="p-8 text-center font-mono text-xs text-[#84958B]">
                No subdomains returned by passive APIs. Try clicking &quot;+ Probe 25 Common (DoH)&quot; above.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse font-mono text-[11px] min-w-[560px]">
                  <thead>
                    <tr className="border-b border-[#1F2A23] text-[10px] text-[#84958B]">
                      <th className="py-2 px-4 font-normal">SUBDOMAIN</th>
                      <th className="py-2 px-3 font-normal">A / CNAME</th>
                      <th className="py-2 px-4 font-normal text-right">SOURCE</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1F2A23]/60">
                    {rows.map((r) => (
                      <tr key={r.subdomain} className="hover:bg-[#121815]">
                        <td className="py-2.5 px-4 text-[#E6F0E8]">
                          <button
                            type="button"
                            onClick={() => openTool('http-inspector', `https://${r.subdomain}`)}
                            className="hover:text-[#A3FF6F] inline-flex items-center gap-1 cursor-pointer"
                          >
                            {r.subdomain} <ArrowUpRight className="w-3 h-3 opacity-60" />
                          </button>
                        </td>
                        <td className="py-2.5 px-3 tabular-nums">
                          {isIpv4(r.ip) ? (
                            <button type="button" onClick={() => openTool('ip-lookup', r.ip)} className="text-[#45D6FF] hover:underline cursor-pointer">
                              {r.ip}
                            </button>
                          ) : (
                            <span className="text-[#84958B]">{r.ip}</span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-right text-[#84958B]">{r.source}</td>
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
