'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { toolPath } from '@/routes/paths';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Lock,
  Search,
  Star,
  X,
} from 'lucide-react';
import { CATEGORIES, TOOLS, getToolsByCategory } from '@/config/tools';
import { CategoryId } from '@/types/workbench';
import { useWorkbench } from '@/context/WorkbenchContext';
import { useAirLink } from '@/context/AirLinkContext';
import { BrandMark } from '@/components/ui/BrandMark';
import { ToolIcon } from '@/components/ui/ToolIcon';

export const Sidebar: React.FC = () => {
  const {
    activeTool,
    openTool,
    favorites,
    toggleFavorite,
    activity,
    sidebarCollapsed,
    setSidebarCollapsed,
    mobileMenuOpen,
    setMobileMenuOpen,
    goHome,
  } = useWorkbench();

  const { connState, telemetry, savedDevices } = useAirLink();
  const onlineSavedCount = savedDevices.filter((d) => d.online).length;

  const [filter, setFilter] = useState('');
  const [openGroups, setOpenGroups] = useState<Record<CategoryId, boolean>>({
    general: true,
    recon: true,
    pentest: true,
    network: true,
    social: true,
    utilities: true,
    automation: true,
    system: true,
  });

  const toggleGroup = (id: CategoryId) => {
    setOpenGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  // Ensure the active tool's group stays discoverable when clicked via search
  const activeToolDef = useMemo(
    () => TOOLS.find((t) => t.id === activeTool),
    [activeTool]
  );

  const normalizedFilter = filter.trim().toLowerCase();

  const renderNavBody = (isCollapsed: boolean, isMobile = false) => (
    <div className="flex flex-col h-full bg-[#0D1015] border-r border-[#222B38] select-none">
      {/* Brand header */}
      <div
        className={`h-14 border-b border-[#222B38] flex items-center shrink-0 ${
          isCollapsed ? 'justify-center px-2' : 'justify-between px-3.5'
        }`}
      >
        <button
          type="button"
          onClick={() => openTool('overview')}
          className="cursor-pointer focus:outline-none"
          title="HackITE Overview"
        >
          <BrandMark compact={isCollapsed} size="sm" />
        </button>

        {!isCollapsed && !isMobile && (
          <button
            type="button"
            onClick={() => setSidebarCollapsed(true)}
            title="Collapse sidebar"
            className="p-1.5 rounded-[3px] text-[#8C96A6] hover:text-[#E8EDF4] hover:bg-[#171D26] transition-colors cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
        )}

        {isMobile && (
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close navigation drawer"
            className="p-1.5 rounded-[3px] text-[#8C96A6] hover:text-[#E8EDF4] hover:bg-[#171D26] border border-[#222B38] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Sidebar compact tool filter */}
      {!isCollapsed && (
        <div className="p-2.5 border-b border-[#222B38]/70 shrink-0">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#8C96A6] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter navigation..."
              aria-label="Filter navigation tools"
              className="w-full bg-[#07080B] border border-[#222B38] focus:border-[#34D399]/60 rounded-[3px] pl-8 pr-7 py-1.5 text-[11px] font-mono text-[#E8EDF4] placeholder:text-[#8C96A6]/70 transition-colors"
            />
            {filter && (
              <button
                type="button"
                onClick={() => setFilter('')}
                aria-label="Clear sidebar filter"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#8C96A6] hover:text-[#E8EDF4] cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Navigation groups */}
      <nav
        aria-label="Workbench navigation"
        className={`flex-1 overflow-y-auto scrollbar-thin ${
          isCollapsed ? 'py-2 px-1.5 space-y-2' : 'py-2.5 px-2 space-y-3'
        }`}
      >
        {isCollapsed ? (
          // Compact icon rail
          CATEGORIES.map((cat) => {
            const catTools = getToolsByCategory(cat.id);
            const hasActive = catTools.some((t) => t.id === activeTool);
            return (
              <div
                key={cat.id}
                className="pb-2 border-b border-[#222B38]/60 last:border-b-0 space-y-1"
              >
                {catTools
                  .filter(
                    (t) =>
                      t.category === 'general' ||
                      t.category === 'system' ||
                      t.priority ||
                      t.id === activeTool
                  )
                  .map((tool) => {
                    const active = activeTool === tool.id;
                    return (
                      <Link
                        key={tool.id}
                        href={toolPath(tool.id)}
                        aria-current={active ? 'page' : undefined}
                        title={`${cat.shortLabel} · ${tool.name}`}
                        className={`w-full h-9 flex items-center justify-center rounded-[3px] transition-colors cursor-pointer relative ${
                          active
                            ? 'bg-[#171D26] text-[#34D399] border border-[#34D399]/40'
                            : hasActive
                            ? 'text-[#E8EDF4]/75 hover:text-[#E8EDF4] hover:bg-[#11151C]'
                            : 'text-[#8C96A6] hover:text-[#E8EDF4] hover:bg-[#11151C]'
                        }`}
                      >
                        <ToolIcon name={tool.icon} className="w-4 h-4" />
                      </Link>
                    );
                  })}
              </div>
            );
          })
        ) : (
          // Expanded accordion categories
          <>
            {CATEGORIES.map((cat) => {
              const allCatTools = getToolsByCategory(cat.id);
              const visibleTools = normalizedFilter
                ? allCatTools.filter(
                    (t) =>
                      t.name.toLowerCase().includes(normalizedFilter) ||
                      t.description.toLowerCase().includes(normalizedFilter) ||
                      t.tags.some((tag) => tag.includes(normalizedFilter)) ||
                      cat.label.toLowerCase().includes(normalizedFilter)
                  )
                : allCatTools;

              if (normalizedFilter && visibleTools.length === 0) return null;

              const isOpen =
                Boolean(normalizedFilter) ||
                openGroups[cat.id] ||
                activeToolDef?.category === cat.id;

              return (
                <div key={cat.id} className="space-y-0.5">
                  <button
                    type="button"
                    onClick={() => toggleGroup(cat.id)}
                    className="w-full flex items-center justify-between px-2 py-1 text-[10px] font-mono font-semibold tracking-[0.13em] text-[#8C96A6] hover:text-[#E8EDF4] transition-colors cursor-pointer rounded-[2px]"
                  >
                    <span className="flex items-center gap-1.5 min-w-0 truncate">
                      <ToolIcon name={cat.icon} className="w-3 h-3 shrink-0 opacity-75" />
                      <span className="truncate">{cat.label}</span>
                    </span>
                    <ChevronDown
                      className={`w-3 h-3 shrink-0 transition-transform duration-150 ${
                        isOpen ? 'rotate-0' : '-rotate-90'
                      }`}
                    />
                  </button>

                  <AnimatePresence initial={false}>
                    {isOpen && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.16, ease: 'easeOut' }}
                        className="overflow-hidden"
                      >
                        <div className="space-y-0.5 pt-0.5">
                          {visibleTools.map((tool) => {
                            const active = activeTool === tool.id;
                            const isFav = favorites.includes(tool.id);
                            const isDisabled = tool.mode === 'unavailable';
                            const pinnable =
                              !isDisabled &&
                              tool.category !== 'general' &&
                              tool.category !== 'system';

                            return (
                              <div
                                key={tool.id}
                                title={
                                  isDisabled
                                    ? `Unavailable: ${tool.disabledReason ?? 'Requires paid API or local CLI'}`
                                    : undefined
                                }
                                className={`group relative flex items-center rounded-[3px] transition-all ${
                                  isDisabled
                                    ? active
                                      ? 'bg-[#11151C] text-[#8C96A6] opacity-75'
                                      : 'text-[#8C96A6]/75 opacity-45 hover:opacity-70 hover:bg-[#11151C]/60 grayscale'
                                    : active
                                    ? 'bg-[#171D26] text-[#E8EDF4]'
                                    : 'text-[#8C96A6] hover:bg-[#11151C] hover:text-[#E8EDF4]'
                                }`}
                              >
                                {/* Sharp accent bar for active item */}
                                {active && (
                                  <span
                                    className={`absolute left-0 top-1 bottom-1 w-[2px] rounded-r ${
                                      isDisabled ? 'bg-[#8C96A6]' : 'bg-[#34D399]'
                                    }`}
                                  />
                                )}

                                <Link
                                  href={toolPath(tool.id)}
                                  aria-current={active ? 'page' : undefined}
                                  className="flex-1 flex items-center gap-2.5 pl-2.5 pr-1.5 py-1.5 text-left min-w-0 cursor-pointer"
                                >
                                  <ToolIcon
                                    name={tool.icon}
                                    className={`w-3.5 h-3.5 shrink-0 transition-colors ${
                                      isDisabled
                                        ? 'text-[#8C96A6]/70'
                                        : active
                                        ? 'text-[#34D399]'
                                        : 'text-[#8C96A6] group-hover:text-[#E8EDF4]'
                                    }`}
                                  />
                                  <span
                                    className={`text-[12px] truncate ${
                                      isDisabled
                                        ? 'text-[#8C96A6] line-through decoration-[#2C3645]'
                                        : active
                                        ? 'font-medium text-[#E8EDF4]'
                                        : ''
                                    }`}
                                  >
                                    {tool.name}
                                  </span>
                                </Link>

                                {isDisabled && (
                                  <span className="mr-1.5 inline-flex items-center gap-0.5 px-1 py-0.5 text-[8px] font-mono tracking-wider rounded-[2px] border border-[#2C3645] bg-[#07080B] text-[#8C96A6] shrink-0">
                                    <Lock className="w-2 h-2" />
                                    {tool.disabledTag ?? 'OFF'}
                                  </span>
                                )}

                                {tool.id === 'favorites' && favorites.length > 0 && (
                                  <span className="mr-2 text-[10px] font-mono tabular-nums text-[#8C96A6] bg-[#07080B] border border-[#222B38] px-1.5 rounded-[2px]">
                                    {favorites.length}
                                  </span>
                                )}
                                {tool.id === 'recent-activity' && activity.length > 0 && (
                                  <span className="mr-2 text-[10px] font-mono tabular-nums text-[#8C96A6]">
                                    {activity.length}
                                  </span>
                                )}
                                {tool.id === 'device-link' && (connState === 'paired' || onlineSavedCount > 0) && (
                                  <span
                                    className={`mr-1.5 inline-flex items-center gap-1 px-1.5 py-0.5 text-[9px] font-mono rounded-[2px] border shrink-0 ${
                                      connState === 'paired'
                                        ? telemetry?.screenOn
                                          ? 'border-[#4ADE80]/40 bg-[#4ADE80]/10 text-[#4ADE80]'
                                          : 'border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#F59E0B]'
                                        : 'border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF]'
                                    }`}
                                  >
                                    <span
                                      className={`w-1.5 h-1.5 rounded-full ${
                                        connState === 'paired'
                                          ? telemetry?.screenOn
                                            ? 'bg-[#4ADE80]'
                                            : 'bg-[#F59E0B]'
                                          : 'bg-[#45D6FF]'
                                      }`}
                                    />
                                    {connState === 'paired'
                                      ? telemetry?.screenOn
                                        ? 'LIVE'
                                        : 'IDLE'
                                      : `${onlineSavedCount} ON`}
                                  </span>
                                )}
                                {pinnable && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      toggleFavorite(tool.id);
                                    }}
                                    title={isFav ? 'Unpin tool' : 'Pin to favorites'}
                                    aria-label={isFav ? `Unpin ${tool.name}` : `Pin ${tool.name}`}
                                    className={`mr-1.5 p-1 rounded-[2px] transition-opacity cursor-pointer ${
                                      isFav
                                        ? 'opacity-100 text-[#34D399]'
                                        : 'opacity-0 group-hover:opacity-100 text-[#8C96A6] hover:text-[#E8EDF4]'
                                    }`}
                                  >
                                    <Star
                                      className={`w-3 h-3 ${isFav ? 'fill-[#34D399]' : ''}`}
                                    />
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            })}

            {normalizedFilter &&
              TOOLS.every(
                (t) =>
                  !t.name.toLowerCase().includes(normalizedFilter) &&
                  !t.description.toLowerCase().includes(normalizedFilter) &&
                  !t.tags.some((tag) => tag.includes(normalizedFilter))
              ) && (
                <div className="px-3 py-6 text-center font-mono text-[11px] text-[#8C96A6]">
                  No match for &quot;{filter}&quot;
                  <button
                    type="button"
                    onClick={() => setFilter('')}
                    className="block mx-auto mt-2 text-[#34D399] hover:underline cursor-pointer"
                  >
                    Reset filter
                  </button>
                </div>
              )}
          </>
        )}
      </nav>

      {/* Sidebar footer */}
      <div className="border-t border-[#222B38] p-2.5 shrink-0">
        {isCollapsed ? (
          <button
            type="button"
            onClick={() => setSidebarCollapsed(false)}
            title="Expand sidebar"
            className="w-full h-8 flex items-center justify-center rounded-[3px] text-[#8C96A6] hover:text-[#34D399] hover:bg-[#171D26] transition-colors cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        ) : (
          <div className="flex items-center justify-between gap-2 px-1.5 py-1 text-[10px] font-mono">
            <div className="flex items-center gap-1.5 text-[#8C96A6] min-w-0">
              <span
                className={`w-1.5 h-1.5 rounded-full animate-status-dot shrink-0 ${
                  connState === 'paired'
                    ? telemetry?.screenOn
                      ? 'bg-[#4ADE80]'
                      : 'bg-[#F59E0B]'
                    : onlineSavedCount > 0
                      ? 'bg-[#45D6FF]'
                      : 'bg-[#34D399]'
                }`}
              />
              <span className="truncate">
                {connState === 'paired'
                  ? telemetry?.screenOn
                    ? 'AIRLINK · ACTIVE'
                    : 'AIRLINK · IDLE'
                  : onlineSavedCount > 0
                    ? `AIRLINK · ${onlineSavedCount} ONLINE`
                    : 'LIVE PUBLIC DATA'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                goHome();
              }}
              title="Back to Landing Page"
              className="inline-flex items-center gap-1 text-[#8C96A6] hover:text-[#E8EDF4] transition-colors cursor-pointer shrink-0"
            >
              <span>Intro</span>
              <ExternalLink className="w-2.5 h-2.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop / tablet fixed collapsible sidebar */}
      <aside
        className={`hidden lg:block fixed inset-y-0 left-0 z-30 transition-[width] duration-200 ease-out ${
          sidebarCollapsed ? 'w-[60px]' : 'w-[258px]'
        }`}
      >
        {renderNavBody(sidebarCollapsed, false)}
      </aside>

      {/* Mobile slide-in drawer */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={() => setMobileMenuOpen(false)}
              className="fixed inset-0 z-50 bg-black/70 backdrop-blur-[2px] lg:hidden"
            />
            <motion.aside
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ type: 'tween', duration: 0.22, ease: 'easeOut' }}
              className="fixed inset-y-0 left-0 z-50 w-[280px] max-w-[86vw] lg:hidden shadow-[0_0_48px_rgba(0,0,0,0.8)]"
            >
              {renderNavBody(false, true)}
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </>
  );
};
