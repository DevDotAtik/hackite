'use client';

import React, { useEffect, useState } from 'react';
import { useWorkbench } from '@/context/WorkbenchContext';
import { ToolShell } from '@/components/tool/ToolShell';
import { CopyButton } from '@/components/ui/CopyButton';
import { ApiErrorBanner } from '@/components/ui/ApiErrorBanner';
import { calculateSubnet } from '@/lib/security/analyzers';
import { ipInCidr, normalizeIpv6, splitSubnet } from '@/lib/security/toolkit';

export const IpCalculatorPage: React.FC = () => {
  const { consumePivot } = useWorkbench();
  const [tab, setTab] = useState<'ipv4' | 'ipv6'>('ipv4');
  const [cidr, setCidr] = useState('10.14.22.5/24');
  const [splitStep, setSplitStep] = useState(2);
  const [testIp, setTestIp] = useState('');
  const [ipv6Input, setIpv6Input] = useState('2606:4700:4700::1111');

  useEffect(() => {
    const pv = consumePivot('ip-calculator');
    if (pv) {
      if (pv.includes(':')) {
        setTab('ipv6');
        setIpv6Input(pv);
      } else {
        setTab('ipv4');
        setCidr(pv);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const info = calculateSubnet(cidr);
  const splitTarget = Math.min(32, info.prefix + splitStep);
  const splits = info.valid && info.prefix < 32 ? splitSubnet(cidr, splitTarget, 16) : [];
  const contains = info.valid && testIp.trim() ? ipInCidr(testIp, cidr) : null;
  const v6 = normalizeIpv6(ipv6Input);

  return (
    <ToolShell toolId="ip-calculator" onReset={() => { setCidr('10.14.22.5/24'); setTestIp(''); setIpv6Input('2606:4700:4700::1111'); }}>
      <div className="space-y-5">
        <div className="inline-flex bg-[#080A09] border border-[#1F2A23] rounded-[3px] p-0.5 font-mono text-xs">
          <button type="button" onClick={() => setTab('ipv4')} className={`px-3.5 py-1.5 rounded-[2px] cursor-pointer ${tab === 'ipv4' ? 'bg-[#121815] text-[#A3FF6F] border border-[#1F2A23]' : 'text-[#84958B] border border-transparent'}`}>
            IPv4 CIDR &amp; Splitter
          </button>
          <button type="button" onClick={() => setTab('ipv6')} className={`px-3.5 py-1.5 rounded-[2px] cursor-pointer ${tab === 'ipv6' ? 'bg-[#121815] text-[#45D6FF] border border-[#1F2A23]' : 'text-[#84958B] border border-transparent'}`}>
            IPv6 Expand / Compress
          </button>
        </div>

        {tab === 'ipv4' ? (
          <>
            <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 space-y-3">
              <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
                <input
                  type="text"
                  value={cidr}
                  onChange={(e) => setCidr(e.target.value)}
                  placeholder="e.g. 192.168.10.0/26"
                  className="flex-1 bg-[#030404] border border-[#1F2A23] focus:border-[#A3FF6F]/60 rounded-[3px] px-3.5 py-2.5 text-sm font-mono text-[#E6F0E8]"
                />
                <div className="flex items-center gap-1.5 font-mono text-[11px]">
                  {['10.0.0.0/8', '172.16.4.0/22', '192.168.1.0/26', '1.1.1.0/24'].map((s) => (
                    <button key={s} type="button" onClick={() => setCidr(s)} className="hidden md:inline-block px-2 py-1.5 bg-[#030404] border border-[#1F2A23] text-[#84958B] hover:text-[#A3FF6F] rounded-[2px] cursor-pointer">
                      /{s.split('/')[1]}
                    </button>
                  ))}
                </div>
              </div>
              {info.valid && (
                <div className="flex items-center gap-3 pt-1 font-mono text-[11px] text-[#84958B]">
                  <span className="shrink-0">Prefix /{info.prefix}</span>
                  <input
                    type="range"
                    min={0}
                    max={32}
                    value={info.prefix}
                    onChange={(e) => setCidr(`${cidr.split('/')[0] || '10.14.22.5'}/${e.target.value}`)}
                    className="flex-1 accent-[#A3FF6F] cursor-pointer"
                  />
                  <span className="tabular-nums text-[#A3FF6F] shrink-0">{info.usableHosts.toLocaleString()} usable</span>
                </div>
              )}
            </div>

            {!info.valid ? (
              <ApiErrorBanner message={info.error ?? 'Invalid IPv4 CIDR'} />
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {[
                    ['Network Address', `${info.network}/${info.prefix}`, 'text-[#A3FF6F]'],
                    ['Broadcast Address', info.broadcast, 'text-[#45D6FF]'],
                    ['Subnet Mask', info.subnetMask, 'text-[#E6F0E8]'],
                    ['Wildcard Mask', info.wildcardMask, 'text-[#E6F0E8]'],
                    ['Usable Host Range', `${info.firstHost} – ${info.lastHost}`, 'text-[#E6F0E8]'],
                    ['Scope & Class', `${info.scope} · ${info.ipClass}`, 'text-[#4ADE80]'],
                  ].map(([k, v, tone]) => (
                    <div key={k} className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-3.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-mono uppercase tracking-wider text-[#84958B]">{k}</span>
                        <CopyButton value={v} />
                      </div>
                      <div className={`text-xs sm:text-sm font-mono font-semibold mt-1.5 tabular-nums break-all ${tone}`}>{v}</div>
                    </div>
                  ))}
                </div>

                {/* IP-in-CIDR containment check */}
                <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 flex flex-col sm:flex-row sm:items-center gap-3">
                  <span className="text-[10px] font-mono uppercase tracking-wider text-[#84958B] shrink-0">
                    Contains IP?
                  </span>
                  <input
                    type="text"
                    value={testIp}
                    onChange={(e) => setTestIp(e.target.value)}
                    placeholder={`Test if an IP belongs to ${info.network}/${info.prefix} (e.g. ${info.firstHost})`}
                    className="flex-1 bg-[#030404] border border-[#1F2A23] rounded-[3px] px-3 py-1.5 text-xs font-mono text-[#E6F0E8]"
                  />
                  {contains !== null && (
                    <span className={`px-2.5 py-1 text-[10px] font-mono rounded-[2px] border shrink-0 ${contains ? 'text-[#A3FF6F] border-[#A3FF6F]/40 bg-[#A3FF6F]/10' : 'text-[#FF5555] border-[#FF5555]/40 bg-[#FF5555]/10'}`}>
                      {contains ? 'IN SUBNET' : 'OUTSIDE SUBNET'}
                    </span>
                  )}
                </div>

                {/* Binary bits */}
                <div className="bg-[#030404] border border-[#1F2A23] rounded-[4px] p-4 font-mono text-[11px] space-y-2 overflow-x-auto">
                  <div className="text-[10px] uppercase tracking-wider text-[#84958B] mb-2">
                    Binary Bits (<span className="text-[#A3FF6F]">network</span> vs <span className="text-[#45D6FF]">host</span>)
                  </div>
                  {[
                    ['INPUT IP ', info.binaryIp],
                    ['NETMASK  ', info.binaryMask],
                    ['NETWORK  ', info.binaryNetwork],
                  ].map(([lbl, bits]) => {
                    let bitIndex = 0;
                    return (
                      <div key={lbl} className="flex items-center gap-4 whitespace-nowrap">
                        <span className="text-[#84958B] w-20 shrink-0">{lbl}</span>
                        <span>
                          {bits.split('').map((ch, i) => {
                            if (ch === '.') return <span key={i} className="text-[#84958B] mx-0.5">.</span>;
                            const isNet = bitIndex < info.prefix;
                            bitIndex++;
                            return <span key={i} className={isNet ? 'text-[#A3FF6F]' : 'text-[#45D6FF]'}>{ch}</span>;
                          })}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {/* Subnet Splitter */}
                {splits.length > 0 && (
                  <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] overflow-hidden">
                    <div className="px-4 py-2.5 border-b border-[#1F2A23] bg-[#080A09] flex flex-wrap items-center justify-between gap-2 font-mono text-[10px]">
                      <span className="text-[#E6F0E8] uppercase tracking-wider">
                        Subnet Splitter → /{splitTarget} ({splits.length} block{splits.length === 1 ? '' : 's'} shown)
                      </span>
                      <div className="flex items-center gap-1">
                        {[1, 2, 3, 4].map((st) =>
                          info.prefix + st <= 32 ? (
                            <button
                              key={st}
                              type="button"
                              onClick={() => setSplitStep(st)}
                              className={`px-2 py-0.5 rounded-[2px] border cursor-pointer ${
                                splitStep === st ? 'bg-[#121815] border-[#A3FF6F]/50 text-[#A3FF6F]' : 'bg-[#030404] border-[#1F2A23] text-[#84958B]'
                              }`}
                            >
                              /{info.prefix + st} (÷{Math.pow(2, st)})
                            </button>
                          ) : null
                        )}
                      </div>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse font-mono text-[11px] min-w-[500px]">
                        <thead>
                          <tr className="border-b border-[#1F2A23] text-[10px] text-[#84958B]">
                            <th className="py-2 px-4 font-normal">SUBNET</th>
                            <th className="py-2 px-3 font-normal">HOST RANGE</th>
                            <th className="py-2 px-3 font-normal">BROADCAST</th>
                            <th className="py-2 px-4 font-normal text-right">USABLE</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#1F2A23]/50 tabular-nums">
                          {splits.map((s) => (
                            <tr key={s.cidr} className="hover:bg-[#121815]">
                              <td className="py-2 px-4 text-[#A3FF6F]">{s.cidr}</td>
                              <td className="py-2 px-3 text-[#E6F0E8]">{s.range}</td>
                              <td className="py-2 px-3 text-[#45D6FF]">{s.broadcast}</td>
                              <td className="py-2 px-4 text-right text-[#84958B]">{s.usable.toLocaleString()}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        ) : (
          <div className="space-y-4 max-w-2xl">
            <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 space-y-2">
              <label className="text-[10px] font-mono uppercase tracking-wider text-[#84958B]">
                IPv6 Address
              </label>
              <input
                type="text"
                value={ipv6Input}
                onChange={(e) => setIpv6Input(e.target.value)}
                placeholder="2001:db8::1"
                className="w-full bg-[#030404] border border-[#1F2A23] rounded-[3px] px-3.5 py-2.5 text-sm font-mono text-[#E6F0E8]"
              />
            </div>
            {!v6.valid ? (
              <ApiErrorBanner message={v6.error ?? 'Invalid IPv6'} />
            ) : (
              <div className="space-y-3 font-mono">
                <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[10px] text-[#84958B] uppercase">Expanded Canonical (128-bit)</div>
                    <div className="text-sm text-[#A3FF6F] mt-1 break-all">{v6.expanded}</div>
                  </div>
                  <CopyButton value={v6.expanded ?? ''} label="Copy" />
                </div>
                <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[10px] text-[#84958B] uppercase">RFC 5952 Compressed</div>
                    <div className="text-sm text-[#45D6FF] mt-1 break-all">{v6.compressed}</div>
                  </div>
                  <CopyButton value={v6.compressed ?? ''} label="Copy" />
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </ToolShell>
  );
};
