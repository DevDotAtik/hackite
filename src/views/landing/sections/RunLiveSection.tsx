'use client';

import React from 'react';
import { LivePlayground } from '@/views/landing/components/LivePlayground';

export const RunLiveSection: React.FC = () => {
  return (
      <section id="run-live" className="scroll-mt-14 relative z-10 py-16 sm:py-20 border-b border-[#1F2A23] bg-[#080A09]/40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-10">
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.16em] text-[#A3FF6F] mb-2">
                01 // Run it live
              </p>
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#E6F0E8]">
                Try a real lookup.
              </h2>
              <p className="text-sm text-[#84958B] mt-2 max-w-xl leading-relaxed">
                Run a DNS lookup, hash a string, inspect a URL, or check a public IP. These demos use
                live public records or work entirely in your browser.
              </p>
            </div>
            <div className="inline-flex items-center gap-2 px-3 py-1.5 border border-[#1F2A23] bg-[#030404] rounded-[3px] font-mono text-[11px] text-[#84958B] self-start sm:self-auto">
              <span className="w-1.5 h-1.5 rounded-full bg-[#A3FF6F] animate-status-dot" />
              <span>LIVE PUBLIC SOURCES</span>
            </div>
          </div>

          <LivePlayground />
        </div>
      </section>
  );
};
