'use client';

import React, { useMemo, useRef, useState } from 'react';
import {
  Clock,
  Download,
  ExternalLink,
  Film,
  HardDrive,
  Loader2,
  Music,
  Scissors,
  Search,
  Sparkles,
  User,
  Video,
  X,
} from 'lucide-react';
import { ToolShell } from '@/components/tool/ToolShell';
import { CopyButton } from '@/components/ui/CopyButton';
import { useWorkbench } from '@/context/WorkbenchContext';
import type {
  DownloadQualityPreset,
  InspectedMediaInfo,
} from '@/lib/mediaDownloader';

interface SessionDownloadItem {
  id: string;
  title: string;
  platform: string;
  qualityLabel: string;
  clipRange: string;
  fileName: string;
  sizeBytes: number;
  ts: number;
  url: string;
}

const QUALITY_OPTIONS: {
  id: DownloadQualityPreset;
  label: string;
  hint: string;
  audio?: boolean;
}[] = [
  { id: 'best', label: 'Max Quality', hint: 'Highest available (up to 4K/8K)' },
  { id: '2160', label: '4K UHD', hint: '2160p MP4' },
  { id: '1440', label: '2K QHD', hint: '1440p MP4' },
  { id: '1080', label: '1080p HD', hint: 'Full HD MP4' },
  { id: '720', label: '720p HD', hint: 'Compact HD MP4' },
  { id: '480', label: '480p SD', hint: 'Fast download MP4' },
  { id: 'audio_mp3', label: 'Audio MP3', hint: '320k MP3', audio: true },
  { id: 'audio_m4a', label: 'Audio M4A', hint: 'High AAC M4A', audio: true },
];

function formatDurationClock(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec) || sec < 0) return '--:--';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function parseClockInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d+(\.\d+)?$/.test(trimmed)) return Math.max(0, Number(trimmed));
  const parts = trimmed.split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

function formatBytesShort(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(val >= 10 || idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export const MediaDownloaderPage: React.FC = () => {
  const { logActivity, pushToast } = useWorkbench();

  const [urlInput, setUrlInput] = useState('');
  const [inspectBusy, setInspectBusy] = useState(false);
  const [downloadBusy, setDownloadBusy] = useState(false);
  const [downloadBytes, setDownloadBytes] = useState(0);
  const [downloadTotal, setDownloadTotal] = useState<number | null>(null);
  const [downloadElapsedSec, setDownloadElapsedSec] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [mediaInfo, setMediaInfo] = useState<InspectedMediaInfo | null>(null);
  const [streamBundleToken, setStreamBundleToken] = useState<string | null>(null);
  const [quality, setQuality] = useState<DownloadQualityPreset>('best');
  const [explicitFormatId, setExplicitFormatId] = useState<string>('');

  // Timeline-to-timeline clip state
  const [trimEnabled, setTrimEnabled] = useState(false);
  const [startInput, setStartInput] = useState('00:00');
  const [endInput, setEndInput] = useState('00:30');

  const [history, setHistory] = useState<SessionDownloadItem[]>([]);
  const downloadAbortRef = useRef<AbortController | null>(null);

  const totalDuration = mediaInfo?.durationSec ?? null;

  const parsedStart = useMemo(() => parseClockInput(startInput), [startInput]);
  const parsedEnd = useMemo(() => parseClockInput(endInput), [endInput]);

  const clipDurationSec = useMemo(() => {
    if (!trimEnabled) return totalDuration;
    const s = parsedStart ?? 0;
    const e = parsedEnd ?? totalDuration;
    if (e === null) return null;
    return Math.max(0, e - s);
  }, [trimEnabled, parsedStart, parsedEnd, totalDuration]);

  const applyClipWindow = (startSec: number, endSec: number) => {
    setTrimEnabled(true);
    setStartInput(formatDurationClock(Math.max(0, startSec)));
    setEndInput(formatDurationClock(Math.max(1, endSec)));
  };

  const handleInspect = async (targetUrl?: string) => {
    const clean = (targetUrl ?? urlInput).trim();
    if (!clean || inspectBusy) return;
    setInspectBusy(true);
    setErrorMsg(null);
    setExplicitFormatId('');

    const t0 = performance.now();
    try {
      const res = await fetch('/api/media-downloader/inspect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: clean }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        info?: InspectedMediaInfo;
        streamBundleToken?: string | null;
        error?: string;
        meta?: { elapsedMs?: number; cached?: boolean; attempt?: string; logs?: string[] };
        logs?: string[];
      };
      const serverLogs = data.meta?.logs || data.logs || [];
      if (!res.ok || !data.info) {
        console.error('[MediaDownloader] Inspect failed', { status: res.status, error: data.error, logs: serverLogs });
        throw new Error(data.error || 'Failed to inspect URL');
      }
      setStreamBundleToken(data.streamBundleToken || null);
      console.info('[MediaDownloader] Inspect ok', {
        url: clean,
        platform: data.info.platform,
        formats: data.info.formats.length,
        cached: Boolean(data.meta?.cached),
        attempt: data.meta?.attempt,
        elapsedMs: data.meta?.elapsedMs,
        logs: serverLogs,
      });

      setMediaInfo(data.info);
      if (
        !quality.startsWith('audio_') &&
        quality !== 'best' &&
        data.info.maxHeight &&
        data.info.maxHeight < Number(quality)
      ) {
        setQuality('best');
      }
      setStartInput('00:00');
      if (data.info.durationSec && data.info.durationSec > 0) {
        setEndInput(formatDurationClock(Math.min(data.info.durationSec, 30)));
      } else {
        setEndInput('00:30');
      }

      logActivity({
        toolId: 'media-downloader',
        target: clean,
        result: `${data.info.platform} · ${data.info.title.slice(0, 48)}`,
        status: 'ok',
        durationMs: Math.round(performance.now() - t0),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to inspect media URL';
      setErrorMsg(msg);
      logActivity({
        toolId: 'media-downloader',
        target: clean,
        result: msg,
        status: 'alert',
      });
    } finally {
      setInspectBusy(false);
    }
  };

  const handleDownload = async () => {
    const targetUrl = (mediaInfo?.webpageUrl || urlInput).trim();
    if (!targetUrl || downloadBusy) return;

    if (trimEnabled) {
      const s = parsedStart ?? 0;
      const e = parsedEnd;
      if (e !== null && e <= s) {
        setErrorMsg('Timeline end time must be greater than start time.');
        return;
      }
    }

    setDownloadBusy(true);
    setDownloadBytes(0);
    setDownloadTotal(null);
    setDownloadElapsedSec(0);
    setErrorMsg(null);
    const controller = new AbortController();
    downloadAbortRef.current = controller;
    const elapsedTimer = window.setInterval(() => {
      setDownloadElapsedSec((s) => s + 1);
    }, 1000);

    const t0 = performance.now();
    try {
      const res = await fetch('/api/media-downloader/download', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: targetUrl,
          quality,
          formatId: explicitFormatId || null,
          startTime: trimEnabled ? startInput.trim() || '00:00' : null,
          endTime: trimEnabled ? endInput.trim() || null : null,
          titleHint: mediaInfo?.title || 'media',
          streamBundleToken,
        }),
      });

      if (!res.ok) {
        let errText = `Download failed (${res.status})`;
        try {
          const errJson = (await res.json()) as { error?: string; logs?: string[] };
          console.error('[MediaDownloader] Download failed', {
            status: res.status,
            error: errJson.error,
            logs: errJson.logs || [],
          });
          if (errJson.error) errText = errJson.error;
        } catch {
          console.error('[MediaDownloader] Download failed', { status: res.status });
        }
        throw new Error(errText);
      }
      console.info('[MediaDownloader] Download stream started', {
        url: targetUrl,
        quality,
        mode: res.headers.get('x-media-mode'),
        attempt: res.headers.get('x-media-attempt'),
        serverMs: res.headers.get('x-media-duration-ms'),
      });

      const contentLenHeader = res.headers.get('content-length');
      const totalLen = contentLenHeader ? Number(contentLenHeader) : null;
      if (totalLen && Number.isFinite(totalLen)) {
        setDownloadTotal(totalLen);
      }

      const disposition = res.headers.get('content-disposition') || '';
      const nameMatch = disposition.match(/filename="([^"]+)"/);
      const fileName =
        res.headers.get('x-airlink-filename') || nameMatch?.[1] || `hackite-media.${quality.startsWith('audio_') ? 'mp3' : 'mp4'}`;

      const reader = res.body?.getReader();
      let blob: Blob;
      if (reader) {
        const chunks: BlobPart[] = [];
        let loaded = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            loaded += value.byteLength;
            setDownloadBytes(loaded);
          }
        }
        blob = new Blob(chunks, {
          type: res.headers.get('content-type') || 'application/octet-stream',
        });
      } else {
        blob = await res.blob();
        setDownloadBytes(blob.size);
      }

      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(objUrl), 5000);

      const qLabel =
        explicitFormatId
          ? `Format ${explicitFormatId}`
          : QUALITY_OPTIONS.find((q) => q.id === quality)?.label || quality;
      const clipRange = trimEnabled ? `${startInput} → ${endInput || 'End'}` : 'Full';

      setHistory((prev) => [
        {
          id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
          title: mediaInfo?.title || fileName,
          platform: mediaInfo?.platform || 'Web',
          qualityLabel: qLabel,
          clipRange,
          fileName,
          sizeBytes: blob.size,
          ts: Date.now(),
          url: targetUrl,
        },
        ...prev.slice(0, 14),
      ]);

      pushToast(`Downloaded ${fileName} (${formatBytesShort(blob.size)})`, 'success');
      logActivity({
        toolId: 'media-downloader',
        target: targetUrl,
        result: `${fileName} (${qLabel}, ${clipRange})`,
        status: 'ok',
        durationMs: Math.round(performance.now() - t0),
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setErrorMsg('Download cancelled.');
      } else {
        const msg = err instanceof Error ? err.message : 'Media download failed';
        setErrorMsg(msg);
        pushToast('Download failed', 'error', msg);
      }
    } finally {
      window.clearInterval(elapsedTimer);
      downloadAbortRef.current = null;
      setDownloadBusy(false);
    }
  };

  const sliderMax = totalDuration && totalDuration > 0 ? Math.floor(totalDuration) : 300;
  const sliderStartVal = Math.min(sliderMax - 1, Math.max(0, Math.floor(parsedStart ?? 0)));
  const sliderEndVal = Math.min(
    sliderMax,
    Math.max(sliderStartVal + 1, Math.floor(parsedEnd ?? sliderMax))
  );

  const highlightLeftPct = (sliderStartVal / Math.max(1, sliderMax)) * 100;
  const highlightWidthPct = Math.max(
    1,
    ((sliderEndVal - sliderStartVal) / Math.max(1, sliderMax)) * 100
  );

  // Compute estimated required storage space for the chosen quality + timeline window
  const estimatedFullBytes = useMemo(() => {
    if (!mediaInfo) return null;
    if (explicitFormatId) {
      const fmt = mediaInfo.formats.find((f) => f.formatId === explicitFormatId);
      if (fmt?.filesizeBytes) {
        if (fmt.hasAudio) return fmt.filesizeBytes;
        const audioExtra = mediaInfo.estimatedSizes?.audio_m4a ?? 0;
        return fmt.filesizeBytes + audioExtra;
      }
      if (fmt?.tbrKbps && mediaInfo.durationSec) {
        return Math.round(((fmt.tbrKbps * 1000) / 8) * mediaInfo.durationSec);
      }
    }
    return mediaInfo.estimatedSizes?.[quality] ?? null;
  }, [mediaInfo, explicitFormatId, quality]);

  const estimatedRequiredBytes = useMemo(() => {
    if (estimatedFullBytes === null) return null;
    if (!trimEnabled || !totalDuration || totalDuration <= 0 || clipDurationSec === null) {
      return estimatedFullBytes;
    }
    const ratio = Math.min(1, Math.max(0.01, clipDurationSec / totalDuration));
    return Math.round(estimatedFullBytes * ratio);
  }, [estimatedFullBytes, trimEnabled, totalDuration, clipDurationSec]);

  return (
    <ToolShell
      toolId="media-downloader"
      onReset={() => {
        setUrlInput('');
        setMediaInfo(null);
        setErrorMsg(null);
        setTrimEnabled(false);
        setExplicitFormatId('');
        setQuality('best');
      }}
    >
      <div className="space-y-4">
        {/* URL Bar & Quick Platform Tags */}
        <div className="bg-[#11151C] border border-[#222B38] rounded-[4px] p-4 space-y-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleInspect();
            }}
            className="flex flex-col sm:flex-row gap-2"
          >
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#8C96A6] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="url"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="Paste YouTube video/Shorts, Instagram Reel, TikTok, X, Reddit, or Facebook URL..."
                className="w-full bg-[#07080B] border border-[#222B38] focus:border-[#34D399]/60 rounded-[3px] pl-9 pr-8 py-2 text-xs font-mono text-[#E8EDF4] placeholder:text-[#8C96A6]/60 focus:outline-none"
              />
              {urlInput && (
                <button
                  type="button"
                  onClick={() => setUrlInput('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8C96A6] hover:text-[#E8EDF4] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="submit"
                disabled={inspectBusy || !urlInput.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-mono rounded-[3px] border border-[#2C3645] bg-[#171D26] text-[#E8EDF4] hover:border-[#34D399]/60 disabled:opacity-40 cursor-pointer"
              >
                {inspectBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5 text-[#34D399]" />}
                <span>{inspectBusy ? 'Inspecting...' : 'Inspect'}</span>
              </button>
              <button
                type="button"
                disabled={downloadBusy || (!urlInput.trim() && !mediaInfo)}
                onClick={() => void handleDownload()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-mono font-semibold rounded-[3px] bg-[#34D399] text-[#07080B] hover:bg-[#6EE7B7] disabled:opacity-40 cursor-pointer"
              >
                {downloadBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                <span>
                  {downloadBusy
                    ? 'Downloading...'
                    : `${trimEnabled ? 'Download Clip' : 'Download'}${
                        estimatedRequiredBytes ? ` (~${formatBytesShort(estimatedRequiredBytes)})` : ''
                      }`}
                </span>
              </button>
            </div>
          </form>

          <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-[#8C96A6]">
            <span>Supported:</span>
            {['YouTube / Shorts', 'Instagram Reels', 'TikTok', 'X / Twitter', 'Reddit', 'Facebook'].map((p) => (
              <span
                key={p}
                className="px-2 py-0.5 rounded-[2px] border border-[#222B38] bg-[#0D1015] text-[#CBD5E1]"
              >
                {p}
              </span>
            ))}
          </div>

          {errorMsg && (
            <div className="px-3 py-2 rounded-[3px] border border-[#FF5555]/45 bg-[#FF5555]/10 text-xs font-mono text-[#FF8A8A]">
              {errorMsg}
            </div>
          )}

          {downloadBusy && (
            <div className="px-3 py-2 rounded-[3px] border border-[#34D399]/35 bg-[#34D399]/10 text-xs font-mono text-[#34D399] flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>
                  {downloadBytes > 0
                    ? `Streaming ${formatBytesShort(downloadBytes)}${downloadTotal ? ` / ${formatBytesShort(downloadTotal)}` : ''} (${downloadElapsedSec}s)...`
                    : `Connecting to media stream (${downloadElapsedSec}s)...`}
                </span>
              </span>
              <div className="flex items-center gap-2">
                {trimEnabled && (
                  <span className="text-[11px] text-[#45D6FF]">
                    Clip: {startInput} → {endInput || 'End'}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => downloadAbortRef.current?.abort()}
                  className="px-2 py-0.5 text-[10px] rounded-[2px] border border-[#FF5555]/50 bg-[#FF5555]/15 text-[#FF8A8A] hover:bg-[#FF5555]/25 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Media Preview + Options */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left: Inspected Media Card */}
          <div className="lg:col-span-5 bg-[#11151C] border border-[#222B38] rounded-[4px] p-4 space-y-3">
            <div className="flex items-center justify-between text-xs font-mono uppercase tracking-wider text-[#E8EDF4]">
              <span className="inline-flex items-center gap-2">
                <Film className="w-4 h-4 text-[#45D6FF]" />
                <span>Media Preview</span>
              </span>
              {mediaInfo && (
                <span className="px-2 py-0.5 text-[10px] rounded-[2px] border border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF]">
                  {mediaInfo.platform}
                </span>
              )}
            </div>

            {!mediaInfo ? (
              <div className="min-h-[240px] rounded-[3px] border border-[#222B38] bg-[#0D1015] flex flex-col items-center justify-center p-6 text-center text-xs font-mono text-[#8C96A6] gap-2">
                <Video className="w-7 h-7 text-[#8C96A6]/45" />
                <span>Inspect a link to preview metadata, resolutions, and exact duration.</span>
              </div>
            ) : (
              <div className="space-y-3">
                {mediaInfo.thumbnail && (
                  <div className="relative rounded-[3px] border border-[#222B38] bg-[#07080B] overflow-hidden aspect-video">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={mediaInfo.thumbnail}
                      alt={mediaInfo.title}
                      className="w-full h-full object-cover"
                    />
                    {mediaInfo.durationSec !== null && (
                      <span className="absolute bottom-2 right-2 px-1.5 py-0.5 text-[10px] font-mono rounded bg-[#07080B]/90 border border-[#222B38] text-[#E8EDF4] tabular-nums">
                        {formatDurationClock(mediaInfo.durationSec)}
                      </span>
                    )}
                    {mediaInfo.maxHeight && (
                      <span className="absolute top-2 left-2 px-1.5 py-0.5 text-[10px] font-mono rounded bg-[#07080B]/90 border border-[#34D399]/50 text-[#34D399]">
                        Up to {mediaInfo.maxHeight}p
                      </span>
                    )}
                  </div>
                )}

                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-[#E8EDF4] leading-snug">
                    {mediaInfo.title}
                  </h3>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-[#8C96A6]">
                    {mediaInfo.uploader && (
                      <span className="inline-flex items-center gap-1">
                        <User className="w-3 h-3 text-[#45D6FF]" />
                        <span>{mediaInfo.uploader}</span>
                      </span>
                    )}
                    {mediaInfo.durationSec !== null && (
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3 text-[#34D399]" />
                        <span>{formatDurationClock(mediaInfo.durationSec)}</span>
                      </span>
                    )}
                    <a
                      href={mediaInfo.webpageUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[#45D6FF] hover:underline ml-auto"
                    >
                      <span>Source</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>

                {/* Space Required Summary Card */}
                <div className="p-3 rounded-[3px] border border-[#222B38] bg-[#0D1015] space-y-1.5 font-mono">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="inline-flex items-center gap-1.5 text-[#8C96A6]">
                      <HardDrive className="w-3.5 h-3.5 text-[#34D399]" />
                      <span>Space Required</span>
                    </span>
                    <span className="text-[#34D399] font-semibold tabular-nums">
                      {estimatedRequiredBytes ? `~${formatBytesShort(estimatedRequiredBytes)}` : 'Unknown'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[10px] text-[#8C96A6]">
                    <span>
                      {trimEnabled && clipDurationSec !== null
                        ? `Estimated for ${formatDurationClock(clipDurationSec)} clip`
                        : 'Full media estimate'}
                    </span>
                    {mediaInfo.diskFreeBytes !== null && (
                      <span className="text-[#45D6FF] tabular-nums">
                        {formatBytesShort(mediaInfo.diskFreeBytes)} disk free
                      </span>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Right: Quality + Timeline Trimmer */}
          <div className="lg:col-span-7 space-y-4">
            {/* Quality & Format Selector */}
            <div className="bg-[#11151C] border border-[#222B38] rounded-[4px] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#E8EDF4]">
                  <Sparkles className="w-4 h-4 text-[#34D399]" />
                  <span>Quality &amp; Output Format</span>
                </span>
                {explicitFormatId && (
                  <button
                    type="button"
                    onClick={() => setExplicitFormatId('')}
                    className="text-[10px] font-mono text-[#45D6FF] hover:underline cursor-pointer"
                  >
                    Reset stream override
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {QUALITY_OPTIONS.map((opt) => {
                  const unavailableAboveMax = Boolean(
                    !opt.audio &&
                      opt.id !== 'best' &&
                      mediaInfo?.maxHeight &&
                      mediaInfo.maxHeight < Number(opt.id)
                  );
                  const selected = !explicitFormatId && !unavailableAboveMax && quality === opt.id;
                  const presetFullBytes = mediaInfo?.estimatedSizes?.[opt.id] ?? null;
                  const presetScaledBytes =
                    presetFullBytes !== null && trimEnabled && totalDuration && totalDuration > 0 && clipDurationSec !== null
                      ? Math.round(presetFullBytes * Math.min(1, Math.max(0.01, clipDurationSec / totalDuration)))
                      : presetFullBytes;
                  const hintLabel =
                    opt.id === 'best' && mediaInfo?.maxHeight
                      ? `${mediaInfo.maxHeight}p MP4`
                      : opt.hint;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={unavailableAboveMax}
                      onClick={() => {
                        setExplicitFormatId('');
                        setQuality(opt.id);
                      }}
                      className={`p-2.5 rounded-[3px] border text-left transition-colors ${
                        unavailableAboveMax
                          ? 'border-[#1C2330] bg-[#090C11] opacity-45 cursor-not-allowed'
                          : selected
                            ? 'border-[#34D399]/60 bg-[#34D399]/15 cursor-pointer'
                            : 'border-[#222B38] bg-[#0D1015] hover:border-[#2C3645] cursor-pointer'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 text-xs font-mono font-semibold text-[#E8EDF4]">
                        <span>{opt.label}</span>
                        {opt.audio ? (
                          <Music className="w-3 h-3 text-[#C084FC]" />
                        ) : (
                          <Video className="w-3 h-3 text-[#45D6FF]" />
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-1 text-[10px] font-mono text-[#8C96A6] mt-0.5">
                        <span className="truncate">{hintLabel}</span>
                        {unavailableAboveMax ? (
                          <span className="text-[#8C96A6] shrink-0">Max {mediaInfo?.maxHeight}p</span>
                        ) : (
                          presetScaledBytes !== null && (
                            <span className="text-[#34D399] shrink-0 tabular-nums">
                              ~{formatBytesShort(presetScaledBytes)}
                            </span>
                          )
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>

              {mediaInfo && mediaInfo.formats.length > 0 && (
                <div className="pt-1 space-y-1">
                  <label className="text-[10px] font-mono uppercase tracking-wider text-[#8C96A6] block">
                    Or choose exact discovered stream ({mediaInfo.formats.length})
                  </label>
                  <select
                    value={explicitFormatId}
                    onChange={(e) => setExplicitFormatId(e.target.value)}
                    className="w-full bg-[#07080B] border border-[#222B38] focus:border-[#45D6FF]/60 rounded-[3px] px-2.5 py-1.5 text-xs font-mono text-[#E8EDF4]"
                  >
                    <option value="">Auto by Quality Preset above</option>
                    {mediaInfo.formats.map((f) => (
                      <option key={`${f.formatId}-${f.ext}`} value={f.formatId}>
                        [{f.formatId}] {f.label}
                        {f.filesizeBytes ? ` · ~${formatBytesShort(f.filesizeBytes)}` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Timeline-to-Timeline Trimmer */}
            <div className="bg-[#11151C] border border-[#222B38] rounded-[4px] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#E8EDF4]">
                  <Scissors className="w-4 h-4 text-[#45D6FF]" />
                  <span>Timeline Segment (Start → End)</span>
                </span>

                <div className="inline-flex rounded-[3px] border border-[#222B38] bg-[#0D1015] p-0.5 text-[10px] font-mono">
                  <button
                    type="button"
                    onClick={() => setTrimEnabled(false)}
                    className={`px-2.5 py-1 rounded-[2px] cursor-pointer ${
                      !trimEnabled ? 'bg-[#34D399]/15 text-[#34D399]' : 'text-[#8C96A6] hover:text-[#E8EDF4]'
                    }`}
                  >
                    Full Video
                  </button>
                  <button
                    type="button"
                    onClick={() => setTrimEnabled(true)}
                    className={`px-2.5 py-1 rounded-[2px] cursor-pointer ${
                      trimEnabled ? 'bg-[#45D6FF]/15 text-[#45D6FF]' : 'text-[#8C96A6] hover:text-[#E8EDF4]'
                    }`}
                  >
                    Custom Timeline
                  </button>
                </div>
              </div>

              {trimEnabled && (
                <div className="space-y-3 pt-1">
                  {/* Visual Timeline Range Bar + Dual Scrubbers */}
                  <div className="space-y-2 p-3 rounded-[3px] border border-[#222B38] bg-[#0D1015]">
                    <div className="flex items-center justify-between text-[10px] font-mono text-[#8C96A6]">
                      <span>Start: {formatDurationClock(sliderStartVal)}</span>
                      <span className="text-[#34D399]">
                        Clip: {clipDurationSec !== null ? formatDurationClock(clipDurationSec) : '—'}
                      </span>
                      <span>End: {formatDurationClock(sliderEndVal)}</span>
                    </div>

                    <div className="relative h-2 rounded-full bg-[#07080B] border border-[#222B38] overflow-hidden">
                      <div
                        className="absolute inset-y-0 bg-gradient-to-r from-[#34D399] to-[#45D6FF]"
                        style={{ left: `${highlightLeftPct}%`, width: `${highlightWidthPct}%` }}
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px] font-mono text-[#8C96A6]">
                          <span>Scrub Start</span>
                          <span className="text-[#34D399] tabular-nums">{startInput}</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(1, sliderMax - 1)}
                          value={sliderStartVal}
                          onChange={(e) => {
                            const nextStart = Number(e.target.value);
                            setStartInput(formatDurationClock(nextStart));
                            if ((parsedEnd ?? sliderMax) <= nextStart) {
                              setEndInput(formatDurationClock(Math.min(sliderMax, nextStart + 5)));
                            }
                          }}
                          className="w-full accent-[#34D399] cursor-pointer"
                        />
                      </div>
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px] font-mono text-[#8C96A6]">
                          <span>Scrub End</span>
                          <span className="text-[#45D6FF] tabular-nums">{endInput}</span>
                        </div>
                        <input
                          type="range"
                          min={1}
                          max={sliderMax}
                          value={sliderEndVal}
                          onChange={(e) => {
                            const nextEnd = Math.max(sliderStartVal + 1, Number(e.target.value));
                            setEndInput(formatDurationClock(nextEnd));
                          }}
                          className="w-full accent-[#45D6FF] cursor-pointer"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Exact MM:SS / HH:MM:SS Inputs & Quick Clip Presets */}
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1 text-[10px] font-mono text-[#8C96A6]">
                      <span>Start Time (MM:SS or HH:MM:SS)</span>
                      <input
                        type="text"
                        value={startInput}
                        onChange={(e) => setStartInput(e.target.value)}
                        placeholder="00:00"
                        className="w-full bg-[#07080B] border border-[#222B38] focus:border-[#34D399]/60 rounded-[3px] px-2.5 py-1.5 text-xs font-mono text-[#E8EDF4]"
                      />
                    </label>
                    <label className="space-y-1 text-[10px] font-mono text-[#8C96A6]">
                      <span>End Time (MM:SS or HH:MM:SS)</span>
                      <input
                        type="text"
                        value={endInput}
                        onChange={(e) => setEndInput(e.target.value)}
                        placeholder="00:30"
                        className="w-full bg-[#07080B] border border-[#222B38] focus:border-[#45D6FF]/60 rounded-[3px] px-2.5 py-1.5 text-xs font-mono text-[#E8EDF4]"
                      />
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                    <button
                      type="button"
                      onClick={() => applyClipWindow(0, Math.min(15, sliderMax))}
                      className="px-2 py-1 rounded-[2px] border border-[#222B38] bg-[#0D1015] text-[#CBD5E1] hover:border-[#34D399]/50 cursor-pointer"
                    >
                      First 15s
                    </button>
                    <button
                      type="button"
                      onClick={() => applyClipWindow(0, Math.min(30, sliderMax))}
                      className="px-2 py-1 rounded-[2px] border border-[#222B38] bg-[#0D1015] text-[#CBD5E1] hover:border-[#34D399]/50 cursor-pointer"
                    >
                      First 30s
                    </button>
                    <button
                      type="button"
                      onClick={() => applyClipWindow(0, Math.min(60, sliderMax))}
                      className="px-2 py-1 rounded-[2px] border border-[#222B38] bg-[#0D1015] text-[#CBD5E1] hover:border-[#34D399]/50 cursor-pointer"
                    >
                      First 60s
                    </button>
                    {totalDuration && totalDuration > 35 && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            applyClipWindow(
                              Math.max(0, Math.floor(totalDuration / 2) - 15),
                              Math.min(totalDuration, Math.floor(totalDuration / 2) + 15)
                            )
                          }
                          className="px-2 py-1 rounded-[2px] border border-[#222B38] bg-[#0D1015] text-[#45D6FF] hover:border-[#45D6FF]/50 cursor-pointer"
                        >
                          Mid 30s
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            applyClipWindow(Math.max(0, totalDuration - 30), totalDuration)
                          }
                          className="px-2 py-1 rounded-[2px] border border-[#222B38] bg-[#0D1015] text-[#45D6FF] hover:border-[#45D6FF]/50 cursor-pointer"
                        >
                          Last 30s
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Session Downloads Log */}
        {history.length > 0 && (
          <div className="bg-[#11151C] border border-[#222B38] rounded-[4px] p-4 space-y-2.5">
            <div className="text-xs font-mono uppercase tracking-wider text-[#E8EDF4]">
              Session Downloads ({history.length})
            </div>
            <div className="space-y-1.5">
              {history.map((item) => (
                <div
                  key={item.id}
                  className="px-3 py-2 rounded-[3px] border border-[#222B38] bg-[#0D1015] flex flex-wrap items-center justify-between gap-2 text-xs font-mono"
                >
                  <div className="min-w-0">
                    <div className="text-[#E8EDF4] truncate">{item.fileName}</div>
                    <div className="text-[10px] text-[#8C96A6]">
                      {item.platform} · {item.qualityLabel} · {item.clipRange} ·{' '}
                      {formatBytesShort(item.sizeBytes)}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setUrlInput(item.url);
                        void handleInspect(item.url);
                      }}
                      className="px-2 py-1 text-[10px] rounded-[2px] border border-[#222B38] text-[#45D6FF] hover:border-[#45D6FF]/50 cursor-pointer"
                    >
                      Load URL
                    </button>
                    <CopyButton value={item.url} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </ToolShell>
  );
};
