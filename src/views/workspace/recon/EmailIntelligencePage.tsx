'use client';

import React, { useEffect, useState } from 'react';
import { ExternalLink, Lock, Play } from 'lucide-react';
import { useWorkbench } from '@/context/WorkbenchContext';
import { ToolShell } from '@/components/tool/ToolShell';
import { ScanProgress } from '@/components/ui/ScanProgress';
import { EmptyState } from '@/components/ui/EmptyState';
import { ApiErrorBanner } from '@/components/ui/ApiErrorBanner';
import { LiveEmailIntel, fetchEmailIntelligence } from '@/lib/api/publicSources';

export const EmailIntelligencePage: React.FC = () => {
  const { consumePivot, logActivity, openTool, pushToast } = useWorkbench();
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [report, setReport] = useState<LiveEmailIntel | null>(null);

  const run = async (val?: string) => {
    const q = (val ?? email).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(q)) {
      pushToast('Enter a valid email address format', 'warn');
      return;
    }
    setEmail(q);
    setError('');
    setLoading(true);
    const t0 = performance.now();
    try {
      const res = await fetchEmailIntelligence(q);
      setReport(res);
      logActivity({
        toolId: 'email-intelligence',
        target: q,
        result: `Score ${res.deliverabilityScore}/100 · ${res.disposable ? 'DISPOSABLE' : `DMARC ${res.dmarcPolicy}`}`,
        status: res.disposable ? 'alert' : res.deliverabilityScore < 60 ? 'warn' : 'ok',
        durationMs: Math.round(performance.now() - t0),
      });
    } catch (err) {
      setReport(null);
      setError(err instanceof Error ? err.message : 'Email analysis failed.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const pv = consumePivot('email-intelligence');
    if (pv) void run(pv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <ToolShell toolId="email-intelligence" onReset={() => { setEmail(''); setReport(null); setError(''); }}>
      <div className="space-y-5">
        <form
          onSubmit={(e) => { e.preventDefault(); void run(); }}
          className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 flex flex-col sm:flex-row gap-2.5"
        >
          <input
            type="text"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email address (e.g. security@cloudflare.com, test@mailinator.com)"
            className="flex-1 bg-[#030404] border border-[#1F2A23] rounded-[3px] px-3.5 py-2.5 text-sm font-mono text-[#E6F0E8]"
          />
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#A3FF6F] hover:bg-[#b8ff8f] disabled:opacity-50 text-[#030404] font-mono text-xs font-semibold rounded-[3px] cursor-pointer shrink-0"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>{loading ? 'Analyzing...' : 'Analyze Live'}</span>
          </button>
        </form>

        {loading && <ScanProgress label={`Querying MX, SPF, DMARC, MTA-STS, Mailcheck.ai & Gravatar for ${email}...`} />}
        {!loading && error && <ApiErrorBanner message={error} onRetry={() => void run()} />}

        {!loading && !error && !report && (
          <EmptyState
            icon="MailSearch"
            title="Live Email Posture & Domain Authentication Audit"
            description="Verifies disposable/spam domain reputation via Mailcheck.ai & Kickbox, live MX/Null-MX, RFC 7208 SPF lookup limit, DMARC, MTA-STS, and SHA-256 Gravatar profiles."
            samples={[
              { label: 'security@cloudflare.com', value: 'security@cloudflare.com' },
              { label: 'security@github.com', value: 'security@github.com' },
              { label: 'temp@mailinator.com (disposable)', value: 'temp@mailinator.com' },
            ]}
            onSelectSample={(v) => void run(v)}
          />
        )}

        {!loading && report && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between pb-2 border-b border-[#1F2A23]">
                <span className="text-[10px] font-mono uppercase tracking-wider text-[#84958B]">
                  Live Deliverability &amp; Auth ({report.sources.join(' · ')})
                </span>
                <span className={`text-xs font-mono font-bold tabular-nums ${report.disposable ? 'text-[#FF5555]' : report.deliverabilityScore >= 75 ? 'text-[#A3FF6F]' : 'text-[#F5C451]'}`}>
                  {report.deliverabilityScore}/100
                </span>
              </div>
              {[
                ['Address', report.email],
                ['Role-based Alias', report.roleBased ? 'YES (shared role inbox)' : 'No'],
                ['Disposable Domain', report.disposable ? 'YES — THROWAWAY' : 'No'],
                ...(report.spam !== null ? [['Spam Flag (Mailcheck)', report.spam ? 'YES' : 'No']] : []),
                ...(report.domainAgeDays !== null ? [['Domain Age', `${report.domainAgeDays.toLocaleString()} days`]] : []),
                ['MX Records', report.nullMx ? 'Null-MX (0 .) — refuses mail' : report.mxRecords.map((m) => `${m.priority ?? ''} ${m.host}`.trim()).join(', ') || 'None'],
                ['SPF Record', report.spfRecord ?? 'Missing'],
                ...(report.spfAnalysis ? [['SPF Lookups (RFC 7208)', `${report.spfAnalysis.estimatedLookups}/10 · ${report.spfAnalysis.policy}`]] : []),
                ['DMARC Policy', report.dmarcRecord ? `${report.dmarcPolicy.toUpperCase()} (${report.dmarcRecord})` : 'Missing'],
                ['MTA-STS', report.mtaSts ?? 'Not published'],
                ['Gravatar Profile', report.gravatar.found ? `${report.gravatar.displayName || 'Found'}` : 'Not found'],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3 py-1.5 border-b border-[#1F2A23]/45 last:border-b-0">
                  <span className="text-[#84958B] shrink-0">{k}</span>
                  <span className="font-mono text-[11px] text-[#E6F0E8] text-right break-all">{v}</span>
                </div>
              ))}
            </div>

            <div className="lg:col-span-5 space-y-4">
              {report.gravatar.found && report.gravatar.profileUrl && (
                <div className="bg-[#0C100E] border border-[#A3FF6F]/35 rounded-[4px] p-4 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[10px] font-mono text-[#A3FF6F] uppercase">Public Gravatar Found</div>
                    <div className="text-sm font-medium text-[#E6F0E8] mt-0.5">{report.gravatar.displayName || report.local}</div>
                  </div>
                  <a href={report.gravatar.profileUrl} target="_blank" rel="noopener noreferrer" className="text-xs font-mono text-[#45D6FF] hover:underline inline-flex items-center gap-1">
                    View <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              )}

              {/* Grayed-out paid HIBP email breach panel */}
              <div className="bg-[#080A09] border border-dashed border-[#1F2A23] rounded-[4px] p-4 opacity-60 space-y-2">
                <div className="flex items-center justify-between text-[10px] font-mono text-[#84958B] uppercase">
                  <span className="inline-flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5" />
                    Email Breach History (HIBP v3)
                  </span>
                  <span className="px-1.5 py-0.5 border border-[#2A362E] rounded-[2px] text-[9px]">PAID API</span>
                </div>
                <p className="text-xs text-[#84958B] leading-relaxed">
                  Searching an email address against breach corpuses requires a paid Have I Been Pwned API key. No fake breaches are shown here.
                </p>
                <div className="flex flex-wrap gap-2 pt-1 font-mono text-[11px]">
                  <a
                    href="https://haveibeenpwned.com/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[#45D6FF] hover:underline inline-flex items-center gap-1"
                  >
                    haveibeenpwned.com <ExternalLink className="w-3 h-3" />
                  </a>
                  <span className="text-[#2A362E]">·</span>
                  <button
                    type="button"
                    onClick={() => openTool('breach-lookup')}
                    className="text-[#84958B] hover:text-[#E6F0E8] underline cursor-pointer"
                  >
                    Details
                  </button>
                </div>
              </div>

              <div className="bg-[#080A09] border border-[#1F2A23] rounded-[4px] p-3.5 text-[11px] font-mono text-[#84958B]">
                Note: Browsers cannot perform raw port-25 SMTP <code className="text-[#E6F0E8]">RCPT TO</code> handshakes, so individual inbox existence cannot be verified client-side.
              </div>
            </div>
          </div>
        )}
      </div>
    </ToolShell>
  );
};
