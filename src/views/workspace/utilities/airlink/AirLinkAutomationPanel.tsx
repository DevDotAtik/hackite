'use client';

import React, { useMemo, useState } from 'react';
import {
  Bell,
  Clock,
  Download,
  Lock,
  MapPin,
  Plus,
  Search,
  Shield,
  ShieldAlert,
  Trash2,
  Volume2,
  Zap,
} from 'lucide-react';
import { useAirLink } from '@/context/AirLinkContext';
import type { AutomationRuleKind } from '@/lib/deviceLink/protocol';
import { formatDateTime, formatTime } from './airlinkHelpers';

export const AirLinkAutomationPanel: React.FC = () => {
  const {
    currentLocation,
    automationRules,
    addAutomationRule,
    toggleAutomationRule,
    deleteAutomationRule,
    scheduledTasks,
    updateScheduledTask,
    webNotifyEnabled,
    setWebNotifyEnabled,
    soundChimeEnabled,
    setSoundChimeEnabled,
    requestWebNotifyPermission,
    testRuleAlert,
    auditLogs,
    clearAuditLogs,
    hasSessionPin,
    idleLockMinutes,
    setSessionPinConfig,
    lockSessionNow,
  } = useAirLink();

  const [notifPerm, setNotifPerm] = useState<string>(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? window.Notification.permission
      : 'unsupported'
  );

  // Rule builder form state
  const [ruleKind, setRuleKind] = useState<AutomationRuleKind>('battery_below');
  const [ruleName, setRuleName] = useState('Low Battery Alert');
  const [batteryThreshold, setBatteryThreshold] = useState(15);
  const [geoLat, setGeoLat] = useState('');
  const [geoLng, setGeoLng] = useState('');
  const [geoRadius, setGeoRadius] = useState(300);
  const [autoLostMode, setAutoLostMode] = useState(false);
  const [autoSnapshot, setAutoSnapshot] = useState(false);
  const [matchQuery, setMatchQuery] = useState('');

  // PIN lock config state
  const [pinDraft, setPinDraft] = useState('');
  const [idleMinutesDraft, setIdleMinutesDraft] = useState(idleLockMinutes);
  const [pinNote, setPinNote] = useState<string | null>(null);

  // Audit filter
  const [auditQuery, setAuditQuery] = useState('');

  const handleRequestPerm = async () => {
    const res = await requestWebNotifyPermission();
    setNotifPerm(res);
  };

  const handleCreateRule = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = ruleName.trim() || ruleKind;
    addAutomationRule({
      name: cleanName,
      enabled: true,
      kind: ruleKind,
      batteryThreshold: ruleKind === 'battery_below' ? batteryThreshold : undefined,
      geofenceLat: ruleKind === 'geofence_leave' ? Number(geoLat) || undefined : undefined,
      geofenceLng: ruleKind === 'geofence_leave' ? Number(geoLng) || undefined : undefined,
      geofenceRadiusMeters: ruleKind === 'geofence_leave' ? geoRadius : undefined,
      autoLostMode: ruleKind === 'geofence_leave' ? autoLostMode : undefined,
      autoSnapshot: ruleKind === 'geofence_leave' ? autoSnapshot : undefined,
      matchQuery: ruleKind === 'priority_message' ? matchQuery.trim() : undefined,
      playChime: true,
      webNotify: true,
    });
    if (ruleKind === 'priority_message') setMatchQuery('');
  };

  const filteredAudit = useMemo(() => {
    const q = auditQuery.trim().toLowerCase();
    if (!q) return auditLogs;
    return auditLogs.filter(
      (a) =>
        a.method.toLowerCase().includes(q) ||
        a.summary.toLowerCase().includes(q) ||
        (a.deviceId || '').toLowerCase().includes(q)
    );
  }, [auditLogs, auditQuery]);

  const exportAuditJson = () => {
    const blob = new Blob([JSON.stringify(auditLogs, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `airlink-audit-${Date.now()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      {/* Alerts & Web Push Controls */}
      <div className="rounded-[4px] border border-[#222B38] bg-[#11151C] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Bell className="w-4 h-4 text-[#34D399]" />
          <div>
            <div className="text-xs font-mono uppercase tracking-wider text-[#E8EDF4]">
              Smart Rules, Schedules &amp; Security
            </div>
            <div className="text-[11px] font-mono text-[#8C96A6]">
              Desktop notifications ({notifPerm}), audio chime, automated triggers, and RPC audit trail.
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
          {notifPerm !== 'granted' && notifPerm !== 'unsupported' && (
            <button
              type="button"
              onClick={() => void handleRequestPerm()}
              className="px-2.5 py-1.5 rounded-[3px] bg-[#34D399] text-[#07080B] font-semibold cursor-pointer"
            >
              Enable Browser Notifications
            </button>
          )}
          <button
            type="button"
            onClick={() => setWebNotifyEnabled(!webNotifyEnabled)}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[3px] border cursor-pointer ${
              webNotifyEnabled
                ? 'border-[#34D399]/50 bg-[#34D399]/10 text-[#34D399]'
                : 'border-[#222B38] bg-[#0D1015] text-[#8C96A6]'
            }`}
          >
            <Bell className="w-3 h-3" />
            <span>Web Push {webNotifyEnabled ? 'ON' : 'OFF'}</span>
          </button>
          <button
            type="button"
            onClick={() => setSoundChimeEnabled(!soundChimeEnabled)}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[3px] border cursor-pointer ${
              soundChimeEnabled
                ? 'border-[#45D6FF]/50 bg-[#45D6FF]/10 text-[#45D6FF]'
                : 'border-[#222B38] bg-[#0D1015] text-[#8C96A6]'
            }`}
          >
            <Volume2 className="w-3 h-3" />
            <span>Chime {soundChimeEnabled ? 'ON' : 'OFF'}</span>
          </button>
          <button
            type="button"
            onClick={testRuleAlert}
            className="px-2.5 py-1.5 rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[#E8EDF4] hover:border-[#34D399]/50 cursor-pointer"
          >
            Test Alert
          </button>
        </div>
      </div>

      {/* Automation Rule Engine + Scheduled Tasks */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Rule Builder & List */}
        <div className="lg:col-span-7 rounded-[4px] border border-[#222B38] bg-[#11151C] p-4 space-y-4">
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#E8EDF4]">
            <Zap className="w-4 h-4 text-[#F5C451]" />
            <span>Automation Rules ({automationRules.length})</span>
          </div>

          <form
            onSubmit={handleCreateRule}
            className="p-3 rounded-[3px] border border-[#222B38] bg-[#0D1015] space-y-2.5 text-xs font-mono"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select
                value={ruleKind}
                onChange={(e) => {
                  const k = e.target.value as AutomationRuleKind;
                  setRuleKind(k);
                  setRuleName(
                    k === 'battery_below'
                      ? 'Low Battery Alert'
                      : k === 'geofence_leave'
                        ? 'Geofence Guard'
                        : k === 'priority_message'
                          ? 'Priority Contact Alert'
                          : 'Device Offline Alert'
                  );
                }}
                className="bg-[#07080B] border border-[#222B38] rounded-[3px] px-2.5 py-1.5 text-[#E8EDF4]"
              >
                <option value="battery_below">Battery Below Threshold (%)</option>
                <option value="geofence_leave">Geofence Exit Alert</option>
                <option value="priority_message">Priority Message / Keyword</option>
                <option value="device_offline">Device Offline Alert</option>
              </select>
              <input
                type="text"
                value={ruleName}
                onChange={(e) => setRuleName(e.target.value)}
                placeholder="Rule name..."
                className="bg-[#07080B] border border-[#222B38] rounded-[3px] px-2.5 py-1.5 text-[#E8EDF4]"
              />
            </div>

            {ruleKind === 'battery_below' && (
              <div className="flex items-center gap-3">
                <span className="text-[#8C96A6]">Trigger &lt;= {batteryThreshold}%</span>
                <input
                  type="range"
                  min={5}
                  max={50}
                  value={batteryThreshold}
                  onChange={(e) => setBatteryThreshold(Number(e.target.value))}
                  className="flex-1 accent-[#34D399]"
                />
              </div>
            )}

            {ruleKind === 'geofence_leave' && (
              <div className="space-y-2">
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={geoLat}
                    onChange={(e) => setGeoLat(e.target.value)}
                    placeholder="Anchor Lat"
                    className="bg-[#07080B] border border-[#222B38] rounded-[3px] px-2 py-1 text-[#E8EDF4]"
                  />
                  <input
                    type="text"
                    value={geoLng}
                    onChange={(e) => setGeoLng(e.target.value)}
                    placeholder="Anchor Lng"
                    className="bg-[#07080B] border border-[#222B38] rounded-[3px] px-2 py-1 text-[#E8EDF4]"
                  />
                  <input
                    type="number"
                    min={50}
                    max={50000}
                    value={geoRadius}
                    onChange={(e) => setGeoRadius(Number(e.target.value))}
                    placeholder="Radius (m)"
                    className="bg-[#07080B] border border-[#222B38] rounded-[3px] px-2 py-1 text-[#E8EDF4]"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#8C96A6]">
                  {currentLocation && (
                    <button
                      type="button"
                      onClick={() => {
                        setGeoLat(currentLocation.latitude.toFixed(6));
                        setGeoLng(currentLocation.longitude.toFixed(6));
                      }}
                      className="inline-flex items-center gap-1 text-[#45D6FF] hover:underline cursor-pointer"
                    >
                      <MapPin className="w-3 h-3" />
                      <span>Use Current GPS</span>
                    </button>
                  )}
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoLostMode}
                      onChange={(e) => setAutoLostMode(e.target.checked)}
                    />
                    <span>Auto Lost Mode</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoSnapshot}
                      onChange={(e) => setAutoSnapshot(e.target.checked)}
                    />
                    <span>Auto Front Snapshot</span>
                  </label>
                </div>
              </div>
            )}

            {ruleKind === 'priority_message' && (
              <input
                type="text"
                value={matchQuery}
                onChange={(e) => setMatchQuery(e.target.value)}
                placeholder="Match sender, app name, or keyword (blank = any message)..."
                className="w-full bg-[#07080B] border border-[#222B38] rounded-[3px] px-2.5 py-1.5 text-[#E8EDF4]"
              />
            )}

            <button
              type="submit"
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[3px] bg-[#34D399] text-[#07080B] font-semibold hover:bg-[#6EE7B7] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Rule</span>
            </button>
          </form>

          <div className="space-y-2 max-h-60 overflow-y-auto">
            {automationRules.length === 0 ? (
              <div className="p-4 text-center text-xs font-mono text-[#8C96A6] border border-[#222B38] rounded-[3px] bg-[#0D1015]">
                No automation rules configured
              </div>
            ) : (
              automationRules.map((rule) => (
                <div
                  key={rule.id}
                  className="px-3 py-2.5 rounded-[3px] border border-[#222B38] bg-[#0D1015] flex items-center justify-between gap-2 font-mono text-xs"
                >
                  <div className="min-w-0">
                    <div className="text-[#E8EDF4] font-semibold truncate">{rule.name}</div>
                    <div className="text-[10px] text-[#8C96A6] truncate">
                      {rule.kind}
                      {rule.kind === 'battery_below' ? ` <= ${rule.batteryThreshold}%` : ''}
                      {rule.kind === 'geofence_leave'
                        ? ` (${rule.geofenceRadiusMeters}m${rule.autoLostMode ? ' · LostMode' : ''}${
                            rule.autoSnapshot ? ' · Snapshot' : ''
                          })`
                        : ''}
                      {rule.kind === 'priority_message' && rule.matchQuery ? ` "${rule.matchQuery}"` : ''}
                      {rule.lastTriggeredAt ? ` · Fired ${formatTime(rule.lastTriggeredAt)}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => toggleAutomationRule(rule.id)}
                      className={`px-2 py-0.5 text-[10px] rounded-[2px] border cursor-pointer ${
                        rule.enabled
                          ? 'border-[#34D399]/50 bg-[#34D399]/15 text-[#34D399]'
                          : 'border-[#222B38] text-[#8C96A6]'
                      }`}
                    >
                      {rule.enabled ? 'ON' : 'OFF'}
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteAutomationRule(rule.id)}
                      className="p-1 rounded-[2px] border border-[#222B38] text-[#8C96A6] hover:text-[#FF5A5A] cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Scheduled Tasks + Session PIN Lock */}
        <div className="lg:col-span-5 space-y-4">
          {/* Scheduled Tasks */}
          <div className="rounded-[4px] border border-[#222B38] bg-[#11151C] p-4 space-y-3">
            <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#E8EDF4]">
              <Clock className="w-4 h-4 text-[#45D6FF]" />
              <span>Scheduled Tasks</span>
            </div>
            <div className="space-y-2">
              {scheduledTasks.map((task) => (
                <div
                  key={task.id}
                  className="p-2.5 rounded-[3px] border border-[#222B38] bg-[#0D1015] flex items-center justify-between gap-2 text-xs font-mono"
                >
                  <div className="min-w-0">
                    <div className="text-[#E8EDF4] truncate">{task.label}</div>
                    <div className="text-[10px] text-[#8C96A6]">
                      {task.lastRunAt ? `Last: ${formatTime(task.lastRunAt)}` : 'Idle'}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <select
                      value={task.intervalSec}
                      onChange={(e) =>
                        updateScheduledTask(task.id, { intervalSec: Number(e.target.value) })
                      }
                      className="bg-[#07080B] border border-[#222B38] rounded-[2px] px-1.5 py-0.5 text-[10px] text-[#E8EDF4]"
                    >
                      <option value={30}>30s</option>
                      <option value={60}>1m</option>
                      <option value={120}>2m</option>
                      <option value={300}>5m</option>
                      <option value={600}>10m</option>
                      <option value={1800}>30m</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => updateScheduledTask(task.id, { enabled: !task.enabled })}
                      className={`px-2 py-0.5 text-[10px] rounded-[2px] border cursor-pointer ${
                        task.enabled
                          ? 'border-[#34D399]/50 bg-[#34D399]/15 text-[#34D399]'
                          : 'border-[#222B38] text-[#8C96A6]'
                      }`}
                    >
                      {task.enabled ? 'ON' : 'OFF'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Session PIN Lock */}
          <div className="rounded-[4px] border border-[#222B38] bg-[#11151C] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#E8EDF4]">
                <Lock className="w-4 h-4 text-[#F5C451]" />
                <span>Session PIN Lock</span>
              </span>
              {hasSessionPin && (
                <button
                  type="button"
                  onClick={lockSessionNow}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-mono rounded-[2px] border border-[#F5C451]/40 bg-[#F5C451]/10 text-[#F5C451] cursor-pointer"
                >
                  <Lock className="w-2.5 h-2.5" />
                  <span>Lock Now</span>
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
              <input
                type="password"
                value={pinDraft}
                onChange={(e) => setPinDraft(e.target.value)}
                placeholder={hasSessionPin ? 'New PIN (blank clears)' : 'Set 4-8 digit PIN'}
                className="flex-1 min-w-[140px] bg-[#07080B] border border-[#222B38] rounded-[3px] px-2.5 py-1.5 text-[#E8EDF4]"
              />
              <select
                value={idleMinutesDraft}
                onChange={(e) => setIdleMinutesDraft(Number(e.target.value))}
                className="bg-[#07080B] border border-[#222B38] rounded-[3px] px-2 py-1.5 text-[#E8EDF4]"
              >
                <option value={0}>Manual Lock</option>
                <option value={1}>Idle 1m</option>
                <option value={5}>Idle 5m</option>
                <option value={15}>Idle 15m</option>
                <option value={30}>Idle 30m</option>
              </select>
              <button
                type="button"
                onClick={() => {
                  setSessionPinConfig(pinDraft.trim() || null, idleMinutesDraft);
                  setPinDraft('');
                  setPinNote(pinDraft.trim() ? 'Session PIN saved.' : 'Session PIN cleared.');
                }}
                className="px-3 py-1.5 rounded-[3px] bg-[#34D399] text-[#07080B] font-semibold cursor-pointer"
              >
                Save
              </button>
            </div>
            {pinNote && <div className="text-[10px] font-mono text-[#34D399]">{pinNote}</div>}
          </div>
        </div>
      </div>

      {/* Security Audit Log */}
      <div className="rounded-[4px] border border-[#222B38] bg-[#11151C] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-[#34D399]" />
            <span className="text-xs font-mono uppercase tracking-wider text-[#E8EDF4]">
              RPC Audit Trail ({filteredAudit.length})
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3 h-3 text-[#8C96A6] absolute left-2 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={auditQuery}
                onChange={(e) => setAuditQuery(e.target.value)}
                placeholder="Filter audit..."
                className="w-44 bg-[#07080B] border border-[#222B38] rounded-[3px] pl-7 pr-2 py-1 text-[11px] font-mono text-[#E8EDF4]"
              />
            </div>
            {auditLogs.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={exportAuditJson}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[#45D6FF] cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>JSON</span>
                </button>
                <button
                  type="button"
                  onClick={clearAuditLogs}
                  className="px-2.5 py-1 text-[11px] font-mono rounded-[3px] border border-[#FF5A5A]/35 bg-[#FF5A5A]/10 text-[#FF8A8A] cursor-pointer"
                >
                  Clear
                </button>
              </>
            )}
          </div>
        </div>

        <div className="max-h-72 overflow-y-auto border border-[#222B38] rounded-[3px]">
          {filteredAudit.length === 0 ? (
            <div className="p-6 text-center text-xs font-mono text-[#8C96A6] bg-[#0D1015]">
              No audited RPC actions recorded
            </div>
          ) : (
            <table className="w-full text-left font-mono text-[11px]">
              <thead className="bg-[#0D1015] border-b border-[#222B38] text-[10px] uppercase text-[#8C96A6]">
                <tr>
                  <th className="py-2 px-3">Time</th>
                  <th className="py-2 px-3">Method</th>
                  <th className="py-2 px-3">Summary</th>
                  <th className="py-2 px-3 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#222B38]">
                {filteredAudit.map((entry) => (
                  <tr key={entry.id} className="hover:bg-[#171D26]">
                    <td className="py-2 px-3 text-[#8C96A6] whitespace-nowrap">
                      {formatDateTime(entry.ts)}
                    </td>
                    <td className="py-2 px-3 text-[#45D6FF] whitespace-nowrap">{entry.method}</td>
                    <td className="py-2 px-3 text-[#E8EDF4] truncate max-w-[320px]">
                      {entry.summary}
                      {entry.error ? (
                        <span className="text-[#FF8A8A] ml-2">({entry.error})</span>
                      ) : null}
                    </td>
                    <td className="py-2 px-3 text-right whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1 px-1.5 py-0.2 rounded-[2px] text-[9px] border ${
                          entry.ok
                            ? 'border-[#4ADE80]/40 bg-[#4ADE80]/10 text-[#4ADE80]'
                            : 'border-[#FF5A5A]/40 bg-[#FF5A5A]/10 text-[#FF8A8A]'
                        }`}
                      >
                        {!entry.ok && <ShieldAlert className="w-2.5 h-2.5" />}
                        {entry.ok ? 'OK' : 'FAIL'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};
