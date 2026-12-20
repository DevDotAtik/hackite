'use client';

import React, { useState } from 'react';
import { ArrowRight, Menu, X } from 'lucide-react';
import { BrandMark } from '@/components/ui/BrandMark';
import { useWorkbench } from '@/context/WorkbenchContext';
import { jumpToSection, sectionHref } from '@/views/landing/lib/sections';

export const LandingNav: React.FC = () => {
  const { enterWorkspace, session } = useWorkbench();
  const [mobileNav, setMobileNav] = useState(false);

  return (
      <header className="sticky top-0 z-40 border-b border-[#222B38]/80 bg-[#07080B]/90 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-14 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            className="cursor-pointer focus:outline-none"
          >
            <BrandMark size="sm" />
          </button>

          <nav className="hidden md:flex items-center gap-7 text-xs font-mono text-[#8C96A6]">
            <a href={sectionHref('run-live')} onClick={(e) => jumpToSection(e, 'run-live')} className="hover:text-[#34D399] transition-colors">
              Run it live
            </a>
            <a href={sectionHref('featured-tools')} onClick={(e) => jumpToSection(e, 'featured-tools')} className="hover:text-[#E8EDF4] transition-colors">
              Tools
            </a>
            <a href={sectionHref('categories')} onClick={(e) => jumpToSection(e, 'categories')} className="hover:text-[#E8EDF4] transition-colors">
              Categories
            </a>
            <a href={sectionHref('why-hackite')} onClick={(e) => jumpToSection(e, 'why-hackite')} className="hover:text-[#E8EDF4] transition-colors">
              Principles
            </a>
            <a href={sectionHref('preview')} onClick={(e) => jumpToSection(e, 'preview')} className="hover:text-[#E8EDF4] transition-colors">
              Preview
            </a>
          </nav>

          <div className="hidden md:flex items-center gap-3">
            <span className="text-[10px] font-mono text-[#8C96A6] border border-[#222B38] bg-[#0D1015] px-2 py-1 rounded-[2px]">
              {session ? (
                <span className="inline-flex items-center gap-1.5 text-[#34D399]">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#34D399]" />
                  {session.handle}
                </span>
              ) : (
                'v2.4-MVP'
              )}
            </span>
            <button
              type="button"
              onClick={() => enterWorkspace('overview')}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-mono font-semibold bg-[#34D399] text-[#07080B] hover:bg-[#6EE7B7] rounded-[3px] transition-colors cursor-pointer"
            >
              <span>Enter Workspace</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setMobileNav((v) => !v)}
            aria-label="Toggle navigation menu"
            className="md:hidden p-2 text-[#E8EDF4] border border-[#222B38] rounded-[3px] bg-[#0D1015] cursor-pointer"
          >
            {mobileNav ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
        </div>

        {/* Mobile menu dropdown */}
        {mobileNav && (
          <div className="md:hidden border-t border-[#222B38] bg-[#0D1015] px-4 py-4 space-y-3 font-mono text-xs">
            <a
              href={sectionHref('run-live')}
              onClick={(e) => {
                setMobileNav(false);
                jumpToSection(e, 'run-live');
              }}
              className="block py-1.5 text-[#8C96A6] hover:text-[#34D399]"
            >
              01 // Run it live
            </a>
            <a
              href={sectionHref('featured-tools')}
              onClick={(e) => {
                setMobileNav(false);
                jumpToSection(e, 'featured-tools');
              }}
              className="block py-1.5 text-[#8C96A6] hover:text-[#E8EDF4]"
            >
              02 // Featured Tools
            </a>
            <a
              href={sectionHref('categories')}
              onClick={(e) => {
                setMobileNav(false);
                jumpToSection(e, 'categories');
              }}
              className="block py-1.5 text-[#8C96A6] hover:text-[#E8EDF4]"
            >
              03 // Categories
            </a>
            <a
              href={sectionHref('why-hackite')}
              onClick={(e) => {
                setMobileNav(false);
                jumpToSection(e, 'why-hackite');
              }}
              className="block py-1.5 text-[#8C96A6] hover:text-[#E8EDF4]"
            >
              04 // Why Hack.I.T.E
            </a>
            <a
              href={sectionHref('preview')}
              onClick={(e) => {
                setMobileNav(false);
                jumpToSection(e, 'preview');
              }}
              className="block py-1.5 text-[#8C96A6] hover:text-[#E8EDF4]"
            >
              05 // Preview
            </a>
            <button
              type="button"
              onClick={() => {
                setMobileNav(false);
                enterWorkspace('overview');
              }}
              className="w-full mt-2 inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#34D399] text-[#07080B] font-semibold rounded-[3px] cursor-pointer"
            >
              <span>Enter Workspace</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </header>
  );
};
