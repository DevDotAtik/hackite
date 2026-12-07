'use client';

import React, { useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { usePathname } from 'next/navigation';
import { TerminalDock } from '@/components/terminal/TerminalDock';
import { useWorkbench } from '@/context/WorkbenchContext';
import { CommandPalette } from '@/layouts/workspace/CommandPalette';
import { Header } from '@/layouts/workspace/Header';
import { Sidebar } from '@/layouts/workspace/Sidebar';

/**
 * Shell for every `/app/*` route: sidebar, header, command palette and the
 * dockable terminal stay mounted while the routed page swaps in.
 */
export const WorkspaceLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    sidebarCollapsed,
    settings,
    terminalOpen,
    setTerminalOpen,
    setPaletteOpen,
    setMobileMenuOpen,
    pendingOpenSearch,
    consumePendingOpenSearch,
  } = useWorkbench();
  const pathname = usePathname() ?? '/app/overview';
  const isFullBleed = pathname.startsWith('/app/utilities/device-link');
  const mainRef = useRef<HTMLElement | null>(null);

  // Each navigation starts at the top with the mobile drawer closed.
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    setMobileMenuOpen(false);
  }, [pathname, setMobileMenuOpen]);

  // Arriving via Ctrl+K from the landing page opens the palette once.
  useEffect(() => {
    if (!pendingOpenSearch) return;
    if (consumePendingOpenSearch()) {
      setPaletteOpen(true);
    }
  }, [pendingOpenSearch, consumePendingOpenSearch, setPaletteOpen]);

  // ` toggles the terminal dock anywhere in the workspace (Ctrl+` inside a field).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '`' && e.code !== 'Backquote') return;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        setTerminalOpen((v) => !v);
        return;
      }
      if (e.altKey) return;
      const el = e.target as HTMLElement | null;
      const typing =
        el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el?.isContentEditable;
      if (!typing) {
        e.preventDefault();
        setTerminalOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setTerminalOpen]);

  return (
    <div
      className={`bg-[#030404] text-[#E6F0E8] flex overflow-x-hidden ${
        isFullBleed ? 'min-h-screen lg:h-screen lg:overflow-hidden' : 'min-h-screen'
      }`}
    >
      <button
        type="button"
        onClick={() => mainRef.current?.focus()}
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[90] focus:px-3 focus:py-2 focus:bg-[#A3FF6F] focus:text-[#030404] focus:font-mono focus:text-xs focus:rounded-[3px]"
      >
        Skip to main content
      </button>

      <Sidebar />

      <div
        className={`flex-1 flex flex-col min-w-0 transition-[padding-left] duration-200 ease-out ${
          isFullBleed ? 'min-h-screen lg:min-h-0 lg:h-screen' : 'min-h-screen'
        } ${sidebarCollapsed ? 'lg:pl-[60px]' : 'lg:pl-[258px]'}`}
      >
        <Header />

        <main
          id="workspace-main"
          ref={mainRef}
          tabIndex={-1}
          className={
            isFullBleed
              ? 'flex-1 w-full flex flex-col min-h-0 p-0 focus:outline-none'
              : `flex-1 w-full max-w-[1440px] mx-auto px-3.5 sm:px-6 focus:outline-none ${
                  settings.compactMode ? 'py-4 sm:py-5' : 'py-5 sm:py-7'
                }`
          }
        >
          <motion.div
            key={pathname}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.16, ease: 'easeOut' }}
            className={isFullBleed ? 'flex-1 w-full flex flex-col min-h-0' : ''}
          >
            {children}
          </motion.div>
        </main>

        {!isFullBleed && (
          <footer className="mt-auto border-t border-[#1F2A23]/70 px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-[#84958B]">
            <span className="inline-flex items-center gap-2.5 min-w-0">
              <span className="shrink-0">HackITE // Intelligence Tools Explorer v2.4</span>
              <button
                type="button"
                onClick={() => setTerminalOpen(true)}
                aria-pressed={terminalOpen}
                className="text-[#A3FF6F] hover:underline cursor-pointer shrink-0"
              >
                terminal <span className="text-[#84958B]">(`)</span>
              </button>
            </span>
            <span className="truncate" title="Current route">
              ROUTE <span className="text-[#E6F0E8]">{pathname}</span>
            </span>
          </footer>
        )}
      </div>

      <CommandPalette />
      <TerminalDock />
    </div>
  );
};
