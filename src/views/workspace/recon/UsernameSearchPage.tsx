'use client';

import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, ExternalLink, Lock, Play, XCircle } from 'lucide-react';
import { useWorkbench } from '@/context/WorkbenchContext';
import { ToolShell } from '@/components/tool/ToolShell';
import { ScanProgress } from '@/components/ui/ScanProgress';
import { EmptyState } from '@/components/ui/EmptyState';
import {
  LiveUsernameResult,
  MANUAL_USERNAME_PLATFORMS,
  checkUsernamesLive,
} from '@/lib/api/publicSources';

export const UsernameSearchPage: React.FC = () => {
  const { logActivity, pushToast } = useWorkbench();
  const [handle, setHandle] = useState('');
  const [onlyFound, setOnlyFound] = useState(false);
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<LiveUsernameResult[] | null>(null);

  const run = async (val?: string) => {
    const q = (val ?? handle).trim().replace(/^@/, '');
    if (!q) {
      pushToast('Enter a username handle', 'warn');
      return;
    }
    setHandle(q);
    setLoading(true);
    const t0 = performance.now();
    try {
      const res = await checkUsernamesLive(q);
      setResults(res);
      const hits = res.filter((r) => r.status === 'found').length;
      logActivity({
        toolId: 'username-search',
        target: `@${q}`,
        result: `${hits}/${res.length} live matches`,
        status: 'info',
        durationMs: Math.round(performance.now() - t0),
      });
    } finally {
      setLoading(false);
    }
  };

  const shown = results ? (onlyFound ? results.filter((r) => r.status === 'found') : results) : [];

  return (
    <ToolShell toolId="username-search" onReset={() => { setHandle(''); setResults(null); }}>
      <div className="space-y-5">
        <form
          onSubmit={(e) => { e.preventDefault(); void run(); }}
          className="bg-[#11151C] border border-[#222B38] rounded-[4px] p-4 flex flex-col sm:flex-row gap-2.5"
        >
          <input
            type="text"
            value={handle}
            onChange={(e) => setHandle(e.target.value)}
            placeholder="Username or handle (e.g. torvalds, sindresorhus, pg)"
            className="flex-1 bg-[#07080B] border border-[#222B38] rounded-[3px] px-3.5 py-2.5 text-sm font-mono text-[#E8EDF4]"
          />
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#34D399] hover:bg-[#6EE7B7] disabled:opacity-50 text-[#07080B] font-mono text-xs font-semibold rounded-[3px] cursor-pointer shrink-0"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>{loading ? 'Checking 11...' : 'Search Live'}</span>
          </button>
        </form>

        {loading && <ScanProgress label={`Checking 11 public CORS-open APIs for @${handle}...`} />}

        {!loading && !results && (
          <EmptyState
            icon="UserSearch"
            title="Live Cross-Platform Handle Lookup (11 Open APIs)"
            description="Directly queries GitHub, GitLab, Codeberg, npm, DEV Community, Hacker News, Bluesky, infosec.exchange, Mastodon.social, Wikipedia, and Lichess — no login or key."
            samples={[
              { label: 'torvalds', value: 'torvalds' },
              { label: 'sindresorhus', value: 'sindresorhus' },
              { label: 'troyhunt', value: 'troyhunt' },
            ]}
            onSelectSample={(v) => void run(v)}
          />
        )}

        {!loading && results && (
          <div className="space-y-5">
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="text-[#34D399]">
                {results.filter((r) => r.status === 'found').length} of {results.length} open APIs matched @{handle}
              </span>
              <button
                type="button"
                onClick={() => setOnlyFound((v) => !v)}
                className={`px-2.5 py-1 text-[11px] rounded-[2px] border cursor-pointer ${
                  onlyFound ? 'bg-[#171D26] border-[#34D399]/50 text-[#34D399]' : 'bg-[#0D1015] border-[#222B38] text-[#8C96A6]'
                }`}
              >
                {onlyFound ? '✓ Matches Only' : 'Show All'}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {shown.map((r) => (
                <div
                  key={r.platform}
                  className={`p-3.5 rounded-[4px] border font-mono text-xs flex flex-col justify-between gap-2 ${
                    r.status === 'found'
                      ? 'bg-[#11151C] border-[#34D399]/40'
                      : r.status === 'error'
                      ? 'bg-[#11151C]/60 border-[#F5C451]/30'
                      : 'bg-[#0D1015]/60 border-[#222B38]/60 opacity-55'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#E8EDF4] font-medium font-sans text-[13px] truncate">{r.platform}</span>
                    {r.status === 'found' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                    ) : r.status === 'error' ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-[#F5C451] shrink-0" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5 text-[#8C96A6] shrink-0" />
                    )}
                  </div>
                  <div className="text-[11px] text-[#8C96A6] truncate">{r.detail}</div>
                  <div className="flex items-center justify-between text-[10px] pt-1 border-t border-[#222B38]/50">
                    <span className="text-[#8C96A6]">{r.category}</span>
                    {r.status === 'found' && r.url ? (
                      <a
                        href={r.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#45D6FF] hover:underline inline-flex items-center gap-1"
                      >
                        Open <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                    ) : (
                      <span className="text-[#8C96A6]">{r.status === 'error' ? 'Unavailable' : 'Not found'}</span>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Grayed-out auth-walled / non-CORS platforms (manual direct links) */}
            <div className="space-y-2.5 pt-3 border-t border-[#222B38]">
              <div className="flex items-center gap-2 text-[10px] font-mono uppercase tracking-wider text-[#8C96A6]">
                <Lock className="w-3 h-3" />
                <span>Auto-check disabled (login wall / paid API / no CORS) — manual direct links</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 opacity-60">
                {MANUAL_USERNAME_PLATFORMS.map((m) => (
                  <a
                    key={m.platform}
                    href={m.urlFor(encodeURIComponent(handle))}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-2.5 rounded-[3px] bg-[#0D1015] border border-dashed border-[#222B38] hover:border-[#2C3645] hover:opacity-100 transition-all text-[11px] font-mono flex flex-col gap-0.5"
                  >
                    <span className="text-[#E8EDF4]/80 inline-flex items-center justify-between">
                      {m.platform}
                      <ExternalLink className="w-2.5 h-2.5 text-[#8C96A6]" />
                    </span>
                    <span className="text-[9px] text-[#8C96A6]">{m.reason}</span>
                  </a>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </ToolShell>
  );
};
