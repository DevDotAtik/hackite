'use client';

import React from 'react';
import { ArrowRight, ExternalLink, Lock, Terminal } from 'lucide-react';
import { ToolId } from '@/types/workbench';
import { getToolById } from '@/config/tools';
import { useWorkbench } from '@/context/WorkbenchContext';
import { ToolShell } from '@/components/tool/ToolShell';
import { CopyButton } from '@/components/ui/CopyButton';

interface UnavailableToolViewProps {
  toolId: ToolId;
}

export const UnavailableToolView: React.FC<UnavailableToolViewProps> = ({ toolId }) => {
  const tool = getToolById(toolId);
  const { openTool } = useWorkbench();

  return (
    <ToolShell toolId={toolId}>
      <div className="max-w-3xl space-y-5">
        {/* Grayed-out disabled mockup bar to make unavailability unmistakably clear */}
        <div
          aria-disabled="true"
          className="bg-[#0D1015] border border-dashed border-[#222B38] rounded-[4px] p-4 flex flex-col sm:flex-row gap-2.5 opacity-40 select-none pointer-events-none grayscale"
        >
          <div className="flex-1 bg-[#07080B] border border-[#222B38] rounded-[3px] px-3.5 py-2.5 text-sm font-mono text-[#8C96A6]">
            Disabled — unavailable without {tool.disabledTag === 'CLI ONLY' ? 'local OS socket access' : 'external paid API key / login'}
          </div>
          <div className="px-5 py-2.5 bg-[#222B38] text-[#8C96A6] font-mono text-xs font-semibold rounded-[3px] text-center">
            Locked
          </div>
        </div>

        {/* Honest explanation card */}
        <div className="bg-[#11151C]/70 border border-[#222B38] rounded-[4px] p-6 space-y-4">
          <div className="flex items-start gap-3.5">
            <div className="w-10 h-10 rounded-[3px] bg-[#0D1015] border border-[#2C3645] flex items-center justify-center text-[#8C96A6] shrink-0">
              <Lock className="w-5 h-5" />
            </div>
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-mono uppercase tracking-[0.14em] text-[#8C96A6]">
                  Disabled in Zero-Cost Browser Mode
                </span>
                {tool.disabledTag && (
                  <span className="px-1.5 py-0.5 text-[9px] font-mono border border-[#2C3645] bg-[#07080B] text-[#8C96A6] rounded-[2px]">
                    {tool.disabledTag}
                  </span>
                )}
              </div>
              <h2 className="text-base font-semibold text-[#E8EDF4]/85">
                {tool.disabledReason}
              </h2>
              {tool.disabledDetail && (
                <p className="text-xs sm:text-[13px] text-[#8C96A6] leading-relaxed pt-0.5">
                  {tool.disabledDetail}
                </p>
              )}
              <p className="text-[11px] font-mono text-[#8C96A6]/80 pt-1">
                HackITE refuses to fabricate fake scan results or hide features behind paid API keys and logins.
              </p>
            </div>
          </div>

          {tool.cliAlternative && (
            <div className="bg-[#07080B] border border-[#222B38] rounded-[3px] p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-[#8C96A6] uppercase tracking-wider">
                <span className="inline-flex items-center gap-1.5">
                  <Terminal className="w-3 h-3 text-[#45D6FF]" />
                  Free Local Linux CLI Alternative
                </span>
                <CopyButton value={tool.cliAlternative} label="Copy command" />
              </div>
              <code className="block font-mono text-xs text-[#E8EDF4] break-all">
                $ {tool.cliAlternative}
              </code>
            </div>
          )}

          <div className="pt-2 flex flex-wrap items-center gap-2.5 border-t border-[#222B38]">
            {tool.alternativeToolId && (
              <button
                type="button"
                onClick={() => openTool(tool.alternativeToolId!)}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-mono font-semibold bg-[#34D399] hover:bg-[#6EE7B7] text-[#07080B] rounded-[3px] transition-colors cursor-pointer"
              >
                <span>{tool.alternativeLabel ?? 'Open free alternative'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
            {tool.alternativeUrl && (
              <a
                href={tool.alternativeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-mono bg-[#0D1015] border border-[#222B38] hover:border-[#45D6FF]/50 text-[#45D6FF] rounded-[3px] transition-colors"
              >
                <span>Open official web portal</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        </div>
      </div>
    </ToolShell>
  );
};
