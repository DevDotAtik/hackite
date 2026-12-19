'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  BellOff,
  ExternalLink,
  Flashlight,
  Loader2,
  RefreshCw,
  RotateCw,
  ShieldAlert,
  Sliders,
  Sun,
  Vibrate,
  Volume2,
} from 'lucide-react';
import { useAirLink } from '@/context/AirLinkContext';
import type { PhoneSettingsState } from '@/lib/deviceLink/protocol';

const TIMEOUT_OPTIONS = [
  { label: '15 sec', ms: 15_000 },
  { label: '30 sec', ms: 30_000 },
  { label: '1 min', ms: 60_000 },
  { label: '2 min', ms: 120_000 },
  { label: '5 min', ms: 300_000 },
  { label: '10 min', ms: 600_000 },
  { label: '30 min', ms: 1_800_000 },
];

const SYSTEM_SHORTCUTS = [
  { id: 'wifi', label: 'Wi-Fi' },
  { id: 'bluetooth', label: 'Bluetooth' },
  { id: 'location', label: 'Location / GPS' },
  { id: 'network', label: 'Mobile & Network' },
  { id: 'sound', label: 'Sound & Vibration' },
  { id: 'dnd', label: 'DND Policy Access' },
  { id: 'display', label: 'Display' },
  { id: 'battery', label: 'Battery Optimization' },
  { id: 'accessibility', label: 'Accessibility' },
  { id: 'app_details', label: 'AirLink App Info' },
  { id: 'main', label: 'All Settings' },
];

export const AirLinkPhoneSettingsPanel: React.FC = () => {
  const { client, connState, setErrorBanner } = useAirLink();
  const isAttached = connState === 'paired';

  const [state, setState] = useState<PhoneSettingsState | null>(null);
  const [busy, setBusy] = useState(false);
  const [savingKey, setSavingKey] = useState<string | null>(null);

  const loadSettings = useCallback(async () => {
    if (!client || client.getState() !== 'paired') return;
    setBusy(true);
    setErrorBanner(null);
    try {
      const res = await client.call<PhoneSettingsState>('settings.get', {}, 15_000);
      setState(res);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to load phone settings');
    } finally {
      setBusy(false);
    }
  }, [client, setErrorBanner]);

  useEffect(() => {
    if (isAttached && !state) {
      void loadSettings();
    }
  }, [isAttached, state, loadSettings]);

  const applySetting = async (key: string, payload: Record<string, unknown>) => {
    if (!client || !isAttached) return;
    setSavingKey(key);
    setErrorBanner(null);
    try {
      const res = await client.call<PhoneSettingsState>('settings.set', payload, 15_000);
      setState(res);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to update phone setting');
    } finally {
      setSavingKey(null);
    }
  };

  const handleTorch = async (enabled: boolean) => {
    if (!client || !isAttached) return;
    setSavingKey('torch');
    setErrorBanner(null);
    try {
      const res = await client.call<{ torchOn: boolean }>('settings.torch', { enabled });
      setState((prev) => (prev ? { ...prev, torchOn: res.torchOn } : prev));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to toggle flashlight');
    } finally {
      setSavingKey(null);
    }
  };

  const handleBuzz = async (durationMs: number) => {
    if (!client || !isAttached) return;
    setSavingKey('buzz');
    setErrorBanner(null);
    try {
      await client.call('settings.buzz', { durationMs });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to vibrate phone');
    } finally {
      setSavingKey(null);
    }
  };

  const handleOpenSystem = async (target: string) => {
    if (!client || !isAttached) return;
    setErrorBanner(null);
    try {
      await client.call('settings.open', { target });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to open phone settings');
    }
  };

  if (!isAttached) {
    return (
      <div className="rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-8 text-center text-xs font-mono text-[#84958B]">
        Attach an online Android device to view and change phone settings.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Sliders className="w-4 h-4 text-[#A3FF6F]" />
          <div>
            <div className="text-xs font-mono uppercase tracking-wider text-[#E6F0E8]">
              Remote Phone Settings &amp; Hardware Controls
            </div>
            <div className="text-[11px] font-mono text-[#84958B]">
              Adjust volume, ringer, brightness, screen timeout, auto-rotate, flashlight, or open Android system panels.
            </div>
          </div>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void loadSettings()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-[3px] border border-[#1F2A23] bg-[#080A09] text-[#E6F0E8] hover:border-[#A3FF6F]/50 cursor-pointer disabled:opacity-40"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
          <span>Refresh State</span>
        </button>
      </div>

      {busy && !state ? (
        <div className="rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-10 flex items-center justify-center gap-2 text-xs font-mono text-[#45D6FF]">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>Reading device settings...</span>
        </div>
      ) : state ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Audio & Ringer */}
          <div className="lg:col-span-6 rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-4 space-y-4">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#E6F0E8]">
                <Volume2 className="w-4 h-4 text-[#45D6FF]" />
                <span>Audio, Ringer &amp; Volumes</span>
              </span>
              {savingKey?.startsWith('vol') && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#A3FF6F]" />}
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-mono text-[#84958B]">Ringer Mode</div>
              <div className="grid grid-cols-3 gap-2 font-mono text-xs">
                {(
                  [
                    { id: 'normal', label: 'Normal', Icon: Bell },
                    { id: 'vibrate', label: 'Vibrate', Icon: Vibrate },
                    { id: 'silent', label: 'Silent', Icon: BellOff },
                  ] as const
                ).map(({ id, label, Icon }) => (
                  <button
                    key={id}
                    type="button"
                    disabled={savingKey === 'ringer'}
                    onClick={() => void applySetting('ringer', { ringerMode: id })}
                    className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-[3px] border cursor-pointer ${
                      state.ringerMode === id
                        ? 'border-[#A3FF6F]/60 bg-[#A3FF6F]/15 text-[#A3FF6F]'
                        : 'border-[#1F2A23] bg-[#080A09] text-[#84958B] hover:text-[#E6F0E8]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
              {!state.hasDndPolicy && (
                <div className="text-[10px] font-mono text-[#F5C451] flex items-center justify-between gap-2 pt-1">
                  <span>Silent mode requires DND policy access on phone.</span>
                  <button
                    type="button"
                    onClick={() => void handleOpenSystem('dnd')}
                    className="underline cursor-pointer shrink-0"
                  >
                    Grant DND
                  </button>
                </div>
              )}
            </div>

            <div className="space-y-3 pt-1">
              {(
                [
                  { key: 'ring', label: 'Ringtone' },
                  { key: 'media', label: 'Media' },
                  { key: 'notification', label: 'Notifications' },
                  { key: 'alarm', label: 'Alarm' },
                  { key: 'call', label: 'In-Call Voice' },
                ] as const
              ).map(({ key, label }) => {
                const stream = state.volumes[key];
                return (
                  <div key={key} className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-mono">
                      <span className="text-[#E6F0E8]">{label}</span>
                      <span className="text-[#A3FF6F] tabular-nums">{stream.percent}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={stream.percent}
                      onChange={(e) => {
                        const pct = Number(e.target.value);
                        setState((prev) =>
                          prev
                            ? {
                                ...prev,
                                volumes: {
                                  ...prev.volumes,
                                  [key]: { ...prev.volumes[key], percent: pct },
                                },
                              }
                            : prev
                        );
                      }}
                      onMouseUp={(e) =>
                        void applySetting(`vol-${key}`, {
                          volumes: { [key]: Number((e.target as HTMLInputElement).value) },
                        })
                      }
                      onTouchEnd={(e) =>
                        void applySetting(`vol-${key}`, {
                          volumes: { [key]: Number((e.target as HTMLInputElement).value) },
                        })
                      }
                      className="w-full accent-[#A3FF6F] cursor-pointer"
                    />
                  </div>
                );
              })}
            </div>
          </div>

          {/* Display & Hardware */}
          <div className="lg:col-span-6 space-y-4">
            <div className="rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-4 space-y-4">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#E6F0E8]">
                  <Sun className="w-4 h-4 text-[#F5C451]" />
                  <span>Display &amp; Rotation</span>
                </span>
                {!state.canWriteSettings && (
                  <button
                    type="button"
                    onClick={() => void handleOpenSystem('write_settings')}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-mono rounded-[2px] border border-[#F5C451]/50 bg-[#F5C451]/10 text-[#F5C451] cursor-pointer"
                  >
                    <ShieldAlert className="w-3 h-3" />
                    <span>Grant System Write</span>
                  </button>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-mono">
                  <span className="text-[#E6F0E8]">Screen Brightness</span>
                  <span className="text-[#A3FF6F] tabular-nums">{state.brightnessPercent}%</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={100}
                  value={state.brightnessPercent}
                  onChange={(e) => {
                    const pct = Number(e.target.value);
                    setState((prev) => (prev ? { ...prev, brightnessPercent: pct, autoBrightness: false } : prev));
                  }}
                  onMouseUp={(e) =>
                    void applySetting('brightness', {
                      brightnessPercent: Number((e.target as HTMLInputElement).value),
                    })
                  }
                  onTouchEnd={(e) =>
                    void applySetting('brightness', {
                      brightnessPercent: Number((e.target as HTMLInputElement).value),
                    })
                  }
                  className="w-full accent-[#F5C451] cursor-pointer"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs font-mono">
                <button
                  type="button"
                  onClick={() => void applySetting('autoBrightness', { autoBrightness: !state.autoBrightness })}
                  className={`flex items-center justify-between px-3 py-2 rounded-[3px] border cursor-pointer ${
                    state.autoBrightness
                      ? 'border-[#A3FF6F]/50 bg-[#A3FF6F]/10 text-[#A3FF6F]'
                      : 'border-[#1F2A23] bg-[#080A09] text-[#84958B]'
                  }`}
                >
                  <span>Auto-Brightness</span>
                  <span>{state.autoBrightness ? 'ON' : 'OFF'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => void applySetting('autoRotate', { autoRotate: !state.autoRotate })}
                  className={`flex items-center justify-between px-3 py-2 rounded-[3px] border cursor-pointer ${
                    state.autoRotate
                      ? 'border-[#A3FF6F]/50 bg-[#A3FF6F]/10 text-[#A3FF6F]'
                      : 'border-[#1F2A23] bg-[#080A09] text-[#84958B]'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5">
                    <RotateCw className="w-3.5 h-3.5" />
                    <span>Auto-Rotate</span>
                  </span>
                  <span>{state.autoRotate ? 'ON' : 'OFF'}</span>
                </button>
              </div>

              <div className="flex items-center justify-between gap-3 text-xs font-mono">
                <span className="text-[#84958B]">Screen Timeout</span>
                <select
                  value={state.screenTimeoutMs}
                  onChange={(e) => void applySetting('timeout', { screenTimeoutMs: Number(e.target.value) })}
                  className="bg-[#030404] border border-[#1F2A23] rounded-[3px] px-2.5 py-1.5 text-[#E6F0E8]"
                >
                  {TIMEOUT_OPTIONS.map((opt) => (
                    <option key={opt.ms} value={opt.ms}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Hardware Quick Actions */}
            <div className="rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-4 space-y-3">
              <div className="text-xs font-mono uppercase tracking-wider text-[#E6F0E8]">
                Hardware Quick Actions
              </div>
              <div className="flex flex-wrap gap-2 text-xs font-mono">
                <button
                  type="button"
                  disabled={savingKey === 'torch'}
                  onClick={() => void handleTorch(!state.torchOn)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-[3px] border cursor-pointer ${
                    state.torchOn
                      ? 'border-[#F5C451]/60 bg-[#F5C451]/20 text-[#F5C451]'
                      : 'border-[#1F2A23] bg-[#080A09] text-[#E6F0E8]'
                  }`}
                >
                  <Flashlight className="w-3.5 h-3.5" />
                  <span>Flashlight: {state.torchOn ? 'ON' : 'OFF'}</span>
                </button>

                <button
                  type="button"
                  disabled={savingKey === 'buzz'}
                  onClick={() => void handleBuzz(800)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[3px] border border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF] cursor-pointer"
                >
                  <Vibrate className="w-3.5 h-3.5" />
                  <span>Vibrate Phone</span>
                </button>
              </div>
            </div>

            {/* Open System Settings Panels */}
            <div className="rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-4 space-y-3">
              <div className="text-xs font-mono uppercase tracking-wider text-[#E6F0E8]">
                Open Android System Settings on Phone
              </div>
              <div className="flex flex-wrap gap-1.5 text-[11px] font-mono">
                {SYSTEM_SHORTCUTS.map((sc) => (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => void handleOpenSystem(sc.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[3px] border border-[#1F2A23] bg-[#080A09] text-[#E6F0E8] hover:border-[#45D6FF]/50 hover:text-[#45D6FF] cursor-pointer"
                  >
                    <span>{sc.label}</span>
                    <ExternalLink className="w-3 h-3" />
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
};
