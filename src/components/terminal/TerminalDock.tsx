'use client';

import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useWorkbench } from '@/context/WorkbenchContext';
import { TerminalConsole } from '@/components/terminal/TerminalConsole';

/** Dockable operator shell. Toggled with ` or Ctrl+`, available on every screen. */
export const TerminalDock: React.FC = () => {
  const { terminalOpen, setTerminalOpen, sidebarCollapsed, openTool } = useWorkbench();

  return (
    <AnimatePresence>
      {terminalOpen && (
        <motion.div
          key="terminal-dock"
          initial={{ y: '100%' }}
          animate={{ y: 0 }}
          exit={{ y: '100%' }}
          transition={{ type: 'tween', duration: 0.2, ease: 'easeOut' }}
          className={`fixed bottom-0 left-0 right-0 z-40 border-t border-[#1F2A23] shadow-[0_-18px_48px_rgba(0,0,0,0.7)] ${
            sidebarCollapsed ? 'lg:left-[60px]' : 'lg:left-[258px]'
          }`}
          role="region"
          aria-label="Docked terminal"
        >
          <TerminalConsole
            variant="dock"
            autoFocus
            className="h-[58vh] sm:h-[46vh] lg:h-[380px] max-h-[78vh] rounded-none border-0 border-t-0"
            onRequestClose={() => setTerminalOpen(false)}
            onExpand={() => {
              setTerminalOpen(false);
              openTool('terminal');
            }}
          />
        </motion.div>
      )}
    </AnimatePresence>
  );
};
