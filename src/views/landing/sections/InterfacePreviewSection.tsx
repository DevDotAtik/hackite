'use client';

import React, { useState } from 'react';
import { ArrowRight, ArrowUpRight, Command, Search, Terminal } from 'lucide-react';
import { useWorkbench } from '@/context/WorkbenchContext';

type PreviewTab = 'overview' | 'ports' | 'http';

export const InterfacePreviewSection: React.FC = () => {
  const { enterWorkspace, openTool } = useWorkbench();
  const [previewTab, setPreviewTab] = useState<PreviewTab>('ports');

  return (
      <section id="preview" className="scroll-mt-14 relative z-10 py-16 sm:py-20 border-b border-[#1F2A23]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.16em] text-[#45D6FF] mb-2">
                05 // Interface preview
              </p>
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#E6F0E8]">
                Inside the workspace frame
              </h2>
            </div>

            <div className="inline-flex border border-[#1F2A23] rounded-[3px] bg-[#080A09] p-0.5 font-mono text-[11px] self-start sm:self-auto">
              {(
                [
                  { id: 'ports', label: 'Port Scanner' },
                  { id: 'http', label: 'HTTP Inspector' },
                  { id: 'overview', label: 'Terminal' },
                ] as { id: PreviewTab; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPreviewTab(tab.id)}
                  className={`px-3 py-1.5 rounded-[2px] transition-colors cursor-pointer ${
                    previewTab === tab.id
                      ? 'bg-[#121815] text-[#A3FF6F] border border-[#1F2A23]'
                      : 'text-[#84958B] hover:text-[#E6F0E8] border border-transparent'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Miniature workstation frame */}
          <div className="border border-[#1F2A23] rounded-[4px] bg-[#080A09] overflow-hidden shadow-[0_24px_64px_rgba(0,0,0,0.65)] corner-brackets">
            {/* Fake app header */}
            <div className="h-11 px-4 border-b border-[#1F2A23] bg-[#080A09] flex items-center justify-between gap-4">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-[#1F2A23]" />
                <span className="w-2.5 h-2.5 rounded-full bg-[#1F2A23]" />
                <span className="w-2.5 h-2.5 rounded-full bg-[#A3FF6F]/70" />
                <span className="ml-2 text-[11px] font-mono text-[#84958B] hidden sm:inline">
                  Hack.<span className="text-[#A3FF6F]">I.T.E</span> /{' '}
                  {previewTab === 'ports'
                    ? 'PENTEST / PORT SCANNER'
                    : previewTab === 'http'
                    ? 'PENTEST / HTTP INSPECTOR'
                    : 'GENERAL / OVERVIEW'}
                </span>
              </div>

              <div className="hidden md:flex items-center gap-2 px-3 py-1 rounded-[3px] bg-[#030404] border border-[#1F2A23] text-[11px] font-mono text-[#84958B] w-72">
                <Search className="w-3 h-3" />
                <span className="truncate">Search tools, commands...</span>
                <span className="ml-auto inline-flex items-center gap-0.5 text-[9px] text-[#E6F0E8] px-1 border border-[#1F2A23] rounded-[2px]">
                  <Command className="w-2.5 h-2.5" />K
                </span>
              </div>

              <button
                type="button"
                onClick={() =>
                  openTool(
                    previewTab === 'ports'
                      ? 'port-scanner'
                      : previewTab === 'http'
                      ? 'http-inspector'
                      : 'overview'
                  )
                }
                className="text-[11px] font-mono text-[#A3FF6F] hover:underline inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <span>Open live</span>
                <ArrowUpRight className="w-3 h-3" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 bg-[#030404]">
              {/* Mini sidebar */}
              <div className="hidden md:block md:col-span-3 border-r border-[#1F2A23] bg-[#080A09] p-3 font-mono text-[11px] space-y-3">
                <div>
                  <div className="text-[9px] tracking-[0.16em] text-[#84958B] px-2 mb-1.5">
                    GENERAL
                  </div>
                  <div
                    onClick={() => setPreviewTab('overview')}
                    className={`px-2 py-1.5 rounded-[2px] cursor-pointer ${
                      previewTab === 'overview'
                        ? 'bg-[#121815] text-[#A3FF6F] border-l-2 border-[#A3FF6F]'
                        : 'text-[#84958B]'
                    }`}
                  >
                    Overview
                  </div>
                  <div className="px-2 py-1.5 text-[#84958B]">Recent Activity</div>
                  <div className="px-2 py-1.5 text-[#84958B]">Favorites</div>
                </div>
                <div>
                  <div className="text-[9px] tracking-[0.16em] text-[#84958B] px-2 mb-1.5">
                    PENTEST
                  </div>
                  <div
                    onClick={() => setPreviewTab('ports')}
                    className={`px-2 py-1.5 rounded-[2px] cursor-pointer ${
                      previewTab === 'ports'
                        ? 'bg-[#121815] text-[#A3FF6F] border-l-2 border-[#A3FF6F]'
                        : 'text-[#84958B]'
                    }`}
                  >
                    Port Scanner
                  </div>
                  <div
                    onClick={() => setPreviewTab('http')}
                    className={`px-2 py-1.5 rounded-[2px] cursor-pointer ${
                      previewTab === 'http'
                        ? 'bg-[#121815] text-[#A3FF6F] border-l-2 border-[#A3FF6F]'
                        : 'text-[#84958B]'
                    }`}
                  >
                    HTTP Inspector
                  </div>
                  <div className="px-2 py-1.5 text-[#84958B]">Security Headers</div>
                  <div className="px-2 py-1.5 text-[#84958B]">SSL/TLS Checker</div>
                </div>
              </div>

              {/* Mini viewport */}
              <div className="md:col-span-9 p-4 sm:p-6 min-h-[260px] font-mono text-xs overflow-x-auto">
                {previewTab === 'ports' && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#1F2A23]">
                      <div>
                        <span className="text-[#84958B]">TARGET </span>
                        <span className="text-[#E6F0E8] font-semibold">104.21.48.192</span>
                      </div>
                      <span className="text-[10px] text-[#A3FF6F] border border-[#A3FF6F]/30 bg-[#A3FF6F]/10 px-2 py-0.5 rounded-[2px]">
                        4 OPEN · 1 FILTERED · 1.14s
                      </span>
                    </div>
                    <table className="w-full text-left border-collapse text-[11px] min-w-[460px]">
                      <thead>
                        <tr className="text-[#84958B] border-b border-[#1F2A23]">
                          <th className="py-2 pr-4 font-normal">PORT</th>
                          <th className="py-2 pr-4 font-normal">STATE</th>
                          <th className="py-2 pr-4 font-normal">SERVICE</th>
                          <th className="py-2 pr-4 font-normal">VERSION</th>
                          <th className="py-2 font-normal text-right">RTT</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1F2A23]/60 tabular-nums">
                        {[
                          { p: '22/tcp', st: 'open', sv: 'ssh', v: 'OpenSSH 9.6p1 Ubuntu', rtt: '19ms', c: 'text-[#A3FF6F]' },
                          { p: '80/tcp', st: 'open', sv: 'http', v: 'nginx 1.25.4 (301 -> https)', rtt: '14ms', c: 'text-[#A3FF6F]' },
                          { p: '443/tcp', st: 'open', sv: 'https', v: 'nginx 1.25.4 / TLS 1.3', rtt: '15ms', c: 'text-[#A3FF6F]' },
                          { p: '3306/tcp', st: 'filtered', sv: 'mysql', v: 'no-response (ACL drop)', rtt: '—', c: 'text-[#F5C451]' },
                          { p: '8443/tcp', st: 'open', sv: 'https-alt', v: 'admin console (401)', rtt: '22ms', c: 'text-[#A3FF6F]' },
                        ].map((row) => (
                          <tr key={row.p}>
                            <td className="py-2.5 pr-4 text-[#E6F0E8]">{row.p}</td>
                            <td className={`py-2.5 pr-4 ${row.c}`}>{row.st}</td>
                            <td className="py-2.5 pr-4 text-[#45D6FF]">{row.sv}</td>
                            <td className="py-2.5 pr-4 text-[#84958B]">{row.v}</td>
                            <td className="py-2.5 text-right text-[#84958B]">{row.rtt}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {previewTab === 'http' && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center gap-2 pb-3 border-b border-[#1F2A23] text-[11px]">
                      <span className="px-2 py-0.5 rounded-[2px] bg-[#45D6FF]/15 text-[#45D6FF] border border-[#45D6FF]/30">
                        GET
                      </span>
                      <span className="text-[#E6F0E8] truncate">
                        https://api.acme-infra.io/v2/health
                      </span>
                      <span className="ml-auto text-[#A3FF6F]">200 OK · 38ms</span>
                    </div>
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-[11px]">
                      <div className="bg-[#0C100E] border border-[#1F2A23] p-3 rounded-[3px] space-y-1.5">
                        <div className="text-[10px] text-[#84958B] mb-2">RESPONSE HEADERS</div>
                        <div><span className="text-[#45D6FF]">content-type:</span> application/json</div>
                        <div><span className="text-[#45D6FF]">strict-transport-security:</span> max-age=63072000</div>
                        <div><span className="text-[#45D6FF]">x-frame-options:</span> DENY</div>
                        <div><span className="text-[#45D6FF]">x-content-type-options:</span> nosniff</div>
                        <div><span className="text-[#45D6FF]">server:</span> cloudflare-edge</div>
                      </div>
                      <pre className="bg-[#0C100E] border border-[#1F2A23] p-3 rounded-[3px] text-[#E6F0E8] overflow-x-auto leading-relaxed">
{`{
  "service": "api.acme-infra.io",
  "status": "operational",
  "tls": "TLS_AES_256_GCM_SHA384",
  "region": "eu-central-1",
  "latency_ms": 38
}`}
                      </pre>
                    </div>
                  </div>
                )}

                {previewTab === 'overview' && (
                  <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[3px] p-4 space-y-1.5 text-[11px] leading-relaxed terminal-scanlines">
                    <div className="flex items-center gap-2 text-[#84958B] pb-2 mb-2 border-b border-[#1F2A23]">
                      <Terminal className="w-3.5 h-3.5 text-[#A3FF6F]" />
                      <span>hackite-shell — interactive preview</span>
                    </div>
                    <div className="text-[#E6F0E8]">$ hackite status</div>
                    <div className="text-[#4ADE80]">[+] Intelligence Tools Explorer initialized</div>
                    <div className="text-[#4ADE80]">[+] Tool registry loaded (24 modules)</div>
                    <div className="text-[#4ADE80]">[+] Local crypto engine verified (WebCrypto + MD5)</div>
                    <div className="text-[#45D6FF]">[*] Type &quot;scan &lt;ip&gt;&quot;, &quot;dig &lt;domain&gt;&quot;, or &quot;help&quot; inside workspace</div>
                    <div className="pt-1 text-[#E6F0E8] flex items-center">
                      <span className="text-[#A3FF6F]">operator@hackite</span>
                      <span className="text-[#84958B]">:~$&nbsp;</span>
                      <span className="inline-block w-2 h-3.5 bg-[#A3FF6F] animate-cursor" />
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="mt-8 flex justify-center">
            <button
              type="button"
              onClick={() => enterWorkspace('overview')}
              className="inline-flex items-center gap-2 px-6 py-3 text-xs sm:text-[13px] font-mono font-semibold bg-[#A3FF6F] text-[#030404] hover:bg-[#b8ff8f] rounded-[3px] transition-colors cursor-pointer"
            >
              <span>Launch Full Workspace</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </section>
  );
};
