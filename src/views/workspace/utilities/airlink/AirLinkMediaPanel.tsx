'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Download,
  Film,
  Image as ImageIcon,
  Laptop,
  Loader2,
  Mic,
  Monitor,
  Play,
  Radio,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useAirLink } from '@/context/AirLinkContext';
import { base64ToUint8Array } from '@/lib/deviceLink/client';
import type { CameraRecordingInfo, MediaFramePayload } from '@/lib/deviceLink/protocol';
import { AirLinkDateDeleteControl } from './AirLinkDateDeleteControl';
import { formatBytes, formatTime } from './airlinkHelpers';

function formatRecDuration(ms: number): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const AirLinkMediaPanel: React.FC<{
  defaultMode?: 'screen' | 'camera' | 'audio';
  defaultCameraFacing?: 'back' | 'front';
}> = ({
  defaultMode = 'screen',
  defaultCameraFacing = 'back',
}) => {
  const {
    client,
    connState,
    attachedDeviceId,
    selectedDeviceId,
    cameraActive,
    setCameraActive,
    screenActive,
    setScreenActive,
    audioLiveActive,
    setAudioLiveActive,
    cameraFrame,
    screenFrame,
    cameraRecordings,
    addCameraRecording,
    subscribeAudioChunks,
    screenshots,
    voiceRecordings,
    audioRecording,
    audioRecordingStartedAt,
    captureScreenshot,
    captureCameraSnapshot,
    startVoiceRecording,
    stopVoiceRecording,
    recordVoiceClip,
    setErrorBanner,
  } = useAirLink();

  const [mediaMode, setMediaMode] = useState<'screen' | 'camera' | 'audio'>(defaultMode);
  const [cameraFacing, setCameraFacing] = useState<'back' | 'front'>(defaultCameraFacing);
  const [streamFps, setStreamFps] = useState(4);
  const [streamQuality, setStreamQuality] = useState(65);
  const [withAudio, setWithAudio] = useState(true);
  const [recordMp4, setRecordMp4] = useState(true);
  const [audioMuted, setAudioMuted] = useState(false);
  const [audioGain, setAudioGain] = useState(1.0);
  const [audioLevel, setAudioLevel] = useState(0);
  const [liveAudioBusy, setLiveAudioBusy] = useState(false);
  const [mp4BusyPath, setMp4BusyPath] = useState<string | null>(null);
  const [mp4Player, setMp4Player] = useState<{ rec: CameraRecordingInfo; url: string } | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const nextPlayTimeRef = useRef(0);
  const [screenMaxWidth, setScreenMaxWidth] = useState(1080);
  const [maxRecSec, setMaxRecSec] = useState(180);
  const [recElapsedMs, setRecElapsedMs] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setMediaMode(defaultMode);
  }, [defaultMode]);

  useEffect(() => {
    setCameraFacing(defaultCameraFacing);
  }, [defaultCameraFacing]);

  useEffect(() => {
    if (gainNodeRef.current) {
      gainNodeRef.current.gain.value = audioMuted ? 0 : audioGain;
    }
  }, [audioGain, audioMuted]);

  // Real-time Web Audio API PCM16 playback for one-way phone mic & camera audio
  useEffect(() => {
    const anyAudio = cameraActive || audioLiveActive;
    if (!anyAudio) {
      nextPlayTimeRef.current = 0;
      setAudioLevel(0);
      return;
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = audioCtxRef.current ?? new AudioCtx({ sampleRate: 16000 });
    audioCtxRef.current = ctx;
    if (!gainNodeRef.current || gainNodeRef.current.context !== ctx) {
      const gain = ctx.createGain();
      gain.gain.value = audioMuted ? 0 : audioGain;
      gain.connect(ctx.destination);
      gainNodeRef.current = gain;
    }
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const unsub = subscribeAudioChunks((chunk) => {
      if (!chunk?.dataBase64) return;
      try {
        const bytes = base64ToUint8Array(chunk.dataBase64);
        const sampleCount = Math.floor(bytes.byteLength / 2);
        if (sampleCount <= 0) return;
        const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
        const sr = chunk.sampleRate || 16000;
        const audioBuf = ctx.createBuffer(1, sampleCount, sr);
        const channel = audioBuf.getChannelData(0);
        let sumSq = 0;
        for (let i = 0; i < sampleCount; i++) {
          const s = view.getInt16(i * 2, true) / 32768;
          channel[i] = s;
          sumSq += s * s;
        }
        const rms = Math.sqrt(sumSq / sampleCount);
        setAudioLevel(Math.min(100, Math.round(rms * 380)));

        if (!audioMuted) {
          const src = ctx.createBufferSource();
          src.buffer = audioBuf;
          src.connect(gainNodeRef.current || ctx.destination);
          const now = ctx.currentTime;
          const startAt = Math.max(now + 0.02, nextPlayTimeRef.current);
          src.start(startAt);
          nextPlayTimeRef.current = startAt + audioBuf.duration;
        }
      } catch {
        // ignore malformed chunk
      }
    });

    return () => {
      unsub();
    };
  }, [cameraActive, audioLiveActive, audioMuted, audioGain, subscribeAudioChunks]);

  useEffect(() => {
    if (!audioRecording || !audioRecordingStartedAt) {
      setRecElapsedMs(0);
      return;
    }
    setRecElapsedMs(Date.now() - audioRecordingStartedAt);
    const id = window.setInterval(() => {
      setRecElapsedMs(Date.now() - audioRecordingStartedAt);
    }, 500);
    return () => window.clearInterval(id);
  }, [audioRecording, audioRecordingStartedAt]);

  const isAttached = connState === 'paired';
  const targetDeviceId = attachedDeviceId || selectedDeviceId;

  const downloadImage = (dataBase64: string, prefix: string, ts: number) => {
    const a = document.createElement('a');
    a.href = `data:image/jpeg;base64,${dataBase64}`;
    a.download = `${prefix}-${ts}.jpg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleScreenshot = async () => {
    setBusy(true);
    setErrorBanner(null);
    try {
      setMediaMode('screen');
      await captureScreenshot(Math.max(streamQuality, 80), screenMaxWidth);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Screenshot capture failed');
    } finally {
      setBusy(false);
    }
  };

  const handleSnapshot = async (facingOverride?: 'back' | 'front') => {
    const targetFacing = facingOverride ?? cameraFacing;
    setBusy(true);
    setErrorBanner(null);
    try {
      setCameraFacing(targetFacing);
      setMediaMode('camera');
      await captureCameraSnapshot(targetFacing, Math.max(streamQuality, 85));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Camera snapshot failed');
    } finally {
      setBusy(false);
    }
  };

  const handleStartCamera = async () => {
    if (!client) return;
    setBusy(true);
    setErrorBanner(null);
    try {
      if (withAudio && !audioMuted) {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = audioCtxRef.current ?? new AudioCtx({ sampleRate: 16000 });
          audioCtxRef.current = ctx;
          if (ctx.state === 'suspended') {
            await ctx.resume().catch(() => {});
          }
        }
      }
      await client.call('camera.start', {
        facing: cameraFacing,
        fps: streamFps,
        quality: streamQuality,
        withAudio,
        recordMp4,
      });
      setCameraActive(true);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to start camera stream');
    } finally {
      setBusy(false);
    }
  };

  const handleStopCamera = async () => {
    if (!client) return;
    try {
      const res = await client.call<{ recording?: CameraRecordingInfo }>('camera.stop');
      if (res?.recording?.path) {
        addCameraRecording(res.recording);
      }
    } catch {
      // ignore
    } finally {
      setCameraActive(false);
    }
  };

  const handleStartLiveAudio = async () => {
    if (!client || liveAudioBusy) return;
    setLiveAudioBusy(true);
    setErrorBanner(null);
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        const ctx = audioCtxRef.current ?? new AudioCtx({ sampleRate: 16000 });
        audioCtxRef.current = ctx;
        if (ctx.state === 'suspended') {
          await ctx.resume().catch(() => {});
        }
      }
      await client.call('audio.live.start', {});
      setAudioLiveActive(true);
      setAudioMuted(false);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to start live audio stream');
    } finally {
      setLiveAudioBusy(false);
    }
  };

  const handleStopLiveAudio = async () => {
    if (!client) return;
    setLiveAudioBusy(true);
    try {
      await client.call('audio.live.stop', {});
    } catch {
      // ignore
    } finally {
      setAudioLiveActive(false);
      setAudioLevel(0);
      setLiveAudioBusy(false);
    }
  };

  const fetchMp4BlobUrl = async (rec: CameraRecordingInfo): Promise<string> => {
    if (!client) throw new Error('Device not attached');
    const chunkSize = 512 * 1024;
    let offset = 0;
    const parts: BlobPart[] = [];
    while (true) {
      const res = await client.call<{
        dataBase64: string;
        bytesRead: number;
        eof: boolean;
      }>('files.read_chunk', { path: rec.path, offset, length: chunkSize }, 30_000);
      if (res.dataBase64) {
        const bytes = base64ToUint8Array(res.dataBase64);
        parts.push(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
      }
      offset += res.bytesRead;
      if (res.eof || res.bytesRead === 0) break;
    }
    return URL.createObjectURL(new Blob(parts, { type: 'video/mp4' }));
  };

  const handlePlayMp4 = async (rec: CameraRecordingInfo) => {
    setMp4BusyPath(rec.path);
    setErrorBanner(null);
    try {
      if (mp4Player?.url) URL.revokeObjectURL(mp4Player.url);
      const url = await fetchMp4BlobUrl(rec);
      setMp4Player({ rec, url });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : `Failed to load ${rec.fileName}`);
    } finally {
      setMp4BusyPath(null);
    }
  };

  const handleDownloadMp4 = async (rec: CameraRecordingInfo) => {
    setMp4BusyPath(rec.path);
    setErrorBanner(null);
    try {
      const url = await fetchMp4BlobUrl(rec);
      const a = document.createElement('a');
      a.href = url;
      a.download = rec.fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : `Failed to download ${rec.fileName}`);
    } finally {
      setMp4BusyPath(null);
    }
  };

  const handleStartScreen = async () => {
    if (!client) return;
    setBusy(true);
    setErrorBanner(null);
    try {
      await client.call(
        'screen.start',
        { fps: streamFps, quality: streamQuality, maxWidth: screenMaxWidth },
        35_000
      );
      setScreenActive(true);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to start screen mirror');
    } finally {
      setBusy(false);
    }
  };

  const handleStopScreen = async () => {
    if (!client) return;
    try {
      await client.call('screen.stop');
    } catch {
      // ignore
    } finally {
      setScreenActive(false);
    }
  };

  const downloadAudio = (dataBase64: string, mimeType: string, ts: number) => {
    const ext = mimeType.includes('mp4') ? 'm4a' : 'audio';
    const a = document.createElement('a');
    a.href = `data:${mimeType};base64,${dataBase64}`;
    a.download = `airlink-voice-${ts}.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleStartAudio = async () => {
    setBusy(true);
    setErrorBanner(null);
    try {
      await startVoiceRecording(maxRecSec);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to start voice recording');
    } finally {
      setBusy(false);
    }
  };

  const handleStopAudio = async () => {
    setBusy(true);
    setErrorBanner(null);
    try {
      await stopVoiceRecording();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to stop voice recording');
    } finally {
      setBusy(false);
    }
  };

  const handleTimedClip = async (sec: number) => {
    setBusy(true);
    setErrorBanner(null);
    try {
      await recordVoiceClip(sec);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : `Failed ${sec}s voice clip`);
    } finally {
      setBusy(false);
    }
  };

  const activeFrame: MediaFramePayload | null = mediaMode === 'camera' ? cameraFrame : screenFrame;

  return (
    <div className="space-y-4">
      {/* Controls & Live Viewport */}
      <div className="rounded-[4px] border border-[#222B38] bg-[#11151C] p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setMediaMode('screen')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-[3px] border cursor-pointer ${
                mediaMode === 'screen'
                  ? 'border-[#45D6FF]/60 bg-[#45D6FF]/15 text-[#45D6FF]'
                  : 'border-[#222B38] bg-[#0D1015] text-[#8C96A6]'
              }`}
            >
              <Monitor className="w-3.5 h-3.5" />
              <span>Screen &amp; Screenshots</span>
            </button>
            <button
              type="button"
              onClick={() => setMediaMode('camera')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-[3px] border cursor-pointer ${
                mediaMode === 'camera'
                  ? 'border-[#34D399]/60 bg-[#34D399]/15 text-[#34D399]'
                  : 'border-[#222B38] bg-[#0D1015] text-[#8C96A6]'
              }`}
            >
              <Camera className="w-3.5 h-3.5" />
              <span>Remote Camera</span>
            </button>
            <button
              type="button"
              onClick={() => setMediaMode('audio')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-[3px] border cursor-pointer ${
                mediaMode === 'audio'
                  ? 'border-[#34D399]/60 bg-[#34D399]/15 text-[#34D399]'
                  : 'border-[#222B38] bg-[#0D1015] text-[#8C96A6]'
              }`}
            >
              <Mic className="w-3.5 h-3.5" />
              <span>Voice Recorder ({voiceRecordings.length})</span>
            </button>
            <button
              type="button"
              disabled={!isAttached || busy}
              onClick={() => void handleSnapshot('front')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[3px] border border-[#34D399]/50 bg-[#34D399]/15 text-[#34D399] hover:bg-[#34D399]/25 disabled:opacity-40 cursor-pointer"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Camera className="w-3.5 h-3.5" />}
              <span>Instant Front Photo</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
            {mediaMode !== 'audio' && (
              <>
                <label className="inline-flex items-center gap-1.5 text-[#8C96A6]">
                  <span>FPS</span>
                  <select
                    value={streamFps}
                    onChange={(e) => setStreamFps(Number(e.target.value))}
                    className="bg-[#07080B] border border-[#222B38] rounded-[3px] px-2 py-1 text-[#E8EDF4]"
                  >
                    {[1, 2, 4, 6, 8, 10].map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="inline-flex items-center gap-1.5 text-[#8C96A6]">
                  <span>Quality</span>
                  <select
                    value={streamQuality}
                    onChange={(e) => setStreamQuality(Number(e.target.value))}
                    className="bg-[#07080B] border border-[#222B38] rounded-[3px] px-2 py-1 text-[#E8EDF4]"
                  >
                    {[40, 55, 65, 80, 90].map((v) => (
                      <option key={v} value={v}>
                        {v}%
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}

            {mediaMode === 'screen' ? (
              <>
                <select
                  value={screenMaxWidth}
                  onChange={(e) => setScreenMaxWidth(Number(e.target.value))}
                  className="bg-[#07080B] border border-[#222B38] rounded-[3px] px-2 py-1 text-[#E8EDF4]"
                >
                  <option value={480}>480px</option>
                  <option value={720}>720px</option>
                  <option value={1080}>1080px</option>
                </select>
                <button
                  type="button"
                  disabled={!isAttached || busy}
                  onClick={() => void handleScreenshot()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[3px] bg-[#34D399] text-[#07080B] font-semibold disabled:opacity-40 cursor-pointer"
                >
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImageIcon className="w-3.5 h-3.5" />}
                  <span>Capture Screenshot</span>
                </button>
                {!screenActive ? (
                  <button
                    type="button"
                    disabled={!isAttached || busy}
                    onClick={() => void handleStartScreen()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[3px] border border-[#45D6FF]/50 bg-[#45D6FF]/15 text-[#45D6FF] font-semibold disabled:opacity-40 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Live Mirror</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleStopScreen()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[3px] bg-[#FF6B6B] text-[#07080B] font-semibold cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5" />
                    <span>Stop Mirror</span>
                  </button>
                )}
              </>
            ) : mediaMode === 'camera' ? (
              <>
                <select
                  value={cameraFacing}
                  onChange={(e) => setCameraFacing(e.target.value as 'back' | 'front')}
                  disabled={cameraActive}
                  className="bg-[#07080B] border border-[#222B38] rounded-[3px] px-2 py-1 text-[#E8EDF4] disabled:opacity-50"
                >
                  <option value="back">Rear Camera</option>
                  <option value="front">Front Camera</option>
                </select>
                <label className="inline-flex items-center gap-1.5 px-2 py-1 rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[#E8EDF4] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={withAudio}
                    disabled={cameraActive}
                    onChange={(e) => setWithAudio(e.target.checked)}
                    className="accent-[#34D399]"
                  />
                  <span>With Audio</span>
                </label>
                <label className="inline-flex items-center gap-1.5 px-2 py-1 rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[#E8EDF4] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={recordMp4}
                    disabled={cameraActive}
                    onChange={(e) => setRecordMp4(e.target.checked)}
                    className="accent-[#34D399]"
                  />
                  <span>Save MP4</span>
                </label>
                {cameraActive && withAudio && (
                  <button
                    type="button"
                    onClick={() => setAudioMuted((m) => !m)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[3px] border cursor-pointer ${
                      audioMuted
                        ? 'border-[#F5C451]/40 bg-[#F5C451]/10 text-[#F5C451]'
                        : 'border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF]'
                    }`}
                    title={audioMuted ? 'Unmute live audio' : 'Mute live audio'}
                  >
                    {audioMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                    <span>{audioMuted ? 'Muted' : 'Live Audio'}</span>
                  </button>
                )}
                {!cameraActive ? (
                  <button
                    type="button"
                    disabled={!isAttached || busy}
                    onClick={() => void handleStartCamera()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[3px] bg-[#34D399] text-[#07080B] font-semibold disabled:opacity-40 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Start Stream</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleStopCamera()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[3px] bg-[#FF6B6B] text-[#07080B] font-semibold cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5" />
                    <span>Stop</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={!isAttached || busy}
                  onClick={() => void handleSnapshot()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[#E8EDF4] hover:border-[#45D6FF]/50 disabled:opacity-40 cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>Snapshot</span>
                </button>
              </>
            ) : (
              <>
                {!audioLiveActive ? (
                  <button
                    type="button"
                    disabled={!isAttached || liveAudioBusy}
                    onClick={() => void handleStartLiveAudio()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[3px] bg-[#34D399] text-[#07080B] font-semibold disabled:opacity-40 cursor-pointer"
                  >
                    <Radio className="w-3.5 h-3.5" />
                    <span>{liveAudioBusy ? 'Starting...' : 'Listen Live (1-Way)'}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={liveAudioBusy}
                    onClick={() => void handleStopLiveAudio()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[3px] bg-[#FF6B6B] text-[#07080B] font-semibold cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5" />
                    <span>Stop Live Audio</span>
                  </button>
                )}
                {audioLiveActive && (
                  <button
                    type="button"
                    onClick={() => setAudioMuted((m) => !m)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[3px] border cursor-pointer ${
                      audioMuted
                        ? 'border-[#F5C451]/40 bg-[#F5C451]/10 text-[#F5C451]'
                        : 'border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF]'
                    }`}
                  >
                    {audioMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                    <span>{audioMuted ? 'Muted' : 'Speaker ON'}</span>
                  </button>
                )}
                <label className="inline-flex items-center gap-1.5 text-[#8C96A6]">
                  <span>Max</span>
                  <select
                    value={maxRecSec}
                    onChange={(e) => setMaxRecSec(Number(e.target.value))}
                    disabled={audioRecording}
                    className="bg-[#07080B] border border-[#222B38] rounded-[3px] px-2 py-1 text-[#E8EDF4]"
                  >
                    {[30, 60, 120, 180, 300].map((v) => (
                      <option key={v} value={v}>
                        {v}s
                      </option>
                    ))}
                  </select>
                </label>
                {!audioRecording ? (
                  <button
                    type="button"
                    disabled={!isAttached || busy}
                    onClick={() => void handleStartAudio()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[3px] border border-[#34D399]/50 bg-[#34D399]/15 text-[#34D399] font-semibold disabled:opacity-40 cursor-pointer"
                  >
                    <Mic className="w-3.5 h-3.5" />
                    <span>Record Clip</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleStopAudio()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[3px] bg-[#FF6B6B] text-[#07080B] font-semibold cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5" />
                    <span>Stop &amp; Save ({formatRecDuration(recElapsedMs)})</span>
                  </button>
                )}
                {[5, 15, 30].map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    disabled={!isAttached || busy || audioRecording}
                    onClick={() => void handleTimedClip(sec)}
                    className="px-2.5 py-1.5 rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[#45D6FF] hover:border-[#45D6FF]/50 disabled:opacity-40 cursor-pointer"
                  >
                    {sec}s Clip
                  </button>
                ))}
              </>
            )}
          </div>
        </div>

        {mediaMode === 'audio' ? (
          <div className="rounded-[4px] border border-[#222B38] bg-[#07080B] p-5 min-h-[220px] flex flex-col items-center justify-center gap-3.5 text-center">
            <div
              className={`w-12 h-12 rounded-full border flex items-center justify-center ${
                audioLiveActive
                  ? 'border-[#45D6FF]/60 bg-[#45D6FF]/15 text-[#45D6FF] animate-pulse'
                  : audioRecording
                    ? 'border-[#FF6B6B]/60 bg-[#FF6B6B]/15 text-[#FF8A8A] animate-pulse'
                    : 'border-[#34D399]/40 bg-[#34D399]/10 text-[#34D399]'
              }`}
            >
              {audioLiveActive || audioRecording ? <Radio className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
            </div>
            <div className="space-y-1">
              <div className="text-sm font-mono font-semibold text-[#E8EDF4]">
                {audioLiveActive
                  ? 'Live Phone Mic → AirLink Audio Stream (16 kHz PCM)'
                  : audioRecording
                    ? `Recording Microphone · ${formatRecDuration(recElapsedMs)}`
                    : busy
                      ? 'Capturing & encoding audio...'
                      : 'Phone Microphone & One-Way Audio'}
              </div>
              <p className="text-xs font-mono text-[#8C96A6] max-w-md">
                {audioLiveActive
                  ? audioMuted
                    ? 'Audio stream running from phone mic (speaker muted in browser).'
                    : 'Listening live to Android phone microphone.'
                  : audioRecording
                    ? 'Recording AAC (.m4a) clip on phone.'
                    : 'Listen live in real time or record timed AAC clips.'}
              </p>
            </div>

            {audioLiveActive && (
              <div className="w-full max-w-sm space-y-2.5 pt-1">
                <div className="space-y-1 text-[10px] font-mono">
                  <div className="flex items-center justify-between text-[#8C96A6]">
                    <span>Mic Input Level</span>
                    <span className="text-[#45D6FF] tabular-nums">{audioLevel}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-[#11151C] border border-[#222B38] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#34D399] to-[#45D6FF] transition-all duration-75"
                      style={{ width: `${audioLevel}%` }}
                    />
                  </div>
                </div>
                <div className="flex items-center gap-2 text-[10px] font-mono text-[#8C96A6]">
                  <Volume2 className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                  <input
                    type="range"
                    min={0}
                    max={200}
                    value={Math.round(audioGain * 100)}
                    onChange={(e) => setAudioGain(Number(e.target.value) / 100)}
                    className="flex-1 accent-[#34D399] cursor-pointer"
                    aria-label="Speaker volume gain"
                  />
                  <span className="w-9 text-right text-[#E8EDF4] tabular-nums">
                    {Math.round(audioGain * 100)}%
                  </span>
                </div>
              </div>
            )}
          </div>
        ) : (
        <div className="rounded-[4px] border border-[#222B38] bg-[#07080B] p-3 min-h-[300px] flex flex-col items-center justify-center gap-3">
          {activeFrame ? (
            <>
              <img
                src={`data:image/jpeg;base64,${activeFrame.dataBase64}`}
                alt={mediaMode === 'camera' ? 'Android camera feed' : 'Android screen capture'}
                className="max-h-[480px] rounded-[3px] border border-[#222B38] object-contain"
              />
              <div className="flex items-center gap-3 text-[11px] font-mono text-[#8C96A6]">
                <span>
                  {activeFrame.width}×{activeFrame.height} · {formatTime(activeFrame.ts)}
                </span>
                <button
                  type="button"
                  onClick={() => downloadImage(activeFrame.dataBase64, mediaMode, activeFrame.ts)}
                  className="inline-flex items-center gap-1 text-[#34D399] hover:underline cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>Download JPG</span>
                </button>
              </div>
            </>
          ) : (
            <div className="text-center space-y-2 text-xs font-mono text-[#8C96A6] max-w-md">
              <Laptop className="w-7 h-7 mx-auto text-[#8C96A6]/60" />
              <p>
                {mediaMode === 'screen' ? 'Screen capture & live mirror idle' : 'Remote camera idle'}
              </p>
            </div>
          )}
        </div>
        )}
      </div>

      {/* Saved Camera + Audio MP4 Recordings */}
      <div className="rounded-[4px] border border-[#222B38] bg-[#11151C] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Film className="w-4 h-4 text-[#45D6FF]" />
            <span className="text-xs font-mono uppercase tracking-wider text-[#E8EDF4]">
              Saved Video+Audio MP4 Recordings ({cameraRecordings.length})
            </span>
          </div>
        </div>

        {mp4Player && (
          <div className="rounded-[4px] border border-[#45D6FF]/40 bg-[#07080B] p-3 space-y-2">
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="text-[#45D6FF] truncate">{mp4Player.rec.fileName}</span>
              <button
                type="button"
                onClick={() => {
                  URL.revokeObjectURL(mp4Player.url);
                  setMp4Player(null);
                }}
                className="text-[#FF6B6B] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <video src={mp4Player.url} controls autoPlay className="w-full max-h-[420px] rounded-[3px]" />
          </div>
        )}

        {cameraRecordings.length === 0 ? (
          <div className="text-xs font-mono text-[#8C96A6] py-4 text-center border border-[#222B38] rounded-[3px] bg-[#0D1015]">
            No MP4 recordings saved
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {cameraRecordings.map((rec, idx) => (
              <div
                key={`${rec.id}-${idx}`}
                className="p-3 rounded-[3px] border border-[#222B38] bg-[#0D1015] flex items-center justify-between gap-3 font-mono text-xs"
              >
                <div className="min-w-0">
                  <div className="text-[#E8EDF4] font-semibold truncate">{rec.fileName}</div>
                  <div className="text-[10px] text-[#8C96A6] truncate">
                    {formatRecDuration(rec.durationMs)} · {formatBytes(rec.sizeBytes)} ·{' '}
                    {rec.hasAudio ? 'Video + Audio' : 'Video Only'} · {formatTime(rec.ts)}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={!isAttached || mp4BusyPath === rec.path}
                    onClick={() => void handlePlayMp4(rec)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[2px] border border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF] disabled:opacity-40 cursor-pointer"
                  >
                    {mp4BusyPath === rec.path ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Play className="w-3 h-3" />
                    )}
                    <span>Play</span>
                  </button>
                  <button
                    type="button"
                    disabled={!isAttached || mp4BusyPath === rec.path}
                    onClick={() => void handleDownloadMp4(rec)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[2px] border border-[#34D399]/40 bg-[#34D399]/10 text-[#34D399] disabled:opacity-40 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    <span>MP4</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* MongoDB Voice Recordings Vault */}
      <div className="rounded-[4px] border border-[#222B38] bg-[#11151C] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Mic className="w-4 h-4 text-[#34D399]" />
            <span className="text-xs font-mono uppercase tracking-wider text-[#E8EDF4]">
              Voice Recordings Vault ({voiceRecordings.length})
            </span>
          </div>
          {targetDeviceId && voiceRecordings.length > 0 && (
            <AirLinkDateDeleteControl
              deviceId={targetDeviceId}
              kind="recordings"
              label="Delete by Date"
            />
          )}
        </div>

        {voiceRecordings.length === 0 ? (
          <div className="text-xs font-mono text-[#8C96A6] py-5 text-center border border-[#222B38] rounded-[3px] bg-[#0D1015]">
            No voice recordings
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {voiceRecordings.map((rec, idx) => (
              <div
                key={rec.id || `${rec.ts}-${idx}`}
                className="p-3 rounded-[3px] border border-[#222B38] bg-[#0D1015] space-y-2"
              >
                <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                  <span className="text-[#34D399] font-semibold">
                    MIC · {formatRecDuration(rec.durationMs)} · {formatBytes(rec.sizeBytes)}
                  </span>
                  <div className="flex items-center gap-2 text-[#8C96A6]">
                    <span>{formatTime(rec.ts)}</span>
                    <button
                      type="button"
                      onClick={() => downloadAudio(rec.dataBase64, rec.mimeType || 'audio/mp4', rec.ts)}
                      title="Download audio"
                      className="hover:text-[#E8EDF4] cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <audio
                  controls
                  preload="metadata"
                  src={`data:${rec.mimeType || 'audio/mp4'};base64,${rec.dataBase64}`}
                  className="w-full h-9"
                />
              </div>
            ))}
          </div>
        )}
      </div>

      {/* MongoDB Capture & Screenshot Gallery */}
      <div className="rounded-[4px] border border-[#222B38] bg-[#11151C] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ImageIcon className="w-4 h-4 text-[#45D6FF]" />
            <span className="text-xs font-mono uppercase tracking-wider text-[#E8EDF4]">
              Captured Screenshots &amp; Snapshots ({screenshots.length})
            </span>
          </div>
          {targetDeviceId && screenshots.length > 0 && (
            <AirLinkDateDeleteControl
              deviceId={targetDeviceId}
              kind="screenshots"
              label="Delete by Date"
            />
          )}
        </div>

        {screenshots.length === 0 ? (
          <div className="text-xs font-mono text-[#8C96A6] py-6 text-center border border-[#222B38] rounded-[3px] bg-[#0D1015]">
            No captures saved
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            {screenshots.map((shot, idx) => (
              <div
                key={shot.id || `${shot.ts}-${idx}`}
                className="rounded-[3px] border border-[#222B38] bg-[#0D1015] overflow-hidden flex flex-col"
              >
                <div className="aspect-video bg-[#07080B] flex items-center justify-center overflow-hidden">
                  <img
                    src={`data:image/jpeg;base64,${shot.dataBase64}`}
                    alt={shot.kind}
                    className="w-full h-full object-contain"
                  />
                </div>
                <div className="px-2.5 py-1.5 flex items-center justify-between gap-1 text-[10px] font-mono border-t border-[#222B38]">
                  <span className={shot.kind === 'screenshot' ? 'text-[#45D6FF]' : 'text-[#34D399]'}>
                    {shot.kind === 'screenshot' ? 'SCREEN' : 'CAM'} · {formatTime(shot.ts)}
                  </span>
                  <button
                    type="button"
                    onClick={() => downloadImage(shot.dataBase64, shot.kind, shot.ts)}
                    title="Download capture"
                    className="text-[#8C96A6] hover:text-[#E8EDF4] cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
