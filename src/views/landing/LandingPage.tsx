'use client';

import React, { Suspense, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { CategoriesSection } from '@/views/landing/sections/CategoriesSection';
import { FeaturedToolsSection } from '@/views/landing/sections/FeaturedToolsSection';
import { HeroSection } from '@/views/landing/sections/HeroSection';
import { InterfacePreviewSection } from '@/views/landing/sections/InterfacePreviewSection';
import { LandingFooter } from '@/views/landing/sections/LandingFooter';
import { LandingNav } from '@/views/landing/sections/LandingNav';
import { RunLiveSection } from '@/views/landing/sections/RunLiveSection';
import { WhySection } from '@/views/landing/sections/WhySection';

const GRID_FADE =
  'linear-gradient(to bottom, rgba(0,0,0,0.65) 0%, rgba(0,0,0,0.12) 48%, rgba(0,0,0,0.04) 100%)';

const LandingSectionScroll: React.FC = () => {
  const params = useSearchParams();
  const section = params.get('section');

  // Deep links such as /?section=featured-tools land on the right section.
  useEffect(() => {
    if (!section) {
      window.scrollTo({ top: 0 });
      return;
    }
    const id = window.setTimeout(() => {
      document.getElementById(section)?.scrollIntoView({ block: 'start' });
    }, 60);
    return () => window.clearTimeout(id);
  }, [section]);

  return null;
};

export const LandingPage: React.FC = () => {
  return (
    <div className="min-h-screen bg-[#030404] text-[#E6F0E8] relative overflow-x-hidden">
      <Suspense fallback={null}>
        <LandingSectionScroll />
      </Suspense>
      <div
        className="fixed inset-0 bg-tactical-grid opacity-20 pointer-events-none"
        style={{ maskImage: GRID_FADE, WebkitMaskImage: GRID_FADE }}
      />
      <LandingNav />
      <HeroSection />
      <RunLiveSection />
      <FeaturedToolsSection />
      <CategoriesSection />
      <WhySection />
      <InterfacePreviewSection />
      <LandingFooter />
    </div>
  );
};
