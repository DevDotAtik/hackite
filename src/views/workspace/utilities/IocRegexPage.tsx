'use client';

import React, { useMemo, useState } from 'react';
import { ArrowUpRight, Download } from 'lucide-react';
import { useWorkbench } from '@/context/WorkbenchContext';
import { ToolShell } from '@/components/tool/ToolShell';
import { CopyButton } from '@/components/ui/CopyButton';
import { EmptyState } from '@/components/ui/EmptyState';
import { defangText, extractIocs } from '@/lib/security/toolkit';

const SAMPLE_LOG = `2026-04-12T08:14:22Z alert=phish_triage src_ip=185.220.101.44 dst_ip=1.1.1.1
url="hxxps://login.microsoft-verify[.]example.com/auth?next=104.16.133.229"
sender=alerts[@]suspicious-relay[.]xyz recipient=secops@cloudflare.com
related_cve=CVE-2024-3094 related_cve=CVE-2021-44228
sha256=5e884898da28047151d0e56f8dc6292773603d0d6aabbdd62a11ef721d1542d8
md5=5d41402abc4b2a76b9719d911017c592
leaked_key_example=AKIAIOSFODNN7EXAMPLE`;

const REGEX_PRESETS = [
  { label: 'IPv4', pattern: '\\b(?:\\d{1,3}\\.){3}\\d{1,3}\\b', flags: 'g' },
  { label: 'CVE ID', pattern: '\\bCVE-\\d{4}-\\d{4,7}\\b', flags: 'gi' },
  { label: 'SHA-256', pattern: '\\b[a-f0-9]{64}\\b', flags: 'gi' },
  { label: 'Email', pattern: '\\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}\\b', flags: 'g' },
  { label: 'AWS Key', pattern: '\\b(?:AKIA|ASIA|AROA)[0-9A-Z]{16}\\b', flags: 'g' },
  { label: 'JWT', pattern: '\\beyJ[A-Za-z0-9_-]+\\.eyJ[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]*\\b', flags: 'g' },
  { label: 'HTTP URL', pattern: 'https?://[^\\s"\'<>)]+', flags: 'gi' },
];

export const IocRegexPage: React.FC = () => {
  const { openTool, pushToast } = useWorkbench();
  const [tab, setTab] = useState<'ioc' | 'regex'>('ioc');
  const [text, setText] = useState(SAMPLE_LOG);
  const [defangOut, setDefangOut] = useState(true);

  const [pattern, setPattern] = useState('\\b(?:\\d{1,3}\\.){3}\\d{1,3}\\b');
  const [flags, setFlags] = useState('g');

  const iocs = useMemo(() => extractIocs(text), [text]);
  const totalIocs =
    iocs.ipv4.length +
    iocs.urls.length +
    iocs.domains.length +
    iocs.emails.length +
    iocs.cves.length +
    iocs.sha256.length +
    iocs.sha1.length +
    iocs.md5.length +
    iocs.jwts.length +
    iocs.awsKeys.length;

  const regexResult = useMemo(() => {
    if (!pattern) return { error: '', matches: [] as { match: string; index: number }[] };
    try {
      const safeFlags = flags.includes('g') ? flags : `${flags}g`;
      const re = new RegExp(pattern, safeFlags);
      const matches: { match: string; index: number }[] = [];
      let m: RegExpExecArray | null;
      let guard = 0;
      while ((m = re.exec(text)) !== null && guard < 200) {
        guard++;
        matches.push({ match: m[0], index: m.index });
        if (m[0].length === 0) re.lastIndex++;
      }
      return { error: '', matches };
    } catch (e) {
      return { error: e instanceof Error ? e.message : 'Invalid regular expression', matches: [] };
    }
  }, [pattern, flags, text]);

  const exportIocsJson = () => {
    const blob = new Blob([JSON.stringify(iocs, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'extracted-iocs.json';
    a.click();
    URL.revokeObjectURL(url);
    pushToast('Exported IOCs as JSON', 'success');
  };

  const groups: {
    label: string;
    items: string[];
    tone: string;
    pivot?: (val: string) => void;
    canDefang?: boolean;
  }[] = [
    { label: 'IPv4 Addresses', items: iocs.ipv4, tone: 'text-[#45D6FF]', pivot: (v) => openTool('ip-lookup', v), canDefang: true },
    { label: 'URLs', items: iocs.urls, tone: 'text-[#F5C451]', pivot: (v) => openTool('url-analyzer', v), canDefang: true },
    { label: 'Domains', items: iocs.domains, tone: 'text-[#A3FF6F]', pivot: (v) => openTool('domain-lookup', v), canDefang: true },
    { label: 'Emails', items: iocs.emails, tone: 'text-[#E6F0E8]', pivot: (v) => openTool('email-intelligence', v), canDefang: true },
    { label: 'CVEs', items: iocs.cves, tone: 'text-[#FF5555]', pivot: (v) => openTool('cve-lookup', v) },
    { label: 'SHA-256 Hashes', items: iocs.sha256, tone: 'text-[#4ADE80]' },
    { label: 'SHA-1 Hashes', items: iocs.sha1, tone: 'text-[#4ADE80]' },
    { label: 'MD5 Hashes', items: iocs.md5, tone: 'text-[#4ADE80]' },
    { label: 'AWS Access Keys', items: iocs.awsKeys, tone: 'text-[#FF5555]' },
    { label: 'JWT Tokens', items: iocs.jwts, tone: 'text-[#F5C451]', pivot: (v) => openTool('jwt-inspector', v) },
  ];

  return (
    <ToolShell
      toolId="ioc-regex"
      onReset={() => setText('')}
      rightSlot={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setText(SAMPLE_LOG)}
            className="px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#1F2A23] bg-[#0C100E] text-[#45D6FF] cursor-pointer"
          >
            Sample Log
          </button>
          {tab === 'ioc' && totalIocs > 0 && (
            <button
              type="button"
              onClick={exportIocsJson}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#1F2A23] bg-[#0C100E] text-[#84958B] hover:text-[#E6F0E8] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>JSON</span>
            </button>
          )}
        </div>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex bg-[#080A09] border border-[#1F2A23] rounded-[3px] p-0.5 font-mono text-xs">
            <button
              type="button"
              onClick={() => setTab('ioc')}
              className={`px-3.5 py-1.5 rounded-[2px] cursor-pointer ${
                tab === 'ioc' ? 'bg-[#121815] text-[#A3FF6F] border border-[#1F2A23]' : 'text-[#84958B] border border-transparent'
              }`}
            >
              IOC Extractor ({totalIocs})
            </button>
            <button
              type="button"
              onClick={() => setTab('regex')}
              className={`px-3.5 py-1.5 rounded-[2px] cursor-pointer ${
                tab === 'regex' ? 'bg-[#121815] text-[#45D6FF] border border-[#1F2A23]' : 'text-[#84958B] border border-transparent'
              }`}
            >
              Regex Tester ({regexResult.matches.length})
            </button>
          </div>

          {tab === 'ioc' && (
            <button
              type="button"
              onClick={() => setDefangOut((v) => !v)}
              className={`px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border cursor-pointer ${
                defangOut
                  ? 'bg-[#121815] border-[#A3FF6F]/50 text-[#A3FF6F]'
                  : 'bg-[#080A09] border-[#1F2A23] text-[#84958B]'
              }`}
            >
              {defangOut ? '✓ Defanged output ([.])' : 'Raw clickable IOCs'}
            </button>
          )}
        </div>

        <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 space-y-2">
          <label className="text-[10px] font-mono uppercase tracking-wider text-[#84958B]">
            Raw Logs / Alert Payload / Threat Report (handles both raw &amp; defanged hxxp / [.])
          </label>
          <textarea
            rows={6}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Paste firewall logs, email source, incident notes, or packet dump text..."
            className="w-full bg-[#030404] border border-[#1F2A23] rounded-[3px] p-3 text-xs font-mono text-[#E6F0E8]"
          />
        </div>

        {tab === 'ioc' ? (
          totalIocs === 0 ? (
            <EmptyState
              icon="Regex"
              title="No indicators detected yet"
              description="Paste raw text above to automatically extract deduplicated IPv4s, URLs, domains, emails, CVEs, MD5/SHA-1/SHA-256 hashes, AWS keys, and JWTs."
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {groups
                .filter((g) => g.items.length > 0)
                .map((g) => {
                  const formatted = g.items.map((x) => (defangOut && g.canDefang ? defangText(x) : x));
                  return (
                    <div key={g.label} className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] overflow-hidden">
                      <div className="px-3.5 py-2 border-b border-[#1F2A23] bg-[#080A09] flex items-center justify-between font-mono text-[10px]">
                        <span className="text-[#E6F0E8] uppercase tracking-wider">
                          {g.label} ({g.items.length})
                        </span>
                        <CopyButton value={formatted.join('\n')} label="Copy all" />
                      </div>
                      <div className="divide-y divide-[#1F2A23]/50 max-h-48 overflow-y-auto scrollbar-thin">
                        {g.items.map((item, idx) => (
                          <div key={`${item}-${idx}`} className="px-3.5 py-2 flex items-center justify-between gap-2 font-mono text-[11px] hover:bg-[#121815]">
                            <span className={`${g.tone} break-all`}>{formatted[idx]}</span>
                            <div className="flex items-center gap-1 shrink-0">
                              {g.pivot && (
                                <button
                                  type="button"
                                  onClick={() => g.pivot!(item)}
                                  title="Pivot into live tool"
                                  className="p-1 text-[#84958B] hover:text-[#A3FF6F] cursor-pointer"
                                >
                                  <ArrowUpRight className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <CopyButton value={formatted[idx]} />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
            </div>
          )
        ) : (
          <div className="space-y-4">
            <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 space-y-3">
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={pattern}
                  onChange={(e) => setPattern(e.target.value)}
                  placeholder="Regular expression..."
                  className="flex-1 bg-[#030404] border border-[#1F2A23] rounded-[3px] px-3 py-2 text-xs font-mono text-[#A3FF6F]"
                />
                <input
                  type="text"
                  value={flags}
                  onChange={(e) => setFlags(e.target.value.replace(/[^gimsuy]/g, ''))}
                  placeholder="flags"
                  className="sm:w-20 bg-[#030404] border border-[#1F2A23] rounded-[3px] px-3 py-2 text-xs font-mono text-[#45D6FF] text-center"
                />
              </div>
              <div className="flex flex-wrap gap-1.5 font-mono text-[10px]">
                <span className="text-[#84958B] self-center mr-1">Presets:</span>
                {REGEX_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => {
                      setPattern(p.pattern);
                      setFlags(p.flags);
                    }}
                    className="px-2 py-1 bg-[#080A09] border border-[#1F2A23] text-[#84958B] hover:text-[#A3FF6F] rounded-[2px] cursor-pointer"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              {regexResult.error && (
                <div className="text-xs font-mono text-[#FF5555]">[REGEX ERROR] {regexResult.error}</div>
              )}
            </div>

            <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] overflow-hidden">
              <div className="px-4 py-2 border-b border-[#1F2A23] bg-[#080A09] flex items-center justify-between font-mono text-[10px] text-[#84958B]">
                <span>MATCHES ({regexResult.matches.length})</span>
                <CopyButton value={regexResult.matches.map((m) => m.match).join('\n')} label="Copy matches" />
              </div>
              {regexResult.matches.length === 0 ? (
                <div className="p-6 text-center text-xs font-mono text-[#84958B]">No matches found.</div>
              ) : (
                <div className="divide-y divide-[#1F2A23]/50 max-h-60 overflow-y-auto scrollbar-thin font-mono text-[11px]">
                  {regexResult.matches.map((m, i) => (
                    <div key={`${m.index}-${i}`} className="px-4 py-2 flex items-center justify-between gap-3 hover:bg-[#121815]">
                      <span className="text-[#84958B] tabular-nums shrink-0">#{i + 1} @{m.index}</span>
                      <span className="text-[#A3FF6F] break-all flex-1">{m.match}</span>
                      <CopyButton value={m.match} />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </ToolShell>
  );
};
