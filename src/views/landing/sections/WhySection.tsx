'use client';

import React from 'react';

export const WhySection: React.FC = () => {
  return (
      <section id="why-hackite" className="scroll-mt-14 relative z-10 py-16 sm:py-20 border-b border-[#222B38]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="mb-10 max-w-xl">
            <p className="text-[11px] font-mono uppercase tracking-[0.16em] text-[#34D399] mb-2">
              04 // Architecture
            </p>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#E8EDF4]">
              Execution model
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {[
              {
                index: '01',
                title: 'Shared Target Pivot',
                body: 'Domain, IP, exposure, and TLS modules carry active targets across views.',
                tag: 'WORKFLOW',
              },
              {
                index: '02',
                title: 'Command Palette & Shell',
                body: 'Search with Ctrl + K or run commands directly from the shell.',
                tag: 'SHELL',
              },
              {
                index: '03',
                title: 'Public & Local Sources',
                body: 'Public records cite upstream APIs. Crypto and URL parsing stay in-browser; paid feeds remain disabled.',
                tag: 'SOURCES',
              },
            ].map((item) => (
              <div
                key={item.index}
                className="bg-[#11151C] border border-[#222B38] rounded-[4px] p-6 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between text-[11px] font-mono mb-5 pb-3 border-b border-[#222B38]">
                    <span className="text-[#34D399]">{item.index}</span>
                    <span className="text-[#8C96A6] tracking-widest">{item.tag}</span>
                  </div>
                  <h3 className="text-base font-semibold text-[#E8EDF4] mb-2">
                    {item.title}
                  </h3>
                  <p className="text-xs sm:text-[13px] text-[#8C96A6] leading-relaxed">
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
