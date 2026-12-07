'use client';

import React from 'react';
import { TerminalConsole } from '@/components/terminal/TerminalConsole';
import { useWorkbench } from '@/context/WorkbenchContext';

/**
 * Overview dashboard terminal. Kept as a thin wrapper so the dashboard and the
 * dockable shell always share one command engine and one accessibility model.
 */
export const TerminalWidget: React.FC = () => {
  const { openTool } = useWorkbench();

  return (
    <TerminalConsole
      variant="compact"
      className="h-full min-h-[330px]"
      onExpand={() => openTool('terminal')}
    />
  );
};
