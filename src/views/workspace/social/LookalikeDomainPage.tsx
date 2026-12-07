'use client';

import React, { useState } from 'react';
import { Globe, Play } from 'lucide-react';
import { useWorkbench } from '@/context/WorkbenchContext';
import { ToolShell } from '@/components/tool/ToolShell';
import { CopyButton } from '@/components/ui/CopyButton';
import { EmptyState } from '@/components/ui/EmptyState';
import { LookalikeVariant, generateLookalikes } from '@/lib/security/analyzers';
import { verifyDomainResolvesDoH } from '@/lib/api/publicSources';

export const LookalikeDomainPage: React.FC = () => {
  const { logActivity, openTool, pushToast } = useWorkbench();
  const [domain, setDomain] = useState('github.com');
  const [submitted, setSubmitted] = useState('github.com');
  const [variants, setVariants] = useState<LookalikeVariant[]>(() => generateLookalikes('github.com'));
  const [checking, setChecking] = useState(false);
  const [progress, setProgress] = useState(0);

  const regenerate = (val: string) => {
    setDomain(val);
    setSubmitted(val);
    setVariants(generateLookalikes(val));
    setProgress(0);
  };

  const verifyAllLive = async () => {
    if (!variants.length || checking) return;
    setChecking(true);
    setProgress(0);
    const updated = [...variants];
    let done = 0;
    let liveHits = 0;
    for (let i = 0; i < updated.length; i += 5) {
      const slice = updated.slice(i, i + 5);
      const res = await Promise.all(slice.map((v) => verifyDomainResolvesDoH(v.domain)));
      res.forEach((r, idx) => {
        const targetIdx = i + idx;
        updated[targetIdx] = {
          ...updated[targetIdx],
          status: r.rcode === 'ERROR' ? 'ERROR' : r.resolves ? 'RESOLVES' : 'NXDOMAIN',
          ip: r.ip,
        };
        if (r.resolves) liveHits++;
        done++;
      });
      setVariants([...updated]);
      setProgress(Math.round((done / updated.length) * 100));
    }
    setChecking(false);
    logActivity({
      toolId: 'lookalike-domain',
      target: submitted,
      result: `${liveHits}/${updated.length} variants resolve in live DNS`,
      status: liveHits > 0 ? 'warn' : 'ok',
    });
    pushToast(`Verified ${updated.length} lookalikes via DoH (${liveHits} live)`, 'success');
  };

  return (
    <ToolShell
      toolId="lookalike-domain"
      onReset={() => {
        setDomain('');
        setSubmitted('');
        setVariants([]);
      }}
    >
      <div className="space-y-5">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            regenerate(domain);
          }}
          className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 flex flex-col sm:flex-row gap-2.5"
        >
          <input
            type="text"
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            placeholder="Protected brand domain (e.g. github.com, cloudflare.com)"
            className="flex-1 bg-[#030404] border border-[#1F2A23] rounded-[3px] px-3.5 py-2.5 text-sm font-mono text-[#E6F0E8]"
          />
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#080A09] border border-[#1F2A23] hover:border-[#A3FF6F]/55 text-[#E6F0E8] font-mono text-xs font-semibold rounded-[3px] cursor-pointer shrink-0"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Generate</span>
          </button>
          <button
            type="button"
            disabled={!variants.length || checking}
            onClick={() => void verifyAllLive()}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#A3FF6F] hover:bg-[#b8ff8f] disabled:opacity-50 text-[#030404] font-mono text-xs font-semibold rounded-[3px] cursor-pointer shrink-0"
          >
            <Globe className="w-3.5 h-3.5" />
            <span>{checking ? `Checking ${progress}%` : 'Verify Live DNS'}</span>
          </button>
        </form>

        {variants.length === 0 ? (
          <EmptyState
            icon="CopyCheck"
            title="Defensive Lookalike & Typosquatting Monitor"
            description="Generates homoglyph, transposition, omission, combo-squatting, and TLD-swap variants — then verifies which ones ACTUALLY resolve via Cloudflare/Google DoH."
            samples={[
              { label: 'github.com', value: 'github.com' },
              { label: 'cloudflare.com', value: 'cloudflare.com' },
            ]}
            onSelectSample={(v) => regenerate(v)}
          />
        ) : (
          <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#1F2A23] bg-[#080A09] flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
              <span className="text-[#E6F0E8]">
                {variants.length} variants for {submitted}
                {variants.some((v) => v.status === 'RESOLVES') && (
                  <span className="text-[#FF5555] ml-2">
                    ({variants.filter((v) => v.status === 'RESOLVES').length} live DNS hits)
                  </span>
                )}
              </span>
              <CopyButton value={variants.map((v) => v.domain).join('\n')} label="Copy Watchlist" />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse font-mono text-[11px] min-w-[600px]">
                <thead>
                  <tr className="border-b border-[#1F2A23] text-[10px] text-[#84958B]">
                    <th className="py-2 px-4 font-normal">VARIANT DOMAIN</th>
                    <th className="py-2 px-3 font-normal">TECHNIQUE</th>
                    <th className="py-2 px-3 font-normal">LIVE DNS STATUS</th>
                    <th className="py-2 px-3 font-normal">RESOLVED TO</th>
                    <th className="py-2 px-4 font-normal text-right">RISK</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1F2A23]/60">
                  {variants.map((v) => (
                    <tr key={v.domain} className="hover:bg-[#121815]">
                      <td className="py-2.5 px-4 text-[#E6F0E8]">
                        {v.status === 'RESOLVES' ? (
                          <button type="button" onClick={() => openTool('domain-lookup', v.domain)} className="text-[#E6F0E8] hover:text-[#45D6FF] hover:underline cursor-pointer">
                            {v.domain}
                          </button>
                        ) : (
                          v.domain
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-[#84958B]">{v.technique}</td>
                      <td className="py-2.5 px-3">
                        <span
                          className={
                            v.status === 'RESOLVES'
                              ? 'text-[#FF5555] font-semibold'
                              : v.status === 'NXDOMAIN'
                              ? 'text-[#4ADE80]'
                              : 'text-[#84958B]'
                          }
                        >
                          {v.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-[#45D6FF] tabular-nums truncate max-w-[170px]">
                        {v.ip ?? '—'}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <span
                          className={`px-1.5 py-0.5 text-[9px] rounded-[2px] border ${
                            v.risk === 'HIGH'
                              ? 'text-[#FF5555] border-[#FF5555]/40 bg-[#FF5555]/10'
                              : v.risk === 'MEDIUM'
                              ? 'text-[#F5C451] border-[#F5C451]/40 bg-[#F5C451]/10'
                              : 'text-[#45D6FF] border-[#45D6FF]/35 bg-[#45D6FF]/10'
                          }`}
                        >
                          {v.risk}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </ToolShell>
  );
};
