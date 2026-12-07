'use client';

import React, { useState } from 'react';
import { ArrowUpRight, Lock } from 'lucide-react';
import { ToolIcon } from '@/components/ui/ToolIcon';
import { useWorkbench } from '@/context/WorkbenchContext';
import { CATEGORIES, getToolsByCategory } from '@/config/tools';
import { CategoryId } from '@/types/workbench';

const explorerCategories = CATEGORIES.filter((c) => c.id !== 'general' && c.id !== 'system');

export const CategoriesSection: React.FC = () => {
  const { openTool } = useWorkbench();
  const [activeCategory, setActiveCategory] = useState<CategoryId>('recon');

  return (
      <section id="categories" className="scroll-mt-14 relative z-10 py-16 sm:py-20 border-b border-[#1F2A23] bg-[#080A09]/40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="mb-10">
            <p className="text-[11px] font-mono uppercase tracking-[0.16em] text-[#45D6FF] mb-2">
              03 // Every module, honestly labeled
            </p>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#E6F0E8]">
              Organized by engagement phase
            </h2>
            <p className="text-sm text-[#84958B] mt-2 max-w-xl leading-relaxed">
              <span className="text-[#A3FF6F] font-mono text-xs">LIVE</span> = public records, fetched now ·{' '}
              <span className="text-[#45D6FF] font-mono text-xs">LOCAL</span> = offline in-browser ·{' '}
              <span className="text-[#84958B] font-mono text-xs">OFF</span> = needs a paid key or raw sockets, grayed out.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Category list */}
            <div className="lg:col-span-4 space-y-1.5">
              {explorerCategories.map((cat) => {
                const count = getToolsByCategory(cat.id).length;
                const active = activeCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setActiveCategory(cat.id)}
                    className={`w-full text-left px-4 py-3.5 rounded-[3px] border transition-colors flex items-center justify-between gap-3 cursor-pointer ${
                      active
                        ? 'bg-[#0C100E] border-[#A3FF6F]/60 text-[#E6F0E8]'
                        : 'bg-[#030404]/60 border-[#1F2A23] text-[#84958B] hover:text-[#E6F0E8] hover:border-[#2A362E]'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <ToolIcon
                        name={cat.icon}
                        className={`w-4 h-4 shrink-0 ${
                          active ? 'text-[#A3FF6F]' : 'text-[#84958B]'
                        }`}
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-mono font-semibold tracking-wider truncate">
                          {cat.label}
                        </div>
                        <div className="text-[11px] text-[#84958B] truncate mt-0.5">
                          {cat.description}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`text-[11px] font-mono px-1.5 py-0.5 rounded-[2px] border tabular-nums shrink-0 ${
                        active
                          ? 'border-[#A3FF6F]/40 text-[#A3FF6F] bg-[#A3FF6F]/10'
                          : 'border-[#1F2A23] text-[#84958B]'
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Active category tool grid */}
            <div className="lg:col-span-8 bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-5 sm:p-6">
              {(() => {
                const cat = explorerCategories.find((c) => c.id === activeCategory)!;
                const catTools = getToolsByCategory(cat.id);
                return (
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-3 pb-4 mb-5 border-b border-[#1F2A23]">
                      <div>
                        <h3 className="text-sm font-mono font-semibold tracking-wider text-[#E6F0E8]">
                          {cat.label}
                        </h3>
                        <p className="text-xs text-[#84958B] mt-1">{cat.description}</p>
                      </div>
                      <span className="text-[10px] font-mono text-[#84958B] uppercase tracking-widest">
                        {catTools.length} modules ready
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {catTools.map((t) => {
                        const isOff = t.mode === 'unavailable';
                        return (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => openTool(t.id)}
                            className={`group text-left p-3.5 rounded-[3px] border transition-all flex items-start gap-3 cursor-pointer ${
                              isOff
                                ? 'bg-[#030404] border-dashed border-[#1F2A23] opacity-45 grayscale hover:opacity-70'
                                : 'bg-[#080A09] border-[#1F2A23] hover:border-[#A3FF6F]/50 hover:bg-[#121815]'
                            }`}
                          >
                            <ToolIcon
                              name={t.icon}
                              className={`w-4 h-4 mt-0.5 shrink-0 transition-colors ${
                                isOff ? 'text-[#84958B]' : 'text-[#84958B] group-hover:text-[#A3FF6F]'
                              }`}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  className={`text-[13px] font-medium truncate ${
                                    isOff
                                      ? 'text-[#84958B] line-through decoration-[#2A362E]'
                                      : 'text-[#E6F0E8]'
                                  }`}
                                >
                                  {t.name}
                                </span>
                                {isOff ? (
                                  <span className="inline-flex items-center gap-0.5 px-1 py-0.5 text-[8px] font-mono border border-[#2A362E] text-[#84958B] rounded-[2px] shrink-0">
                                    <Lock className="w-2 h-2" />
                                    {t.disabledTag ?? 'OFF'}
                                  </span>
                                ) : (
                                  <ArrowUpRight className="w-3.5 h-3.5 text-[#84958B] opacity-0 group-hover:opacity-100 group-hover:text-[#A3FF6F] shrink-0 transition-opacity" />
                                )}
                              </div>
                              <p className="text-[11px] text-[#84958B] mt-0.5 line-clamp-1">
                                {isOff ? t.disabledReason : t.description}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      </section>
  );
};
