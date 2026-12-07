'use client';

import React from 'react';

export const WhySection: React.FC = () => {
  return (
      <section id="why-hackite" className="scroll-mt-14 relative z-10 py-16 sm:py-20 border-b border-[#1F2A23]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="mb-10 max-w-xl">
            <p className="text-[11px] font-mono uppercase tracking-[0.16em] text-[#A3FF6F] mb-2">
              04 // Why Hack.I.T.E
            </p>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#E6F0E8]">
                The tools you need, without the tab juggling.
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {[
              {
                index: '01',
                title: 'Follow the evidence.',
                body: 'Start with a domain, pivot to its IP, inspect indexed exposure, then check its TLS certificate without retyping the target.',
                tag: 'WORKFLOW',
              },
              {
                index: '02',
                title: 'Type it or click it.',
                body: 'Search with Ctrl + K, use the operator shell, or open a module directly. The shell and workspace share targets and commands.',
                tag: 'VELOCITY',
              },
              {
                index: '03',
                title: 'Clear limits. Real results.',
                body: 'Public records are labeled with their source. Hashes and URL checks stay in your browser. Paid feeds and OS-level scans are disabled instead of faked.',
                tag: 'TRANSPARENT',
              },
            ].map((item) => (
              <div
                key={item.index}
                className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-6 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between text-[11px] font-mono mb-5 pb-3 border-b border-[#1F2A23]">
                    <span className="text-[#A3FF6F]">{item.index}</span>
                    <span className="text-[#84958B] tracking-widest">{item.tag}</span>
                  </div>
                  <h3 className="text-base font-semibold text-[#E6F0E8] mb-2">
                    {item.title}
                  </h3>
                  <p className="text-xs sm:text-[13px] text-[#84958B] leading-relaxed">
                    {item.body}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
  );
};
