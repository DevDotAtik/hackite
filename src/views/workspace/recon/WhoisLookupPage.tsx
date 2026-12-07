'use client';

import React, { useEffect, useState } from 'react';
import { Play } from 'lucide-react';
import { useWorkbench } from '@/context/WorkbenchContext';
import { ToolShell } from '@/components/tool/ToolShell';
import { CopyButton } from '@/components/ui/CopyButton';
import { ScanProgress } from '@/components/ui/ScanProgress';
import { EmptyState } from '@/components/ui/EmptyState';
import { ApiErrorBanner } from '@/components/ui/ApiErrorBanner';
import { LiveRdapResult, fetchRdap } from '@/lib/api/publicSources';

export const WhoisLookupPage: React.FC = () => {
  const { consumePivot, logActivity, saveInvestigation, pushToast } = useWorkbench();
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState<LiveRdapResult | null>(null);

  const run = async (val?: string) => {
    const q = (val ?? query).trim();
    if (!q) {
      pushToast('Enter a domain, IP address, or ASN (e.g. AS13335)', 'warn');
      return;
    }
    setQuery(q);
    setError('');
    setLoading(true);
    const t0 = performance.now();
    try {
      const res = await fetchRdap(q);
      setData(res);
      const ms = Math.round(performance.now() - t0);
      logActivity({
        toolId: 'whois-lookup',
        target: res.query,
        result: `${res.registrar !== '—' ? res.registrar : res.networkName ?? res.handle}${res.expiresDate !== '—' ? ` · exp ${res.expiresDate}` : ''}`,
        status: 'ok',
        durationMs: ms,
      });
    } catch (err) {
      setData(null);
      setError(err instanceof Error ? err.message : 'RDAP query failed.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const pv = consumePivot('whois-lookup');
    if (pv) void run(pv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <ToolShell
      toolId="whois-lookup"
      onReset={() => { setQuery(''); setData(null); setError(''); }}
      canSave={Boolean(data)}
      onSave={() =>
        data &&
        saveInvestigation({
          toolId: 'whois-lookup',
          target: data.query,
          summary: `${data.objectClass.toUpperCase()} RDAP · ${data.registrar} · created ${data.createdDate} · expires ${data.expiresDate}`,
          severity: 'ok',
        })
      }
    >
      <div className="space-y-5">
        <form
          onSubmit={(e) => { e.preventDefault(); void run(); }}
          className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 flex flex-col sm:flex-row gap-2.5"
        >
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Domain (github.com, github.io, web.dev), IP (1.1.1.1), or ASN (AS13335)"
            className="flex-1 bg-[#030404] border border-[#1F2A23] rounded-[3px] px-3.5 py-2.5 text-sm font-mono text-[#E6F0E8]"
          />
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#A3FF6F] hover:bg-[#b8ff8f] disabled:opacity-50 text-[#030404] font-mono text-xs font-semibold rounded-[3px] cursor-pointer shrink-0"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>{loading ? 'Querying...' : 'Query RDAP'}</span>
          </button>
        </form>

        {loading && <ScanProgress label={`Querying authoritative RDAP registry for ${query}...`} />}

        {!loading && error && (
          <ApiErrorBanner
            message={error}
            hint="RDAP is the official JSON-over-HTTPS successor to port-43 WHOIS. A few country-code TLDs omit browser CORS headers — open client.rdap.org directly for those."
            onRetry={() => void run()}
            externalUrl={`https://client.rdap.org/?type=domain&object=${encodeURIComponent(query)}`}
            externalLabel="client.rdap.org"
          />
        )}

        {!loading && !error && !data && (
          <EmptyState
            icon="FileSearch"
            title="Live ICANN RDAP Registration Lookup"
            description="Supports gTLDs (.com, .net, .org), direct Identity Digital (.io, .ai, .me, .sh) & Google Registry (.dev, .app), IP allocations (ARIN/RIPE/APNIC), and AS numbers."
            samples={[
              { label: 'github.com', value: 'github.com' },
              { label: 'github.io (.io direct)', value: 'github.io' },
              { label: 'linear.app', value: 'linear.app' },
              { label: '1.1.1.1 (IP)', value: '1.1.1.1' },
              { label: 'AS13335 (ASN)', value: 'AS13335' },
            ]}
            onSelectSample={(v) => void run(v)}
          />
        )}

        {!loading && data && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-5 bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 space-y-2 text-xs">
              <div className="text-[10px] font-mono uppercase tracking-wider text-[#84958B] pb-2 border-b border-[#1F2A23]">
                {data.objectClass.toUpperCase()} Registration Summary
              </div>
              {[
                ['Object', data.query.toUpperCase()],
                ['Handle', data.handle],
                ...(data.networkName ? [['Network Name', data.networkName]] : []),
                ...(data.cidr ? [['CIDR / Range', data.cidr]] : []),
                ...(data.country ? [['Country', data.country]] : []),
                ['Registrar / Org', data.registrar],
                ['Abuse Email', data.abuseEmail],
                ['Created', data.createdDate],
                ['Updated', data.updatedDate],
                ['Expires', data.daysUntilExpiry !== null ? `${data.expiresDate} (${data.daysUntilExpiry}d)` : data.expiresDate],
                ...(data.domainAgeDays !== null ? [['Age', `${data.domainAgeDays.toLocaleString()} days`]] : []),
                ...(data.dnssecSigned !== null ? [['DNSSEC', data.dnssecSigned ? 'signedDelegation' : 'unsigned']] : []),
                ...(data.nameservers.length ? [['Nameservers', data.nameservers.join(', ')]] : []),
                ...(data.statusFlags.length ? [['EPP Status', data.statusFlags.join(', ')]] : []),
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3 py-1.5 border-b border-[#1F2A23]/45 last:border-b-0">
                  <span className="text-[#84958B] shrink-0">{k}</span>
                  <span className="font-mono text-[11px] text-[#E6F0E8] text-right break-all">{v}</span>
                </div>
              ))}
            </div>
            <div className="lg:col-span-7 bg-[#030404] border border-[#1F2A23] rounded-[4px] overflow-hidden">
              <div className="px-4 py-2 border-b border-[#1F2A23] bg-[#0C100E] flex items-center justify-between gap-2">
                <span className="text-[10px] font-mono text-[#84958B] truncate">{data.sourceUrl}</span>
                <CopyButton value={data.rawJson} label="Copy JSON" />
              </div>
              <pre className="p-4 font-mono text-[11px] text-[#E6F0E8] overflow-x-auto leading-relaxed max-h-[460px]">
                {data.rawJson}
              </pre>
            </div>
          </div>
        )}
      </div>
    </ToolShell>
  );
};
