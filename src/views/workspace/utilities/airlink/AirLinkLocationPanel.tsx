'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BatteryCharging,
  Camera,
  Compass,
  Crosshair,
  Download,
  ExternalLink,
  Image as ImageIcon,
  Layers,
  Loader2,
  MapPin,
  Minus,
  Navigation,
  Plus,
  Radio,
  RefreshCw,
  ShieldAlert,
  Wifi,
} from 'lucide-react';
import { CopyButton } from '@/components/ui/CopyButton';
import { useAirLink } from '@/context/AirLinkContext';
import { useWorkbench } from '@/context/WorkbenchContext';
import type { DeviceLocationPoint } from '@/lib/deviceLink/protocol';
import { AirLinkDateDeleteControl } from './AirLinkDateDeleteControl';
import { formatDateTime, formatLastSeen } from './airlinkHelpers';

type MapStyleMode = 'dark' | 'osm' | 'grid';

const MAX_LAT = 85.05112878;

function clampLat(lat: number): number {
  return Math.max(-MAX_LAT, Math.min(MAX_LAT, lat));
}

function lonToWorldX(lon: number, zoom: number): number {
  return ((lon + 180) / 360) * 256 * Math.pow(2, zoom);
}

function latToWorldY(lat: number, zoom: number): number {
  const rad = (clampLat(lat) * Math.PI) / 180;
  const merc = Math.log(Math.tan(Math.PI / 4 + rad / 2));
  return ((1 - merc / Math.PI) / 2) * 256 * Math.pow(2, zoom);
}

function worldToLatLon(wx: number, wy: number, zoom: number): { lat: number; lon: number } {
  const worldSize = 256 * Math.pow(2, zoom);
  const lon = (wx / worldSize) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * wy) / worldSize;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { lat: clampLat(lat), lon };
}

function metersPerPixel(lat: number, zoom: number): number {
  return (156543.03392 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, zoom);
}

function formatBearing(deg?: number | null): string {
  if (deg === null || deg === undefined || !Number.isFinite(deg)) return '—';
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const idx = Math.round((((deg % 360) + 360) % 360) / 45) % 8;
  return `${Math.round(deg)}° ${dirs[idx]}`;
}

function formatSourceLabel(source?: string): { label: string; tone: string } {
  switch (source) {
    case 'lost_mode':
      return {
        label: 'LOST MODE',
        tone: 'border-[#FF5A5A]/50 bg-[#FF5A5A]/15 text-[#FF8A8A]',
      };
    case 'live':
      return {
        label: 'LIVE TRACK',
        tone: 'border-[#4ADE80]/50 bg-[#4ADE80]/15 text-[#4ADE80]',
      };
    case 'manual':
      return {
        label: 'MANUAL',
        tone: 'border-[#34D399]/50 bg-[#34D399]/15 text-[#34D399]',
      };
    case 'phone_push':
      return {
        label: 'PHONE PUSH',
        tone: 'border-[#45D6FF]/50 bg-[#45D6FF]/15 text-[#45D6FF]',
      };
    default:
      return {
        label: 'AUTO BEACON',
        tone: 'border-[#222B38] bg-[#0D1015] text-[#8C96A6]',
      };
  }
}

function haversineMeters(a: DeviceLocationPoint, b: DeviceLocationPoint): number {
  const R = 6371000;
  const dLat = ((b.latitude - a.latitude) * Math.PI) / 180;
  const dLon = ((b.longitude - a.longitude) * Math.PI) / 180;
  const la1 = (a.latitude * Math.PI) / 180;
  const la2 = (b.latitude * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

export const AirLinkLocationPanel: React.FC = () => {
  const { pushToast } = useWorkbench();
  const {
    connState,
    attachedDeviceId,
    selectedDeviceId,
    savedDevices,
    telemetry,
    locationHistory,
    currentLocation,
    locationBusy,
    locationTracking,
    lostMode,
    locationConfig,
    captureLocation,
    startLocationTracking,
    stopLocationTracking,
    updateLocationConfig,
    refreshLocationStatus,
    captureCameraSnapshot,
    captureScreenshot,
  } = useAirLink();

  const isAttached = connState === 'paired';
  const targetDeviceId = attachedDeviceId || selectedDeviceId || savedDevices[0]?.deviceId || null;
  const activeSavedRecord = useMemo(
    () => savedDevices.find((d) => d.deviceId === targetDeviceId) || null,
    [savedDevices, targetDeviceId]
  );

  const effectiveLocation = currentLocation || locationHistory[0] || activeSavedRecord?.lastLocation || null;
  const effectiveLostMode = lostMode || Boolean(activeSavedRecord?.lostMode);

  const [selectedPointId, setSelectedPointId] = useState<string | null>(null);
  const [filterDate, setFilterDate] = useState<string>('');
  const [intervalSec, setIntervalSec] = useState<number>(10);
  const [mapStyle, setMapStyle] = useState<MapStyleMode>('dark');
  const [zoom, setZoom] = useState<number>(16);
  const [mapCenter, setMapCenter] = useState<{ lat: number; lon: number }>({
    lat: effectiveLocation?.latitude ?? 23.8103,
    lon: effectiveLocation?.longitude ?? 90.4125,
  });
  const [followLatest, setFollowLatest] = useState<boolean>(true);
  const [evidenceBusy, setEvidenceBusy] = useState<boolean>(false);
  const [lastThiefSnap, setLastThiefSnap] = useState<string | null>(null);

  const mapBoxRef = useRef<HTMLDivElement | null>(null);
  const [mapSize, setMapSize] = useState<{ w: number; h: number }>({ w: 640, h: 380 });
  const dragStateRef = useRef<{
    dragging: boolean;
    startX: number;
    startY: number;
    startWorldX: number;
    startWorldY: number;
  } | null>(null);

  const focusedPoint = useMemo(() => {
    if (selectedPointId) {
      const found = locationHistory.find((p) => (p.id || String(p.ts)) === selectedPointId);
      if (found) return found;
    }
    return effectiveLocation;
  }, [effectiveLocation, locationHistory, selectedPointId]);

  useEffect(() => {
    if (followLatest && effectiveLocation) {
      setMapCenter({ lat: effectiveLocation.latitude, lon: effectiveLocation.longitude });
    }
  }, [effectiveLocation, followLatest]);

  useEffect(() => {
    if (!mapBoxRef.current) return;
    const el = mapBoxRef.current;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setMapSize({ w: Math.round(rect.width), h: Math.round(rect.height) });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (isAttached) {
      void refreshLocationStatus();
    }
  }, [isAttached, refreshLocationStatus]);

  const handleSelectPoint = useCallback((pt: DeviceLocationPoint) => {
    setSelectedPointId(pt.id || String(pt.ts));
    setFollowLatest(false);
    setMapCenter({ lat: pt.latitude, lon: pt.longitude });
  }, []);

  const handleCenterOnDevice = useCallback(() => {
    if (!effectiveLocation) return;
    setSelectedPointId(null);
    setFollowLatest(true);
    setMapCenter({ lat: effectiveLocation.latitude, lon: effectiveLocation.longitude });
    setZoom((z) => (z < 15 ? 16 : z));
  }, [effectiveLocation]);

  const handleToggleLostMode = async () => {
    const next = !effectiveLostMode;
    await updateLocationConfig({
      lostMode: next,
      autoBeaconEnabled: true,
      intervalSec: next ? 15 : 120,
    });
  };

  const handleQuickThiefCam = async (facing: 'front' | 'back') => {
    setEvidenceBusy(true);
    try {
      const frame = await captureCameraSnapshot(facing, 80);
      setLastThiefSnap(`data:image/jpeg;base64,${frame.dataBase64}`);
    } catch {
      // handled in context
    } finally {
      setEvidenceBusy(false);
    }
  };

  const handleQuickScreenshot = async () => {
    setEvidenceBusy(true);
    try {
      const frame = await captureScreenshot(82, 1080);
      setLastThiefSnap(`data:image/jpeg;base64,${frame.dataBase64}`);
    } catch {
      // handled in context
    } finally {
      setEvidenceBusy(false);
    }
  };

  const handleExportTrail = (format: 'json' | 'gpx') => {
    const points = locationHistory.length > 0 ? locationHistory : effectiveLocation ? [effectiveLocation] : [];
    if (points.length === 0) return;

    let content = '';
    let mime = 'application/json';
    let ext = 'json';
    if (format === 'json') {
      content = JSON.stringify(points, null, 2);
    } else {
      mime = 'application/gpx+xml';
      ext = 'gpx';
      const chronological = [...points].reverse();
      const trkpts = chronological
        .map(
          (p) =>
            `      <trkpt lat="${p.latitude}" lon="${p.longitude}">\n` +
            (p.altitude !== undefined && p.altitude !== null ? `        <ele>${p.altitude}</ele>\n` : '') +
            `        <time>${new Date(p.ts).toISOString()}</time>\n` +
            `      </trkpt>`
        )
        .join('\n');
      content = `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Hackite AirLink">\n  <trk>\n    <name>AirLink Device Trail</name>\n    <trkseg>\n${trkpts}\n    </trkseg>\n  </trk>\n</gpx>`;
    }

    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `airlink-location-trail-${Date.now()}.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    pushToast(`Exported ${points.length} location point(s) as ${ext.toUpperCase()}`, 'success');
  };

  // Slippy tile calculation
  const mapGeometry = useMemo(() => {
    const numTiles = Math.pow(2, zoom);
    const centerWx = lonToWorldX(mapCenter.lon, zoom);
    const centerWy = latToWorldY(mapCenter.lat, zoom);
    const originX = centerWx - mapSize.w / 2;
    const originY = centerWy - mapSize.h / 2;

    const minTx = Math.floor(originX / 256);
    const maxTx = Math.floor((originX + mapSize.w) / 256);
    const minTy = Math.max(0, Math.floor(originY / 256));
    const maxTy = Math.min(numTiles - 1, Math.floor((originY + mapSize.h) / 256));

    const tiles: { key: string; url: string; left: number; top: number }[] = [];
    if (mapStyle !== 'grid') {
      for (let ty = minTy; ty <= maxTy; ty++) {
        for (let tx = minTx; tx <= maxTx; tx++) {
          const wrappedTx = ((tx % numTiles) + numTiles) % numTiles;
          const url =
            mapStyle === 'dark'
              ? `https://basemaps.cartocdn.com/dark_all/${zoom}/${wrappedTx}/${ty}.png`
              : `https://tile.openstreetmap.org/${zoom}/${wrappedTx}/${ty}.png`;
          tiles.push({
            key: `${mapStyle}-${zoom}-${tx}-${ty}`,
            url,
            left: tx * 256 - originX,
            top: ty * 256 - originY,
          });
        }
      }
    }

    const project = (lat: number, lon: number) => ({
      x: lonToWorldX(lon, zoom) - originX,
      y: latToWorldY(lat, zoom) - originY,
    });

    return { originX, originY, tiles, project };
  }, [mapCenter.lat, mapCenter.lon, mapSize.h, mapSize.w, mapStyle, zoom]);

  const filteredHistory = useMemo(() => {
    if (!filterDate || !/^\d{4}-\d{2}-\d{2}$/.test(filterDate)) return locationHistory;
    const [y, m, d] = filterDate.split('-').map(Number);
    const start = new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
    const end = new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
    return locationHistory.filter((p) => p.ts >= start && p.ts <= end);
  }, [filterDate, locationHistory]);

  const trailPoints = useMemo(() => {
    const list =
      filteredHistory.length > 0 || filterDate
        ? filteredHistory
        : effectiveLocation
          ? [effectiveLocation]
          : [];
    return [...list].reverse(); // oldest -> newest
  }, [effectiveLocation, filterDate, filteredHistory]);

  const trailSvgPoints = useMemo(() => {
    return trailPoints
      .map((p) => {
        const pt = mapGeometry.project(p.latitude, p.longitude);
        return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
      })
      .join(' ');
  }, [mapGeometry, trailPoints]);

  const trailDistanceMeters = useMemo(() => {
    let total = 0;
    for (let i = 1; i < trailPoints.length; i++) {
      total += haversineMeters(trailPoints[i - 1], trailPoints[i]);
    }
    return total;
  }, [trailPoints]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button,a,select')) return;
    (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
    dragStateRef.current = {
      dragging: true,
      startX: e.clientX,
      startY: e.clientY,
      startWorldX: lonToWorldX(mapCenter.lon, zoom),
      startWorldY: latToWorldY(mapCenter.lat, zoom),
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragStateRef.current;
    if (!st || !st.dragging) return;
    const dx = e.clientX - st.startX;
    const dy = e.clientY - st.startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
      setFollowLatest(false);
    }
    const next = worldToLatLon(st.startWorldX - dx, st.startWorldY - dy, zoom);
    setMapCenter(next);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStateRef.current) {
      dragStateRef.current = null;
      try {
        (e.currentTarget as HTMLDivElement).releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
  };

  const perms = telemetry?.permissions;
  const hasLocationPerm = locationConfig?.hasLocationPermission ?? perms?.location ?? null;
  const hasBgPerm = locationConfig?.hasBackgroundLocation ?? perms?.backgroundLocation ?? null;
  const gpsServicesOn = locationConfig?.locationServicesEnabled ?? perms?.locationServicesEnabled ?? null;

  const googleMapsUrl = focusedPoint
    ? `https://www.google.com/maps?q=${focusedPoint.latitude},${focusedPoint.longitude}`
    : null;
  const osmUrl = focusedPoint
    ? `https://www.openstreetmap.org/?mlat=${focusedPoint.latitude}&mlon=${focusedPoint.longitude}#map=17/${focusedPoint.latitude}/${focusedPoint.longitude}`
    : null;
  const coordsString = focusedPoint
    ? `${focusedPoint.latitude.toFixed(6)}, ${focusedPoint.longitude.toFixed(6)}`
    : '';

  const focusedScreen = focusedPoint ? mapGeometry.project(focusedPoint.latitude, focusedPoint.longitude) : null;
  const accuracyPx =
    focusedPoint && focusedPoint.accuracy > 0
      ? Math.min(260, Math.max(10, focusedPoint.accuracy / metersPerPixel(focusedPoint.latitude, zoom)))
      : 0;

  return (
    <div className="space-y-4">
      {/* ANTI-THEFT COMMAND BAR */}
      <div
        className={`rounded-[4px] border p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-3 ${
          effectiveLostMode
            ? 'border-[#FF5A5A]/55 bg-[#190B0B]'
            : 'border-[#222B38] bg-[#11151C]'
        }`}
      >
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <MapPin className={`w-4 h-4 ${effectiveLostMode ? 'text-[#FF5A5A]' : 'text-[#34D399]'}`} />
            <span className="text-xs font-mono uppercase tracking-wider font-semibold text-[#E8EDF4]">
              Device Location &amp; Anti-Theft Recovery
            </span>
            {effectiveLostMode && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono rounded-[2px] border border-[#FF5A5A]/60 bg-[#FF5A5A]/20 text-[#FF8A8A] animate-pulse">
                <ShieldAlert className="w-3 h-3" />
                LOST MODE ACTIVE
              </span>
            )}
            {locationTracking && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono rounded-[2px] border border-[#4ADE80]/50 bg-[#4ADE80]/15 text-[#4ADE80]">
                <Radio className="w-3 h-3 animate-pulse" />
                LIVE STREAMING
              </span>
            )}
          </div>
          <p className="text-[11px] font-mono text-[#8C96A6]">
            {isAttached
              ? 'Capture real-time GPS/Network coordinates, stream live movement, or arm Lost Mode so the phone sends its location automatically even when your browser is closed.'
              : 'Device is offline — showing last persisted coordinates and movement trail from MongoDB.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={!isAttached || locationBusy}
            onClick={() => void captureLocation(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono font-semibold rounded-[3px] bg-[#34D399] hover:bg-[#6EE7B7] text-[#07080B] disabled:opacity-40 cursor-pointer"
          >
            {locationBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Crosshair className="w-3.5 h-3.5" />}
            <span>Capture Location</span>
          </button>

          <div className="inline-flex items-center rounded-[3px] border border-[#222B38] bg-[#0D1015] overflow-hidden">
            <select
              aria-label="Live tracking interval"
              value={intervalSec}
              onChange={(e) => setIntervalSec(Number(e.target.value))}
              disabled={locationTracking}
              className="bg-transparent px-2 py-1.5 text-[11px] font-mono text-[#8C96A6] border-r border-[#222B38] focus:outline-none disabled:opacity-60"
            >
              <option value={5} className="bg-[#11151C]">5s</option>
              <option value={10} className="bg-[#11151C]">10s</option>
              <option value={30} className="bg-[#11151C]">30s</option>
              <option value={60} className="bg-[#11151C]">60s</option>
            </select>
            {locationTracking ? (
              <button
                type="button"
                disabled={!isAttached || locationBusy}
                onClick={() => void stopLocationTracking(false)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono text-[#FF8A8A] hover:bg-[#FF5A5A]/10 disabled:opacity-40 cursor-pointer"
              >
                <Radio className="w-3.5 h-3.5" />
                <span>Stop Live</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={!isAttached || locationBusy}
                onClick={() => void startLocationTracking(intervalSec)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono text-[#45D6FF] hover:bg-[#45D6FF]/10 disabled:opacity-40 cursor-pointer"
              >
                <Navigation className="w-3.5 h-3.5" />
                <span>Live Track</span>
              </button>
            )}
          </div>

          <button
            type="button"
            disabled={!isAttached || locationBusy}
            onClick={() => void handleToggleLostMode()}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-[3px] border disabled:opacity-40 cursor-pointer ${
              effectiveLostMode
                ? 'border-[#FF5A5A] bg-[#FF5A5A] text-[#07080B] font-semibold hover:bg-[#ff7474]'
                : 'border-[#FF5A5A]/45 bg-[#FF5A5A]/12 text-[#FF8A8A] hover:bg-[#FF5A5A]/20'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>{effectiveLostMode ? 'Disable Lost Mode' : 'Enable Lost Mode'}</span>
          </button>
        </div>
      </div>

      {/* PERMISSION & GPS DIAGNOSTICS */}
      {isAttached && (hasLocationPerm === false || hasBgPerm === false || gpsServicesOn === false) && (
        <div className="rounded-[4px] border border-[#F5C451]/45 bg-[#141108] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs font-mono">
          <div className="flex items-start gap-2 text-[#F5C451]">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              {hasLocationPerm === false && (
                <div>Location permission is NOT granted in the AirLink Android app. Tap &ldquo;Location Access&rdquo; on the phone to allow GPS capture.</div>
              )}
              {hasLocationPerm !== false && gpsServicesOn === false && (
                <div>Phone GPS / Location toggle is turned OFF in Android Quick Settings.</div>
              )}
              {hasLocationPerm !== false && hasBgPerm === false && (
                <div className="text-[#E8EDF4]/85">
                  Background Location is set to &ldquo;While using&rdquo;. Grant <span className="text-[#F5C451]">Allow all the time</span> in the Android app for 24/7 anti-theft tracking when the screen is off.
                </div>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void refreshLocationStatus()}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] rounded-[3px] border border-[#F5C451]/40 bg-[#0D1015] text-[#F5C451] shrink-0 cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            <span>Recheck</span>
          </button>
        </div>
      )}

      {/* MAIN GRID: MAP + DETAILS */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* INTERACTIVE TACTICAL MAP */}
        <div className="xl:col-span-8 rounded-[4px] border border-[#222B38] bg-[#11151C] p-3 space-y-3 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-mono text-[#E8EDF4]">
              <Compass className="w-3.5 h-3.5 text-[#45D6FF]" />
              <span>Tactical Tracker Map</span>
              {trailPoints.length > 1 && (
                <span className="text-[10px] text-[#8C96A6]">
                  · {trailPoints.length} pts ·{' '}
                  {trailDistanceMeters >= 1000
                    ? `${(trailDistanceMeters / 1000).toFixed(2)} km`
                    : `${Math.round(trailDistanceMeters)} m`}{' '}
                  trail
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex rounded-[3px] border border-[#222B38] bg-[#0D1015] p-0.5 text-[10px] font-mono">
                {(['dark', 'osm', 'grid'] as MapStyleMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setMapStyle(mode)}
                    className={`px-2 py-0.5 rounded-[2px] cursor-pointer ${
                      mapStyle === mode
                        ? 'bg-[#34D399]/15 text-[#34D399]'
                        : 'text-[#8C96A6] hover:text-[#E8EDF4]'
                    }`}
                  >
                    {mode === 'dark' ? 'Dark Map' : mode === 'osm' ? 'Street' : 'Grid'}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={handleCenterOnDevice}
                disabled={!effectiveLocation}
                title="Center on latest device location"
                className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-mono rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[#45D6FF] hover:border-[#45D6FF]/50 disabled:opacity-40 cursor-pointer"
              >
                <Crosshair className="w-3 h-3" />
                <span>Center</span>
              </button>
            </div>
          </div>

          <div
            ref={mapBoxRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className="relative w-full h-[340px] sm:h-[410px] rounded-[3px] border border-[#222B38] bg-[#050706] bg-tactical-grid overflow-hidden select-none cursor-grab active:cursor-grabbing"
          >
            {/* Map Tiles Layer */}
            {mapGeometry.tiles.map((t) => (
              <img
                key={t.key}
                src={t.url}
                alt=""
                draggable={false}
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).style.opacity = '0';
                }}
                style={{
                  position: 'absolute',
                  left: `${t.left}px`,
                  top: `${t.top}px`,
                  width: '256px',
                  height: '256px',
                  pointerEvents: 'none',
                }}
              />
            ))}

            {/* SVG Breadcrumb Trail & Accuracy Radius */}
            {focusedPoint && (
              <svg
                width={mapSize.w}
                height={mapSize.h}
                className="absolute inset-0 pointer-events-none"
              >
                {trailPoints.length > 1 && (
                  <polyline
                    fill="none"
                    stroke="#45D6FF"
                    strokeWidth="2.5"
                    strokeDasharray="6 4"
                    strokeOpacity="0.85"
                    points={trailSvgPoints}
                  />
                )}

                {focusedScreen && accuracyPx > 0 && (
                  <circle
                    cx={focusedScreen.x}
                    cy={focusedScreen.y}
                    r={accuracyPx}
                    fill={effectiveLostMode ? 'rgba(255, 90, 90, 0.14)' : 'rgba(52, 211, 153, 0.12)'}
                    stroke={effectiveLostMode ? 'rgba(255, 90, 90, 0.55)' : 'rgba(52, 211, 153, 0.55)'}
                    strokeWidth="1.5"
                  />
                )}
              </svg>
            )}

            {/* Historical Breadcrumb Markers */}
            {trailPoints.map((pt, idx) => {
              const isLatest = idx === trailPoints.length - 1;
              const isSelected = focusedPoint && (pt.id || String(pt.ts)) === (focusedPoint.id || String(focusedPoint.ts));
              const pos = mapGeometry.project(pt.latitude, pt.longitude);
              if (pos.x < -30 || pos.y < -30 || pos.x > mapSize.w + 30 || pos.y > mapSize.h + 30) {
                return null;
              }
              return (
                <button
                  key={pt.id ? `${pt.id}-${idx}` : `${pt.ts}-${idx}`}
                  type="button"
                  onClick={() => handleSelectPoint(pt)}
                  title={`${formatDateTime(pt.ts)} · ±${Math.round(pt.accuracy)}m`}
                  style={{
                    left: `${pos.x}px`,
                    top: `${pos.y}px`,
                  }}
                  className="absolute -translate-x-1/2 -translate-y-1/2 cursor-pointer group"
                >
                  {isLatest ? (
                    <span className="relative flex h-5 w-5 items-center justify-center">
                      <span
                        className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-60 ${
                          effectiveLostMode ? 'bg-[#FF5A5A]' : 'bg-[#34D399]'
                        }`}
                      />
                      <span
                        className={`relative inline-flex rounded-full h-3.5 w-3.5 border-2 border-[#07080B] ${
                          effectiveLostMode ? 'bg-[#FF5A5A]' : 'bg-[#34D399]'
                        }`}
                      />
                    </span>
                  ) : (
                    <span
                      className={`block rounded-full border border-[#07080B] transition-transform group-hover:scale-125 ${
                        isSelected ? 'w-3 h-3 bg-[#F5C451]' : 'w-2.5 h-2.5 bg-[#45D6FF]/85'
                      }`}
                    />
                  )}
                </button>
              );
            })}

            {/* Empty State Overlay */}
            {!focusedPoint && (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-[#07080B]/70 backdrop-blur-[1px]">
                <MapPin className="w-8 h-8 text-[#45D6FF] mb-2" />
                <div className="text-xs font-mono text-[#E8EDF4] font-semibold">
                  No Location Fixes
                </div>
                <div className="text-[11px] font-mono text-[#8C96A6] max-w-sm mt-1">
                  {isAttached ? 'Ready to capture GPS fix.' : 'Device offline'}
                </div>
              </div>
            )}

            {/* Zoom Controls */}
            <div className="absolute top-2.5 right-2.5 flex flex-col gap-1 z-10">
              <button
                type="button"
                aria-label="Zoom in"
                onClick={() => setZoom((z) => Math.min(19, z + 1))}
                className="w-7 h-7 rounded-[3px] border border-[#222B38] bg-[#11151C]/90 text-[#E8EDF4] hover:border-[#34D399]/60 flex items-center justify-center cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                aria-label="Zoom out"
                onClick={() => setZoom((z) => Math.max(3, z - 1))}
                className="w-7 h-7 rounded-[3px] border border-[#222B38] bg-[#11151C]/90 text-[#E8EDF4] hover:border-[#34D399]/60 flex items-center justify-center cursor-pointer"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Bottom Map HUD */}
            <div className="absolute bottom-2 left-2 right-2 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
              <div className="px-2 py-1 rounded-[2px] border border-[#222B38] bg-[#07080B]/85 text-[10px] font-mono text-[#8C96A6]">
                Z{zoom} · {mapCenter.lat.toFixed(4)}, {mapCenter.lon.toFixed(4)}
              </div>
              {mapStyle !== 'grid' && (
                <div className="px-2 py-0.5 rounded-[2px] bg-[#07080B]/80 text-[9px] font-mono text-[#8C96A6]">
                  {mapStyle === 'dark' ? '© CARTO · © OpenStreetMap' : '© OpenStreetMap'}
                </div>
              )}
            </div>
          </div>

          {/* External Maps & Export Row */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {googleMapsUrl && (
                <a
                  href={googleMapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#45D6FF]/45 bg-[#45D6FF]/10 text-[#45D6FF] hover:bg-[#45D6FF]/20"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>Open in Google Maps</span>
                </a>
              )}
              {osmUrl && (
                <a
                  href={osmUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[#E8EDF4] hover:border-[#34D399]/50"
                >
                  <Layers className="w-3 h-3 text-[#34D399]" />
                  <span>OpenStreetMap</span>
                </a>
              )}
              {coordsString && (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[3px] border border-[#222B38] bg-[#07080B] text-[11px] font-mono text-[#E8EDF4]">
                  <span>{coordsString}</span>
                  <CopyButton value={coordsString} />
                </div>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={trailPoints.length === 0}
                onClick={() => handleExportTrail('gpx')}
                className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-mono rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[#E8EDF4] hover:border-[#34D399]/50 disabled:opacity-40 cursor-pointer"
              >
                <Download className="w-3 h-3 text-[#34D399]" />
                <span>GPX</span>
              </button>
              <button
                type="button"
                disabled={trailPoints.length === 0}
                onClick={() => handleExportTrail('json')}
                className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-mono rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[#E8EDF4] hover:border-[#45D6FF]/50 disabled:opacity-40 cursor-pointer"
              >
                <Download className="w-3 h-3 text-[#45D6FF]" />
                <span>JSON</span>
              </button>
            </div>
          </div>
        </div>

        {/* RIGHT SIDE: FIX TELEMETRY + THIEF EVIDENCE + SETTINGS */}
        <div className="xl:col-span-4 space-y-4">
          {/* Fix Details Card */}
          <div className="rounded-[4px] border border-[#222B38] bg-[#11151C] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-mono uppercase tracking-wider text-[#E8EDF4]">
                Focused Fix Telemetry
              </span>
              {focusedPoint && (
                <span
                  className={`px-1.5 py-0.5 text-[9px] font-mono rounded-[2px] border ${
                    formatSourceLabel(focusedPoint.source).tone
                  }`}
                >
                  {formatSourceLabel(focusedPoint.source).label}
                </span>
              )}
            </div>

            {!focusedPoint ? (
              <div className="p-4 rounded-[3px] border border-[#222B38] bg-[#0D1015] text-xs font-mono text-[#8C96A6] text-center">
                Waiting for first location fix...
              </div>
            ) : (
              <div className="space-y-2.5 text-xs font-mono">
                {focusedPoint.address && (
                  <div className="p-2.5 rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[#E8EDF4] leading-relaxed">
                    {focusedPoint.address}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <div className="p-2 rounded-[3px] border border-[#222B38] bg-[#0D1015]">
                    <div className="text-[9px] text-[#8C96A6] uppercase">Accuracy</div>
                    <div className="text-[#34D399] font-semibold">±{Math.round(focusedPoint.accuracy)} m</div>
                  </div>
                  <div className="p-2 rounded-[3px] border border-[#222B38] bg-[#0D1015]">
                    <div className="text-[9px] text-[#8C96A6] uppercase">Provider</div>
                    <div className="text-[#45D6FF] uppercase">{focusedPoint.provider}</div>
                  </div>
                  <div className="p-2 rounded-[3px] border border-[#222B38] bg-[#0D1015]">
                    <div className="text-[9px] text-[#8C96A6] uppercase">Speed / Heading</div>
                    <div className="text-[#E8EDF4]">
                      {focusedPoint.speed !== undefined && focusedPoint.speed !== null
                        ? `${(focusedPoint.speed * 3.6).toFixed(1)} km/h`
                        : '0 km/h'}{' '}
                      · {formatBearing(focusedPoint.bearing)}
                    </div>
                  </div>
                  <div className="p-2 rounded-[3px] border border-[#222B38] bg-[#0D1015]">
                    <div className="text-[9px] text-[#8C96A6] uppercase">Altitude</div>
                    <div className="text-[#E8EDF4]">
                      {focusedPoint.altitude !== undefined && focusedPoint.altitude !== null
                        ? `${Math.round(focusedPoint.altitude)} m`
                        : '—'}
                    </div>
                  </div>
                </div>

                <div className="p-2.5 rounded-[3px] border border-[#222B38] bg-[#0D1015] space-y-1 text-[11px]">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-[#8C96A6]">
                      <BatteryCharging className="w-3.5 h-3.5 text-[#34D399]" />
                      <span>Battery</span>
                    </span>
                    <span className="text-[#E8EDF4]">
                      {focusedPoint.batteryLevel !== undefined && focusedPoint.batteryLevel !== null
                        ? `${focusedPoint.batteryLevel}% ${focusedPoint.isCharging ? '(Charging)' : ''}`
                        : '—'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-[#8C96A6]">
                      <Wifi className="w-3.5 h-3.5 text-[#45D6FF]" />
                      <span>Network</span>
                    </span>
                    <span className="text-[#E8EDF4] truncate max-w-[170px]">
                      {focusedPoint.networkType || '—'}
                      {focusedPoint.wifiSsid && focusedPoint.wifiSsid !== focusedPoint.networkType
                        ? ` · ${focusedPoint.wifiSsid}`
                        : ''}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="text-[#8C96A6]">Captured</span>
                    <span className="text-[#E8EDF4]">
                      {formatDateTime(focusedPoint.ts)} ({formatLastSeen(focusedPoint.ts)})
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="text-[#8C96A6]">Freshness</span>
                    <span className={focusedPoint.isFresh === false ? 'text-[#F5C451]' : 'text-[#4ADE80]'}>
                      {focusedPoint.isFresh === false ? 'LAST KNOWN CACHE' : 'LIVE OS FIX'}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Anti-Theft Auto-Beacon & Thief Evidence */}
          <div className="rounded-[4px] border border-[#222B38] bg-[#11151C] p-4 space-y-3">
            <div className="text-xs font-mono uppercase tracking-wider text-[#E8EDF4]">
              Anti-Theft Beacon &amp; Evidence
            </div>

            <label className="flex items-center justify-between gap-2 p-2.5 rounded-[3px] border border-[#222B38] bg-[#0D1015] cursor-pointer">
              <div>
                <div className="text-xs font-mono text-[#E8EDF4]">Auto Location Beacon</div>
                <div className="text-[10px] font-mono text-[#8C96A6]">
                  Send GPS fix on connect &amp; every {locationConfig?.intervalSec ?? (effectiveLostMode ? 15 : 120)}s
                </div>
              </div>
              <input
                type="checkbox"
                disabled={!isAttached || locationBusy}
                checked={locationConfig?.autoBeaconEnabled ?? true}
                onChange={(e) => void updateLocationConfig({ autoBeaconEnabled: e.target.checked })}
                className="accent-[#34D399] w-4 h-4"
              />
            </label>

            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                disabled={!isAttached || evidenceBusy}
                onClick={() => void handleQuickThiefCam('front')}
                className="inline-flex flex-col items-center justify-center gap-1 p-2 rounded-[3px] border border-[#222B38] bg-[#0D1015] hover:border-[#34D399]/50 text-[10px] font-mono text-[#E8EDF4] disabled:opacity-40 cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5 text-[#34D399]" />
                <span>Front Cam</span>
              </button>
              <button
                type="button"
                disabled={!isAttached || evidenceBusy}
                onClick={() => void handleQuickThiefCam('back')}
                className="inline-flex flex-col items-center justify-center gap-1 p-2 rounded-[3px] border border-[#222B38] bg-[#0D1015] hover:border-[#45D6FF]/50 text-[10px] font-mono text-[#E8EDF4] disabled:opacity-40 cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5 text-[#45D6FF]" />
                <span>Back Cam</span>
              </button>
              <button
                type="button"
                disabled={!isAttached || evidenceBusy}
                onClick={() => void handleQuickScreenshot()}
                className="inline-flex flex-col items-center justify-center gap-1 p-2 rounded-[3px] border border-[#222B38] bg-[#0D1015] hover:border-[#34D399]/50 text-[10px] font-mono text-[#E8EDF4] disabled:opacity-40 cursor-pointer"
              >
                <ImageIcon className="w-3.5 h-3.5 text-[#34D399]" />
                <span>Screen</span>
              </button>
            </div>

            {lastThiefSnap && (
              <div className="rounded-[3px] border border-[#222B38] bg-[#07080B] overflow-hidden">
                <img src={lastThiefSnap} alt="Evidence capture" className="w-full max-h-40 object-contain" />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* LOCATION HISTORY TIMELINE (MONGODB PERSISTED) */}
      <div className="rounded-[4px] border border-[#222B38] bg-[#11151C] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MapPin className="w-4 h-4 text-[#45D6FF]" />
            <span className="text-xs font-mono uppercase tracking-wider text-[#E8EDF4]">
              MongoDB Location Trail ({filteredHistory.length}
              {filterDate ? `/${locationHistory.length}` : ''})
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-[2px] border border-[#222B38] bg-[#0D1015] text-[10px] font-mono">
              <span className="text-[#8C96A6]">View Date:</span>
              <input
                type="date"
                aria-label="Filter location trail by date"
                value={filterDate}
                onChange={(e) => setFilterDate(e.target.value)}
                className="bg-transparent text-[#E8EDF4] focus:outline-none"
              />
              {filterDate && (
                <button
                  type="button"
                  onClick={() => setFilterDate('')}
                  className="text-[#45D6FF] hover:underline cursor-pointer"
                >
                  All
                </button>
              )}
            </div>
            {targetDeviceId && locationHistory.length > 0 && (
              <AirLinkDateDeleteControl
                deviceId={targetDeviceId}
                kind="locations"
                label="Delete by Date"
              />
            )}
          </div>
        </div>

        <div className="space-y-1.5 max-h-72 overflow-y-auto pr-0.5">
          {filteredHistory.length === 0 ? (
            <div className="p-5 text-xs font-mono text-[#8C96A6] text-center rounded-[3px] border border-[#222B38] bg-[#0D1015]">
              {filterDate
                ? `No GPS fixes recorded on ${filterDate}.`
                : 'Every GPS fix captured manually, via Live Track, or automatically (even offline) is stored here until you delete it by date.'}
            </div>
          ) : (
            filteredHistory.map((pt, idx) => {
              const rowKey = pt.id ? `${pt.id}-${idx}` : `${pt.ts}-${idx}`;
              const isSelected = focusedPoint && (focusedPoint.id || String(focusedPoint.ts)) === (pt.id || String(pt.ts));
              const badge = formatSourceLabel(pt.source);
              return (
                <button
                  key={rowKey}
                  type="button"
                  onClick={() => handleSelectPoint(pt)}
                  className={`w-full text-left px-3 py-2 rounded-[3px] border transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 cursor-pointer ${
                    isSelected
                      ? 'border-[#34D399]/60 bg-[#34D399]/10'
                      : 'border-[#222B38] bg-[#0D1015] hover:border-[#2C3645]'
                  }`}
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                      <span className="text-[#E8EDF4] font-semibold">
                        {pt.latitude.toFixed(6)}, {pt.longitude.toFixed(6)}
                      </span>
                      <span className="text-[10px] text-[#34D399]">±{Math.round(pt.accuracy)}m</span>
                      <span className={`px-1.5 py-0.2 text-[9px] rounded-[2px] border ${badge.tone}`}>
                        {badge.label}
                      </span>
                      <span className="text-[10px] text-[#45D6FF] uppercase">{pt.provider}</span>
                    </div>
                    {pt.address && (
                      <div className="text-[11px] font-mono text-[#8C96A6] truncate">{pt.address}</div>
                    )}
                  </div>
                  <div className="flex items-center gap-3 text-[10px] font-mono text-[#8C96A6] shrink-0">
                    {pt.batteryLevel !== undefined && pt.batteryLevel !== null && (
                      <span>{pt.batteryLevel}% bat</span>
                    )}
                    <span>{formatDateTime(pt.ts)}</span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
