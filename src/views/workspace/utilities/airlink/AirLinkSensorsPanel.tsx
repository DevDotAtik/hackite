'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Bluetooth,
  Check,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  Loader2,
  Lock,
  RefreshCw,
  Search,
  Shield,
  SlidersHorizontal,
  Wifi,
  X,
} from 'lucide-react';
import { useAirLink } from '@/context/AirLinkContext';
import type {
  BluetoothDeviceEntry,
  BluetoothScanResult,
  SensorsReadResult,
  WifiNetworkEntry,
  WifiScanResult,
} from '@/lib/deviceLink/protocol';
import { formatTime } from './airlinkHelpers';

function signalPct(rssi: number): number {
  return Math.max(0, Math.min(100, Math.round((rssi + 100) * 2)));
}

function wifiBandOf(freqMhz: number): '2.4G' | '5G' | '6G' | 'other' {
  if (freqMhz >= 2400 && freqMhz <= 2500) return '2.4G';
  if (freqMhz >= 4900 && freqMhz <= 5899) return '5G';
  if (freqMhz >= 5925 && freqMhz <= 7125) return '6G';
  return 'other';
}

function downloadTextFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function csvCell(v: string | number | boolean | null | undefined): string {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function sensorAxisLabel(key: string, idx: number): string {
  if (key === 'accelerometer' || key === 'gyroscope' || key === 'magnetometer') {
    return ['X', 'Y', 'Z'][idx] ?? `V${idx}`;
  }
  return idx === 0 ? 'Value' : `V${idx}`;
}

export const AirLinkSensorsPanel: React.FC = () => {
  const { client, connState, setErrorBanner } = useAirLink();
  const isAttached = connState === 'paired';

  const [wifi, setWifi] = useState<WifiScanResult | null>(null);
  const [wifiBusy, setWifiBusy] = useState(false);
  const [wifiQuery, setWifiQuery] = useState('');
  const [wifiBand, setWifiBand] = useState<'all' | '2.4G' | '5G' | '6G'>('all');
  const [connectTarget, setConnectTarget] = useState<WifiNetworkEntry | null>(null);
  const [connectPassword, setConnectPassword] = useState('');
  const [connectBusy, setConnectBusy] = useState(false);
  const [wifiActionNote, setWifiActionNote] = useState<string | null>(null);

  const [bluetooth, setBluetooth] = useState<BluetoothScanResult | null>(null);
  const [btBusy, setBtBusy] = useState(false);
  const [btActionNote, setBtActionNote] = useState<string | null>(null);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [sensors, setSensors] = useState<SensorsReadResult | null>(null);
  const [sensorsBusy, setSensorsBusy] = useState(false);
  const [livePoll, setLivePoll] = useState(false);

  const copyValue = (key: string, value: string) => {
    void navigator.clipboard?.writeText(value);
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((cur) => (cur === key ? null : cur));
    }, 1400);
  };

  const scanWifi = useCallback(async () => {
    if (!client || client.getState() !== 'paired') return;
    setWifiBusy(true);
    setErrorBanner(null);
    try {
      const res = await client.call<WifiScanResult>('wifi.scan', {}, 15_000);
      setWifi(res);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to scan nearby Wi-Fi networks');
    } finally {
      setWifiBusy(false);
    }
  }, [client, setErrorBanner]);

  const openWifiPanel = async () => {
    if (!client || client.getState() !== 'paired') return;
    setWifiActionNote(null);
    try {
      const res = await client.call<{ opened?: boolean; message?: string }>('wifi.open_panel', {});
      setWifiActionNote(res?.message || 'Opened Wi-Fi quick panel on phone.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to open Wi-Fi panel');
    }
  };

  const connectWifiNetwork = async (ap: WifiNetworkEntry, password = '') => {
    if (!client || client.getState() !== 'paired' || connectBusy) return;
    setConnectBusy(true);
    setWifiActionNote(null);
    setErrorBanner(null);
    try {
      const res = await client.call<{ ok?: boolean; message?: string }>(
        'wifi.connect',
        { ssid: ap.ssid, password, security: ap.security },
        15_000
      );
      setWifiActionNote(
        res?.message || `Requested connection to "${ap.ssid}". Approve the prompt on the phone.`
      );
      setConnectTarget(null);
      setConnectPassword('');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : `Failed to connect to ${ap.ssid}`);
    } finally {
      setConnectBusy(false);
    }
  };

  const scanBluetooth = useCallback(async () => {
    if (!client || client.getState() !== 'paired') return;
    setBtBusy(true);
    setBtActionNote(null);
    setErrorBanner(null);
    try {
      const res = await client.call<BluetoothScanResult>('bluetooth.scan', {}, 20_000);
      setBluetooth(res);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to scan nearby Bluetooth devices');
    } finally {
      setBtBusy(false);
    }
  }, [client, setErrorBanner]);

  const openBluetoothPanel = async () => {
    if (!client || client.getState() !== 'paired') return;
    setBtActionNote(null);
    try {
      const res = await client.call<{ opened?: boolean; message?: string }>('bluetooth.open_panel', {});
      setBtActionNote(res?.message || 'Opened Bluetooth settings on phone.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to open Bluetooth settings');
    }
  };

  const filteredWifi = useMemo(() => {
    const list = wifi?.networks ?? [];
    const q = wifiQuery.trim().toLowerCase();
    return list.filter((ap) => {
      if (wifiBand !== 'all' && wifiBandOf(ap.frequencyMhz) !== wifiBand) return false;
      if (q) {
        return (
          ap.ssid.toLowerCase().includes(q) ||
          ap.bssid.toLowerCase().includes(q) ||
          ap.security.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [wifi?.networks, wifiQuery, wifiBand]);

  const exportWifiJson = () => {
    if (!wifi) return;
    downloadTextFile(
      `airlink-wifi-${Date.now()}.json`,
      JSON.stringify(wifi, null, 2),
      'application/json'
    );
  };

  const exportWifiCsv = () => {
    if (!wifi?.networks.length) return;
    const header = ['SSID', 'BSSID', 'RSSI_dBm', 'Channel', 'Frequency_MHz', 'Security', 'Capabilities'];
    const rows = wifi.networks.map((ap) =>
      [ap.ssid, ap.bssid, ap.rssi, ap.channel, ap.frequencyMhz, ap.security, ap.capabilities]
        .map(csvCell)
        .join(',')
    );
    downloadTextFile(`airlink-wifi-${Date.now()}.csv`, [header.join(','), ...rows].join('\n'), 'text/csv');
  };

  const readSensors = useCallback(async (silent = false) => {
    if (!client || client.getState() !== 'paired') return;
    if (!silent) setSensorsBusy(true);
    try {
      const res = await client.call<SensorsReadResult>('sensors.read', {}, 10_000);
      setSensors(res);
    } catch (err) {
      if (!silent) {
        setErrorBanner(err instanceof Error ? err.message : 'Failed to read phone sensors');
      }
    } finally {
      if (!silent) setSensorsBusy(false);
    }
  }, [client, setErrorBanner]);

  useEffect(() => {
    if (isAttached) {
      if (!wifi) void scanWifi();
      if (!bluetooth) void scanBluetooth();
      if (!sensors) void readSensors(true);
    }
  }, [isAttached, wifi, bluetooth, sensors, scanWifi, scanBluetooth, readSensors]);

  useEffect(() => {
    if (!isAttached || !livePoll) return;
    const id = window.setInterval(() => {
      void readSensors(true);
    }, 2500);
    return () => window.clearInterval(id);
  }, [isAttached, livePoll, readSensors]);

  if (!isAttached) {
    return (
      <div className="rounded-xl border border-[#1F2733] bg-[#10141B] p-8 text-center text-xs font-mono text-[#8C96A6]">
        Attach an online Android device to scan nearby Wi-Fi networks and read live sensor telemetry.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Nearby Wi-Fi Scanner */}
      <div className="rounded-xl border border-[#1F2733] bg-[#10141B] p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Wifi className="w-4 h-4 text-[#45D6FF]" />
            <div>
              <div className="text-xs font-mono uppercase tracking-wider text-[#E8EDF4]">
                Nearby Wi-Fi Scanner ({wifi?.networks?.length ?? 0})
              </div>
              <div className="text-[11px] font-mono text-[#8C96A6]">
                Current AP and scanned access points
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void openWifiPanel()}
              title="Open Android Wi-Fi quick toggle panel on phone"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono rounded-md border border-[#222B38] bg-[#0D1015] text-[#45D6FF] hover:border-[#45D6FF]/50 cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Wi-Fi Panel</span>
            </button>
            {wifi && wifi.networks.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={exportWifiCsv}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-mono rounded-md border border-[#222B38] bg-[#0D1015] text-[#E8EDF4] hover:border-[#34D399]/50 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>CSV</span>
                </button>
                <button
                  type="button"
                  onClick={exportWifiJson}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-mono rounded-md border border-[#222B38] bg-[#0D1015] text-[#E8EDF4] hover:border-[#34D399]/50 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>JSON</span>
                </button>
              </>
            )}
            <button
              type="button"
              disabled={wifiBusy}
              onClick={() => void scanWifi()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-md bg-[#34D399] text-[#07080B] font-semibold hover:bg-[#6EE7B7] disabled:opacity-40 cursor-pointer"
            >
              {wifiBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              <span>{wifiBusy ? 'Scanning...' : 'Scan Wi-Fi'}</span>
            </button>
          </div>
        </div>

        {/* Radio & permission status chips */}
        {wifi && (
          <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono">
            <span
              className={`px-2 py-0.5 rounded border ${
                wifi.wifiEnabled !== false
                  ? 'border-[#4ADE80]/40 bg-[#4ADE80]/10 text-[#4ADE80]'
                  : 'border-[#FF5A5A]/40 bg-[#FF5A5A]/10 text-[#FF8A8A]'
              }`}
            >
              Wi-Fi {wifi.wifiEnabled !== false ? 'ON' : 'OFF'}
            </span>
            <span
              className={`px-2 py-0.5 rounded border ${
                wifi.locationEnabled !== false
                  ? 'border-[#4ADE80]/40 bg-[#4ADE80]/10 text-[#4ADE80]'
                  : 'border-[#F5C451]/40 bg-[#F5C451]/10 text-[#F5C451]'
              }`}
            >
              Location {wifi.locationEnabled !== false ? 'ON' : 'OFF'}
            </span>
            <span
              className={`px-2 py-0.5 rounded border ${
                wifi.granted
                  ? 'border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF]'
                  : 'border-[#FF5A5A]/40 bg-[#FF5A5A]/10 text-[#FF8A8A]'
              }`}
            >
              {wifi.granted ? 'Scan Permission Granted' : 'Permission Missing'}
            </span>
            {wifi.ts && <span className="text-[#8C96A6] ml-auto">Scanned {formatTime(wifi.ts)}</span>}
          </div>
        )}

        {wifi?.current && (
          <div className="p-3 rounded-lg border border-[#34D399]/35 bg-[#34D399]/5 flex flex-wrap items-center justify-between gap-3 font-mono text-xs">
            <div>
              <div className="text-[10px] text-[#34D399] uppercase">Connected Access Point</div>
              <div className="flex items-center gap-2 mt-0.5">
                <span className="text-[#E8EDF4] font-semibold">{wifi.current.ssid}</span>
                <button
                  type="button"
                  onClick={() => copyValue('cur-ssid', wifi.current!.ssid)}
                  title="Copy connected SSID"
                  className="text-[#8C96A6] hover:text-[#34D399] cursor-pointer"
                >
                  {copiedKey === 'cur-ssid' ? <Check className="w-3 h-3 text-[#4ADE80]" /> : <Copy className="w-3 h-3" />}
                </button>
              </div>
              <div className="flex items-center gap-1.5 text-[10px] text-[#8C96A6]">
                <span>{wifi.current.bssid}</span>
                <button
                  type="button"
                  onClick={() => copyValue('cur-bssid', wifi.current!.bssid)}
                  title="Copy connected BSSID"
                  className="hover:text-[#34D399] cursor-pointer"
                >
                  {copiedKey === 'cur-bssid' ? <Check className="w-2.5 h-2.5 text-[#4ADE80]" /> : <Copy className="w-2.5 h-2.5" />}
                </button>
              </div>
            </div>
            <div className="flex items-center gap-4 text-[11px]">
              <div>
                <div className="text-[10px] text-[#8C96A6]">Signal</div>
                <div className="text-[#34D399]">{wifi.current.rssi} dBm</div>
              </div>
              <div>
                <div className="text-[10px] text-[#8C96A6]">Band</div>
                <div className="text-[#45D6FF]">{wifi.current.frequencyMhz} MHz</div>
              </div>
              <div>
                <div className="text-[10px] text-[#8C96A6]">Link</div>
                <div className="text-[#E8EDF4]">{wifi.current.linkSpeedMbps} Mbps</div>
              </div>
            </div>
          </div>
        )}

        {wifiActionNote && (
          <div className="p-2.5 rounded-lg border border-[#45D6FF]/35 bg-[#45D6FF]/10 text-[11px] font-mono text-[#45D6FF] flex items-center justify-between gap-2">
            <span>{wifiActionNote}</span>
            <button
              type="button"
              onClick={() => setWifiActionNote(null)}
              className="text-[#8C96A6] hover:text-[#E8EDF4] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {wifi?.note && (
          <div className="p-3 rounded-lg border border-[#F5C451]/35 bg-[#F5C451]/10 text-[11px] font-mono text-[#F5C451] flex flex-wrap items-center justify-between gap-2">
            <span>{wifi.note}</span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => void client?.call('settings.open', { target: 'wifi' })}
                className="px-2 py-1 rounded border border-[#F5C451]/50 bg-[#0D1015] text-[#F5C451] hover:bg-[#F5C451]/15 cursor-pointer"
              >
                Open Wi-Fi Settings
              </button>
              <button
                type="button"
                onClick={() => void client?.call('settings.open', { target: 'location' })}
                className="px-2 py-1 rounded border border-[#45D6FF]/50 bg-[#0D1015] text-[#45D6FF] hover:bg-[#45D6FF]/15 cursor-pointer"
              >
                Open Location Settings
              </button>
            </div>
          </div>
        )}

        {/* Password prompt when connecting to a secured Wi-Fi network */}
        {connectTarget && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void connectWifiNetwork(connectTarget, connectPassword);
            }}
            className="p-3 rounded-lg border border-[#34D399]/45 bg-[#0D1015] flex flex-wrap items-center gap-2 font-mono text-xs"
          >
            <Lock className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
            <span className="text-[#E8EDF4]">
              Connect to <strong className="text-[#34D399]">{connectTarget.ssid}</strong> ({connectTarget.security})
            </span>
            <input
              type="password"
              value={connectPassword}
              onChange={(e) => setConnectPassword(e.target.value)}
              placeholder="Wi-Fi passphrase..."
              autoFocus
              className="flex-1 min-w-[180px] bg-[#07080B] border border-[#222B38] focus:border-[#34D399]/60 rounded px-2.5 py-1 text-xs text-[#E8EDF4] focus:outline-none"
            />
            <button
              type="submit"
              disabled={connectBusy || !connectPassword}
              className="px-3 py-1 rounded bg-[#34D399] text-[#07080B] font-semibold hover:bg-[#6EE7B7] disabled:opacity-40 cursor-pointer"
            >
              {connectBusy ? 'Connecting...' : 'Connect'}
            </button>
            <button
              type="button"
              onClick={() => {
                setConnectTarget(null);
                setConnectPassword('');
              }}
              className="px-2.5 py-1 rounded border border-[#222B38] text-[#8C96A6] hover:text-[#E8EDF4] cursor-pointer"
            >
              Cancel
            </button>
          </form>
        )}

        {wifi && wifi.networks.length > 0 && (
          <>
            {/* Search & Band filter */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[180px]">
                <Search className="w-3.5 h-3.5 text-[#8C96A6] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={wifiQuery}
                  onChange={(e) => setWifiQuery(e.target.value)}
                  placeholder="Filter SSID, BSSID, security..."
                  className="w-full bg-[#0D1015] border border-[#1F2733] focus:border-[#45D6FF]/60 rounded-md pl-8 pr-3 py-1.5 text-xs font-mono text-[#E8EDF4] focus:outline-none"
                />
              </div>
              <div className="flex items-center gap-1 font-mono text-[11px]">
                {(['all', '2.4G', '5G', '6G'] as const).map((band) => (
                  <button
                    key={band}
                    type="button"
                    onClick={() => setWifiBand(band)}
                    className={`px-2.5 py-1 rounded border cursor-pointer ${
                      wifiBand === band
                        ? 'border-[#45D6FF]/60 bg-[#45D6FF]/15 text-[#45D6FF]'
                        : 'border-[#1F2733] bg-[#0D1015] text-[#8C96A6] hover:text-[#E8EDF4]'
                    }`}
                  >
                    {band === 'all' ? 'All Bands' : band}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto border border-[#1F2733] rounded-lg">
              <table className="w-full text-left font-mono text-xs">
                <thead className="bg-[#0D1015] border-b border-[#1F2733] text-[10px] uppercase text-[#8C96A6]">
                  <tr>
                    <th className="py-2 px-3">SSID</th>
                    <th className="py-2 px-3 hidden sm:table-cell">BSSID</th>
                    <th className="py-2 px-3">Signal</th>
                    <th className="py-2 px-3">Ch / Freq</th>
                    <th className="py-2 px-3">Security</th>
                    <th className="py-2 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1F2733]">
                  {filteredWifi.map((ap, idx) => {
                    const pct = signalPct(ap.rssi);
                    const isHidden = !ap.ssid || ap.ssid === '<hidden>';
                    return (
                      <tr key={`${ap.bssid}-${idx}`} className="hover:bg-[#161B24]">
                        <td className="py-2 px-3 text-[#E8EDF4] font-medium truncate max-w-[180px]">
                          {ap.ssid}
                        </td>
                        <td className="py-2 px-3 text-[#8C96A6] hidden sm:table-cell">{ap.bssid}</td>
                        <td className="py-2 px-3">
                          <div className="flex items-center gap-2">
                            <div className="w-16 h-1.5 rounded-full bg-[#07080B] overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  pct >= 65 ? 'bg-[#4ADE80]' : pct >= 40 ? 'bg-[#F5C451]' : 'bg-[#FF6B6B]'
                                }`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <span className="text-[11px] tabular-nums text-[#E8EDF4]">{ap.rssi} dBm</span>
                          </div>
                        </td>
                        <td className="py-2 px-3 text-[#45D6FF] whitespace-nowrap">
                          Ch {ap.channel || '—'} · {ap.frequencyMhz} MHz
                        </td>
                        <td className="py-2 px-3">
                          <span
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] rounded border ${
                              ap.security === 'OPEN'
                                ? 'border-[#FF5A5A]/40 bg-[#FF5A5A]/10 text-[#FF8A8A]'
                                : 'border-[#222B38] bg-[#0D1015] text-[#34D399]'
                            }`}
                          >
                            <Shield className="w-2.5 h-2.5" />
                            {ap.security}
                          </span>
                        </td>
                        <td className="py-2 px-3">
                          <div className="flex items-center justify-end gap-1.5">
                            {!isHidden && (
                              <button
                                type="button"
                                disabled={connectBusy}
                                onClick={() => {
                                  if (ap.security === 'OPEN') {
                                    void connectWifiNetwork(ap, '');
                                  } else {
                                    setConnectTarget(ap);
                                    setConnectPassword('');
                                  }
                                }}
                                className="px-2 py-0.5 text-[10px] rounded border border-[#34D399]/40 bg-[#34D399]/10 text-[#34D399] hover:bg-[#34D399]/20 disabled:opacity-40 cursor-pointer"
                              >
                                Connect
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => copyValue(`ap-bssid-${idx}`, ap.bssid)}
                              title="Copy BSSID"
                              className="p-1 rounded border border-[#222B38] bg-[#0D1015] text-[#8C96A6] hover:text-[#E8EDF4] cursor-pointer"
                            >
                              {copiedKey === `ap-bssid-${idx}` ? (
                                <Check className="w-3 h-3 text-[#4ADE80]" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Bluetooth Scanner */}
      <div className="rounded-xl border border-[#1F2733] bg-[#10141B] p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Bluetooth className="w-4 h-4 text-[#45D6FF]" />
            <div>
              <div className="text-xs font-mono uppercase tracking-wider text-[#E8EDF4]">
                Bluetooth Scanner ({(bluetooth?.pairedDevices?.length ?? 0) + (bluetooth?.nearbyDevices?.length ?? 0)})
              </div>
              <div className="text-[11px] font-mono text-[#8C96A6]">
                {bluetooth?.adapterName
                  ? `Adapter: ${bluetooth.adapterName} · Paired & nearby Bluetooth Classic / BLE devices.`
                  : 'Paired devices and active nearby Bluetooth Classic / BLE discovery.'}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void openBluetoothPanel()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono rounded-md border border-[#222B38] bg-[#0D1015] text-[#45D6FF] hover:border-[#45D6FF]/50 cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>BT Settings</span>
            </button>
            <button
              type="button"
              disabled={btBusy}
              onClick={() => void scanBluetooth()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-md bg-[#45D6FF] text-[#07080B] font-semibold hover:bg-[#7ae2ff] disabled:opacity-40 cursor-pointer"
            >
              {btBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              <span>{btBusy ? 'Scanning (6s)...' : 'Scan Bluetooth'}</span>
            </button>
          </div>
        </div>

        {bluetooth && (
          <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono">
            <span
              className={`px-2 py-0.5 rounded border ${
                bluetooth.enabled
                  ? 'border-[#4ADE80]/40 bg-[#4ADE80]/10 text-[#4ADE80]'
                  : 'border-[#FF5A5A]/40 bg-[#FF5A5A]/10 text-[#FF8A8A]'
              }`}
            >
              Bluetooth {bluetooth.supported ? (bluetooth.enabled ? 'ON' : 'OFF') : 'Unsupported'}
            </span>
            <span
              className={`px-2 py-0.5 rounded border ${
                bluetooth.granted
                  ? 'border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF]'
                  : 'border-[#FF5A5A]/40 bg-[#FF5A5A]/10 text-[#FF8A8A]'
              }`}
            >
              {bluetooth.granted ? 'BT Permission Granted' : 'BT Permission Missing'}
            </span>
            {bluetooth.ts && <span className="text-[#8C96A6] ml-auto">Scanned {formatTime(bluetooth.ts)}</span>}
          </div>
        )}

        {btActionNote && (
          <div className="p-2.5 rounded-lg border border-[#45D6FF]/35 bg-[#45D6FF]/10 text-[11px] font-mono text-[#45D6FF]">
            {btActionNote}
          </div>
        )}

        {bluetooth?.note && (
          <div className="p-3 rounded-lg border border-[#F5C451]/35 bg-[#F5C451]/10 text-[11px] font-mono text-[#F5C451] flex flex-wrap items-center justify-between gap-2">
            <span>{bluetooth.note}</span>
            <button
              type="button"
              onClick={() => void openBluetoothPanel()}
              className="px-2 py-1 rounded border border-[#F5C451]/50 bg-[#0D1015] text-[#F5C451] hover:bg-[#F5C451]/15 cursor-pointer shrink-0"
            >
              Open Bluetooth Settings
            </button>
          </div>
        )}

        {/* Paired Devices */}
        {bluetooth && bluetooth.pairedDevices.length > 0 && (
          <div className="space-y-2">
            <div className="text-[10px] font-mono uppercase tracking-wider text-[#8C96A6]">
              Paired Devices ({bluetooth.pairedDevices.length})
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {bluetooth.pairedDevices.map((dev: BluetoothDeviceEntry, i: number) => (
                <div
                  key={`${dev.address}-${i}`}
                  className="p-2.5 rounded-lg border border-[#1F2733] bg-[#0D1015] flex items-center justify-between gap-2 font-mono text-xs"
                >
                  <div className="min-w-0">
                    <div className="text-[#E8EDF4] font-medium truncate">{dev.name || 'Unnamed Device'}</div>
                    <div className="text-[10px] text-[#8C96A6] truncate">
                      {dev.address} · {dev.type}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyValue(`bt-paired-${i}`, dev.address)}
                    title="Copy MAC address"
                    className="p-1 rounded border border-[#222B38] text-[#8C96A6] hover:text-[#34D399] cursor-pointer shrink-0"
                  >
                    {copiedKey === `bt-paired-${i}` ? (
                      <Check className="w-3 h-3 text-[#4ADE80]" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Nearby Discovered Bluetooth Devices */}
        {bluetooth && bluetooth.nearbyDevices.length > 0 && (
          <div className="space-y-2">
            <div className="text-[10px] font-mono uppercase tracking-wider text-[#8C96A6]">
              Nearby Discovered Devices ({bluetooth.nearbyDevices.length})
            </div>
            <div className="overflow-x-auto border border-[#1F2733] rounded-lg">
              <table className="w-full text-left font-mono text-xs">
                <thead className="bg-[#0D1015] border-b border-[#1F2733] text-[10px] uppercase text-[#8C96A6]">
                  <tr>
                    <th className="py-2 px-3">Device Name</th>
                    <th className="py-2 px-3">MAC Address</th>
                    <th className="py-2 px-3">Signal</th>
                    <th className="py-2 px-3">Type</th>
                    <th className="py-2 px-3">Bond</th>
                    <th className="py-2 px-3 text-right">Copy</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1F2733]">
                  {bluetooth.nearbyDevices.map((dev: BluetoothDeviceEntry, idx: number) => {
                    const rssi = typeof dev.rssi === 'number' ? dev.rssi : null;
                    const pct = rssi !== null ? signalPct(rssi) : 0;
                    return (
                      <tr key={`${dev.address}-${idx}`} className="hover:bg-[#161B24]">
                        <td className="py-2 px-3 text-[#E8EDF4] font-medium truncate max-w-[180px]">
                          {dev.name || 'Unnamed Device'}
                        </td>
                        <td className="py-2 px-3 text-[#8C96A6]">{dev.address}</td>
                        <td className="py-2 px-3">
                          {rssi !== null ? (
                            <div className="flex items-center gap-2">
                              <div className="w-16 h-1.5 rounded-full bg-[#07080B] overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${
                                    pct >= 65 ? 'bg-[#4ADE80]' : pct >= 40 ? 'bg-[#F5C451]' : 'bg-[#FF6B6B]'
                                  }`}
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                              <span className="text-[11px] tabular-nums text-[#E8EDF4]">{rssi} dBm</span>
                            </div>
                          ) : (
                            <span className="text-[11px] text-[#8C96A6]">—</span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-[#45D6FF]">{dev.type}</td>
                        <td className="py-2 px-3">
                          <span
                            className={`px-1.5 py-0.5 text-[10px] rounded border ${
                              dev.bondState === 'paired'
                                ? 'border-[#34D399]/40 bg-[#34D399]/10 text-[#34D399]'
                                : 'border-[#222B38] bg-[#0D1015] text-[#8C96A6]'
                            }`}
                          >
                            {dev.bondState}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => copyValue(`bt-near-${idx}`, dev.address)}
                            title="Copy MAC address"
                            className="p-1 rounded border border-[#222B38] bg-[#0D1015] text-[#8C96A6] hover:text-[#E8EDF4] cursor-pointer"
                          >
                            {copiedKey === `bt-near-${idx}` ? (
                              <Check className="w-3 h-3 text-[#4ADE80]" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Hardware Sensors */}
      <div className="rounded-xl border border-[#1F2733] bg-[#10141B] p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-[#34D399]" />
            <div>
              <div className="text-xs font-mono uppercase tracking-wider text-[#E8EDF4]">
                Hardware Sensors ({sensors?.sensors?.length ?? 0})
              </div>
              <div className="text-[11px] font-mono text-[#8C96A6]">
                {sensors?.ts ? `Last sampled ${formatTime(sensors.ts)}` : 'Accelerometer, gyroscope, magnetometer, light, proximity, pressure.'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setLivePoll((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-md border cursor-pointer ${
                livePoll
                  ? 'border-[#34D399]/55 bg-[#34D399]/15 text-[#34D399]'
                  : 'border-[#222B38] bg-[#0D1015] text-[#8C96A6] hover:text-[#E8EDF4]'
              }`}
            >
              <Activity className={`w-3.5 h-3.5 ${livePoll ? 'animate-pulse' : ''}`} />
              <span>{livePoll ? 'Live Poll ON' : 'Live Poll'}</span>
            </button>
            <button
              type="button"
              disabled={sensorsBusy}
              onClick={() => void readSensors(false)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-md border border-[#222B38] bg-[#0D1015] text-[#45D6FF] hover:border-[#45D6FF]/50 disabled:opacity-40 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${sensorsBusy ? 'animate-spin' : ''}`} />
              <span>Sample</span>
            </button>
          </div>
        </div>

        {!sensors || sensors.sensors.length === 0 ? (
          <div className="p-6 text-center text-xs font-mono text-[#8C96A6] border border-[#1F2733] rounded-lg bg-[#0D1015]">
            {sensorsBusy ? 'Sampling hardware sensors...' : 'No sensor readings'}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
            {sensors.sensors.map((s, idx) => (
              <div
                key={`${s.key}-${idx}`}
                className="p-3.5 rounded-lg border border-[#1F2733] bg-[#0D1015] space-y-2 font-mono"
              >
                <div>
                  <div className="text-xs font-semibold text-[#E8EDF4] capitalize">{s.key}</div>
                  <div className="text-[10px] text-[#8C96A6] truncate">{s.name}</div>
                </div>
                {s.values.length === 0 ? (
                  <div className="text-[11px] text-[#8C96A6]">No event yet (stationary)</div>
                ) : (
                  <div className="space-y-1">
                    {s.values.map((val, i) => (
                      <div key={i} className="flex items-center justify-between text-xs">
                        <span className="text-[#8C96A6]">{sensorAxisLabel(s.key, i)}</span>
                        <span className="text-[#34D399] tabular-nums">
                          {val} {s.unit}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
