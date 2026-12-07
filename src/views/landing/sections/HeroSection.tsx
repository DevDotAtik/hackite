'use client';

import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowRight } from 'lucide-react';
import { CyberScene3D } from '@/views/landing/components/CyberScene3D';
import { useWorkbench } from '@/context/WorkbenchContext';
import { ACTIVE_TOOLS, UNAVAILABLE_TOOLS } from '@/config/tools';
import { jumpToSection, sectionHref } from '@/views/landing/lib/sections';

export const HeroSection: React.FC = () => {
  const { enterWorkspace } = useWorkbench();
  const [mouseOffset, setMouseOffset] = useState({ x: 0, y: 0 });

  const handleHeroMouseMove = (e: React.MouseEvent<HTMLElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setMouseOffset({
      x: ((e.clientX - rect.left) / rect.width) * 2 - 1,
      y: ((e.clientY - rect.top) / rect.height) * 2 - 1,
    });
  };

  const handleHeroMouseLeave = () => setMouseOffset({ x: 0, y: 0 });

  return (
      <section
        onMouseMove={handleHeroMouseMove}
        onMouseLeave={handleHeroMouseLeave}
        className="relative z-10 border-b border-[#1F2A23]"
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-10 pb-10 sm:pt-14 lg:pt-16 lg:pb-14">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-4 items-center">
            {/* Left column — Editorial Typography & CTAs */}
            <div className="lg:col-span-6 space-y-6 relative z-10">
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.35 }}
                className="inline-flex items-center gap-2.5 px-2.5 py-1 rounded-[2px] border border-[#1F2A23] bg-[#080A09] font-mono text-[11px] tracking-[0.14em]"
              >
                <span className="w-2 h-2 rounded-full bg-[#A3FF6F] animate-status-dot" />
                <span className="text-[#A3FF6F] font-medium">SYSTEM ONLINE</span>
                <span className="text-[#1F2A23]">|</span>
                <span className="text-[#84958B]">INTELLIGENCE TOOLS EXPLORER</span>
              </motion.div>

              <motion.div
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.45, delay: 0.06 }}
                className="space-y-3"
              >
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-sm sm:text-base">
                  <span className="font-bold tracking-[0.12em] text-[#E6F0E8] text-lg sm:text-xl">
                    Hack.<span className="text-[#A3FF6F]">I.T.E</span>
                  </span>
                  <span className="text-[#2A362E]">//</span>
                  <span className="text-xs sm:text-sm text-[#45D6FF] tracking-[0.06em]">
                    Intelligence Tools Explorer
                  </span>
                </div>
                <h1 className="text-[2.45rem] sm:text-5xl lg:text-[3.55rem] font-extrabold tracking-[-0.035em] leading-[1.03] text-[#E6F0E8]">
                  INTO THE DARK
                  <span className="text-[#A3FF6F]">.</span>
                  <br />
                  STAY IN CONTROL
                  <span className="text-[#45D6FF]">.</span>
                </h1>
              </motion.div>

              <motion.p
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.45, delay: 0.12 }}
                className="text-sm sm:text-base text-[#84958B] max-w-lg leading-relaxed"
              >
                <span className="text-[#E6F0E8] font-medium">
                  Hack.<span className="text-[#A3FF6F]">I.T.E</span>
                </span>{' '}
                (Intelligence Tools Explorer) is your unified workspace for reconnaissance,
                security testing, network intelligence, and cybersecurity research.
              </motion.p>

              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.5, delay: 0.16 }}
                className="flex flex-wrap gap-1.5 max-w-lg"
              >
                {[
                  'Live DNS & RDAP',
                  'Shodan ports + CVEs',
                  'Global ping / MTR',
                  'CVE & OSV audits',
                  'Cloud Temp Mail',
                  'Offline file hashing',
                ].map((cap) => (
                  <span
                    key={cap}
                    className="px-2 py-1 text-[10px] font-mono bg-[#080A09]/80 border border-[#1F2A23] text-[#84958B] rounded-[2px]"
                  >
                    {cap}
                  </span>
                ))}
              </motion.div>

              <motion.div
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.45, delay: 0.18 }}
                className="flex flex-wrap items-center gap-3 pt-1"
              >
                <button
                  type="button"
                  onClick={() => enterWorkspace('overview')}
                  className="group inline-flex items-center gap-2 px-5 py-3 text-xs sm:text-[13px] font-mono font-semibold bg-[#A3FF6F] text-[#030404] hover:bg-[#b8ff8f] rounded-[3px] transition-all cursor-pointer shadow-[0_0_24px_rgba(163,255,111,0.16)]"
                >
                  <span>Enter Workspace</span>
                  <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
                </button>

                <a
                  href={sectionHref('featured-tools')} onClick={(e) => jumpToSection(e, 'featured-tools')}
                  className="inline-flex items-center gap-2 px-5 py-3 text-xs sm:text-[13px] font-mono font-medium bg-[#0C100E] text-[#E6F0E8] border border-[#1F2A23] hover:border-[#2F3D33] hover:bg-[#121815] rounded-[3px] transition-colors"
                >
                  <span>Explore Tools</span>
                </a>
              </motion.div>

              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.5, delay: 0.28 }}
                className="pt-3 flex flex-wrap items-center gap-4 text-[11px] font-mono text-[#84958B]"
              >
                <button
                  type="button"
                  onClick={() => {
                    enterWorkspace('overview', true);
                  }}
                  className="inline-flex items-center gap-1.5 hover:text-[#E6F0E8] transition-colors cursor-pointer"
                >
                  <kbd className="px-1.5 py-0.5 text-[10px] bg-[#0C100E] border border-[#1F2A23] rounded-[2px] text-[#E6F0E8]">
                    Ctrl
                  </kbd>
                  <span>+</span>
                  <kbd className="px-1.5 py-0.5 text-[10px] bg-[#0C100E] border border-[#1F2A23] rounded-[2px] text-[#E6F0E8]">
                    K
                  </kbd>
                  <span className="ml-0.5">quick jump to any tool</span>
                </button>
                <span className="hidden sm:inline text-[#1F2A23]">•</span>
                <span>Single-admin authenticated workspace</span>
              </motion.div>
            </div>

            {/* Right column — Interactive Three.js 3D Cybersecurity Scene */}
            <motion.div
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.65, delay: 0.1 }}
              className="lg:col-span-6 relative"
            >
              <CyberScene3D mouseOffset={mouseOffset} />
            </motion.div>
          </div>
        </div>

        {/* Bottom hairline specification bar */}
        <div className="border-t border-[#1F2A23] bg-[#080A09]/80">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-px bg-[#1F2A23] border-x border-[#1F2A23]">
              {[
                { k: 'ACTIVE MODULES', v: `${ACTIVE_TOOLS.length} Live & Local` },
                { k: 'PAID / CLI-ONLY', v: `${UNAVAILABLE_TOOLS.length} Grayed Out` },
                { k: 'COST', v: '$0 · Public Sources' },
                { k: 'NAVIGATION', v: 'Ctrl+K & Live Shell' },
              ].map((item) => (
                <div key={item.k} className="bg-[#080A09] py-3.5 px-4 flex flex-col gap-0.5">
                  <span className="text-[10px] font-mono tracking-[0.14em] text-[#84958B]">
                    {item.k}
                  </span>
                  <span className="text-xs sm:text-[13px] font-medium text-[#E6F0E8]">
                    {item.v}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>
  );
};
