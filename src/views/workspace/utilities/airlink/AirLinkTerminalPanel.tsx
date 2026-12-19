'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  ExternalLink,
  Loader2,
  Play,
  RefreshCw,
  Server,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react';
import { CopyButton } from '@/components/ui/CopyButton';
import { useAirLink } from '@/context/AirLinkContext';
import type { SshStatusResult } from '@/lib/deviceLink/protocol';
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
    client,
    connState,
    device,
    selectedDeviceId,
    attachedDeviceId,
    commandLogs,
    runShellCommand,
    subscribeShellOutput,
    setErrorBanner,
  } = useAirLink();

  const [mode, setMode] = useState<'interactive' | 'runner' | 'ssh'>('interactive');
  const [cmdInput, setCmdInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [historyIdx, setHistoryIdx] = useState(-1);

  // Interactive persistent shell state
  const [sessionOpen, setSessionOpen] = useState(false);
  const [sessionBusy, setSessionBusy] = useState(false);
  const [sessionOutput, setSessionOutput] = useState('');
  const [interactiveInput, setInteractiveInput] = useState('');
  const outputEndRef = useRef<HTMLDivElement | null>(null);

  // SSH / Termux status state
  const [sshPort, setSshPort] = useState(8022);
  const [sshStatus, setSshStatus] = useState<SshStatusResult | null>(null);
  const [sshBusy, setSshBusy] = useState(false);

  const isAttached = connState === 'paired' && Boolean(device);
  const targetDeviceId = attachedDeviceId || selectedDeviceId;

  useEffect(() => {
    const unsub = subscribeShellOutput((evt) => {
      if (evt.data) {
        setSessionOutput((prev) => {
          const next = prev + evt.data;
          return next.length > 120_000 ? next.slice(-100_000) : next;
        });
      }
      if (evt.closed) {
        setSessionOpen(false);
      }
    });
    return unsub;
  }, [subscribeShellOutput]);

  useEffect(() => {
    outputEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [sessionOutput]);

  const startSession = async () => {
    if (!client || !isAttached) return;
    setSessionBusy(true);
    setErrorBanner(null);
    try {
      const res = await client.call<{ cwd?: string }>('shell.open', {});
      setSessionOpen(true);
      setSessionOutput((prev) =>
        `${prev}${prev ? '\n' : ''}[AirLink Internet Shell connected · cwd=${res.cwd || '/sdcard'}]\n`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to start interactive shell');
    } finally {
      setSessionBusy(false);
    }
  };

  const stopSession = async () => {
    if (!client) return;
    try {
      await client.call('shell.close', {});
    } catch {
      // ignore
    } finally {
      setSessionOpen(false);
    }
  };

  const sendInteractive = async (raw: string, appendNewline = true) => {
    if (!client || !sessionOpen) return;
    const payload = appendNewline ? `${raw}\n` : raw;
    if (appendNewline) {
      setSessionOutput((prev) => `${prev}$ ${raw}\n`);
      setInteractiveInput('');
    }
    try {
      await client.call('shell.input', { data: payload });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to send shell input');
    }
  };

  const checkSshStatus = async () => {
    if (!client || !isAttached) return;
    setSshBusy(true);
    setErrorBanner(null);
    try {
      const res = await client.call<SshStatusResult>('ssh.status', { port: sshPort }, 15_000);
      setSshStatus(res);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to check SSH status');
    } finally {
      setSshBusy(false);
    }
  };

  const handleLaunchTermux = async () => {
    if (!client || !isAttached) return;
    setErrorBanner(null);
    try {
      await client.call('ssh.launch_termux', {});
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to launch Termux');
    }
  };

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
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setMode('interactive')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono rounded-[3px] border cursor-pointer ${
                mode === 'interactive'
                  ? 'border-[#A3FF6F]/60 bg-[#A3FF6F]/15 text-[#A3FF6F]'
                  : 'border-[#1F2A23] bg-[#080A09] text-[#84958B]'
              }`}
            >
              <Terminal className="w-3.5 h-3.5" />
              <span>Interactive Shell (Internet)</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('runner')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono rounded-[3px] border cursor-pointer ${
                mode === 'runner'
                  ? 'border-[#A3FF6F]/60 bg-[#A3FF6F]/15 text-[#A3FF6F]'
                  : 'border-[#1F2A23] bg-[#080A09] text-[#84958B]'
              }`}
            >
              <Play className="w-3.5 h-3.5" />
              <span>Command Runner ({commandLogs.length})</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('ssh');
                if (isAttached && !sshStatus) void checkSshStatus();
              }}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono rounded-[3px] border cursor-pointer ${
                mode === 'ssh'
                  ? 'border-[#45D6FF]/60 bg-[#45D6FF]/15 text-[#45D6FF]'
                  : 'border-[#1F2A23] bg-[#080A09] text-[#84958B]'
              }`}
            >
              <Server className="w-3.5 h-3.5" />
              <span>SSH / Termux Server</span>
            </button>
          </div>

          {mode === 'runner' && targetDeviceId && commandLogs.length > 0 && (
            <AirLinkDateDeleteControl
              deviceId={targetDeviceId}
              kind="commands"
              label="Delete by Date"
            />
          )}
        </div>

        {mode === 'runner' && (
          <>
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
          </>
        )}
      </div>

      {/* MODE 1: INTERACTIVE PERSISTENT SHELL OVER INTERNET */}
      {mode === 'interactive' && (
        <div className="flex-1 min-h-0 flex flex-col rounded-[4px] border border-[#1F2A23] bg-[#080A09] overflow-hidden">
          <div className="px-3.5 py-2 border-b border-[#1F2A23] bg-[#0C100E] flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
            <div className="flex items-center gap-2">
              <span
                className={`w-2 h-2 rounded-full ${
                  sessionOpen ? 'bg-[#A3FF6F] animate-pulse' : 'bg-[#84958B]'
                }`}
              />
              <span className="text-[#E6F0E8]">
                {sessionOpen ? 'Persistent Shell Connected (via AirLink Internet Relay)' : 'Persistent Shell Idle'}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {!sessionOpen ? (
                <button
                  type="button"
                  disabled={!isAttached || sessionBusy}
                  onClick={() => void startSession()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] rounded-[2px] bg-[#A3FF6F] text-[#030404] font-semibold disabled:opacity-40 cursor-pointer"
                >
                  {sessionBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3" />}
                  <span>Start Session</span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => void sendInteractive('\u0003', false)}
                    className="px-2 py-1 text-[11px] rounded-[2px] border border-[#F5C451]/40 bg-[#F5C451]/10 text-[#F5C451] cursor-pointer"
                  >
                    Ctrl+C
                  </button>
                  <button
                    type="button"
                    onClick={() => void stopSession()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] rounded-[2px] bg-[#FF6B6B] text-[#030404] font-semibold cursor-pointer"
                  >
                    <Square className="w-3 h-3" />
                    <span>Close</span>
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setSessionOutput('')}
                title="Clear terminal output"
                className="p-1 rounded-[2px] border border-[#1F2A23] text-[#84958B] hover:text-[#E6F0E8] cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <pre className="flex-1 min-h-[260px] max-h-[520px] overflow-auto p-3.5 font-mono text-xs text-[#E6F0E8] whitespace-pre-wrap break-words bg-[#030404]">
            {sessionOutput ||
              'Click "Start Session" to open a persistent /system/bin/sh shell over the Internet (no LAN or port forwarding needed). Working directory (cd) and environment variables persist across commands.'}
            <div ref={outputEndRef} />
          </pre>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (interactiveInput.trim()) void sendInteractive(interactiveInput, true);
            }}
            className="flex items-center gap-2 px-3 py-2 border-t border-[#1F2A23] bg-[#0C100E]"
          >
            <span className="text-xs font-mono text-[#A3FF6F]">$</span>
            <input
              type="text"
              value={interactiveInput}
              onChange={(e) => setInteractiveInput(e.target.value)}
              disabled={!sessionOpen}
              placeholder={sessionOpen ? 'Type shell command and press Enter...' : 'Start session first...'}
              className="flex-1 bg-transparent text-xs font-mono text-[#E6F0E8] focus:outline-none disabled:opacity-40"
            />
            <button
              type="submit"
              disabled={!sessionOpen || !interactiveInput.trim()}
              className="px-2.5 py-1 text-[11px] font-mono rounded-[2px] bg-[#A3FF6F] text-[#030404] font-semibold disabled:opacity-40 cursor-pointer"
            >
              Send
            </button>
          </form>
        </div>
      )}

      {/* MODE 2: STATELESS COMMAND RUNNER LOGS */}
      {mode === 'runner' && (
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
                <pre className="p-3.5 text-[11px] font-mono text-[#E6F0E8] whitespace-pre-wrap break-words max-h-64 overflow-y-auto">
                  {entry.stdout || '(no stdout)'}
                </pre>
                {entry.stderr && (
                  <pre className="px-3.5 pb-3 text-[11px] font-mono text-[#FF8A8A] whitespace-pre-wrap break-words">
                    {entry.stderr}
                  </pre>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* MODE 3: SSH / TERMUX SERVER STATUS */}
      {mode === 'ssh' && (
        <div className="rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-4 space-y-4 font-mono text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[#E6F0E8] font-semibold">
              Phone SSH Daemon (Termux / Local SSH) &amp; Internet Shell
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                value={sshPort}
                onChange={(e) => setSshPort(Number(e.target.value) || 8022)}
                className="w-20 bg-[#030404] border border-[#1F2A23] rounded-[3px] px-2 py-1 text-xs text-[#E6F0E8]"
              />
              <button
                type="button"
                disabled={!isAttached || sshBusy}
                onClick={() => void checkSshStatus()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[3px] border border-[#1F2A23] bg-[#080A09] text-[#45D6FF] cursor-pointer disabled:opacity-40"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${sshBusy ? 'animate-spin' : ''}`} />
                <span>Probe SSH</span>
              </button>
              <button
                type="button"
                disabled={!isAttached}
                onClick={() => void handleLaunchTermux()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[3px] border border-[#A3FF6F]/40 bg-[#A3FF6F]/10 text-[#A3FF6F] cursor-pointer disabled:opacity-40"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Launch Termux</span>
              </button>
            </div>
          </div>

          {sshStatus && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="p-3 rounded-[3px] border border-[#1F2A23] bg-[#080A09]">
                <div className="text-[10px] text-[#84958B] uppercase">SSH Listener</div>
                <div className={sshStatus.listening ? 'text-[#A3FF6F] font-semibold mt-1' : 'text-[#F5C451] mt-1'}>
                  {sshStatus.listening ? `ACTIVE (ports: ${sshStatus.openPorts.join(', ')})` : 'Not Listening'}
                </div>
              </div>
              <div className="p-3 rounded-[3px] border border-[#1F2A23] bg-[#080A09]">
                <div className="text-[10px] text-[#84958B] uppercase">Termux App</div>
                <div className={sshStatus.termuxInstalled ? 'text-[#A3FF6F] font-semibold mt-1' : 'text-[#84958B] mt-1'}>
                  {sshStatus.termuxInstalled ? 'Installed (com.termux)' : 'Not Installed'}
                </div>
              </div>
              <div className="p-3 rounded-[3px] border border-[#1F2A23] bg-[#080A09]">
                <div className="text-[10px] text-[#84958B] uppercase">Internet Relay Shell</div>
                <div className="text-[#45D6FF] font-semibold mt-1">Ready (No LAN Required)</div>
              </div>
            </div>
          )}

          <div className="p-3 rounded-[3px] border border-[#1F2A23] bg-[#080A09] text-[11px] text-[#84958B] space-y-1.5">
            <div className="text-[#E6F0E8]">How to use over the Internet without LAN:</div>
            <div>1. Use <span className="text-[#A3FF6F]">Interactive Shell (Internet)</span> tab above for a persistent remote shell directly through AirLink&apos;s WSS relay — works on 4G/5G/any Wi-Fi with zero extra apps.</div>
            <div>2. If you want a full Linux/SSH environment in Termux on the phone, open Termux and run: <code className="text-[#45D6FF]">pkg install openssh &amp;&amp; sshd</code> (listens on port 8022).</div>
          </div>
        </div>
      )}
    </div>
  );
};
