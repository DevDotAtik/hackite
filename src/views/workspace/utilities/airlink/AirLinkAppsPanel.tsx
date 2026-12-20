'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppWindow,
  ExternalLink,
  Info,
  Loader2,
  PackageCheck,
  Play,
  RefreshCw,
  Search,
  Shield,
  Trash2,
  Upload,
} from 'lucide-react';
import { CopyButton } from '@/components/ui/CopyButton';
import { useAirLink } from '@/context/AirLinkContext';
import { useWorkbench } from '@/context/WorkbenchContext';
import { arrayBufferToBase64 } from '@/lib/deviceLink/client';
import type { AppInspectResult, InstalledAppInfo } from '@/lib/deviceLink/protocol';
import { formatBytes, formatDateTime } from './airlinkHelpers';

export const AirLinkAppsPanel: React.FC = () => {
  const { pushToast } = useWorkbench();
  const { client, connState, setErrorBanner } = useAirLink();
  const isAttached = connState === 'paired';

  const [apps, setApps] = useState<InstalledAppInfo[]>([]);
  const [appsBusy, setAppsBusy] = useState(false);
  const [includeSystem, setIncludeSystem] = useState(false);
  const [search, setSearch] = useState('');

  const [selectedPkg, setSelectedPkg] = useState<string | null>(null);
  const [inspected, setInspected] = useState<AppInspectResult | null>(null);
  const [inspectBusy, setInspectBusy] = useState(false);
  const [permFilter, setPermFilter] = useState('');
  const [actionBusy, setActionBusy] = useState(false);

  // APK Installer state
  const [apkPathInput, setApkPathInput] = useState('/sdcard/Download/');
  const [apkInstallBusy, setApkInstallBusy] = useState(false);
  const [apkProgress, setApkProgress] = useState<string | null>(null);
  const [apkNote, setApkNote] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadApps = useCallback(
    async (withSystem = includeSystem) => {
      if (!client || client.getState() !== 'paired') return;
      setAppsBusy(true);
      setErrorBanner(null);
      try {
        const res = await client.call<{ apps: InstalledAppInfo[] }>(
          'apps.list',
          { includeSystem: withSystem },
          20_000
        );
        setApps(res.apps ?? []);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Failed to list installed apps');
      } finally {
        setAppsBusy(false);
      }
    },
    [client, includeSystem, setErrorBanner]
  );

  useEffect(() => {
    if (isAttached && apps.length === 0) {
      void loadApps();
    }
  }, [isAttached, apps.length, loadApps]);

  const inspectApp = async (packageName: string) => {
    setSelectedPkg(packageName);
    if (!client || !isAttached) return;
    setInspectBusy(true);
    setErrorBanner(null);
    try {
      const res = await client.call<AppInspectResult>('apps.inspect', { packageName }, 12_000);
      setInspected(res);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : `Failed to inspect ${packageName}`);
    } finally {
      setInspectBusy(false);
    }
  };

  const handleLaunch = async (pkg: string, label: string) => {
    if (!client || !isAttached || actionBusy) return;
    setActionBusy(true);
    try {
      await client.call('apps.launch', { packageName: pkg });
      pushToast(`Launched ${label}`, 'success');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : `Failed to launch ${label}`);
    } finally {
      setActionBusy(false);
    }
  };

  const handleOpenAppInfo = async (pkg: string) => {
    if (!client || !isAttached || actionBusy) return;
    setActionBusy(true);
    try {
      await client.call('apps.open_info', { packageName: pkg });
      pushToast('Opened App Info on phone', 'info');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to open App Info');
    } finally {
      setActionBusy(false);
    }
  };

  const handleUninstall = async (pkg: string, label: string) => {
    if (!client || !isAttached || actionBusy) return;
    setActionBusy(true);
    try {
      await client.call('apps.uninstall', { packageName: pkg });
      pushToast(`Opened uninstall prompt for ${label}`, 'info');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : `Failed to request uninstall for ${label}`);
    } finally {
      setActionBusy(false);
    }
  };

  const installApkFromPhonePath = async (path: string) => {
    const clean = path.trim();
    if (!client || !isAttached || !clean || apkInstallBusy) return;
    setApkInstallBusy(true);
    setApkNote(null);
    setErrorBanner(null);
    try {
      const res = await client.call<{ ok?: boolean; message?: string }>('apps.install_apk', {
        path: clean,
      });
      setApkNote(res?.message || 'Triggered APK installer on phone.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to launch APK installer');
    } finally {
      setApkInstallBusy(false);
    }
  };

  const handleUploadAndInstallApk = async (file: File) => {
    if (!client || !isAttached || apkInstallBusy) return;
    setApkInstallBusy(true);
    setApkNote(null);
    setErrorBanner(null);
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const destPath = `/sdcard/Download/${safeName}`;
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const chunkSize = 192 * 1024;
      let offset = 0;
      while (offset < buf.length) {
        const end = Math.min(buf.length, offset + chunkSize);
        const slice = buf.slice(offset, end);
        await client.call(
          'files.write_chunk',
          {
            path: destPath,
            offset,
            dataBase64: arrayBufferToBase64(slice.buffer),
            append: offset > 0,
            truncate: offset === 0,
          },
          30_000
        );
        offset = end;
        setApkProgress(`Uploading ${Math.round((offset / buf.length) * 100)}%`);
      }
      setApkProgress('Launching Android package installer...');
      setApkPathInput(destPath);
      const res = await client.call<{ ok?: boolean; message?: string }>('apps.install_apk', {
        path: destPath,
      });
      setApkNote(res?.message || `Opened installer for ${safeName}`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'APK upload/install failed');
    } finally {
      setApkProgress(null);
      setApkInstallBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const filteredApps = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return apps;
    return apps.filter(
      (a) => a.label.toLowerCase().includes(q) || a.packageName.toLowerCase().includes(q)
    );
  }, [apps, search]);

  const filteredPermissions = useMemo(() => {
    const list = inspected?.permissions ?? [];
    const q = permFilter.trim().toLowerCase();
    if (!q) return list;
    return list.filter((p) => p.name.toLowerCase().includes(q));
  }, [inspected?.permissions, permFilter]);

  return (
    <div className="space-y-4">
      {/* APK Installer Bar */}
      <div className="rounded-[4px] border border-[#222B38] bg-[#11151C] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <PackageCheck className="w-4 h-4 text-[#34D399]" />
            <span className="text-xs font-mono uppercase tracking-wider text-[#E8EDF4]">
              Remote APK Installer
            </span>
          </div>
          {apkProgress && <span className="text-[11px] font-mono text-[#45D6FF]">{apkProgress}</span>}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".apk,application/vnd.android.package-archive"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleUploadAndInstallApk(f);
            }}
          />
          <button
            type="button"
            disabled={!isAttached || apkInstallBusy}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono font-semibold rounded-[3px] bg-[#34D399] text-[#07080B] hover:bg-[#6EE7B7] disabled:opacity-40 cursor-pointer shrink-0"
          >
            {apkInstallBusy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Upload className="w-3.5 h-3.5" />
            )}
            <span>Upload &amp; Install .APK</span>
          </button>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void installApkFromPhonePath(apkPathInput);
            }}
            className="flex-1 min-w-[220px] flex items-center gap-2"
          >
            <input
              type="text"
              value={apkPathInput}
              onChange={(e) => setApkPathInput(e.target.value)}
              placeholder="/sdcard/Download/app.apk"
              className="flex-1 bg-[#07080B] border border-[#222B38] focus:border-[#45D6FF]/60 rounded-[3px] px-3 py-1.5 text-xs font-mono text-[#E8EDF4] focus:outline-none"
            />
            <button
              type="submit"
              disabled={!isAttached || apkInstallBusy || !apkPathInput.trim()}
              className="px-3 py-1.5 text-xs font-mono rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[#45D6FF] hover:border-[#45D6FF]/50 disabled:opacity-40 cursor-pointer shrink-0"
            >
              Install Path
            </button>
          </form>
        </div>

        {apkNote && (
          <div className="px-3 py-2 rounded-[3px] border border-[#45D6FF]/35 bg-[#45D6FF]/10 text-[11px] font-mono text-[#45D6FF]">
            {apkNote}
          </div>
        )}
      </div>

      {/* Apps List & App Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-6 rounded-[4px] border border-[#222B38] bg-[#11151C] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-mono uppercase tracking-wider text-[#E8EDF4]">
              <AppWindow className="w-4 h-4 text-[#45D6FF]" />
              Installed Packages ({filteredApps.length})
            </span>
            <div className="flex items-center gap-2">
              <label className="inline-flex items-center gap-1.5 text-[11px] font-mono text-[#8C96A6] cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeSystem}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setIncludeSystem(next);
                    void loadApps(next);
                  }}
                />
                <span>System</span>
              </label>
              <button
                type="button"
                onClick={() => void loadApps()}
                disabled={!isAttached || appsBusy}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[#E8EDF4] disabled:opacity-40 cursor-pointer"
              >
                <RefreshCw className={`w-3 h-3 ${appsBusy ? 'animate-spin' : ''}`} />
                <span>Load</span>
              </button>
            </div>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#8C96A6] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search app name or package..."
              className="w-full bg-[#07080B] border border-[#222B38] focus:border-[#34D399]/60 rounded-[3px] pl-8 pr-2.5 py-1.5 text-xs font-mono text-[#E8EDF4]"
            />
          </div>

          <div className="space-y-1.5 max-h-[500px] overflow-y-auto pr-0.5">
            {filteredApps.length === 0 ? (
              <div className="p-6 text-center text-xs font-mono text-[#8C96A6] border border-[#222B38] rounded-[3px] bg-[#0D1015]">
                {appsBusy ? 'Loading installed packages...' : 'No packages loaded'}
              </div>
            ) : (
              filteredApps.map((app, idx) => {
                const active = selectedPkg === app.packageName;
                return (
                  <div
                    key={`${app.packageName}-${idx}`}
                    onClick={() => void inspectApp(app.packageName)}
                    className={`px-3 py-2 rounded-[3px] border flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                      active
                        ? 'border-[#34D399]/60 bg-[#34D399]/10'
                        : 'border-[#222B38] bg-[#0D1015] hover:border-[#2C3645]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[#E8EDF4] truncate">
                        {app.label}{' '}
                        <span className="text-[10px] font-mono text-[#8C96A6]">
                          v{app.versionName || '?'}
                        </span>
                        {app.apkSizeBytes ? (
                          <span className="text-[10px] font-mono text-[#45D6FF] ml-1.5">
                            · {formatBytes(app.apkSizeBytes)}
                          </span>
                        ) : null}
                      </div>
                      <div className="text-[10px] font-mono text-[#8C96A6] truncate">
                        {app.packageName}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={!isAttached}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleLaunch(app.packageName, app.label);
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-mono rounded-[2px] border border-[#222B38] bg-[#11151C] text-[#34D399] hover:border-[#34D399]/50 disabled:opacity-40 cursor-pointer shrink-0"
                    >
                      <Play className="w-3 h-3" />
                      <span>Launch</span>
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* App Inspector Pane */}
        <div className="lg:col-span-6 rounded-[4px] border border-[#222B38] bg-[#11151C] p-4 flex flex-col min-h-[360px]">
          {inspectBusy ? (
            <div className="flex-1 flex items-center justify-center gap-2 text-xs font-mono text-[#45D6FF]">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Inspecting package...</span>
            </div>
          ) : !inspected ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center text-xs font-mono text-[#8C96A6] gap-2">
              <Info className="w-7 h-7 text-[#8C96A6]/50" />
              <span>Select any installed app to inspect SDK targets, paths, and permissions.</span>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-[#222B38]">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-base font-semibold text-[#E8EDF4]">{inspected.label}</h3>
                    <span className="px-1.5 py-0.5 text-[10px] font-mono rounded-[2px] border border-[#222B38] bg-[#0D1015] text-[#45D6FF]">
                      v{inspected.versionName} ({inspected.versionCode ?? '?'})
                    </span>
                    {inspected.isSystem && (
                      <span className="px-1.5 py-0.5 text-[10px] font-mono rounded-[2px] border border-[#F5C451]/40 bg-[#F5C451]/10 text-[#F5C451]">
                        SYSTEM
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-[11px] font-mono text-[#8C96A6]">
                    <span className="break-all">{inspected.packageName}</span>
                    <CopyButton value={inspected.packageName} />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={!isAttached || actionBusy}
                    onClick={() => void handleLaunch(inspected.packageName, inspected.label)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono rounded-[3px] bg-[#34D399] text-[#07080B] font-semibold disabled:opacity-40 cursor-pointer"
                  >
                    <Play className="w-3 h-3" />
                    <span>Launch</span>
                  </button>
                  <button
                    type="button"
                    disabled={!isAttached || actionBusy}
                    onClick={() => void handleOpenAppInfo(inspected.packageName)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono rounded-[3px] border border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF] disabled:opacity-40 cursor-pointer"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>App Info</span>
                  </button>
                  {!inspected.isSystem && (
                    <button
                      type="button"
                      disabled={!isAttached || actionBusy}
                      onClick={() => void handleUninstall(inspected.packageName, inspected.label)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono rounded-[3px] border border-[#FF5A5A]/40 bg-[#FF5A5A]/10 text-[#FF8A8A] disabled:opacity-40 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Uninstall</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Metadata Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono">
                <div className="p-2 rounded-[3px] border border-[#222B38] bg-[#0D1015]">
                  <div className="text-[9px] text-[#8C96A6] uppercase">APK Size</div>
                  <div className="text-[#E8EDF4] mt-0.5">
                    {inspected.apkSizeBytes ? formatBytes(inspected.apkSizeBytes) : '—'}
                  </div>
                </div>
                <div className="p-2 rounded-[3px] border border-[#222B38] bg-[#0D1015]">
                  <div className="text-[9px] text-[#8C96A6] uppercase">SDK Range</div>
                  <div className="text-[#45D6FF] mt-0.5">
                    Min {inspected.minSdk} · Target {inspected.targetSdk ?? '?'}
                  </div>
                </div>
                <div className="p-2 rounded-[3px] border border-[#222B38] bg-[#0D1015]">
                  <div className="text-[9px] text-[#8C96A6] uppercase">Installed</div>
                  <div className="text-[#E8EDF4] truncate mt-0.5">
                    {formatDateTime(inspected.firstInstallTime)}
                  </div>
                </div>
                <div className="p-2 rounded-[3px] border border-[#222B38] bg-[#0D1015]">
                  <div className="text-[9px] text-[#8C96A6] uppercase">Updated</div>
                  <div className="text-[#E8EDF4] truncate mt-0.5">
                    {inspected.lastUpdateTime ? formatDateTime(inspected.lastUpdateTime) : '—'}
                  </div>
                </div>
              </div>

              <div className="space-y-1 text-[10px] font-mono text-[#8C96A6] p-2.5 rounded-[3px] border border-[#222B38] bg-[#07080B]">
                <div className="break-all">
                  <span className="text-[#45D6FF]">APK: </span>
                  {inspected.sourceDir || '—'}
                </div>
                <div className="break-all">
                  <span className="text-[#34D399]">Data: </span>
                  {inspected.dataDir || '—'}
                </div>
              </div>

              {/* Permissions List */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-[#E8EDF4]">
                    <Shield className="w-3.5 h-3.5 text-[#34D399]" />
                    Permissions ({inspected.permissions.filter((p) => p.granted).length}/
                    {inspected.permissions.length} granted)
                  </span>
                  <input
                    type="text"
                    value={permFilter}
                    onChange={(e) => setPermFilter(e.target.value)}
                    placeholder="Filter permissions..."
                    className="w-40 bg-[#07080B] border border-[#222B38] rounded-[2px] px-2 py-1 text-[10px] font-mono text-[#E8EDF4]"
                  />
                </div>
                <div className="max-h-56 overflow-y-auto space-y-1 pr-0.5">
                  {filteredPermissions.length === 0 ? (
                    <div className="p-3 text-center text-[11px] font-mono text-[#8C96A6] border border-[#222B38] rounded-[3px] bg-[#0D1015]">
                      No permissions match
                    </div>
                  ) : (
                    filteredPermissions.map((p, i) => (
                      <div
                        key={`${p.name}-${i}`}
                        className="px-2.5 py-1.5 rounded-[2px] border border-[#222B38] bg-[#0D1015] flex items-center justify-between gap-2 text-[10px] font-mono"
                      >
                        <span className="text-[#CBD5E1] truncate">{p.name}</span>
                        <span
                          className={`px-1.5 py-0.2 rounded-[2px] shrink-0 ${
                            p.granted
                              ? 'bg-[#4ADE80]/15 text-[#4ADE80]'
                              : 'bg-[#222B38] text-[#8C96A6]'
                          }`}
                        >
                          {p.granted ? 'GRANTED' : 'DENIED'}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
