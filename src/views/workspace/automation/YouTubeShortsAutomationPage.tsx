'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Film,
  Flame,
  KeyRound,
  Laugh,
  Loader2,
  Play,
  RefreshCw,
  Scissors,
  Sparkles,
  Square,
  X,
  Zap,
} from 'lucide-react';
import { ToolShell } from '@/components/tool/ToolShell';
import { useWorkbench } from '@/context/WorkbenchContext';
import type { DownloadQualityPreset, InspectedMediaInfo } from '@/lib/mediaDownloader';
import type {
  AnalyzedShortClip,
  MomentMoodPreset,
} from '@/app/api/automation/youtube-shorts/analyze/route';

const GEMINI_KEY_STORAGE = 'hackite_gemini_api_key_v1';
const YTDLP_COOKIES_STORAGE = 'hackite_ytdlp_cookies_b64_v1';

type ClipDownloadStatus = 'idle' | 'queued' | 'downloading' | 'done' | 'error';

interface ClipJobState {
  clip: AnalyzedShortClip;
  startSec: number;
  endSec: number;
  status: ClipDownloadStatus;
  bytesLoaded: number;
  bytesTotal: number | null;
  mode?: string;
  elapsedMs?: number;
  fileName?: string;
  blobUrl?: string;
  error?: string;
}

const MOMENT_OPTIONS: { id: MomentMoodPreset; label: string; hint: string }[] = [
  { id: 'funny', label: 'Funny & Comedy', hint: 'Jokes, laughs, punchlines, fails' },
  { id: 'energetic', label: 'Energetic & Hype', hint: 'Excitement, cheering, high energy' },
  { id: 'sad', label: 'Sad & Emotional', hint: 'Heartfelt stories, tears, deep emotion' },
  { id: 'shocking', label: 'Shocking & Plot Twists', hint: 'Reveals, surprises, tense hooks' },
  { id: 'educational', label: 'Key Insights & Tips', hint: 'Aha moments, concise breakdowns' },
  { id: 'motivational', label: 'Motivational Quotes', hint: 'Inspiring advice & breakthroughs' },
  { id: 'gaming', label: 'Gaming Highlights', hint: 'Clutch plays, reactions, wins' },
  { id: 'custom', label: 'Custom Focus', hint: 'Describe the exact moment to find' },
];

const DURATION_WINDOWS = [
  { id: 'snappy', label: '15s – 40s (Snappy)', min: 15, max: 40 },
  { id: 'standard', label: '20s – 55s (Shorts)', min: 20, max: 55 },
  { id: 'extended', label: '40s – 85s (Longer)', min: 40, max: 85 },
] as const;

const QUALITY_PRESETS: { id: DownloadQualityPreset; label: string }[] = [
  { id: '720', label: '720p HD (Fast)' },
  { id: '1080', label: '1080p Full HD' },
  { id: 'best', label: 'Max Quality' },
  { id: '480', label: '480p (Ultra Fast)' },
  { id: 'audio_m4a', label: 'Audio M4A' },
  { id: 'audio_mp3', label: 'Audio MP3' },
];

function formatClock(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatBytesShort(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(val >= 10 || idx === 0 ? 0 : 1)} ${units[idx]}`;
}

function sanitizeSlug(raw: string): string {
  return (
    raw
      .normalize('NFKD')
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/\s+/g, '_')
      .slice(0, 42) || 'short'
  );
}

export const YouTubeShortsAutomationPage: React.FC = () => {
  const { pushToast, logActivity } = useWorkbench();

  const [urlInput, setUrlInput] = useState('');
  const [moment, setMoment] = useState<MomentMoodPreset>('funny');
  const [customFocus, setCustomFocus] = useState('');
  const [clipCount, setClipCount] = useState<number>(5);
  const [durationWindowId, setDurationWindowId] = useState<'snappy' | 'standard' | 'extended'>('standard');
  const [quality, setQuality] = useState<DownloadQualityPreset>('720');
  const [concurrency, setConcurrency] = useState<number>(4);
  const [autoDownload, setAutoDownload] = useState<boolean>(true);

  const [serverHasKey, setServerHasKey] = useState<boolean | null>(null);
  const [serverHasCookies, setServerHasCookies] = useState<boolean | null>(null);
  const [geminiKey, setGeminiKey] = useState<string>('');
  const [cookiesB64, setCookiesB64] = useState<string>('');
  const [showKeyInput, setShowKeyInput] = useState<boolean>(false);

  const [analyzing, setAnalyzing] = useState(false);
  const [batchDownloading, setBatchDownloading] = useState(false);
  const [analyzeElapsedSec, setAnalyzeElapsedSec] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [inspectWarning, setInspectWarning] = useState<string | null>(null);

  const [videoInfo, setVideoInfo] = useState<InspectedMediaInfo | null>(null);
  const [streamBundleToken, setStreamBundleToken] = useState<string | null>(null);
  const [canonicalUrl, setCanonicalUrl] = useState<string>('');
  const [videoSummary, setVideoSummary] = useState<string>('');
  const [modelUsed, setModelUsed] = useState<string>('');
  const [cacheWarmed, setCacheWarmed] = useState<boolean>(false);

  const [jobs, setJobs] = useState<ClipJobState[]>([]);
  const [previewJobIdx, setPreviewJobIdx] = useState<number | null>(null);

  const jobsRef = useRef<ClipJobState[]>(jobs);
  jobsRef.current = jobs;
  const abortControllersRef = useRef<Map<number, AbortController>>(new Map());
  const saveQueueChainRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const saved = window.localStorage.getItem(GEMINI_KEY_STORAGE) || '';
      if (saved) setGeminiKey(saved);
      const savedCookies = window.localStorage.getItem(YTDLP_COOKIES_STORAGE) || '';
      if (savedCookies) setCookiesB64(savedCookies);
    }
    void fetch('/api/automation/youtube-shorts/analyze')
      .then((r) => r.json())
      .then((d: { ok?: boolean; serverHasKey?: boolean; serverHasCookies?: boolean }) => {
        if (typeof d.serverHasKey === 'boolean') {
          setServerHasKey(d.serverHasKey);
          if (!d.serverHasKey && !(window.localStorage.getItem(GEMINI_KEY_STORAGE) || '').trim()) {
            setShowKeyInput(true);
          }
        }
        if (typeof d.serverHasCookies === 'boolean') {
          setServerHasCookies(d.serverHasCookies);
        }
      })
      .catch(() => {});
  }, []);

  const handleSaveKey = (val: string) => {
    setGeminiKey(val);
    if (typeof window !== 'undefined') {
      if (val.trim()) window.localStorage.setItem(GEMINI_KEY_STORAGE, val.trim());
      else window.localStorage.removeItem(GEMINI_KEY_STORAGE);
    }
  };

  const handleSaveCookies = (rawTextOrB64: string) => {
    const trimmed = rawTextOrB64.trim();
    const encoded = !trimmed
      ? ''
      : trimmed.includes('# Netscape') || trimmed.includes('\t')
        ? btoa(unescape(encodeURIComponent(trimmed)))
        : trimmed;
    setCookiesB64(encoded);
    if (typeof window !== 'undefined') {
      if (encoded) window.localStorage.setItem(YTDLP_COOKIES_STORAGE, encoded);
      else window.localStorage.removeItem(YTDLP_COOKIES_STORAGE);
    }
  };

  // Serialize browser download triggers slightly (~250ms apart) so Chrome doesn't drop concurrent downloads
  const triggerBrowserSave = useCallback((blobUrl: string, fileName: string) => {
    saveQueueChainRef.current = saveQueueChainRef.current.then(
      () =>
        new Promise<void>((resolve) => {
          const a = document.createElement('a');
          a.href = blobUrl;
          a.download = fileName;
          document.body.appendChild(a);
          a.click();
          a.remove();
          window.setTimeout(resolve, 260);
        })
    );
  }, []);

  const downloadSingleClip = useCallback(
    async (
      targetIndex: number,
      videoUrl: string,
      videoTitle: string,
      chosenQuality: DownloadQualityPreset,
      autoSaveToDisk: boolean,
      bundleTokenOverride?: string | null
    ) => {
      const currentJob = jobsRef.current.find((j) => j.clip.index === targetIndex);
      if (!currentJob) return;

      const controller = new AbortController();
      abortControllersRef.current.set(targetIndex, controller);
      const t0 = performance.now();

      setJobs((prev) =>
        prev.map((j) =>
          j.clip.index === targetIndex
            ? { ...j, status: 'downloading', bytesLoaded: 0, bytesTotal: null, error: undefined }
            : j
        )
      );

      try {
        const clipTitleHint = `${sanitizeSlug(videoTitle)}_S${String(targetIndex).padStart(2, '0')}_${sanitizeSlug(currentJob.clip.title)}`;
        console.info('[YTShortsAutomation] Starting clip download', {
          index: targetIndex,
          title: currentJob.clip.title,
          startSec: currentJob.startSec,
          endSec: currentJob.endSec,
          quality: chosenQuality,
        });

        const res = await fetch('/api/media-downloader/download', {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            ...(cookiesB64 ? { 'x-ytdlp-cookies-b64': cookiesB64 } : {}),
          },
          body: JSON.stringify({
            url: videoUrl,
            quality: chosenQuality,
            startTime: currentJob.startSec,
            endTime: currentJob.endSec,
            titleHint: clipTitleHint,
            streamBundleToken: bundleTokenOverride ?? streamBundleToken,
          }),
        });

        if (!res.ok) {
          let errMsg = `Download failed (${res.status})`;
          try {
            const errJson = (await res.json()) as { error?: string; logs?: string[] };
            console.error(`[YTShortsAutomation] Clip #${targetIndex} failed`, errJson);
            if (errJson.error) errMsg = errJson.error;
          } catch {
            // ignore
          }
          throw new Error(errMsg);
        }

        const mode = res.headers.get('x-media-mode') || 'stream';
        const clHeader = res.headers.get('content-length');
        const total = clHeader && Number.isFinite(Number(clHeader)) ? Number(clHeader) : null;
        const disposition = res.headers.get('content-disposition') || '';
        const nameMatch = disposition.match(/filename="([^"]+)"/);
        const fallbackExt =
          chosenQuality === 'audio_mp3' ? 'mp3' : chosenQuality === 'audio_m4a' ? 'm4a' : 'mp4';
        const fileName =
          res.headers.get('x-airlink-filename') || nameMatch?.[1] || `${clipTitleHint}.${fallbackExt}`;

        if (total) {
          setJobs((prev) =>
            prev.map((j) => (j.clip.index === targetIndex ? { ...j, bytesTotal: total, mode } : j))
          );
        }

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
              setJobs((prev) =>
                prev.map((j) =>
                  j.clip.index === targetIndex ? { ...j, bytesLoaded: loaded, mode } : j
                )
              );
            }
          }
          blob = new Blob(chunks, {
            type: res.headers.get('content-type') || 'video/mp4',
          });
        } else {
          blob = await res.blob();
        }

        const blobUrl = URL.createObjectURL(blob);
        const elapsedMs = Math.round(performance.now() - t0);
        console.info(`[YTShortsAutomation] Clip #${targetIndex} ready`, {
          fileName,
          bytes: blob.size,
          mode,
          elapsedMs,
        });

        setJobs((prev) => {
          const old = prev.find((x) => x.clip.index === targetIndex);
          if (old?.blobUrl) URL.revokeObjectURL(old.blobUrl);
          return prev.map((j) =>
            j.clip.index === targetIndex
              ? {
                  ...j,
                  status: 'done',
                  bytesLoaded: blob.size,
                  bytesTotal: blob.size,
                  mode,
                  elapsedMs,
                  fileName,
                  blobUrl,
                }
              : j
          );
        });

        if (autoSaveToDisk) {
          triggerBrowserSave(blobUrl, fileName);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          setJobs((prev) =>
            prev.map((j) =>
              j.clip.index === targetIndex ? { ...j, status: 'idle', error: 'Cancelled' } : j
            )
          );
        } else {
          const msg = err instanceof Error ? err.message : 'Download error';
          setJobs((prev) =>
            prev.map((j) =>
              j.clip.index === targetIndex ? { ...j, status: 'error', error: msg } : j
            )
          );
        }
      } finally {
        abortControllersRef.current.delete(targetIndex);
      }
    },
    [cookiesB64, streamBundleToken, triggerBrowserSave]
  );

  const runParallelDownloads = useCallback(
    async (
      targetIndices: number[],
      videoUrl: string,
      videoTitle: string,
      chosenQuality: DownloadQualityPreset,
      maxConcurrency: number,
      autoSaveToDisk: boolean,
      bundleTokenOverride?: string | null
    ) => {
      if (targetIndices.length === 0) return;
      setBatchDownloading(true);
      setJobs((prev) =>
        prev.map((j) =>
          targetIndices.includes(j.clip.index)
            ? { ...j, status: 'queued', error: undefined }
            : j
        )
      );

      const queue = [...targetIndices];
      const workerCount = Math.min(Math.max(1, maxConcurrency), queue.length);
      const workers = Array.from({ length: workerCount }, async () => {
        while (queue.length > 0) {
          const nextIdx = queue.shift();
          if (nextIdx === undefined) break;
          await downloadSingleClip(
            nextIdx,
            videoUrl,
            videoTitle,
            chosenQuality,
            autoSaveToDisk,
            bundleTokenOverride
          );
        }
      });

      const t0 = performance.now();
      await Promise.all(workers);
      setBatchDownloading(false);

      const finished = jobsRef.current.filter((j) => targetIndices.includes(j.clip.index) && j.status === 'done');
      if (finished.length > 0) {
        pushToast(
          `Downloaded ${finished.length}/${targetIndices.length} Shorts clips in ${((performance.now() - t0) / 1000).toFixed(1)}s`,
          'success'
        );
      }
    },
    [downloadSingleClip, pushToast]
  );

  const handleAnalyzeAndRun = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const cleanUrl = urlInput.trim();
    if (!cleanUrl || analyzing) return;

    if (serverHasKey === false && !geminiKey.trim()) {
      setShowKeyInput(true);
      setErrorMsg('Enter your free Google AI Studio Gemini API key first.');
      return;
    }

    // Revoke any previous preview/clip blobs cleanly
    for (const j of jobs) {
      if (j.blobUrl) URL.revokeObjectURL(j.blobUrl);
    }
    setPreviewJobIdx(null);
    setJobs([]);
    setErrorMsg(null);
    setInspectWarning(null);
    setAnalyzing(true);
    setAnalyzeElapsedSec(0);

    const timer = window.setInterval(() => {
      setAnalyzeElapsedSec((s) => s + 1);
    }, 1000);
    const t0 = performance.now();

    try {
      const durCfg =
        DURATION_WINDOWS.find((d) => d.id === durationWindowId) || DURATION_WINDOWS[1];

      const res = await fetch('/api/automation/youtube-shorts/analyze', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(geminiKey.trim() ? { 'x-gemini-api-key': geminiKey.trim() } : {}),
          ...(cookiesB64 ? { 'x-ytdlp-cookies-b64': cookiesB64 } : {}),
        },
        body: JSON.stringify({
          url: cleanUrl,
          moment,
          customFocus: customFocus.trim(),
          count: clipCount,
          minClipSec: durCfg.min,
          maxClipSec: durCfg.max,
          apiKey: geminiKey.trim() || undefined,
        }),
      });

      const data = (await res.json()) as {
        ok?: boolean;
        status?: 'in_progress' | 'completed';
        interactionId?: string;
        error?: string;
        needsApiKey?: boolean;
        canonicalUrl?: string;
        modelUsed?: string;
        videoSummary?: string;
        videoInfo?: InspectedMediaInfo;
        streamBundleToken?: string | null;
        clips?: AnalyzedShortClip[];
        cacheWarmed?: boolean;
        inspectWarning?: string | null;
        meta?: { elapsedMs?: number; logs?: string[] };
        logs?: string[];
      };

      console.info('[YTShortsAutomation] Analyze response', {
        ok: res.ok,
        status: data.status,
        modelUsed: data.modelUsed,
        cacheWarmed: data.cacheWarmed,
        clips: data.clips?.length ?? 0,
        logs: data.meta?.logs || data.logs || [],
      });

      if (!res.ok || !data.ok) {
        if (data.needsApiKey) setShowKeyInput(true);
        throw new Error(data.error || 'Failed to analyze YouTube video');
      }

      const resolvedUrl = data.canonicalUrl || cleanUrl;
      const resolvedTitle = data.videoInfo?.title || 'youtube_shorts';
      setCanonicalUrl(resolvedUrl);
      setVideoInfo(data.videoInfo || null);
      setStreamBundleToken(data.streamBundleToken || null);
      setModelUsed(data.modelUsed || 'gemini-3.5-flash-lite');
      setCacheWarmed(Boolean(data.cacheWarmed));
      if (data.inspectWarning) setInspectWarning(data.inspectWarning);

      let finalClips = data.clips;
      let finalSummary = data.videoSummary || '';

      if (data.status === 'in_progress' && data.interactionId) {
        const pollParams = new URLSearchParams({
          interactionId: data.interactionId,
          canonicalUrl: resolvedUrl,
          moment,
          count: String(clipCount),
          minClipSec: String(durCfg.min),
        });
        while (true) {
          await new Promise((r) => setTimeout(r, 2000));
          const pollRes = await fetch(`/api/automation/youtube-shorts/analyze?${pollParams.toString()}`, {
            headers: geminiKey.trim() ? { 'x-gemini-api-key': geminiKey.trim() } : undefined,
          });
          const pollData = (await pollRes.json()) as {
            ok?: boolean;
            status?: 'in_progress' | 'completed';
            videoSummary?: string;
            clips?: AnalyzedShortClip[];
            error?: string;
          };
          if (!pollRes.ok || !pollData.ok) {
            throw new Error(pollData.error || 'Gemini background job failed');
          }
          if (pollData.status === 'completed') {
            finalClips = pollData.clips || [];
            finalSummary = pollData.videoSummary || '';
            break;
          }
        }
      }

      if (!finalClips) {
        throw new Error('Gemini returned no clips.');
      }
      setVideoSummary(finalSummary);

      const initialJobs: ClipJobState[] = finalClips.map((clip) => ({
        clip,
        startSec: clip.startSec,
        endSec: clip.endSec,
        status: autoDownload ? 'queued' : 'idle',
        bytesLoaded: 0,
        bytesTotal: null,
      }));
      jobsRef.current = initialJobs;
      setJobs(initialJobs);

      logActivity({
        toolId: 'youtube-shorts',
        target: resolvedUrl,
        result: `${finalClips.length} "${moment}" moments (${data.modelUsed})`,
        status: 'ok',
        durationMs: Math.round(performance.now() - t0),
      });

      if (initialJobs.length === 0) {
        setErrorMsg('Gemini found no matching moments for that filter. Try another mood or custom focus.');
        return;
      }

      pushToast(
        `Found ${initialJobs.length} ${moment} moments via ${data.modelUsed}${autoDownload ? ' — starting parallel download...' : ''}`,
        'success'
      );

      if (autoDownload) {
        void runParallelDownloads(
          initialJobs.map((j) => j.clip.index),
          resolvedUrl,
          resolvedTitle,
          quality,
          concurrency,
          true,
          data.streamBundleToken || null
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Automation run failed';
      setErrorMsg(msg);
      pushToast('YouTube Shorts Automation failed', 'error', msg);
    } finally {
      window.clearInterval(timer);
      setAnalyzing(false);
    }
  };

  const handleCancelAll = () => {
    for (const ctrl of abortControllersRef.current.values()) {
      ctrl.abort();
    }
    abortControllersRef.current.clear();
    setBatchDownloading(false);
  };

  const stats = useMemo(() => {
    const total = jobs.length;
    const done = jobs.filter((j) => j.status === 'done').length;
    const active = jobs.filter((j) => j.status === 'downloading').length;
    const failed = jobs.filter((j) => j.status === 'error').length;
    const totalBytes = jobs.reduce((acc, j) => acc + j.bytesLoaded, 0);
    return { total, done, active, failed, totalBytes };
  }, [jobs]);

  const previewJob = useMemo(
    () => (previewJobIdx !== null ? jobs.find((j) => j.clip.index === previewJobIdx) ?? null : null),
    [jobs, previewJobIdx]
  );

  return (
    <ToolShell
      toolId="youtube-shorts"
      onReset={() => {
        handleCancelAll();
        for (const j of jobs) if (j.blobUrl) URL.revokeObjectURL(j.blobUrl);
        setUrlInput('');
        setJobs([]);
        setVideoInfo(null);
        setVideoSummary('');
        setErrorMsg(null);
        setInspectWarning(null);
        setPreviewJobIdx(null);
      }}
      rightSlot={
        <button
          type="button"
          onClick={() => setShowKeyInput((v) => !v)}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border cursor-pointer ${
            serverHasKey || geminiKey.trim()
              ? 'border-[#34D399]/40 bg-[#34D399]/10 text-[#34D399]'
              : 'border-[#F5C451]/45 bg-[#F5C451]/10 text-[#F5C451]'
          }`}
        >
          <KeyRound className="w-3.5 h-3.5" />
          <span>
            {geminiKey.trim()
              ? 'Custom Gemini Key'
              : serverHasKey
                ? 'Server Gemini Key Active'
                : 'Set Free Gemini Key'}
          </span>
        </button>
      }
    >
      <div className="space-y-4">
        {/* Optional Gemini API Key & Deployment Cookies Drawer */}
        {showKeyInput && (
          <div className="bg-[#11151C] border border-[#34D399]/35 rounded-[4px] p-3.5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5 text-xs font-mono">
                <div className="text-[#E8EDF4] font-semibold">
                  Google AI Studio Free Gemini API Key
                </div>
                <div className="text-[11px] text-[#8C96A6]">
                  Stored in this browser&apos;s localStorage (or set <code className="text-[#45D6FF]">GEMINI_API_KEY</code> in <code className="text-[#45D6FF]">.env.local</code> / Vercel). Free key at{' '}
                  <a
                    href="https://aistudio.google.com/apikey"
                    target="_blank"
                    rel="noreferrer"
                    className="text-[#34D399] underline"
                  >
                    aistudio.google.com/apikey
                  </a>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 sm:w-80">
                <input
                  type="password"
                  value={geminiKey}
                  onChange={(e) => handleSaveKey(e.target.value)}
                  placeholder="AIza..."
                  className="flex-1 bg-[#07080B] border border-[#222B38] focus:border-[#34D399]/60 rounded-[3px] px-2.5 py-1.5 text-xs font-mono text-[#E8EDF4]"
                />
                <button
                  type="button"
                  onClick={() => setShowKeyInput(false)}
                  className="px-2.5 py-1.5 text-xs font-mono rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[#CBD5E1] cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>

            <div className="pt-2.5 border-t border-[#222B38] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5 text-xs font-mono">
                <div className="text-[#E8EDF4] font-semibold">
                  Deployment YouTube Cookies {serverHasCookies ? '(Server Env Active)' : '(Optional)'}
                </div>
                <div className="text-[11px] text-[#8C96A6]">
                  Only needed if your cloud host (Vercel/Render) gets a YouTube bot check. Paste Netscape <code className="text-[#45D6FF]">cookies.txt</code> or base64, or set <code className="text-[#45D6FF]">YTDLP_COOKIES_B64</code>.
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 sm:w-80">
                <input
                  type="password"
                  value={cookiesB64}
                  onChange={(e) => handleSaveCookies(e.target.value)}
                  placeholder="Paste cookies.txt or base64..."
                  className="flex-1 bg-[#07080B] border border-[#222B38] focus:border-[#45D6FF]/60 rounded-[3px] px-2.5 py-1.5 text-xs font-mono text-[#E8EDF4]"
                />
                {cookiesB64 && (
                  <button
                    type="button"
                    onClick={() => handleSaveCookies('')}
                    className="px-2 py-1.5 text-xs font-mono rounded-[3px] border border-[#FF5A5A]/40 text-[#FF8A8A] cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* MAIN AUTOMATION CONTROL FORM */}
        <form
          onSubmit={(e) => void handleAnalyzeAndRun(e)}
          className="bg-[#11151C] border border-[#222B38] rounded-[4px] p-4 space-y-4"
        >
          {/* YouTube URL Input */}
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Scissors className="w-4 h-4 text-[#34D399] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="url"
                required
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="Paste YouTube video link (https://www.youtube.com/watch?v=... or youtu.be/...)"
                className="w-full bg-[#07080B] border border-[#222B38] focus:border-[#34D399]/60 rounded-[3px] pl-9 pr-8 py-2.5 text-xs font-mono text-[#E8EDF4] placeholder:text-[#8C96A6]/60 focus:outline-none"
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

            <button
              type="submit"
              disabled={analyzing || batchDownloading || !urlInput.trim()}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-mono font-semibold rounded-[3px] bg-[#34D399] text-[#07080B] hover:bg-[#6EE7B7] disabled:opacity-40 cursor-pointer shrink-0"
            >
              {analyzing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Analyzing Video ({analyzeElapsedSec}s)...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>{autoDownload ? 'Extract & Parallel Download' : 'Find Moments'}</span>
                </>
              )}
            </button>
          </div>

          {/* Configuration Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {/* Moment Category Select */}
            <div className="space-y-1">
              <label className="text-[10px] font-mono uppercase tracking-wider text-[#8C96A6]">
                Moment Vibe
              </label>
              <select
                value={moment}
                onChange={(e) => setMoment(e.target.value as MomentMoodPreset)}
                className="w-full bg-[#07080B] border border-[#222B38] focus:border-[#34D399]/60 rounded-[3px] px-2.5 py-2 text-xs font-mono text-[#E8EDF4]"
              >
                {MOMENT_OPTIONS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Number of Shorts */}
            <div className="space-y-1">
              <label className="text-[10px] font-mono uppercase tracking-wider text-[#8C96A6]">
                Number of Shorts (1–15)
              </label>
              <div className="flex items-center gap-1.5">
                {[3, 5, 8, 10].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setClipCount(n)}
                    className={`px-2 py-1.5 text-[11px] font-mono rounded-[3px] border cursor-pointer ${
                      clipCount === n
                        ? 'border-[#34D399]/60 bg-[#34D399]/15 text-[#34D399]'
                        : 'border-[#222B38] bg-[#07080B] text-[#8C96A6] hover:text-[#E8EDF4]'
                    }`}
                  >
                    {n}
                  </button>
                ))}
                <input
                  type="number"
                  min={1}
                  max={15}
                  value={clipCount}
                  onChange={(e) => setClipCount(Math.max(1, Math.min(15, Number(e.target.value) || 1)))}
                  className="w-14 bg-[#07080B] border border-[#222B38] rounded-[3px] px-2 py-1.5 text-xs font-mono text-center text-[#E8EDF4]"
                />
              </div>
            </div>

            {/* Clip Length Target */}
            <div className="space-y-1">
              <label className="text-[10px] font-mono uppercase tracking-wider text-[#8C96A6]">
                Short Duration
              </label>
              <select
                value={durationWindowId}
                onChange={(e) =>
                  setDurationWindowId(e.target.value as 'snappy' | 'standard' | 'extended')
                }
                className="w-full bg-[#07080B] border border-[#222B38] rounded-[3px] px-2.5 py-2 text-xs font-mono text-[#E8EDF4]"
              >
                {DURATION_WINDOWS.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Quality Preset */}
            <div className="space-y-1">
              <label className="text-[10px] font-mono uppercase tracking-wider text-[#8C96A6]">
                Download Quality
              </label>
              <select
                value={quality}
                onChange={(e) => setQuality(e.target.value as DownloadQualityPreset)}
                className="w-full bg-[#07080B] border border-[#222B38] rounded-[3px] px-2.5 py-2 text-xs font-mono text-[#E8EDF4]"
              >
                {QUALITY_PRESETS.map((q) => (
                  <option key={q.id} value={q.id}>
                    {q.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Parallel Workers */}
            <div className="space-y-1">
              <label className="text-[10px] font-mono uppercase tracking-wider text-[#8C96A6]">
                Parallel Workers
              </label>
              <select
                value={concurrency}
                onChange={(e) => setConcurrency(Number(e.target.value))}
                className="w-full bg-[#07080B] border border-[#222B38] rounded-[3px] px-2.5 py-2 text-xs font-mono text-[#E8EDF4]"
              >
                <option value={2}>2 Parallel</option>
                <option value={4}>4 Parallel (Recommended)</option>
                <option value={6}>6 Parallel (Max Speed)</option>
              </select>
            </div>
          </div>

          {/* Optional Custom Focus + Auto Download Toggle */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-1">
            <input
              type="text"
              value={customFocus}
              onChange={(e) => setCustomFocus(e.target.value)}
              placeholder={
                moment === 'custom'
                  ? 'Describe exact moments to find (e.g. "whenever the guest laughs or drops a coding trick")...'
                  : 'Optional topic/speaker filter (e.g. "focus on podcast jokes or reaction moments")...'
              }
              className="flex-1 bg-[#07080B] border border-[#222B38] focus:border-[#45D6FF]/50 rounded-[3px] px-3 py-1.5 text-xs font-mono text-[#E8EDF4]"
            />

            <label className="inline-flex items-center gap-2 text-xs font-mono text-[#CBD5E1] cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={autoDownload}
                onChange={(e) => setAutoDownload(e.target.checked)}
                className="accent-[#34D399]"
              />
              <span>Auto-download all clips immediately in parallel</span>
            </label>
          </div>

          {errorMsg && (
            <div className="px-3 py-2 rounded-[3px] border border-[#FF5555]/45 bg-[#FF5555]/10 text-xs font-mono text-[#FF8A8A] flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {inspectWarning && (
            <div className="px-3 py-2 rounded-[3px] border border-[#F5C451]/45 bg-[#F5C451]/10 text-xs font-mono text-[#F5C451] flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>Stream pre-warm notice: {inspectWarning}</span>
            </div>
          )}
        </form>

        {/* VIDEO SUMMARY & BATCH CONTROLS */}
        {(videoInfo || jobs.length > 0) && (
          <div className="bg-[#11151C] border border-[#222B38] rounded-[4px] p-4 space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                {videoInfo?.thumbnail && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={videoInfo.thumbnail}
                    alt=""
                    className="w-24 h-14 object-cover rounded-[3px] border border-[#222B38] shrink-0"
                  />
                )}
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-[#E8EDF4] truncate">
                      {videoInfo?.title || 'YouTube Video'}
                    </span>
                    {modelUsed && (
                      <span className="px-1.5 py-0.5 text-[9px] font-mono rounded border border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF]">
                        {modelUsed}
                      </span>
                    )}
                    {cacheWarmed && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[9px] font-mono rounded border border-[#34D399]/40 bg-[#34D399]/10 text-[#34D399]">
                        <Zap className="w-2.5 h-2.5" /> CDN Cached
                      </span>
                    )}
                  </div>
                  {videoSummary && (
                    <p className="text-[11px] text-[#8C96A6] line-clamp-2">{videoSummary}</p>
                  )}
                </div>
              </div>

              {jobs.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {batchDownloading ? (
                    <button
                      type="button"
                      onClick={handleCancelAll}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-[3px] border border-[#FF5A5A]/50 bg-[#FF5A5A]/15 text-[#FF8A8A] cursor-pointer"
                    >
                      <Square className="w-3.5 h-3.5" />
                      <span>Cancel Batch ({stats.active} active)</span>
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          void runParallelDownloads(
                            jobs.map((j) => j.clip.index),
                            canonicalUrl || urlInput.trim(),
                            videoInfo?.title || 'youtube_short',
                            quality,
                            concurrency,
                            true
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono font-semibold rounded-[3px] bg-[#34D399] text-[#07080B] hover:bg-[#6EE7B7] cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download All ({jobs.length}) in Parallel</span>
                      </button>
                      {stats.done > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            for (const j of jobs) {
                              if (j.blobUrl && j.fileName) {
                                triggerBrowserSave(j.blobUrl, j.fileName);
                              }
                            }
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono rounded-[3px] border border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF] cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Save Cached ({stats.done})</span>
                        </button>
                      )}
                      {stats.failed > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            void runParallelDownloads(
                              jobs.filter((j) => j.status === 'error').map((j) => j.clip.index),
                              canonicalUrl || urlInput.trim(),
                              videoInfo?.title || 'youtube_short',
                              quality,
                              concurrency,
                              true
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono rounded-[3px] border border-[#F5C451]/40 bg-[#F5C451]/10 text-[#F5C451] cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>Retry Failed ({stats.failed})</span>
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>

            {jobs.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between text-[11px] font-mono text-[#8C96A6]">
                  <span>
                    Batch Progress: <span className="text-[#E8EDF4]">{stats.done}/{stats.total} clips</span> ·{' '}
                    <span className="text-[#34D399]">{formatBytesShort(stats.totalBytes)}</span> transferred
                  </span>
                  <span>
                    {stats.active > 0 ? `${stats.active} parallel streams active` : stats.done === stats.total ? 'All clips completed' : 'Ready'}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-[#07080B] overflow-hidden">
                  <div
                    className="h-full bg-[#34D399] transition-all"
                    style={{
                      width: `${stats.total > 0 ? Math.round((stats.done / stats.total) * 100) : 0}%`,
                    }}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {/* EXTRACTED SHORTS CLIPS GRID */}
        {jobs.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {jobs.map((job) => {
              const durSec = Math.max(1, job.endSec - job.startSec);
              const pct =
                job.bytesTotal && job.bytesTotal > 0
                  ? Math.min(100, Math.round((job.bytesLoaded / job.bytesTotal) * 100))
                  : null;
              return (
                <div
                  key={job.clip.index}
                  className="bg-[#11151C] border border-[#222B38] rounded-[4px] p-3.5 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="px-1.5 py-0.5 text-[10px] font-mono font-bold rounded bg-[#34D399]/15 border border-[#34D399]/40 text-[#34D399]">
                          #{job.clip.index}
                        </span>
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono rounded border border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF]">
                          <Clock className="w-2.5 h-2.5" />
                          {formatClock(job.startSec)} → {formatClock(job.endSec)} ({durSec}s)
                        </span>
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono rounded border border-[#F5C451]/35 bg-[#F5C451]/10 text-[#F5C451]">
                          <Flame className="w-2.5 h-2.5" />
                          {job.clip.score}%
                        </span>
                      </div>

                      <a
                        href={`${canonicalUrl}&t=${job.startSec}s`}
                        target="_blank"
                        rel="noreferrer"
                        title="Open timestamp on YouTube"
                        className="text-[#8C96A6] hover:text-[#45D6FF] shrink-0"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>

                    <div>
                      <h3 className="text-xs font-semibold text-[#E8EDF4]">{job.clip.title}</h3>
                      {job.clip.hook && (
                        <p className="text-[11px] font-mono text-[#34D399] mt-0.5">
                          &ldquo;{job.clip.hook}&rdquo;
                        </p>
                      )}
                      {job.clip.reason && (
                        <p className="text-[11px] text-[#8C96A6] mt-1 line-clamp-2">{job.clip.reason}</p>
                      )}
                    </div>

                    {/* Fine-tune start/end timestamps before re-cutting */}
                    <div className="grid grid-cols-2 gap-2 pt-1 text-[10px] font-mono">
                      <label className="space-y-0.5 text-[#8C96A6]">
                        <span>Start (sec)</span>
                        <input
                          type="number"
                          min={0}
                          value={job.startSec}
                          onChange={(e) => {
                            const val = Math.max(0, Number(e.target.value) || 0);
                            setJobs((prev) =>
                              prev.map((x) =>
                                x.clip.index === job.clip.index ? { ...x, startSec: val } : x
                              )
                            );
                          }}
                          className="w-full bg-[#07080B] border border-[#222B38] rounded-[2px] px-2 py-1 text-[#E8EDF4]"
                        />
                      </label>
                      <label className="space-y-0.5 text-[#8C96A6]">
                        <span>End (sec)</span>
                        <input
                          type="number"
                          min={job.startSec + 1}
                          value={job.endSec}
                          onChange={(e) => {
                            const val = Math.max(job.startSec + 1, Number(e.target.value) || job.startSec + 5);
                            setJobs((prev) =>
                              prev.map((x) =>
                                x.clip.index === job.clip.index ? { ...x, endSec: val } : x
                              )
                            );
                          }}
                          className="w-full bg-[#07080B] border border-[#222B38] rounded-[2px] px-2 py-1 text-[#E8EDF4]"
                        />
                      </label>
                    </div>
                  </div>

                  {/* Per-Clip Download Status & Actions */}
                  <div className="space-y-2 pt-2 border-t border-[#222B38]">
                    {job.status === 'downloading' && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px] font-mono text-[#45D6FF]">
                          <span className="inline-flex items-center gap-1">
                            <Loader2 className="w-3 h-3 animate-spin" />
                            <span>
                              {job.bytesLoaded > 0
                                ? `Streaming ${formatBytesShort(job.bytesLoaded)}${pct !== null ? ` (${pct}%)` : ''}`
                                : 'Range-seeking CDN...'}
                            </span>
                          </span>
                          {job.mode && <span className="text-[#8C96A6]">{job.mode}</span>}
                        </div>
                        <div className="h-1 rounded-full bg-[#07080B] overflow-hidden">
                          <div
                            className={`h-full bg-[#45D6FF] transition-all ${pct === null ? 'animate-pulse w-2/3' : ''}`}
                            style={pct !== null ? { width: `${pct}%` } : undefined}
                          />
                        </div>
                      </div>
                    )}

                    {job.status === 'error' && (
                      <div className="text-[10px] font-mono text-[#FF8A8A] break-words">
                        {job.error || 'Download failed'}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[10px] font-mono text-[#8C96A6]">
                        {job.status === 'done' ? (
                          <span className="inline-flex items-center gap-1 text-[#4ADE80]">
                            <CheckCircle2 className="w-3 h-3" />
                            {formatBytesShort(job.bytesLoaded)} · {((job.elapsedMs || 0) / 1000).toFixed(1)}s
                          </span>
                        ) : job.status === 'queued' ? (
                          'Queued in parallel pool...'
                        ) : job.status === 'downloading' ? (
                          'Active...'
                        ) : (
                          'Pending cut'
                        )}
                      </span>

                      <div className="flex items-center gap-1.5">
                        {job.blobUrl && (
                          <button
                            type="button"
                            onClick={() => setPreviewJobIdx(job.clip.index)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-mono rounded-[2px] border border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF] cursor-pointer"
                          >
                            <Play className="w-2.5 h-2.5" />
                            <span>Preview</span>
                          </button>
                        )}
                        {job.blobUrl && job.fileName && (
                          <button
                            type="button"
                            onClick={() => triggerBrowserSave(job.blobUrl!, job.fileName!)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-mono rounded-[2px] bg-[#34D399] text-[#07080B] font-semibold cursor-pointer"
                          >
                            <Download className="w-2.5 h-2.5" />
                            <span>Save</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={job.status === 'downloading'}
                          onClick={() =>
                            void downloadSingleClip(
                              job.clip.index,
                              canonicalUrl || urlInput.trim(),
                              videoInfo?.title || 'youtube_short',
                              quality,
                              true
                            )
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-mono rounded-[2px] border border-[#222B38] bg-[#0D1015] text-[#CBD5E1] hover:border-[#34D399]/50 disabled:opacity-40 cursor-pointer"
                        >
                          <Scissors className="w-2.5 h-2.5" />
                          <span>{job.status === 'done' ? 'Re-Cut' : 'Cut Clip'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          !analyzing && (
            <div className="bg-[#11151C] border border-[#222B38] rounded-[4px] p-8 text-center space-y-2">
              <div className="w-10 h-10 mx-auto rounded-full border border-[#34D399]/35 bg-[#34D399]/10 flex items-center justify-center text-[#34D399]">
                <Laugh className="w-5 h-5" />
              </div>
              <div className="text-xs font-mono text-[#E8EDF4]">
                Paste a YouTube link, pick a moment vibe &amp; clip count, and extract Shorts automatically
              </div>
              <div className="text-[11px] font-mono text-[#8C96A6]">
                Gemini AI locates the exact timestamps while HTTP-range FFmpeg streams cut all clips in parallel.
              </div>
            </div>
          )
        )}
      </div>

      {/* IN-BROWSER CLIP PREVIEW MODAL */}
      {previewJob?.blobUrl && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-2xl rounded-[6px] border border-[#222B38] bg-[#11151C] overflow-hidden flex flex-col">
            <div className="px-4 py-2.5 border-b border-[#222B38] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Film className="w-4 h-4 text-[#34D399] shrink-0" />
                <span className="text-xs font-mono text-[#E8EDF4] truncate">
                  #{previewJob.clip.index} · {previewJob.clip.title} ({formatClock(previewJob.startSec)} → {formatClock(previewJob.endSec)})
                </span>
              </div>
              <div className="flex items-center gap-2">
                {previewJob.fileName && (
                  <button
                    type="button"
                    onClick={() => triggerBrowserSave(previewJob.blobUrl!, previewJob.fileName!)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono rounded bg-[#34D399] text-[#07080B] font-semibold cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    <span>Save MP4</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPreviewJobIdx(null)}
                  className="text-[#8C96A6] hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-4 bg-[#07080B] flex items-center justify-center">
              <video
                src={previewJob.blobUrl}
                controls
                autoPlay
                className="max-h-[70vh] max-w-full rounded-[4px]"
              />
            </div>
          </div>
        </div>
      )}
    </ToolShell>
  );
};
