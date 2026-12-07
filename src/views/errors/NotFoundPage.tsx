'use client';

import React from 'react';
import { ArrowLeft, LayoutDashboard, Search } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { BrandMark } from '@/components/ui/BrandMark';
import { useWorkbench } from '@/context/WorkbenchContext';
import { ROUTES } from '@/routes/paths';

interface NotFoundPageProps {
  /** `workspace` renders inside the app shell; `site` is a standalone screen. */
  scope?: 'site' | 'workspace';
}

const ACTION =
  'inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-mono rounded-[3px] border transition-colors cursor-pointer';

export const NotFoundPage: React.FC<NotFoundPageProps> = ({ scope = 'site' }) => {
  const pathname = usePathname() ?? '/';
  const { setPaletteOpen } = useWorkbench();
  const inWorkspace = scope === 'workspace';

  const panel = (
    <div className="w-full max-w-lg bg-[#080A09] border border-[#1F2A23] rounded-[4px] p-6 sm:p-8 corner-brackets">
      <p className="font-mono text-xs font-semibold tracking-[0.16em] text-[#F5C451]">
        404 // ROUTE NOT FOUND
      </p>
      <h1 className="mt-3 text-2xl sm:text-[28px] font-bold tracking-tight text-[#E6F0E8]">
        Nothing lives at this address.
      </h1>
      <p className="mt-2.5 text-sm text-[#84958B] leading-relaxed">
        {inWorkspace
          ? 'There is no module at this route. It may have been renamed, or the link is incomplete.'
          : 'The page you are looking for does not exist or has moved.'}
      </p>

      <code className="mt-4 block px-3 py-2 bg-[#030404] border border-[#1F2A23] rounded-[3px] font-mono text-xs text-[#45D6FF] break-all">
        {pathname}
      </code>

      <div className="mt-6 flex flex-col sm:flex-row gap-2.5">
        {inWorkspace ? (
          <>
            <Link
              href={ROUTES.overview}
              className={`${ACTION} bg-[#A3FF6F] hover:bg-[#b8ff8f] border-[#A3FF6F] text-[#030404] font-semibold`}
            >
              <LayoutDashboard className="w-3.5 h-3.5" />
              <span>Go to Overview</span>
            </Link>
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className={`${ACTION} bg-[#0C100E] border-[#1F2A23] text-[#E6F0E8] hover:border-[#2F3D33]`}
            >
              <Search className="w-3.5 h-3.5" />
              <span>Search tools</span>
            </button>
          </>
        ) : (
          <>
            <Link
              href={ROUTES.home}
              className={`${ACTION} bg-[#A3FF6F] hover:bg-[#b8ff8f] border-[#A3FF6F] text-[#030404] font-semibold`}
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to home</span>
            </Link>
            <Link
              href={ROUTES.overview}
              className={`${ACTION} bg-[#0C100E] border-[#1F2A23] text-[#E6F0E8] hover:border-[#2F3D33]`}
            >
              <LayoutDashboard className="w-3.5 h-3.5" />
              <span>Open workspace</span>
            </Link>
          </>
        )}
      </div>
    </div>
  );

  if (inWorkspace) {
    return <div className="py-8 sm:py-12 flex justify-center">{panel}</div>;
  }

  return (
    <div className="min-h-screen bg-[#030404] text-[#E6F0E8] flex flex-col">
      <header className="h-14 px-4 sm:px-6 lg:px-10 flex items-center border-b border-[#1F2A23]">
        <Link href={ROUTES.home} aria-label="HackITE home">
          <BrandMark size="sm" />
        </Link>
      </header>
      <main className="flex-1 flex items-center justify-center px-4 py-10 bg-tactical-grid-sm">{panel}</main>
    </div>
  );
};
