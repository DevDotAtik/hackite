'use client';

import React from 'react';
import { LivePlayground } from '@/views/landing/components/LivePlayground';

export const RunLiveSection: React.FC = () => {
  return (
      <section id="run-live" className="scroll-mt-14 relative z-10 py-16 sm:py-20 border-b border-[#222B38] bg-[#0D1015]/40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-10">
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.16em] text-[#34D399] mb-2">
                01 // Live Lookup
              </p>
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#E8EDF4]">
                DNS, IP, URL &amp; Hash
              </h2>
              <p className="text-sm text-[#8C96A6] mt-2 max-w-xl leading-relaxed">
                Queries public DNS and registration APIs or hashes locally via Web Crypto.
              </p>
            </div>
            <div className="inline-flex items-center gap-2 px-3 py-1.5 border border-[#222B38] bg-[#07080B] rounded-[3px] font-mono text-[11px] text-[#8C96A6] self-start sm:self-auto">
              <span className="w-1.5 h-1.5 rounded-full bg-[#34D399] animate-status-dot" />
              <span>LIVE PUBLIC SOURCES</span>
            </div>
          </div>

          <LivePlayground />
        </div>
      </section>
  );
};
