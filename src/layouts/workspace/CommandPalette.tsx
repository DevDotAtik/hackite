'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRight,
  Clock,
  CornerDownLeft,
  Home,
  PanelLeft,
  Search,
  Star,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { TOOLS, getCategoryById } from '@/config/tools';
import { useWorkbench } from '@/context/WorkbenchContext';
import { ToolIcon } from '@/components/ui/ToolIcon';
import { ToolId } from '@/types/workbench';

interface PaletteItem {
  id: string;
  kind: 'tool' | 'command';
  title: string;
  subtitle: string;
  badge: string;
  icon: string;
  isFav?: boolean;
  disabled?: boolean;
  disabledTag?: string;
  toolId?: ToolId;
  action: () => void;
}

export const CommandPalette: React.FC = () => {
  const {
    paletteOpen,
    setPaletteOpen,
    openTool,
    favorites,
    recentSearches,
    addRecentSearch,
    removeRecentSearch,
    clearRecentSearches,
    clearActivity,
    setSidebarCollapsed,
    goHome,
    pushToast,
  } = useWorkbench();

  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (paletteOpen) {
      setQuery('');
      setSelectedIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [paletteOpen]);

  const commands: PaletteItem[] = useMemo(
    () => [
      {
        id: 'cmd-home',
        kind: 'command',
        title: 'Return to Landing Page',
        subtitle: 'Exit workspace to the 3D Hack.I.T.E intro screen',
        badge: 'CMD',
        icon: 'Home',
        action: () => goHome(),
      },
      {
        id: 'cmd-sidebar',
        kind: 'command',
        title: 'Toggle Sidebar Width',
        subtitle: 'Collapse or expand the left navigation rail',
        badge: 'CMD',
        icon: 'PanelLeft',
        action: () => {
          setSidebarCollapsed((v) => !v);
          pushToast('Sidebar layout toggled', 'info');
        },
      },
      {
        id: 'cmd-clear-activity',
        kind: 'command',
        title: 'Clear Recent Activity Log',
        subtitle: 'Remove all recorded tool operations from local storage',
        badge: 'CMD',
        icon: 'Trash2',
        action: () => clearActivity(),
      },
    ],
    [clearActivity, pushToast, setSidebarCollapsed, goHome]
  );

  const results: PaletteItem[] = useMemo(() => {
    const raw = query.trim();
    const isCmdMode = raw.startsWith('>');
    const q = (isCmdMode ? raw.slice(1) : raw).trim().toLowerCase();

    const makeToolItem = (t: (typeof TOOLS)[number]): PaletteItem => ({
      id: `tool-${t.id}`,
      kind: 'tool',
      title: t.name,
      subtitle: t.description,
      badge:
        t.mode === 'unavailable'
          ? t.disabledTag ?? 'OFF'
          : getCategoryById(t.category).shortLabel.toUpperCase(),
      icon: t.icon,
      isFav: favorites.includes(t.id),
      disabled: t.mode === 'unavailable',
      disabledTag: t.disabledTag,
      toolId: t.id,
      action: () => {
        if (q) addRecentSearch(raw);
        openTool(t.id);
      },
    });

    if (!q && !isCmdMode) {
      // Suggestions: Favorites first, then key priority tools + commands
      const favTools = TOOLS.filter((t) => favorites.includes(t.id)).map(makeToolItem);
      const priorityRest = TOOLS.filter(
        (t) => t.priority && !favorites.includes(t.id)
      ).map(makeToolItem);
      return [...favTools, ...priorityRest, ...commands];
    }

    const matchedCmds = commands.filter(
      (c) =>
        !q ||
        c.title.toLowerCase().includes(q) ||
        c.subtitle.toLowerCase().includes(q)
    );

    if (isCmdMode) return matchedCmds;

    const scoredTools = TOOLS.map((t) => {
      const cat = getCategoryById(t.category);
      let score = 0;
      const nameL = t.name.toLowerCase();
      if (nameL === q) score += 100;
      else if (nameL.startsWith(q)) score += 60;
      else if (nameL.includes(q)) score += 40;
      if (t.shortcutCode?.toLowerCase().includes(q)) score += 35;
      if (cat.label.toLowerCase().includes(q) || cat.shortLabel.toLowerCase().includes(q)) score += 24;
      if (t.tags.some((tag) => tag.toLowerCase().includes(q))) score += 28;
      if (t.description.toLowerCase().includes(q)) score += 12;
      if (score > 0 && favorites.includes(t.id)) score += 5;
      return { tool: t, score };
    })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((x) => makeToolItem(x.tool));

    return [...scoredTools, ...matchedCmds];
  }, [query, favorites, commands, addRecentSearch, openTool]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  // Keep active row visible on arrow-key scroll
  useEffect(() => {
    const activeEl = listRef.current?.querySelector(`[data-idx="${selectedIndex}"]`);
    if (activeEl) {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedIndex]);

  const executeItem = (item: PaletteItem) => {
    setPaletteOpen(false);
    item.action();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      setPaletteOpen(false);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (results.length > 0) {
        setSelectedIndex((prev) => (prev + 1) % results.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (results.length > 0) {
        setSelectedIndex((prev) => (prev - 1 + results.length) % results.length);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = results[selectedIndex];
      if (target) executeItem(target);
    }
  };

  const renderCommandIcon = (name: string) => {
    if (name === 'Home') return <Home className="w-4 h-4" />;
    if (name === 'PanelLeft') return <PanelLeft className="w-4 h-4" />;
    if (name === 'Trash2') return <Trash2 className="w-4 h-4" />;
    return <Terminal className="w-4 h-4" />;
  };

  const suggestionPills = ['port', 'osint', 'dns', 'jwt', 'hash', 'phishing', '>'];

  return (
    <AnimatePresence>
      {paletteOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-start justify-center pt-[10vh] sm:pt-[13vh] px-3 sm:px-4"
          role="dialog"
          aria-modal="true"
          aria-label="Global tool and command search"
        >
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            onClick={() => setPaletteOpen(false)}
            className="fixed inset-0 bg-black/75 backdrop-blur-[2px]"
          />

          {/* Palette surface */}
          <motion.div
            initial={{ opacity: 0, y: -10, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.985 }}
            transition={{ duration: 0.16, ease: 'easeOut' }}
            onKeyDown={handleKeyDown}
            className="relative w-full max-w-2xl bg-[#080A09] border border-[#1F2A23] rounded-[4px] shadow-[0_24px_72px_rgba(0,0,0,0.85)] overflow-hidden corner-brackets"
          >
            {/* Search input header */}
            <div className="flex items-center gap-3 px-4 h-13 border-b border-[#1F2A23] bg-[#0C100E]/70">
              <Search className="w-4 h-4 text-[#A3FF6F] shrink-0" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search tools, commands, categories... (type '>' for actions)"
                className="flex-1 bg-transparent text-sm font-mono text-[#E6F0E8] placeholder:text-[#84958B]/75 focus:outline-none min-w-0"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    inputRef.current?.focus();
                  }}
                  aria-label="Clear search query"
                  className="p-1 text-[#84958B] hover:text-[#E6F0E8] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              <kbd className="hidden sm:inline-block px-1.5 py-0.5 text-[10px] font-mono text-[#84958B] border border-[#1F2A23] bg-[#030404] rounded-[2px]">
                ESC
              </kbd>
            </div>

            {/* Recent searches + quick suggestions when empty */}
            {!query && (
              <div className="px-4 py-2.5 border-b border-[#1F2A23]/80 bg-[#030404]/60 space-y-2">
                {recentSearches.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 text-[10px] font-mono text-[#84958B] uppercase tracking-wider mr-1">
                      <Clock className="w-3 h-3" />
                      Recent:
                    </span>
                    {recentSearches.map((term) => (
                      <span
                        key={term}
                        className="inline-flex items-center gap-1 bg-[#0C100E] border border-[#1F2A23] rounded-[2px] pl-2 pr-1 py-0.5 text-[11px] font-mono text-[#E6F0E8]"
                      >
                        <button
                          type="button"
                          onClick={() => setQuery(term)}
                          className="hover:text-[#A3FF6F] cursor-pointer"
                        >
                          {term}
                        </button>
                        <button
                          type="button"
                          onClick={() => removeRecentSearch(term)}
                          aria-label={`Remove ${term}`}
                          className="text-[#84958B] hover:text-[#FF5555] cursor-pointer"
                        >
                          <X className="w-2.5 h-2.5" />
                        </button>
                      </span>
                    ))}
                    <button
                      type="button"
                      onClick={clearRecentSearches}
                      className="ml-auto text-[10px] font-mono text-[#84958B] hover:text-[#E6F0E8] cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] font-mono text-[#84958B] uppercase tracking-wider mr-1">
                    Try:
                  </span>
                  {suggestionPills.map((pill) => (
                    <button
                      key={pill}
                      type="button"
                      onClick={() => setQuery(pill)}
                      className="px-1.5 py-0.5 text-[10px] font-mono bg-[#080A09] border border-[#1F2A23] text-[#84958B] hover:text-[#45D6FF] hover:border-[#45D6FF]/40 rounded-[2px] transition-colors cursor-pointer"
                    >
                      {pill === '>' ? '> commands' : pill}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Results list */}
            <div
              ref={listRef}
              className="max-h-[54vh] overflow-y-auto scrollbar-thin p-2"
            >
              {results.length === 0 ? (
                <div className="py-12 px-4 text-center space-y-2 font-mono">
                  <div className="text-xs text-[#E6F0E8]">
                    No tools or commands matched &quot;{query}&quot;
                  </div>
                  <p className="text-[11px] text-[#84958B]">
                    Search by module name (e.g. &quot;Port Scanner&quot;), category (&quot;recon&quot;), or tag (&quot;sha256&quot;, &quot;nmap&quot;, &quot;csp&quot;).
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('');
                      inputRef.current?.focus();
                    }}
                    className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] border border-[#1F2A23] bg-[#0C100E] text-[#A3FF6F] hover:border-[#A3FF6F]/50 rounded-[3px] cursor-pointer"
                  >
                    Reset search
                  </button>
                </div>
              ) : (
                <div className="space-y-0.5">
                  <div className="px-2.5 py-1 text-[10px] font-mono uppercase tracking-[0.14em] text-[#84958B]">
                    {query
                      ? `${results.length} result${results.length === 1 ? '' : 's'}`
                      : 'Suggested tools & commands'}
                  </div>

                  {results.map((item, idx) => {
                    const active = idx === selectedIndex;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-idx={idx}
                        onMouseEnter={() => setSelectedIndex(idx)}
                        onClick={() => executeItem(item)}
                        className={`w-full flex items-center gap-3 px-2.5 py-2.5 rounded-[3px] text-left transition-colors cursor-pointer border ${
                          item.disabled
                            ? active
                              ? 'bg-[#0C100E] border-[#2A362E] text-[#84958B] opacity-75 grayscale'
                              : 'bg-transparent border-transparent text-[#84958B] opacity-45 grayscale hover:opacity-65'
                            : active
                            ? 'bg-[#121815] border-[#A3FF6F]/45 text-[#E6F0E8]'
                            : 'bg-transparent border-transparent text-[#84958B] hover:bg-[#0C100E]'
                        }`}
                      >
                        <div
                          className={`w-8 h-8 rounded-[3px] border flex items-center justify-center shrink-0 ${
                            active
                              ? 'bg-[#080A09] border-[#A3FF6F]/50 text-[#A3FF6F]'
                              : 'bg-[#0C100E] border-[#1F2A23] text-[#84958B]'
                          }`}
                        >
                          {item.kind === 'tool' ? (
                            <ToolIcon name={item.icon} className="w-4 h-4" />
                          ) : (
                            renderCommandIcon(item.icon)
                          )}
                        </div>

                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className={`text-[13px] truncate ${
                                active ? 'font-semibold text-[#E6F0E8]' : 'font-medium text-[#E6F0E8]/90'
                              }`}
                            >
                              {item.title}
                            </span>
                            {item.isFav && (
                              <Star className="w-3 h-3 text-[#A3FF6F] fill-[#A3FF6F] shrink-0" />
                            )}
                          </div>
                          <p className="text-[11px] text-[#84958B] truncate mt-0.5">
                            {item.subtitle}
                          </p>
                        </div>

                        <span
                          className={`hidden sm:inline-block px-1.5 py-0.5 text-[9px] font-mono tracking-wider rounded-[2px] border shrink-0 ${
                            item.kind === 'command'
                              ? 'border-[#45D6FF]/35 text-[#45D6FF] bg-[#45D6FF]/10'
                              : 'border-[#1F2A23] text-[#84958B] bg-[#030404]'
                          }`}
                        >
                          {item.badge}
                        </span>

                        {active && (
                          <ArrowRight className="w-3.5 h-3.5 text-[#A3FF6F] shrink-0" />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Footer keymap hints */}
            <div className="px-4 py-2 border-t border-[#1F2A23] bg-[#030404] flex items-center justify-between text-[10px] font-mono text-[#84958B]">
              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1">
                  <kbd className="px-1 border border-[#1F2A23] rounded-[2px] text-[#E6F0E8]">↑↓</kbd>
                  <span>Navigate</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <kbd className="px-1 border border-[#1F2A23] rounded-[2px] text-[#E6F0E8] inline-flex items-center">
                    <CornerDownLeft className="w-2.5 h-2.5" />
                  </kbd>
                  <span>Open</span>
                </span>
              </div>
              <span className="hidden sm:inline">HackITE COMMAND PALETTE</span>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
