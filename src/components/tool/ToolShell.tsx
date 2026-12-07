'use client';

import React from 'react';
import { BookmarkPlus, Lock, RotateCcw, Star } from 'lucide-react';
import { ExecutionMode, ToolId } from '@/types/workbench';
import { getCategoryById, getToolById } from '@/config/tools';
import { useWorkbench } from '@/context/WorkbenchContext';
import { ToolIcon } from '@/components/ui/ToolIcon';

interface ToolShellProps {
  toolId: ToolId;
  onReset?: () => void;
  onSave?: () => void;
  canSave?: boolean;
  rightSlot?: React.ReactNode;
  children: React.ReactNode;
}

const MODE_META: Record<ExecutionMode, { label: string; className: string }> = {
  local: {
    label: 'LOCAL · OFFLINE',
    className: 'text-[#4ADE80] border-[#4ADE80]/30 bg-[#4ADE80]/10',
  },
  'live-free': {
    label: 'LIVE · PUBLIC SOURCE',
    className: 'text-[#A3FF6F] border-[#A3FF6F]/35 bg-[#A3FF6F]/10',
  },
  educational: {
    label: 'EDUCATIONAL LAB',
    className: 'text-[#F5C451] border-[#F5C451]/30 bg-[#F5C451]/10',
  },
  unavailable: {
    label: 'UNAVAILABLE · GRAYED OUT',
    className: 'text-[#84958B] border-[#2A362E] bg-[#080A09]',
  },
  system: {
    label: 'SYSTEM',
    className: 'text-[#84958B] border-[#1F2A23] bg-[#080A09]',
  },
};

export const ToolShell: React.FC<ToolShellProps> = ({
  toolId,
  onReset,
  onSave,
  canSave = false,
  rightSlot,
  children,
}) => {
  const tool = getToolById(toolId);
  const category = getCategoryById(tool.category);
  const { isFavorite, toggleFavorite, settings } = useWorkbench();
  const fav = isFavorite(toolId);
  const isDisabled = tool.mode === 'unavailable';
  const modeMeta = MODE_META[tool.mode];

  return (
    <div className={settings.compactMode ? 'space-y-4' : 'space-y-5'}>
      {/* Header block */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-4 border-b border-[#1F2A23]">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono uppercase tracking-[0.14em]">
            <span className="text-[#84958B]">{category.label}</span>
            {tool.shortcutCode && (
              <span className="text-[#84958B]/70">// {tool.shortcutCode}</span>
            )}
            {settings.showModeBadges && tool.mode !== 'system' && (
              <span
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 border rounded-[2px] text-[9px] tracking-[0.12em] ${modeMeta.className}`}
              >
                {tool.mode === 'live-free' && (
                  <span className="w-1.5 h-1.5 rounded-full bg-[#A3FF6F]" />
                )}
                {isDisabled && <Lock className="w-2.5 h-2.5" />}
                {isDisabled && tool.disabledTag ? tool.disabledTag : modeMeta.label}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2.5">
            <div
              className={`w-8 h-8 rounded-[3px] border flex items-center justify-center shrink-0 ${
                isDisabled
                  ? 'bg-[#080A09] border-[#1F2A23] text-[#84958B] opacity-60'
                  : 'bg-[#0C100E] border-[#1F2A23] text-[#A3FF6F]'
              }`}
            >
              <ToolIcon name={tool.icon} className="w-4 h-4" />
            </div>
            <h1
              className={`text-xl sm:text-2xl font-semibold tracking-tight truncate ${
                isDisabled ? 'text-[#84958B]' : 'text-[#E6F0E8]'
              }`}
            >
              {tool.name}
            </h1>
          </div>
          <p className="text-xs sm:text-[13px] text-[#84958B] max-w-2xl leading-relaxed">
            {tool.description}
          </p>
          {tool.providers && tool.providers.length > 0 && !isDisabled && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-[9px] font-mono uppercase tracking-wider text-[#84958B]/80">
                Sources:
              </span>
              {tool.providers.map((p) => (
                <span
                  key={p}
                  className="px-1.5 py-0.5 text-[9px] font-mono bg-[#080A09] border border-[#1F2A23] text-[#84958B] rounded-[2px]"
                >
                  {p}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {rightSlot}
          {onSave && !isDisabled && (
            <button
              type="button"
              onClick={onSave}
              disabled={!canSave}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#1F2A23] bg-[#0C100E] text-[#E6F0E8] hover:border-[#45D6FF]/60 hover:text-[#45D6FF] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
              <span>Save</span>
            </button>
          )}
          {onReset && !isDisabled && (
            <button
              type="button"
              onClick={onReset}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#1F2A23] bg-[#0C100E] text-[#84958B] hover:text-[#E6F0E8] hover:border-[#2A362E] transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          )}
          {tool.category !== 'general' && tool.category !== 'system' && !isDisabled && (
            <button
              type="button"
              onClick={() => toggleFavorite(toolId)}
              title={fav ? 'Remove from favorites' : 'Pin to favorites'}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border transition-colors cursor-pointer ${
                fav
                  ? 'border-[#A3FF6F]/50 bg-[#A3FF6F]/10 text-[#A3FF6F]'
                  : 'border-[#1F2A23] bg-[#0C100E] text-[#84958B] hover:text-[#E6F0E8] hover:border-[#2A362E]'
              }`}
            >
              <Star className={`w-3.5 h-3.5 ${fav ? 'fill-[#A3FF6F]' : ''}`} />
              <span className="hidden sm:inline">{fav ? 'Pinned' : 'Pin'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Tool content */}
      <div>{children}</div>
    </div>
  );
};
