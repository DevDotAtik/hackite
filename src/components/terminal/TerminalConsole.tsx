'use client';

import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ChevronRight,
  CornerDownLeft,
  HelpCircle,
  Keyboard,
  Loader2,
  Maximize2,
  Minus,
  Plus,
  SquareTerminal,
  Trash2,
  X,
} from 'lucide-react';
import { useWorkbench } from '@/context/WorkbenchContext';
import {
  ShellContext,
  TermLine,
  Tone,
  getCompletions,
  line,
  executeCommand,
} from '@/lib/shell/engine';

const HIST_KEY = 'blackops_shell_history_v1';
const ALIAS_KEY = 'blackops_shell_aliases_v1';

function readStore<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeStore(key: string, value: unknown) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage may be unavailable in private mode — the session still works.
  }
}

const TONE: Record<Tone, string> = {
  default: 'text-[#E8EDF4]',
  ok: 'text-[#4ADE80]',
  info: 'text-[#45D6FF]',
  warn: 'text-[#F5C451]',
  err: 'text-[#FF5555]',
  muted: 'text-[#8C96A6]',
  accent: 'text-[#34D399]',
};

const BANNER = (compact: boolean): TermLine[] => [
  line('HackITE operator shell 2.4 — Intelligence Tools Explorer', 'accent', true),
  line('Every tool runs live from CLI. Pipes work: dns cloudflare.com | grep TXT', 'muted'),
  ...(compact
    ? []
    : [line('help · man <cmd> · myip · cve CVE-2021-44228 · Tab completes · --full opens GUI', 'info')]),
];

const SHORTCUTS: [string, string][] = [
  ['Ctrl + K', 'Graphical command palette'],
  ['`  or  Ctrl + `', 'Toggle the terminal dock'],
  ['Tab', 'Complete command or tool id'],
  ['↑ / ↓', 'Command history'],
  ['Ctrl + R', 'Reverse-search history'],
  ['Ctrl + L', 'Clear the buffer'],
  ['Ctrl + C', 'Cancel the current line'],
  ['Ctrl + U', 'Erase the current line'],
  ['--full', 'Run here, then open the tool'],
  ['| grep / head / wc', 'Filter tool output'],
];

export interface TerminalHandle {
  insert: (text: string) => void;
  focus: () => void;
}

interface TerminalConsoleProps {
  variant?: 'dock' | 'page' | 'compact';
  onRequestClose?: () => void;
  onExpand?: () => void;
  autoFocus?: boolean;
  className?: string;
}

export const TerminalConsole = forwardRef<TerminalHandle, TerminalConsoleProps>(
  ({ variant = 'dock', onRequestClose, onExpand, autoFocus = false, className = '' }, ref) => {
    const {
      session,
      settings,
      updateSettings,
      favorites,
      activity,
      investigations,
      openTool,
      logActivity,
      toggleFavorite,
      setPaletteOpen,
      endSession,
    } = useWorkbench();

    const handle = (session?.handle ?? settings.operatorHandle ?? 'operator')
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '') || 'operator';
    const fontSize = settings.terminalFontSize ?? 12;
    const startedAt = useRef(Date.now()).current;

    const [hydrated, setHydrated] = useState(false);
    const [lines, setLines] = useState<TermLine[]>(() => BANNER(variant === 'compact'));
    const [input, setInput] = useState('');
    const [cwd, setCwd] = useState('~');
    const [busy, setBusy] = useState(false);
    const [history, setHistory] = useState<string[]>([]);
    const [aliases, setAliases] = useState<Record<string, string>>({});
    const [histIdx, setHistIdx] = useState(-1);
    const [revIdx, setRevIdx] = useState(0);
    const [sugOpen, setSugOpen] = useState(false);
    const [sugIdx, setSugIdx] = useState(0);
    const [showShortcuts, setShowShortcuts] = useState(false);
    const [announce, setAnnounce] = useState('');

    const inputRef = useRef<HTMLInputElement | null>(null);
    const logRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
      setHistory(readStore<string[]>(HIST_KEY, []));
      setAliases(readStore(ALIAS_KEY, {}));
      setHydrated(true);
    }, []);
    useEffect(() => {
      if (!hydrated) return;
      writeStore(HIST_KEY, history);
    }, [history, hydrated]);
    useEffect(() => {
      if (!hydrated) return;
      writeStore(ALIAS_KEY, aliases);
    }, [aliases, hydrated]);
    useEffect(() => {
      const el = logRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    }, [lines, busy]);
    useEffect(() => {
      if (autoFocus) {
        const id = window.setTimeout(() => inputRef.current?.focus(), 120);
        return () => window.clearTimeout(id);
      }
    }, [autoFocus]);

    useImperativeHandle(ref, () => ({
      insert: (text: string) => {
        setInput((prev) => (prev ? `${prev.replace(/\s*$/, '')} ${text}` : text));
        setSugOpen(false);
        inputRef.current?.focus();
      },
      focus: () => inputRef.current?.focus(),
    }));

    const prompt = `${handle}@hackite:${cwd}$`;
    const suggestion = useMemo(() => getCompletions(input, { aliases }), [input, aliases]);
    const showSuggestions = sugOpen && suggestion.items.length > 0;
    const append = (next: TermLine[]) => {
      if (!next.length) return;
      setLines((prev) => [...prev.slice(-400), ...next]);
    };

    const shellContext: ShellContext = {
      handle,
      cwd,
      startedAt,
      history,
      aliases,
      favorites,
      activity,
      investigations,
      settings,
      openTool,
      logActivity,
      toggleFavorite,
      openPalette: () => setPaletteOpen(true),
      logout: endSession,
      setAliases,
      clearHistory: () => setHistory([]),
    };

    const run = async (raw: string) => {
      const command = raw.trim();
      if (!command || busy) return;
      append([
        { segments: [{ text: `${prompt} `, tone: 'accent' }, { text: command, tone: 'default' }] },
      ]);
      setInput('');
      setSugOpen(false);
      setHistIdx(-1);
      setBusy(true);
      try {
        const result = await executeCommand(command, shellContext);
        append(result.lines);
        if (result.cwd) setCwd(result.cwd);
        setHistory((prev) => [command, ...prev.filter((h) => h !== command)].slice(0, 150));
        setAnnounce(`${command} finished with exit code ${result.code}`);

        const action = result.action;
        if (action?.type === 'clear') {
          setLines([]);
        } else if (action?.type === 'logout') {
          endSession();
        } else if (action?.type === 'palette') {
          setPaletteOpen(true);
        } else if (action?.type === 'close') {
          onRequestClose?.();
        } else if (action?.type === 'open-tool') {
          const { toolId, prefill } = action;
          window.setTimeout(() => {
            openTool(toolId, prefill);
            onRequestClose?.();
          }, 450);
        }
      } catch {
        append([line('[!] shell error: command aborted', 'err')]);
      } finally {
        setBusy(false);
      }
    };

    const complete = () => {
      if (suggestion.items.length === 0) return;
      const pick = suggestion.items[Math.min(sugIdx, suggestion.items.length - 1)];
      const next = `${input.slice(0, suggestion.from)}${pick} `;
      setInput(next);
      setSugOpen(false);
      inputRef.current?.focus();
    };

    const reverseSearch = () => {
      if (!history.length) return;
      const needle = input.trim().toLowerCase();
      for (let step = 0; step < history.length; step++) {
        const idx = (revIdx + step) % history.length;
        const candidate = history[idx];
        if (!needle || candidate.toLowerCase().includes(needle)) {
          setInput(candidate);
          setRevIdx((idx + 1) % history.length);
          return;
        }
      }
    };

    const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        if (suggestion.items.length === 0) return;
        if (!showSuggestions) {
          setSugOpen(true);
          setSugIdx(0);
        } else {
          complete();
        }
        return;
      }
      if (e.key === 'Escape') {
        if (showSuggestions) {
          e.stopPropagation();
          setSugOpen(false);
        } else if (showShortcuts) {
          e.stopPropagation();
          setShowShortcuts(false);
        }
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        void run(input);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (showSuggestions) {
          setSugIdx((i) => (i - 1 + suggestion.items.length) % suggestion.items.length);
          return;
        }
        if (!history.length) return;
        const next = Math.min(history.length - 1, histIdx + 1);
        setHistIdx(next);
        setInput(history[next] ?? '');
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (showSuggestions) {
          setSugIdx((i) => (i + 1) % suggestion.items.length);
          return;
        }
        if (histIdx <= 0) {
          setHistIdx(-1);
          setInput('');
        } else {
          const next = histIdx - 1;
          setHistIdx(next);
          setInput(history[next] ?? '');
        }
        return;
      }
      if (e.ctrlKey || e.metaKey) {
        const key = e.key.toLowerCase();
        if (key === 'l') {
          e.preventDefault();
          setLines([]);
          return;
        }
        if (key === 'c') {
          e.preventDefault();
          append([{ segments: [{ text: `${prompt} ${input}`, tone: 'muted' }, { text: '^C', tone: 'err' }] }]);
          setInput('');
          return;
        }
        if (key === 'u') {
          e.preventDefault();
          setInput('');
          return;
        }
        if (key === 'r') {
          e.preventDefault();
          reverseSearch();
          return;
        }
        if ((key === 'a' || key === 'e') && inputRef.current) {
          e.preventDefault();
          const pos = key === 'a' ? 0 : inputRef.current.value.length;
          inputRef.current.setSelectionRange(pos, pos);
        }
      }
    };

    const changeFont = (delta: number) => {
      const next = Math.max(10, Math.min(18, fontSize + delta));
      updateSettings({ terminalFontSize: next });
      setAnnounce(`Terminal text size ${next} pixels`);
    };

    const rootHeight =
      variant === 'page' ? 'h-full min-h-[420px]' : variant === 'compact' ? 'h-[330px]' : 'h-full';
    const compact = variant === 'compact';

    return (
      <section
        aria-label="HackITE interactive terminal"
        className={`flex flex-col overflow-hidden bg-[#0D1015] border border-[#222B38] rounded-[3px] ${rootHeight} ${className}`}
        style={{ '--term-size': `${fontSize}px` } as React.CSSProperties}
      >
        {/* Toolbar */}
        <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-[#222B38] bg-[#11151C] shrink-0">
          <div className="flex items-center gap-2 min-w-0 font-mono text-xs text-[#E8EDF4]">
            <SquareTerminal className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
            <span className="truncate">operator shell</span>
            <span className="hidden sm:inline text-[10px] text-[#8C96A6]">// {handle}@hackite</span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <span
              className={`hidden sm:inline-flex items-center gap-1.5 mr-1 px-1.5 py-0.5 text-[9px] font-mono tracking-wider rounded-[2px] border ${
                busy
                  ? 'text-[#45D6FF] border-[#45D6FF]/40 bg-[#45D6FF]/10'
                  : 'text-[#4ADE80] border-[#4ADE80]/30 bg-[#4ADE80]/10'
              }`}
              aria-live="polite"
            >
              {busy ? <Loader2 className="w-2.5 h-2.5 animate-spin" /> : <span className="w-1.5 h-1.5 rounded-full bg-[#4ADE80]" />}
              {busy ? 'RUNNING' : 'READY'}
            </span>

            <div className="hidden sm:flex items-center rounded-[2px] border border-[#222B38] overflow-hidden">
              <button
                type="button"
                onClick={() => changeFont(-1)}
                aria-label="Decrease terminal text size"
                className="p-1.5 text-[#8C96A6] hover:text-[#E8EDF4] hover:bg-[#171D26] cursor-pointer"
              >
                <Minus className="w-3 h-3" />
              </button>
              <span className="px-1 text-[9px] font-mono text-[#8C96A6] tabular-nums">{fontSize}</span>
              <button
                type="button"
                onClick={() => changeFont(1)}
                aria-label="Increase terminal text size"
                className="p-1.5 text-[#8C96A6] hover:text-[#E8EDF4] hover:bg-[#171D26] cursor-pointer"
              >
                <Plus className="w-3 h-3" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                void run('help');
                inputRef.current?.focus();
              }}
              title="Show command index"
              aria-label="Show command index"
              className="p-1.5 rounded-[2px] text-[#8C96A6] hover:text-[#34D399] hover:bg-[#171D26] cursor-pointer"
            >
              <HelpCircle className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setShowShortcuts((v) => !v)}
              aria-expanded={showShortcuts}
              aria-controls="terminal-shortcuts"
              title="Keyboard shortcuts"
              aria-label="Show keyboard shortcuts"
              className={`p-1.5 rounded-[2px] cursor-pointer hover:bg-[#171D26] ${
                showShortcuts ? 'text-[#34D399]' : 'text-[#8C96A6] hover:text-[#E8EDF4]'
              }`}
            >
              <Keyboard className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setLines([])}
              title="Clear terminal"
              aria-label="Clear terminal buffer"
              className="p-1.5 rounded-[2px] text-[#8C96A6] hover:text-[#F5C451] hover:bg-[#171D26] cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
            {onExpand && (
              <button
                type="button"
                onClick={onExpand}
                title="Open the full terminal workspace"
                aria-label="Open the full terminal workspace"
                className="p-1.5 rounded-[2px] text-[#8C96A6] hover:text-[#45D6FF] hover:bg-[#171D26] cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            )}
            {onRequestClose && (
              <button
                type="button"
                onClick={onRequestClose}
                title="Close terminal (Esc)"
                aria-label="Close terminal"
                className="p-1.5 rounded-[2px] text-[#8C96A6] hover:text-[#FF5555] hover:bg-[#171D26] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Accessible shortcut sheet */}
        {showShortcuts && (
          <div
            id="terminal-shortcuts"
            role="region"
            aria-label="Terminal keyboard shortcuts"
            className="border-b border-[#222B38] bg-[#07080B] px-3 py-2.5 shrink-0"
          >
            <div className="flex items-center justify-between mb-1.5">
              <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#8C96A6]">Keyboard</span>
              <button
                type="button"
                onClick={() => setShowShortcuts(false)}
                aria-label="Hide keyboard shortcuts"
                className="text-[#8C96A6] hover:text-[#E8EDF4] cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 font-mono text-[11px]">
              {SHORTCUTS.map(([keys, desc]) => (
                <div key={keys} className="flex items-center gap-2">
                  <dt className="text-[#E8EDF4] shrink-0 min-w-[86px]">{keys}</dt>
                  <dd className="text-[#8C96A6] truncate">{desc}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}

        {/* Output log */}
        <div
          ref={logRef}
          id="terminal-output"
          role="log"
          aria-live="polite"
          aria-relevant="additions"
          aria-label="Terminal output"
          tabIndex={0}
          onClick={() => inputRef.current?.focus()}
          className={`terminal-log flex-1 min-h-0 overflow-y-auto overflow-x-hidden scrollbar-thin px-3 py-2.5 font-mono leading-[1.55] cursor-text ${
            settings.terminalScanlines ? 'terminal-scanlines' : ''
          }`}
        >
          {lines.length === 0 && (
            <p className="text-[#8C96A6] text-xs">Buffer cleared. Type <span className="text-[#34D399]">help</span> or press ↑ for history.</p>
          )}
          {lines.map((l, i) => (
            <div key={i} className="whitespace-pre-wrap break-words">
              {l.segments.length === 0
                ? '\u00A0'
                : l.segments.map((s, j) => (
                    <span key={j} className={`${TONE[s.tone ?? 'default']} ${s.bold ? 'font-semibold' : ''}`}>
                      {s.text}
                    </span>
                  ))}
            </div>
          ))}
          {busy && (
            <div className="text-[#45D6FF] flex items-center gap-1.5">
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>executing…</span>
            </div>
          )}
        </div>

        {/* Prompt + completion */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run(input);
          }}
          className="relative border-t border-[#222B38] bg-[#07080B] shrink-0"
        >
          {showSuggestions && (
            <div className="absolute bottom-full left-2 right-2 mb-1 max-h-44 overflow-y-auto scrollbar-thin bg-[#11151C] border border-[#222B38] rounded-[3px] shadow-[0_-8px_24px_rgba(0,0,0,0.6)] z-10">
              <ul role="listbox" id="terminal-suggestions" aria-label="Command completions" className="py-1">
                {suggestion.items.map((item, i) => (
                  <li key={`${item}-${i}`} role="option" aria-selected={i === sugIdx}>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setSugIdx(i);
                        const next = `${input.slice(0, suggestion.from)}${item} `;
                        setInput(next);
                        setSugOpen(false);
                        inputRef.current?.focus();
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-left font-mono text-xs cursor-pointer ${
                        i === sugIdx ? 'bg-[#17211B] text-[#34D399]' : 'text-[#E8EDF4] hover:bg-[#171D26]'
                      }`}
                    >
                      <span className="truncate">{item}</span>
                      {i === sugIdx && <span className="text-[9px] text-[#8C96A6] shrink-0">TAB</span>}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex items-start gap-2 px-3 py-2">
            <label htmlFor="terminal-input" className="sr-only">
              Terminal command input — type help for the command list
            </label>
            <span
              aria-hidden="true"
              className="font-mono text-[#34D399] shrink-0 max-w-[38%] truncate select-none terminal-input-size"
            >
              {prompt}
            </span>
            <div className="flex items-center flex-1 min-w-0">
              <input
                ref={inputRef}
                id="terminal-input"
                type="text"
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                  setSugOpen(false);
                  setSugIdx(0);
                  setRevIdx(0);
                }}
                onKeyDown={onKeyDown}
                disabled={busy}
                spellCheck={false}
                autoComplete="off"
                autoCapitalize="none"
                enterKeyHint="send"
                placeholder={compact ? 'help · open port-scanner' : 'type a command — help, scan 1.1.1.1, open osint-toolkit…'}
                role="combobox"
                aria-expanded={showSuggestions}
                aria-controls="terminal-suggestions"
                aria-autocomplete="list"
                aria-describedby="terminal-hint"
                aria-activedescendant={showSuggestions ? `terminal-opt-${sugIdx}` : undefined}
                className="terminal-input w-full bg-transparent font-mono text-[#E8EDF4] placeholder:text-[#8C96A6]/60 focus:outline-none disabled:opacity-60"
              />
              <kbd className="hidden sm:inline-flex items-center gap-1 ml-2 px-1.5 py-0.5 text-[9px] font-mono text-[#8C96A6] border border-[#222B38] rounded-[2px] shrink-0">
                <CornerDownLeft className="w-2.5 h-2.5" /> run
              </kbd>
              <button
                type="submit"
                disabled={busy || !input.trim()}
                aria-label="Run command"
                className="ml-1 p-1.5 rounded-[2px] text-[#34D399] hover:bg-[#171D26] disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer shrink-0 sm:hidden"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
          <p id="terminal-hint" className="sr-only">
            Press Tab to complete, Up and Down for history, Control L to clear. Commands address every tool; add --full to
            open the graphical workspace after running.
          </p>
        </form>

        <p role="status" aria-live="polite" className="sr-only">
          {announce}
        </p>
      </section>
    );
  }
);

TerminalConsole.displayName = 'TerminalConsole';
