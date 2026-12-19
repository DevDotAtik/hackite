'use client';

import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowUpRight, CheckCircle2, FileUp, ShieldAlert } from 'lucide-react';
import { useWorkbench } from '@/context/WorkbenchContext';
import { ToolShell } from '@/components/tool/ToolShell';
import { EmptyState } from '@/components/ui/EmptyState';
import { SAMPLE_EMAIL_HEADERS } from '@/data/samples';
import { parseEmailHeaders } from '@/lib/security/analyzers';
import { isIpv4 } from '@/lib/api/publicSources';

export const EmailHeaderAnalyzerPage: React.FC = () => {
  const { consumePivot, openTool, pushToast } = useWorkbench();
  const [raw, setRaw] = useState(SAMPLE_EMAIL_HEADERS);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const parsed = raw.trim() ? parseEmailHeaders(raw) : null;

  useEffect(() => {
    const pv = consumePivot('email-header-analyzer');
    if (pv) setRaw(pv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const badge = (v: string) =>
    v === 'PASS'
      ? 'text-[#A3FF6F] border-[#A3FF6F]/40 bg-[#A3FF6F]/10'
      : v === 'UNKNOWN'
      ? 'text-[#84958B] border-[#1F2A23] bg-[#080A09]'
      : 'text-[#FF5555] border-[#FF5555]/40 bg-[#FF5555]/10';

  const loadEml = async (file: File) => {
    const txt = await file.text();
    // Keep header block up to first blank line
    const split = txt.split(/\r?\n\r?\n/)[0] ?? txt;
    setRaw(split.slice(0, 80_000));
    pushToast(`Loaded headers from ${file.name}`, 'success');
  };

  return (
    <ToolShell
      toolId="email-header-analyzer"
      onReset={() => setRaw('')}
      rightSlot={
        <div className="flex items-center gap-2">
          <input
            ref={fileRef}
            type="file"
            accept=".eml,.txt,.msg"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void loadEml(f);
            }}
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#1F2A23] bg-[#0C100E] text-[#A3FF6F] hover:border-[#A3FF6F]/50 cursor-pointer"
          >
            <FileUp className="w-3.5 h-3.5" />
            <span>Load .eml</span>
          </button>
          <button
            type="button"
            onClick={() => setRaw(SAMPLE_EMAIL_HEADERS)}
            className="px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#1F2A23] bg-[#0C100E] text-[#45D6FF] cursor-pointer"
          >
            Sample
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 space-y-2">
          <label className="text-[10px] font-mono uppercase tracking-wider text-[#84958B]">
            Raw SMTP Headers (parsed offline — click any extracted relay IP to inspect live)
          </label>
          <textarea
            rows={6}
            value={raw}
            onChange={(e) => setRaw(e.target.value)}
            placeholder="Paste raw email source headers or click Load .eml above..."
            className="w-full bg-[#030404] border border-[#1F2A23] rounded-[3px] p-3 text-[11px] font-mono text-[#E6F0E8]"
          />
        </div>

        {!parsed ? (
          <EmptyState
            icon="MailCheck"
            title="Paste raw SMTP headers or upload a .eml file"
            description="Parses SPF/DKIM/DMARC verdicts, Reply-To spoofing mismatches, and Received relay hops with clickable IP pivots."
            samples={[{ label: 'Load spoofed sample', value: SAMPLE_EMAIL_HEADERS }]}
            onSelectSample={(v) => setRaw(v)}
          />
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-3 font-mono text-center">
              {[
                ['SPF', parsed.spf],
                ['DKIM', parsed.dkim],
                ['DMARC', parsed.dmarc],
              ].map(([k, v]) => (
                <div key={k} className={`p-3 rounded-[4px] border ${badge(v)}`}>
                  <div className="text-[10px] opacity-80">{k}</div>
                  <div className="text-sm font-bold mt-0.5">{v}</div>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-6 bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 space-y-2 text-xs">
                <div className="text-[10px] font-mono uppercase tracking-wider text-[#84958B] pb-2 border-b border-[#1F2A23]">
                  Envelope Summary
                </div>
                {[
                  ['From', parsed.from],
                  ['Reply-To', parsed.replyTo],
                  ['Return-Path', parsed.returnPath],
                  ['To', parsed.to],
                  ['Subject', parsed.subject],
                  ['Date', parsed.date],
                  ['Message-ID', parsed.messageId],
                ].map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-3 py-1.5 border-b border-[#1F2A23]/45 last:border-b-0">
                    <span className="text-[#84958B] shrink-0">{k}</span>
                    <span className="font-mono text-[11px] text-[#E6F0E8] text-right break-all">{v}</span>
                  </div>
                ))}
              </div>

              <div className="lg:col-span-6 bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 space-y-2.5">
                <div className="text-[10px] font-mono uppercase tracking-wider text-[#84958B] pb-2 border-b border-[#1F2A23]">
                  Authentication &amp; Spoofing Signals
                </div>
                {parsed.flags.length === 0 ? (
                  <p className="text-xs text-[#84958B]">No authentication headers detected.</p>
                ) : (
                  parsed.flags.map((f, i) => (
                    <div key={i} className="p-2.5 bg-[#080A09] border border-[#1F2A23] rounded-[3px] flex items-start gap-2.5">
                      {f.severity === 'alert' ? (
                        <ShieldAlert className="w-4 h-4 text-[#FF5555] shrink-0 mt-0.5" />
                      ) : f.severity === 'warn' ? (
                        <AlertTriangle className="w-4 h-4 text-[#F5C451] shrink-0 mt-0.5" />
                      ) : (
                        <CheckCircle2 className="w-4 h-4 text-[#A3FF6F] shrink-0 mt-0.5" />
                      )}
                      <div>
                        <div className="text-xs font-medium text-[#E6F0E8]">{f.label}</div>
                        <div className="text-[11px] text-[#84958B] mt-0.5">{f.detail}</div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {parsed.hops.length > 0 && (
              <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 space-y-2">
                <div className="text-[10px] font-mono uppercase tracking-wider text-[#84958B] pb-2 border-b border-[#1F2A23]">
                  Received Relay Trace ({parsed.hops.length} hops · oldest → newest)
                </div>
                <div className="space-y-2 font-mono text-[11px]">
                  {parsed.hops.map((hop) => {
                    const ips = Array.from(new Set((hop.raw.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g) ?? []).filter(isIpv4)));
                    return (
                      <div key={hop.index} className="p-2.5 bg-[#080A09] border border-[#1F2A23] rounded-[3px] flex flex-wrap items-center justify-between gap-2">
                        <div className="break-all">
                          <span className="text-[#A3FF6F] mr-2">HOP #{hop.index}</span>
                          <span className="text-[#E6F0E8]">{hop.from}</span>
                          <span className="text-[#84958B] mx-2">→</span>
                          <span className="text-[#45D6FF]">{hop.by}</span>
                        </div>
                        {ips.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 shrink-0">
                            {ips.map((ip, idx) => (
                              <button
                                key={`${ip}-${idx}`}
                                type="button"
                                onClick={() => openTool('ip-lookup', ip)}
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] bg-[#030404] border border-[#1F2A23] hover:border-[#45D6FF]/50 text-[#45D6FF] rounded-[2px] cursor-pointer"
                              >
                                {ip} <ArrowUpRight className="w-2.5 h-2.5" />
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </ToolShell>
  );
};
