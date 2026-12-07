'use client';

import React from 'react';
import { ArrowUpRight, Plus, Star } from 'lucide-react';
import { useWorkbench } from '@/context/WorkbenchContext';
import { ACTIVE_TOOLS, getCategoryById, getToolById } from '@/config/tools';
import { ToolShell } from '@/components/tool/ToolShell';
import { ToolIcon } from '@/components/ui/ToolIcon';

export const FavoritesPage: React.FC = () => {
  const { favorites, toggleFavorite, openTool } = useWorkbench();
  const pinnedTools = favorites.map((id) => getToolById(id));
  const suggested = ACTIVE_TOOLS.filter((t) => !favorites.includes(t.id)).slice(0, 6);

  return (
    <ToolShell toolId="favorites">
      <div className="space-y-6">
        {pinnedTools.length === 0 ? (
          <div className="bg-[#0C100E] border border-dashed border-[#1F2A23] rounded-[4px] py-12 px-4 text-center space-y-2">
            <Star className="w-5 h-5 mx-auto text-[#84958B]" />
            <p className="text-sm font-medium text-[#E6F0E8]">No pinned tools yet</p>
            <p className="text-xs text-[#84958B]">
              Star any tool in the sidebar or click Pin below to keep it handy.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {pinnedTools.map((tool) => {
              const cat = getCategoryById(tool.category);
              return (
                <div
                  key={tool.id}
                  className="group bg-[#0C100E] hover:bg-[#121815] border border-[#1F2A23] hover:border-[#A3FF6F]/50 rounded-[4px] p-4 transition-colors flex flex-col justify-between gap-4"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2 mb-3">
                      <div className="w-8 h-8 rounded-[3px] bg-[#080A09] border border-[#1F2A23] flex items-center justify-center text-[#A3FF6F]">
                        <ToolIcon name={tool.icon} className="w-4 h-4" />
                      </div>
                      <button
                        type="button"
                        onClick={() => toggleFavorite(tool.id)}
                        title="Remove from favorites"
                        className="p-1 text-[#A3FF6F] hover:text-[#FF5555] transition-colors cursor-pointer"
                      >
                        <Star className="w-3.5 h-3.5 fill-current" />
                      </button>
                    </div>
                    <div className="text-[10px] font-mono text-[#84958B] uppercase tracking-wider">
                      {cat.shortLabel} // {tool.shortcutCode}
                    </div>
                    <h3 className="text-sm font-semibold text-[#E6F0E8] mt-0.5">
                      {tool.name}
                    </h3>
                    <p className="text-xs text-[#84958B] mt-1 leading-relaxed">
                      {tool.description}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => openTool(tool.id)}
                    className="w-full py-2 px-3 rounded-[3px] bg-[#080A09] border border-[#1F2A23] group-hover:border-[#A3FF6F]/45 text-xs font-mono text-[#E6F0E8] group-hover:text-[#A3FF6F] inline-flex items-center justify-between transition-colors cursor-pointer"
                  >
                    <span>Launch module</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Quick add more */}
        {suggested.length > 0 && (
          <div className="space-y-3 pt-2 border-t border-[#1F2A23]">
            <h2 className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#84958B]">
              Quick-pin more modules
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {suggested.map((tool) => (
                <div
                  key={tool.id}
                  className="bg-[#080A09] border border-[#1F2A23] rounded-[3px] px-3.5 py-2.5 flex items-center justify-between gap-3"
                >
                  <button
                    type="button"
                    onClick={() => openTool(tool.id)}
                    className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer group"
                  >
                    <ToolIcon name={tool.icon} className="w-3.5 h-3.5 text-[#84958B] group-hover:text-[#E6F0E8] shrink-0" />
                    <span className="text-xs text-[#E6F0E8] group-hover:text-[#A3FF6F] truncate">
                      {tool.name}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleFavorite(tool.id)}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-mono border border-[#1F2A23] rounded-[2px] text-[#84958B] hover:text-[#A3FF6F] hover:border-[#A3FF6F]/50 cursor-pointer shrink-0"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Pin</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </ToolShell>
  );
};
