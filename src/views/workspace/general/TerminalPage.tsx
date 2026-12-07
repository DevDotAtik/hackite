'use client';

import React, { useMemo, useRef, useState } from 'react';
import { Accessibility, ArrowUpRight, Keyboard, PanelBottomOpen, Terminal as TerminalIcon } from 'lucide-react';
import { ToolShell } from '@/components/tool/ToolShell';
import { TerminalConsole, TerminalHandle } from '@/components/terminal/TerminalConsole';
import { COMMAND_CATALOG, PIPE_COMMANDS } from '@/lib/shell/engine';
import { useWorkbench } from '@/context/WorkbenchContext';

export const TerminalPage: React.FC = () => {
  const { setTerminalOpen, pushToast } = useWorkbench();
  const consoleRef = useRef<TerminalHandle | null>(null);
  const [activeGroup, setActiveGroup] = useState('All');

  const groups = useMemo(() => ['All', ...Array.from(new Set(COMMAND_CATALOG.map((c) => c.group)))], []);
  const visible = activeGroup === 'All' ? COMMAND_CATALOG : COMMAND_CATALOG.filter((c) => c.group === activeGroup);

  const insert = (text: string) => {
    consoleRef.current?.insert(text);
  };

  return (
    <ToolShell
      toolId="terminal"
      rightSlot={
        <button
          type="button"
          onClick={() => {
            setTerminalOpen(true);
            pushToast('Terminal dock opened', 'info', 'Press ` anywhere to toggle it');
          }}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono rounded-[3px] border border-[#1F2A23] bg-[#0C100E] text-[#A3FF6F] hover:border-[#A3FF6F]/50 transition-colors cursor-pointer"
        >
          <PanelBottomOpen className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Open dock</span>
        </button>
      }
    >
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-8 2xl:col-span-9 min-w-0">
          <TerminalConsole ref={consoleRef} variant="page" autoFocus className="h-[560px] sm:h-[620px]" />
          <p className="mt-2 text-xs text-[#84958B] font-mono">
            Tip: <span className="text-[#A3FF6F]">scan 1.1.1.1 --full</span> runs the probe, then opens Port Scanner prefilled.
            Output pipes into <span className="text-[#45D6FF]">{PIPE_COMMANDS.join(', ')}</span>.
          </p>
        </div>

        <aside className="xl:col-span-4 2xl:col-span-3 space-y-4 min-w-0">
          <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] overflow-hidden">
            <div className="px-3.5 py-2.5 border-b border-[#1F2A23] bg-[#080A09] flex items-center gap-2">
              <TerminalIcon className="w-3.5 h-3.5 text-[#A3FF6F]" />
              <h2 className="font-mono text-xs uppercase tracking-[0.12em] text-[#E6F0E8]">Command reference</h2>
            </div>

            <div className="flex flex-wrap gap-1 px-2.5 py-2 border-b border-[#1F2A23]">
              {groups.map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setActiveGroup(g)}
                  aria-pressed={activeGroup === g}
                  className={`px-2 py-1 text-[10px] font-mono rounded-[2px] border cursor-pointer transition-colors ${
                    activeGroup === g
                      ? 'bg-[#121815] border-[#A3FF6F]/50 text-[#A3FF6F]'
                      : 'bg-[#030404] border-[#1F2A23] text-[#84958B] hover:text-[#E6F0E8]'
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>

            <ul className="max-h-[330px] overflow-y-auto scrollbar-thin divide-y divide-[#1F2A23]/60">
              {visible.map((cmd) => (
                <li key={cmd.name}>
                  <button
                    type="button"
                    onClick={() => insert(`${cmd.name} `)}
                    className="group w-full text-left px-3.5 py-2 hover:bg-[#121815] transition-colors cursor-pointer"
                    aria-label={`Insert ${cmd.name} command`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <code className="font-mono text-xs text-[#A3FF6F] truncate">{cmd.usage}</code>
                      <span className="font-mono text-[9px] text-[#84958B] opacity-0 group-hover:opacity-100 shrink-0">
                        INSERT ↵
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <p className="text-[11px] text-[#84958B] leading-snug">{cmd.summary}</p>
                      {cmd.toolId && <ArrowUpRight className="w-2.5 h-2.5 text-[#45D6FF] shrink-0" aria-label="has workspace" />}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-3.5 space-y-2.5">
            <div className="flex items-center gap-2">
              <Accessibility className="w-3.5 h-3.5 text-[#45D6FF]" />
              <h2 className="font-mono text-xs uppercase tracking-[0.12em] text-[#E6F0E8]">Accessibility</h2>
            </div>
            <ul className="space-y-1.5 text-[11px] text-[#84958B] leading-relaxed">
              <li>• Output is a polite live region, so results are announced by screen readers.</li>
              <li>• Every command can be inserted from the reference with the keyboard; Tab completes.</li>
              <li>• Text size is adjustable with the A−/A+ controls and is remembered locally.</li>
              <li>• On mobile the input stays at 16px to avoid forced browser zoom.</li>
              <li>• Every command uses read-only public APIs or offline crypto — zero paid keys or external logins.</li>
            </ul>
          </div>

          <div className="bg-[#030404] border border-[#1F2A23] rounded-[4px] p-3.5">
            <div className="flex items-center gap-2 mb-2">
              <Keyboard className="w-3.5 h-3.5 text-[#A3FF6F]" />
              <h2 className="font-mono text-xs uppercase tracking-[0.12em] text-[#E6F0E8]">Open from anywhere</h2>
            </div>
            <p className="text-[11px] text-[#84958B] leading-relaxed">
              Press <kbd className="px-1 border border-[#1F2A23] rounded-[2px] text-[#E6F0E8]">`</kbd> or{' '}
              <kbd className="px-1 border border-[#1F2A23] rounded-[2px] text-[#E6F0E8]">Ctrl + `</kbd> to summon the dock over
              any tool, or head to Settings to resize the type.
            </p>
          </div>
        </aside>
      </div>
    </ToolShell>
  );
};
