'use client';

import React from 'react';
import { BrandMark } from '@/components/ui/BrandMark';
import { useWorkbench } from '@/context/WorkbenchContext';

export const LandingFooter: React.FC = () => {
  const { enterWorkspace, openTool } = useWorkbench();

  return (
      <footer className="relative z-10 py-10 bg-[#07080B]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
          <div className="space-y-2">
            <BrandMark size="sm" dotted showSubtitle />
            <p className="text-xs text-[#8C96A6] max-w-md">
              Hack.<span className="text-[#34D399]">I.T.E</span> — Local Web Crypto and public DNS,
              registration, routing, and vulnerability records.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-5 text-[11px] font-mono text-[#8C96A6]">
            <button
              type="button"
              onClick={() => enterWorkspace('overview')}
              className="hover:text-[#34D399] transition-colors cursor-pointer"
            >
              Workspace
            </button>
            <button
              type="button"
              onClick={() => openTool('osint-toolkit')}
              className="hover:text-[#34D399] transition-colors cursor-pointer"
            >
              OSINT
            </button>
            <button
              type="button"
              onClick={() => openTool('temp-mail')}
              className="hover:text-[#34D399] transition-colors cursor-pointer"
            >
              Temp Mail
            </button>
            <button
              type="button"
              onClick={() => openTool('phishing-simulator')}
              className="hover:text-[#34D399] transition-colors cursor-pointer"
            >
              SE Lab
            </button>
            <span className="text-[#222B38]">|</span>
            <span>BUILD 2026.04</span>
          </div>
        </div>
      </footer>
  );
};
