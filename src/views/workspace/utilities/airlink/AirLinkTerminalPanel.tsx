'use client';

import React, { useState } from 'react';
import { Loader2, Play, Terminal } from 'lucide-react';
import { CopyButton } from '@/components/ui/CopyButton';
import { useAirLink } from '@/context/AirLinkContext';
import { AirLinkDateDeleteControl } from './AirLinkDateDeleteControl';
import { formatTime } from './airlinkHelpers';

const PRESET_COMMANDS = [
  { label: 'Device Model', cmd: 'getprop ro.product.manufacturer && getprop ro.product.model' },
  { label: 'Kernel / OS', cmd: 'uname -a && getprop ro.build.version.release' },
  { label: 'Uptime & Load', cmd: 'uptime' },
  { label: 'Disk Usage', cmd: 'df -h /sdcard /data 2>/dev/null || df -h' },
  { label: 'Memory', cmd: 'cat /proc/meminfo | head -n 8' },
  { label: 'Network IPs', cmd: 'ip addr show | grep -E "inet |^[0-9]+:"' },
  { label: '3rd-Party Apps', cmd: 'pm list packages -3 | head -n 40' },
  { label: 'Processes', cmd: 'ps -A | head -n 30' },
  { label: 'Ping 1.1.1.1', cmd: 'ping -c 3 1.1.1.1' },
];

export const AirLinkTerminalPanel: React.FC = () => {
  const {
    connState,
    device,
    selectedDeviceId,
    attachedDeviceId,
    commandLogs,
    runShellCommand,
    setErrorBanner,
  } = useAirLink();

  const [cmdInput, setCmdInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [historyIdx, setHistoryIdx] = useState(-1);

  const isAttached = connState === 'paired' && Boolean(device);
  const targetDeviceId = attachedDeviceId || selectedDeviceId;

  const execute = async (rawCmd: string) => {
    const clean = rawCmd.trim();
    if (!clean || busy) return;
    if (!isAttached) {
      setErrorBanner('Attach an online Android device before running shell commands.');
      return;
    }
    setBusy(true);
    setErrorBanner(null);
    setCmdInput('');
    setHistoryIdx(-1);
    try {
      await runShellCommand(clean, 15);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Command execution failed');
    } finally {
      setBusy(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void execute(cmdInput);
      return;
    }
    if (e.key === 'ArrowUp' && commandLogs.length > 0) {
      e.preventDefault();
      const next = Math.min(historyIdx + 1, commandLogs.length - 1);
      setHistoryIdx(next);
      setCmdInput(commandLogs[next].command);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyIdx <= 0) {
        setHistoryIdx(-1);
        setCmdInput('');
      } else {
        const next = historyIdx - 1;
        setHistoryIdx(next);
        setCmdInput(commandLogs[next].command);
      }
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-4">
      <div className="rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-3 sm:p-4 space-y-3 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-[#A3FF6F]" />
            <span className="text-xs font-mono uppercase tracking-wider text-[#E6F0E8]">
              Android Shell Runner (/system/bin/sh)
            </span>
            <span className="px-1.5 py-0.5 text-[9px] font-mono rounded-[2px] border border-[#1F2A23] bg-[#080A09] text-[#84958B]">
              {commandLogs.length} saved runs
            </span>
          </div>
          {targetDeviceId && commandLogs.length > 0 && (
            <AirLinkDateDeleteControl
              deviceId={targetDeviceId}
              kind="commands"
              label="Delete by Date"
            />
          )}
        </div>

        {/* Preset quick commands */}
        <div className="flex flex-wrap gap-1.5">
          {PRESET_COMMANDS.map((p) => (
            <button
              key={p.label}
              type="button"
              disabled={!isAttached || busy}
              onClick={() => void execute(p.cmd)}
              className="px-2 py-1 text-[10px] font-mono rounded-[2px] border border-[#1F2A23] bg-[#080A09] text-[#45D6FF] hover:border-[#45D6FF]/50 disabled:opacity-40 cursor-pointer transition-colors"
            >
              {p.label}
            </button>
          ))}
        </div>

        {/* Prompt Bar */}
        <div className="flex items-center gap-2 bg-[#030404] border border-[#1F2A23] focus-within:border-[#A3FF6F]/60 rounded-[3px] px-3 py-2">
          <span className="text-xs font-mono text-[#A3FF6F] shrink-0">
            android@{(device?.model || 'device').toLowerCase().replace(/\s+/g, '-')}:~$
          </span>
          <input
            type="text"
            value={cmdInput}
            onChange={(e) => setCmdInput(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={!isAttached || busy}
            placeholder={
              isAttached
                ? 'Enter Android shell command (e.g. getprop, df -h, ls /sdcard)...'
                : 'Attach an online Android device to run commands'
            }
            className="flex-1 bg-transparent text-xs font-mono text-[#E6F0E8] focus:outline-none disabled:opacity-50"
          />
          <button
            type="button"
            disabled={!isAttached || busy || !cmdInput.trim()}
            onClick={() => void execute(cmdInput)}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono rounded-[2px] bg-[#A3FF6F] text-[#030404] font-semibold hover:bg-[#b8ff91] disabled:opacity-40 cursor-pointer shrink-0"
          >
            {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3" />}
            <span>Run</span>
          </button>
        </div>
      </div>

      {/* Output & MongoDB Command History */}
      <div className="flex-1 min-h-0 overflow-y-auto space-y-3 pr-0.5">
        {commandLogs.length === 0 ? (
          <div className="rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-8 text-center text-xs font-mono text-[#84958B]">
            No commands executed yet. Use the prompt or a preset above — every command and output is saved in MongoDB.
          </div>
        ) : (
          commandLogs.map((entry, idx) => (
            <div
              key={entry.id || `${entry.ts}-${idx}`}
              className="rounded-[4px] border border-[#1F2A23] bg-[#080A09] overflow-hidden"
            >
              <div className="px-3.5 py-2 border-b border-[#1F2A23] bg-[#0C100E] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[#A3FF6F]">$</span>
                  <code className="text-[#E6F0E8] break-all">{entry.command}</code>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`px-1.5 py-0.5 text-[9px] rounded-[2px] border ${
                      entry.exitCode === 0
                        ? 'border-[#4ADE80]/40 bg-[#4ADE80]/10 text-[#4ADE80]'
                        : 'border-[#FF5A5A]/40 bg-[#FF5A5A]/10 text-[#FF5A5A]'
                    }`}
                  >
                    EXIT {entry.exitCode}
                  </span>
                  <span className="text-[10px] text-[#84958B]">{entry.durationMs}ms</span>
                  <span className="text-[10px] text-[#84958B]">{formatTime(entry.ts)}</span>
                  <CopyButton value={`${entry.stdout}${entry.stderr ? `\n${entry.stderr}` : ''}`} />
                </div>
              </div>
              <pre className="p-3.5 text-xs font-mono text-[#E6F0E8] whitespace-pre-wrap break-words max-h-72 overflow-y-auto bg-[#030404]">
                {entry.stdout || (!entry.stderr ? '(no output)' : '')}
                {entry.stderr && (
                  <span className="block text-[#FF7B7B] mt-1">{entry.stderr}</span>
                )}
              </pre>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
