'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckSquare,
  ChevronRight,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileCode,
  FileIcon,
  FilePlus,
  FileText,
  Film,
  Folder,
  FolderPlus,
  Grid,
  HardDrive,
  Info,
  List,
  Loader2,
  MessageCircle,
  Move,
  Music,
  PackageCheck,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  RotateCw,
  Save,
  Search,
  Share2,
  Square,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { arrayBufferToBase64, base64ToUint8Array, type DeviceLinkClient } from '@/lib/deviceLink/client';
import type {
  DeviceFileEntry,
  FileStatResult,
  FileThumbnailBatchResult,
  FileThumbnailResult,
  StorageRootEntry,
} from '@/lib/deviceLink/protocol';
import { formatBytes, formatTime } from './airlinkHelpers';

interface AirLinkFileExplorerProps {
  client: DeviceLinkClient | null;
  isAttached: boolean;
  currentPath: string;
  parentPath: string | null;
  rootPath: string;
  storageRoots: StorageRootEntry[];
  fileEntries: DeviceFileEntry[];
  filesBusy: boolean;
  loadDirectory: (targetPath?: string) => Promise<void>;
  setErrorBanner: (msg: string | null) => void;
  notify: (msg: string, tone?: 'ok' | 'info') => void;
}

type FileCategory = 'dir' | 'image' | 'video' | 'audio' | 'pdf' | 'apk' | 'text' | 'archive' | 'binary';
type SortField = 'name' | 'size' | 'modifiedAt' | 'type';

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'ico', 'avif']);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mkv', 'mov', '3gp', 'm4v', 'avi']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac', 'opus', 'amr']);
const TEXT_EXTS = new Set([
  'txt', 'md', 'json', 'xml', 'html', 'htm', 'css', 'scss', 'js', 'jsx', 'ts', 'tsx',
  'py', 'sh', 'bash', 'zsh', 'kt', 'kts', 'java', 'c', 'cpp', 'h', 'rs', 'go', 'rb',
  'php', 'sql', 'yaml', 'yml', 'toml', 'ini', 'conf', 'cfg', 'prop', 'properties',
  'env', 'log', 'csv', 'tsv', 'gradle', 'gitignore', 'srt', 'vtt',
]);
const ARCHIVE_EXTS = new Set(['zip', 'tar', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar', 'jar']);
const THUMB_EXTS = new Set([
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp',
  'mp4', 'mkv', 'webm', 'mov', '3gp', 'avi',
  'pdf', 'apk',
]);

function getExt(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx > 0 ? name.slice(idx + 1).toLowerCase() : '';
}

function classifyEntry(entry: DeviceFileEntry): FileCategory {
  if (entry.isDir) return 'dir';
  const ext = getExt(entry.name);
  const mime = (entry.mime || '').toLowerCase();
  if (mime.startsWith('image/') || IMAGE_EXTS.has(ext)) return 'image';
  if (mime.startsWith('video/') || VIDEO_EXTS.has(ext)) return 'video';
  if (mime.startsWith('audio/') || AUDIO_EXTS.has(ext)) return 'audio';
  if (mime === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (ext === 'apk' || mime === 'application/vnd.android.package-archive') return 'apk';
  if (mime.startsWith('text/') || mime === 'application/json' || mime === 'application/xml' || TEXT_EXTS.has(ext)) {
    return 'text';
  }
  if (ARCHIVE_EXTS.has(ext)) return 'archive';
  return 'binary';
}

function supportsThumbnail(entry: DeviceFileEntry): boolean {
  if (entry.isDir) return false;
  const cat = classifyEntry(entry);
  if (cat === 'image' || cat === 'video' || cat === 'pdf' || cat === 'apk') return true;
  return THUMB_EXTS.has(getExt(entry.name));
}

function formatHexDump(bytes: Uint8Array): string {
  const lines: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 16) {
    const slice = bytes.subarray(offset, offset + 16);
    const hex = Array.from(slice)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join(' ')
      .padEnd(47, ' ');
    const ascii = Array.from(slice)
      .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.'))
      .join('');
    lines.push(`${offset.toString(16).padStart(6, '0')}  ${hex}  |${ascii}|`);
  }
  return lines.join('\n');
}

export const AirLinkFileExplorer: React.FC<AirLinkFileExplorerProps> = ({
  client,
  isAttached,
  currentPath,
  parentPath,
  rootPath,
  storageRoots,
  fileEntries,
  filesBusy,
  loadDirectory,
  setErrorBanner,
  notify,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const thumbCacheRef = useRef<Map<string, string>>(new Map());
  const thumbInFlightRef = useRef<Set<string>>(new Set());
  const nearViewportPathsRef = useRef<Set<string>>(new Set());
  const thumbObserverRef = useRef<IntersectionObserver | null>(null);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const batchSupportRef = useRef<boolean | null>(null);
  const thumbWorkerActiveRef = useRef(false);
  const clientRef = useRef(client);
  const isAttachedRef = useRef(isAttached);
  clientRef.current = client;
  isAttachedRef.current = isAttached;

  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [sortBy, setSortBy] = useState<SortField>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [showHidden, setShowHidden] = useState(false);
  const [fileFilter, setFileFilter] = useState('');
  const [searchMode, setSearchMode] = useState(false);
  const [searchBusy, setSearchBusy] = useState(false);
  const [searchResults, setSearchResults] = useState<DeviceFileEntry[] | null>(null);

  const [navHistory, setNavHistory] = useState<string[]>([]);
  const [navIndex, setNavIndex] = useState(-1);
  const [editingPath, setEditingPath] = useState(false);
  const [pathDraft, setPathDraft] = useState(currentPath);

  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [dragOver, setDragOver] = useState(false);
  const [transferStatus, setTransferStatus] = useState<string | null>(null);
  const shareInputRef = useRef<HTMLInputElement | null>(null);

  type UploadJob = {
    id: string;
    file: File;
    destPath: string;
    openOnPhone: boolean;
    offset: number;
    status: 'queued' | 'uploading' | 'paused' | 'done' | 'error' | 'cancelled';
    error?: string;
  };
  const [uploadQueue, setUploadQueue] = useState<UploadJob[]>([]);
  const uploadQueueRef = useRef<UploadJob[]>([]);
  uploadQueueRef.current = uploadQueue;
  const uploadLoopRunningRef = useRef(false);

  // Create folder / file
  const [createMode, setCreateMode] = useState<'folder' | 'file' | null>(null);
  const [createName, setCreateName] = useState('');

  // Rename / Copy / Move modal
  const [actionModal, setActionModal] = useState<{
    mode: 'rename' | 'copy' | 'move';
    entry: DeviceFileEntry;
    value: string;
  } | null>(null);

  // Stat modal
  const [statModal, setStatModal] = useState<FileStatResult | null>(null);
  const [statBusy, setStatBusy] = useState(false);

  // Thumbnail state tick & incremental viewport window
  const [thumbVersion, setThumbVersion] = useState(0);
  const [visibleCount, setVisibleCount] = useState(96);

  // File viewer state
  const [viewerEntry, setViewerEntry] = useState<DeviceFileEntry | null>(null);
  const [viewerBusy, setViewerBusy] = useState(false);
  const [viewerProgress, setViewerProgress] = useState(0);
  const [viewerBlobUrl, setViewerBlobUrl] = useState<string | null>(null);
  const [viewerText, setViewerText] = useState<string | null>(null);
  const [viewerHex, setViewerHex] = useState<string | null>(null);
  const [viewerTruncated, setViewerTruncated] = useState(false);
  const [viewerEditing, setViewerEditing] = useState(false);
  const [viewerSaving, setViewerSaving] = useState(false);
  const [imageZoom, setImageZoom] = useState(1);
  const [imageRotate, setImageRotate] = useState(0);

  useEffect(() => {
    setPathDraft(currentPath);
    setSelectedPaths(new Set());
    if (!currentPath) return;
    setNavHistory((prev) => {
      if (prev[navIndex] === currentPath) return prev;
      const trimmed = prev.slice(0, navIndex + 1);
      const next = [...trimmed, currentPath].slice(-30);
      setNavIndex(next.length - 1);
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPath]);

  const navigateTo = useCallback(
    async (targetPath: string) => {
      setSearchResults(null);
      setSearchMode(false);
      await loadDirectory(targetPath);
    },
    [loadDirectory]
  );

  const navigateHistory = async (delta: number) => {
    const nextIdx = navIndex + delta;
    if (nextIdx < 0 || nextIdx >= navHistory.length) return;
    setNavIndex(nextIdx);
    setSearchResults(null);
    setSearchMode(false);
    await loadDirectory(navHistory[nextIdx]);
  };

  const activeEntries = useMemo(() => {
    const base = searchResults ?? fileEntries;
    const q = fileFilter.trim().toLowerCase();
    const filtered = base.filter((e) => {
      if (!showHidden && (e.isHidden || e.name.startsWith('.'))) return false;
      if (!searchResults && q && !e.name.toLowerCase().includes(q)) return false;
      return true;
    });
    return [...filtered].sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      let cmp = 0;
      if (sortBy === 'name') cmp = a.name.localeCompare(b.name);
      else if (sortBy === 'size') cmp = a.size - b.size;
      else if (sortBy === 'modifiedAt') cmp = (a.modifiedAt || 0) - (b.modifiedAt || 0);
      else if (sortBy === 'type') cmp = getExt(a.name).localeCompare(getExt(b.name)) || a.name.localeCompare(b.name);
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [fileEntries, fileFilter, searchResults, showHidden, sortBy, sortDir]);

  useEffect(() => {
    setVisibleCount(96);
  }, [currentPath, fileFilter, sortBy, sortDir, showHidden, searchResults]);

  const visibleEntries = useMemo(
    () => activeEntries.slice(0, visibleCount),
    [activeEntries, visibleCount]
  );

  const visibleEntriesRef = useRef(visibleEntries);
  visibleEntriesRef.current = visibleEntries;

  // Auto-expand rendered window as user scrolls near bottom
  useEffect(() => {
    const el = loadMoreRef.current;
    if (!el || visibleCount >= activeEntries.length) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleCount((c) => Math.min(activeEntries.length, c + 96));
        }
      },
      { rootMargin: '300px 0px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [activeEntries.length, visibleCount]);

  const pumpThumbnails = useCallback(async () => {
    if (thumbWorkerActiveRef.current) return;
    const activeClient = clientRef.current;
    if (!activeClient || !isAttachedRef.current) return;
    thumbWorkerActiveRef.current = true;
    try {
      while (clientRef.current && isAttachedRef.current) {
        const list = visibleEntriesRef.current;
        const prioritized: DeviceFileEntry[] = [];
        const rest: DeviceFileEntry[] = [];
        for (const e of list) {
          if (!supportsThumbnail(e)) continue;
          const cacheKey = `${e.path}:${e.modifiedAt}:${e.size}`;
          if (thumbCacheRef.current.has(cacheKey) || thumbInFlightRef.current.has(cacheKey)) continue;
          if (nearViewportPathsRef.current.has(e.path)) prioritized.push(e);
          else rest.push(e);
        }
        const queue = prioritized.length > 0 ? prioritized : rest;
        if (queue.length === 0) break;

        const batch = queue.slice(0, batchSupportRef.current === false ? 2 : 8);
        for (const e of batch) {
          thumbInFlightRef.current.add(`${e.path}:${e.modifiedAt}:${e.size}`);
        }

        try {
          if (batchSupportRef.current !== false) {
            const res = await clientRef.current.call<FileThumbnailBatchResult>(
              'files.thumbnails_batch',
              { paths: batch.map((b) => b.path), maxSize: 144 },
              25_000
            );
            batchSupportRef.current = true;
            const returned = new Map<string, FileThumbnailResult>();
            for (const item of res?.thumbnails ?? []) {
              returned.set(item.path, item);
            }
            for (const e of batch) {
              const cacheKey = `${e.path}:${e.modifiedAt}:${e.size}`;
              const hit = returned.get(e.path);
              if (hit?.dataBase64) {
                thumbCacheRef.current.set(cacheKey, `data:${hit.mime || 'image/jpeg'};base64,${hit.dataBase64}`);
              } else {
                thumbCacheRef.current.set(cacheKey, '');
              }
            }
            setThumbVersion((v) => v + 1);
          } else {
            await Promise.all(
              batch.map(async (e) => {
                const cacheKey = `${e.path}:${e.modifiedAt}:${e.size}`;
                try {
                  const res = await clientRef.current!.call<FileThumbnailResult>(
                    'files.thumbnail',
                    { path: e.path, maxSize: 144 },
                    18_000
                  );
                  if (res?.dataBase64) {
                    thumbCacheRef.current.set(cacheKey, `data:${res.mime || 'image/jpeg'};base64,${res.dataBase64}`);
                    setThumbVersion((v) => v + 1);
                  } else {
                    thumbCacheRef.current.set(cacheKey, '');
                  }
                } catch (err) {
                  const msg = err instanceof Error ? err.message : '';
                  if (msg.includes('No thumbnail') || msg.includes('not readable')) {
                    thumbCacheRef.current.set(cacheKey, '');
                  }
                }
              })
            );
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : '';
          if (msg.includes('Unknown RPC method') || msg.includes('files.thumbnails_batch')) {
            batchSupportRef.current = false;
          } else {
            // Transient timeout/network issue: release inFlight without poisoning cache, pause briefly
            await new Promise((r) => setTimeout(r, 800));
            if (!isAttachedRef.current) break;
          }
        } finally {
          for (const e of batch) {
            thumbInFlightRef.current.delete(`${e.path}:${e.modifiedAt}:${e.size}`);
          }
        }
      }
    } finally {
      thumbWorkerActiveRef.current = false;
    }
  }, []);

  // Viewport observer so scrolled-to previews always load and never stop
  useEffect(() => {
    const obs = new IntersectionObserver(
      (entries) => {
        let added = false;
        for (const entry of entries) {
          const p = (entry.target as HTMLElement).dataset.thumbPath;
          if (!p) continue;
          if (entry.isIntersecting) {
            if (!nearViewportPathsRef.current.has(p)) {
              nearViewportPathsRef.current.add(p);
              added = true;
            }
          }
        }
        if (added) void pumpThumbnails();
      },
      { rootMargin: '450px 0px' }
    );
    thumbObserverRef.current = obs;
    return () => {
      obs.disconnect();
      thumbObserverRef.current = null;
    };
  }, [pumpThumbnails]);

  const registerThumbTarget = useCallback((path: string, el: HTMLElement | null) => {
    if (!el) return;
    if (el.dataset.thumbPath === path) return;
    el.dataset.thumbPath = path;
    thumbObserverRef.current?.observe(el);
  }, []);

  useEffect(() => {
    if (!client || !isAttached) return;
    // Seed initial visible batch immediately and start uncapped thumbnail worker
    let seeded = 0;
    for (const e of visibleEntries) {
      if (supportsThumbnail(e)) {
        nearViewportPathsRef.current.add(e.path);
        seeded += 1;
        if (seeded >= 24) break;
      }
    }
    void pumpThumbnails();
  }, [visibleEntries, client, isAttached, pumpThumbnails]);

  const getThumbUrl = (entry: DeviceFileEntry): string | null => {
    void thumbVersion;
    const cacheKey = `${entry.path}:${entry.modifiedAt}:${entry.size}`;
    const val = thumbCacheRef.current.get(cacheKey);
    return val ? val : null;
  };

  const readFileBytes = async (
    entry: DeviceFileEntry,
    maxBytes = Infinity,
    onProgress?: (pct: number) => void
  ): Promise<{ bytes: Uint8Array; truncated: boolean }> => {
    if (!client) throw new Error('Device not attached');
    const chunkSize = 512 * 1024;
    const knownTotal = entry.size > 0 ? entry.size : 0;
    const targetLimit = Number.isFinite(maxBytes) ? (knownTotal > 0 ? Math.min(knownTotal, maxBytes) : maxBytes) : knownTotal;

    // Fast pipelined parallel read when file size is known and > 1 chunk
    if (targetLimit > chunkSize) {
      const totalChunks = Math.ceil(targetLimit / chunkSize);
      const buffers = new Array<Uint8Array | null>(totalChunks).fill(null);
      let nextIdx = 0;
      let completedBytes = 0;
      let hitEof = false;
      const concurrency = Math.min(3, totalChunks);

      const worker = async () => {
        while (!hitEof) {
          const idx = nextIdx++;
          if (idx >= totalChunks) break;
          const offset = idx * chunkSize;
          const toRead = Math.min(chunkSize, targetLimit - offset);
          if (toRead <= 0) break;
          const res = await client.call<{
            dataBase64: string;
            bytesRead: number;
            totalSize: number;
            eof: boolean;
          }>('files.read_chunk', { path: entry.path, offset, length: toRead }, 30_000);
          if (res.dataBase64) {
            const arr = base64ToUint8Array(res.dataBase64);
            buffers[idx] = arr;
            completedBytes += arr.length;
          }
          if (onProgress && targetLimit > 0) {
            onProgress(Math.min(100, Math.round((completedBytes / targetLimit) * 100)));
          }
          if (res.eof || res.bytesRead === 0) {
            hitEof = true;
          }
        }
      };

      await Promise.all(Array.from({ length: concurrency }, () => worker()));
      const actualTotal = buffers.reduce((sum, b) => sum + (b ? b.length : 0), 0);
      const merged = new Uint8Array(actualTotal);
      let pos = 0;
      for (const b of buffers) {
        if (!b) continue;
        merged.set(b, pos);
        pos += b.length;
      }
      const truncated = Number.isFinite(maxBytes) && knownTotal > maxBytes;
      return { bytes: merged, truncated };
    }

    let offset = 0;
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    let truncated = false;

    while (true) {
      const toRead = Number.isFinite(maxBytes) ? Math.min(chunkSize, maxBytes - totalBytes) : chunkSize;
      if (toRead <= 0) {
        truncated = true;
        break;
      }
      const res = await client.call<{
        dataBase64: string;
        bytesRead: number;
        totalSize: number;
        eof: boolean;
      }>('files.read_chunk', { path: entry.path, offset, length: toRead }, 30_000);

      if (res.dataBase64) {
        const arr = base64ToUint8Array(res.dataBase64);
        chunks.push(arr);
        totalBytes += arr.length;
      }
      offset += res.bytesRead;
      if (onProgress) {
        const denom = Number.isFinite(maxBytes) ? Math.min(res.totalSize || maxBytes, maxBytes) : res.totalSize;
        onProgress(denom > 0 ? Math.min(100, Math.round((offset / denom) * 100)) : 100);
      }
      if (res.eof || res.bytesRead === 0) break;
      if (totalBytes >= maxBytes) {
        truncated = offset < (res.totalSize || Infinity);
        break;
      }
    }

    const merged = new Uint8Array(totalBytes);
    let pos = 0;
    for (const c of chunks) {
      merged.set(c, pos);
      pos += c.length;
    }
    return { bytes: merged, truncated };
  };

  const handleDownloadFile = async (entry: DeviceFileEntry) => {
    if (!client) return;
    setErrorBanner(null);
    try {
      setTransferStatus(`Downloading ${entry.name}...`);
      const { bytes } = await readFileBytes(entry, Infinity, (pct) => {
        setTransferStatus(`Downloading ${entry.name} (${pct}%)`);
      });
      const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      const blob = new Blob([buf], { type: entry.mime || 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = entry.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notify(`Downloaded ${entry.name}`, 'ok');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : `Failed to download ${entry.name}`);
    } finally {
      setTransferStatus(null);
    }
  };

  const pumpUploadQueue = useCallback(async () => {
    if (!client || uploadLoopRunningRef.current) return;
    uploadLoopRunningRef.current = true;
    const chunkSize = 192 * 1024;
    let uploadedAny = false;
    try {
      while (true) {
        const nextJob = uploadQueueRef.current.find((j) => j.status === 'queued');
        if (!nextJob) break;

        setUploadQueue((prev) =>
          prev.map((j) => (j.id === nextJob.id ? { ...j, status: 'uploading', error: undefined } : j))
        );

        try {
          let offset = nextJob.offset;
          const file = nextJob.file;
          if (file.size === 0) {
            await client.call('files.write_chunk', {
              path: nextJob.destPath,
              offset: 0,
              dataBase64: '',
              truncate: true,
              finish: true,
            });
          } else {
            while (offset < file.size) {
              const liveState = uploadQueueRef.current.find((j) => j.id === nextJob.id)?.status;
              if (liveState === 'paused' || liveState === 'cancelled') break;

              const slice = file.slice(offset, offset + chunkSize);
              const buf = await slice.arrayBuffer();
              const nextOffset = offset + slice.size;
              await client.call('files.write_chunk', {
                path: nextJob.destPath,
                offset,
                dataBase64: arrayBufferToBase64(buf),
                truncate: offset === 0,
                finish: nextOffset >= file.size,
              });
              offset = nextOffset;
              setUploadQueue((prev) =>
                prev.map((j) => (j.id === nextJob.id ? { ...j, offset } : j))
              );
            }
          }

          const postState = uploadQueueRef.current.find((j) => j.id === nextJob.id)?.status;
          if (postState === 'paused' || postState === 'cancelled') continue;

          setUploadQueue((prev) =>
            prev.map((j) => (j.id === nextJob.id ? { ...j, status: 'done', offset: file.size } : j))
          );
          uploadedAny = true;
          notify(`Uploaded ${file.name}`, 'ok');

          if (nextJob.openOnPhone) {
            try {
              await client.call('files.open_on_phone', { path: nextJob.destPath });
              notify(`Opened ${file.name} on phone`, 'ok');
            } catch (err) {
              setErrorBanner(err instanceof Error ? err.message : `Uploaded, but failed to open ${file.name} on phone`);
            }
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Upload failed';
          setUploadQueue((prev) =>
            prev.map((j) => (j.id === nextJob.id ? { ...j, status: 'error', error: msg } : j))
          );
        }
      }
      if (uploadedAny) {
        await loadDirectory(currentPath);
      }
    } finally {
      uploadLoopRunningRef.current = false;
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (shareInputRef.current) shareInputRef.current.value = '';
    }
  }, [client, currentPath, loadDirectory, notify, setErrorBanner]);

  const handleUploadFiles = (files: FileList | File[] | null, openOnPhone = false) => {
    if (!client || !files || files.length === 0) return;
    setErrorBanner(null);
    const baseDir = currentPath.replace(/\/+$/, '');
    const added: UploadJob[] = Array.from(files).map((file, i) => ({
      id: `${Date.now()}-${i}-${file.name}`,
      file,
      destPath: `${baseDir}/${file.name}`,
      openOnPhone,
      offset: 0,
      status: 'queued',
    }));
    setUploadQueue((prev) => [...prev, ...added]);
    window.setTimeout(() => void pumpUploadQueue(), 10);
  };

  const handleOpenOnPhone = async (entry: DeviceFileEntry) => {
    if (!client || entry.isDir) return;
    setErrorBanner(null);
    try {
      await client.call('files.open_on_phone', { path: entry.path });
      notify(`Opened ${entry.name} on phone`, 'ok');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : `Failed to open ${entry.name} on phone`);
    }
  };

  const handleSendToWhatsApp = async (entry: DeviceFileEntry) => {
    if (!client || entry.isDir) return;
    setErrorBanner(null);
    try {
      await client.call('whatsapp.share_file', { path: entry.path });
      notify(`Opened WhatsApp share sheet for ${entry.name}`, 'ok');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : `Failed to share ${entry.name} to WhatsApp`);
    }
  };

  const handleInstallApkFromExplorer = async (entry: DeviceFileEntry) => {
    if (!client || entry.isDir) return;
    setErrorBanner(null);
    try {
      const res = await client.call<{ ok?: boolean; message?: string }>('apps.install_apk', {
        path: entry.path,
      });
      notify(res?.message || `Opened installer for ${entry.name}`, res?.ok ? 'ok' : 'info');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : `Failed to install ${entry.name}`);
    }
  };

  const closeViewer = useCallback(() => {
    if (viewerBlobUrl) URL.revokeObjectURL(viewerBlobUrl);
    setViewerEntry(null);
    setViewerBlobUrl(null);
    setViewerText(null);
    setViewerHex(null);
    setViewerTruncated(false);
    setViewerEditing(false);
    setImageZoom(1);
    setImageRotate(0);
  }, [viewerBlobUrl]);

  const openViewer = async (entry: DeviceFileEntry) => {
    if (!client || entry.isDir) return;
    closeViewer();
    setViewerEntry(entry);
    setViewerBusy(true);
    setViewerProgress(0);
    setErrorBanner(null);

    const cat = classifyEntry(entry);
    const maxBytes =
      cat === 'text' ? 2 * 1024 * 1024
      : cat === 'binary' || cat === 'apk' || cat === 'archive' ? 16 * 1024
      : 40 * 1024 * 1024;

    try {
      const { bytes, truncated } = await readFileBytes(entry, maxBytes, setViewerProgress);
      setViewerTruncated(truncated);

      if (cat === 'text') {
        setViewerText(new TextDecoder('utf-8', { fatal: false }).decode(bytes));
      } else if (cat === 'image' || cat === 'video' || cat === 'audio' || cat === 'pdf') {
        const mime =
          entry.mime ||
          (cat === 'pdf'
            ? 'application/pdf'
            : cat === 'image'
              ? `image/${getExt(entry.name) === 'svg' ? 'svg+xml' : getExt(entry.name) || 'png'}`
              : cat === 'video'
                ? `video/${getExt(entry.name) || 'mp4'}`
                : `audio/${getExt(entry.name) || 'mpeg'}`);
        const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        setViewerBlobUrl(URL.createObjectURL(new Blob([buf], { type: mime })));
      } else {
        setViewerHex(formatHexDump(bytes));
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : `Failed to open ${entry.name}`);
      setViewerEntry(null);
    } finally {
      setViewerBusy(false);
    }
  };

  const handleSaveViewerText = async () => {
    if (!client || !viewerEntry || viewerText === null) return;
    setViewerSaving(true);
    try {
      const encoded = new TextEncoder().encode(viewerText);
      const chunkSize = 192 * 1024;
      if (encoded.length === 0) {
        await client.call('files.write_chunk', {
          path: viewerEntry.path,
          offset: 0,
          dataBase64: '',
          truncate: true,
          finish: true,
        });
      } else {
        for (let offset = 0; offset < encoded.length; offset += chunkSize) {
          const slice = encoded.subarray(offset, offset + chunkSize);
          const buf = slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength) as ArrayBuffer;
          await client.call('files.write_chunk', {
            path: viewerEntry.path,
            offset,
            dataBase64: arrayBufferToBase64(buf),
            truncate: offset === 0,
            finish: offset + slice.length >= encoded.length,
          });
        }
      }
      setViewerEditing(false);
      notify(`Saved ${viewerEntry.name}`, 'ok');
      await loadDirectory(currentPath);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : `Failed to save ${viewerEntry.name}`);
    } finally {
      setViewerSaving(false);
    }
  };

  const handleCreate = async () => {
    const clean = createName.trim().replace(/[/\\]/g, '');
    if (!client || !clean || !createMode) return;
    const targetPath = `${currentPath.replace(/\/+$/, '')}/${clean}`;
    try {
      if (createMode === 'folder') {
        await client.call('files.mkdir', { path: targetPath });
        notify(`Created folder ${clean}`, 'ok');
      } else {
        await client.call('files.write_chunk', {
          path: targetPath,
          offset: 0,
          dataBase64: '',
          truncate: true,
          finish: true,
        });
        notify(`Created file ${clean}`, 'ok');
      }
      setCreateName('');
      setCreateMode(null);
      await loadDirectory(currentPath);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : `Failed to create ${clean}`);
    }
  };

  const handleDeleteEntries = async (entries: DeviceFileEntry[]) => {
    if (!client || entries.length === 0) return;
    try {
      for (const entry of entries) {
        await client.call('files.delete', { path: entry.path });
      }
      notify(`Deleted ${entries.length} item${entries.length > 1 ? 's' : ''}`, 'info');
      setSelectedPaths(new Set());
      if (viewerEntry && entries.some((e) => e.path === viewerEntry.path)) closeViewer();
      await loadDirectory(currentPath);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Delete failed');
    }
  };

  const handleActionSubmit = async () => {
    if (!client || !actionModal) return;
    const { mode, entry, value } = actionModal;
    const trimmed = value.trim();
    if (!trimmed) return;
    try {
      if (mode === 'rename') {
        await client.call('files.rename', { path: entry.path, newName: trimmed });
        notify(`Renamed to ${trimmed}`, 'ok');
      } else if (mode === 'copy') {
        await client.call('files.copy', { src: entry.path, dest: trimmed });
        notify(`Copied to ${trimmed}`, 'ok');
      } else {
        await client.call('files.move', { src: entry.path, dest: trimmed });
        notify(`Moved to ${trimmed}`, 'ok');
      }
      setActionModal(null);
      await loadDirectory(currentPath);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : `Failed to ${mode}`);
    }
  };

  const handleInspectStat = async (entry: DeviceFileEntry) => {
    if (!client) return;
    setStatBusy(true);
    try {
      const res = await client.call<FileStatResult>('files.stat', { path: entry.path }, 15_000);
      setStatModal(res);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to read file metadata');
    } finally {
      setStatBusy(false);
    }
  };

  const handleOpenSystemFilesUi = async (targetPath?: string) => {
    if (!client || !isAttached) return;
    setErrorBanner(null);
    try {
      const res = await client.call<{
        launched: boolean;
        packageName?: string;
        targetPath?: string;
      }>('files.open_system_ui', { path: targetPath ?? '' }, 15_000);
      notify(
        `Opened System Files (${res.targetPath || '/'}) on device${res.packageName ? ` via ${res.packageName}` : ''}`,
        'ok'
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to launch System Files UI on device');
    }
  };

  const isRestrictedAndroidDir = useMemo(() => {
    const normalized = currentPath.replace(/\/+$/, '');
    return (
      normalized.endsWith('/Android/data') ||
      normalized.includes('/Android/data/') ||
      normalized.endsWith('/Android/obb') ||
      normalized.includes('/Android/obb/')
    );
  }, [currentPath]);

  const handleRecursiveSearch = async () => {
    if (!client || !fileFilter.trim()) {
      setSearchResults(null);
      return;
    }
    setSearchBusy(true);
    setErrorBanner(null);
    try {
      const res = await client.call<{ entries: DeviceFileEntry[] }>(
        'files.search',
        { path: currentPath, query: fileFilter.trim(), maxResults: 150 },
        15_000
      );
      setSearchResults(res.entries ?? []);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Search failed');
    } finally {
      setSearchBusy(false);
    }
  };

  const breadcrumbs = useMemo(() => {
    const clean = currentPath.replace(/\/+$/, '') || '/';
    if (clean === '/') return [{ label: '/', path: '/' }];
    const parts = clean.split('/').filter(Boolean);
    return [
      { label: '/', path: '/' },
      ...parts.map((part, i) => ({
        label: part,
        path: `/${parts.slice(0, i + 1).join('/')}`,
      })),
    ];
  }, [currentPath]);

  const quickShortcuts = useMemo(
    () => [
      { label: 'Download', path: `${rootPath}/Download` },
      { label: 'DCIM', path: `${rootPath}/DCIM` },
      { label: 'Pictures', path: `${rootPath}/Pictures` },
      { label: 'Movies', path: `${rootPath}/Movies` },
      { label: 'Music', path: `${rootPath}/Music` },
      { label: 'Documents', path: `${rootPath}/Documents` },
      { label: 'Android/data', path: `${rootPath}/Android/data` },
      { label: 'Android/obb', path: `${rootPath}/Android/obb` },
      { label: 'WhatsApp', path: `${rootPath}/Android/media/com.whatsapp/WhatsApp/Media` },
    ],
    [rootPath]
  );

  const toggleSelected = (path: string) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const selectedEntries = useMemo(
    () => activeEntries.filter((e) => selectedPaths.has(e.path)),
    [activeEntries, selectedPaths]
  );

  const galleryEntries = useMemo(
    () => activeEntries.filter((e) => !e.isDir && classifyEntry(e) === 'image'),
    [activeEntries]
  );

  const renderPreviewBadge = (entry: DeviceFileEntry, size: 'sm' | 'lg') => {
    const cat = classifyEntry(entry);
    const thumb = getThumbUrl(entry);
    if (thumb) {
      return (
        <div
          className={`relative overflow-hidden rounded-[3px] border border-[#222B38] bg-[#07080B] shrink-0 ${
            size === 'lg' ? 'w-full h-28' : 'w-9 h-9'
          }`}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={thumb}
            alt={entry.name}
            loading="lazy"
            className="w-full h-full object-cover"
          />
          {cat === 'video' && (
            <span className="absolute inset-0 flex items-center justify-center bg-black/35">
              <Play className="w-4 h-4 text-white fill-white/90" />
            </span>
          )}
        </div>
      );
    }

    const iconCls = size === 'lg' ? 'w-9 h-9' : 'w-4 h-4';
    const boxCls =
      size === 'lg'
        ? 'w-full h-28 rounded-[3px] border border-[#222B38] bg-[#0D1015] flex flex-col items-center justify-center gap-1.5'
        : 'w-9 h-9 rounded-[3px] border border-[#222B38] bg-[#0D1015] flex items-center justify-center shrink-0';

    let icon = <FileIcon className={`${iconCls} text-[#8C96A6]`} />;
    let badge = getExt(entry.name).toUpperCase().slice(0, 5);
    if (cat === 'dir') {
      icon = <Folder className={`${iconCls} text-[#45D6FF]`} />;
      badge = 'DIR';
    } else if (cat === 'video') {
      icon = <Film className={`${iconCls} text-[#F5C451]`} />;
    } else if (cat === 'audio') {
      icon = <Music className={`${iconCls} text-[#C084FC]`} />;
    } else if (cat === 'text') {
      icon = <FileCode className={`${iconCls} text-[#34D399]`} />;
    } else if (cat === 'pdf') {
      icon = <FileText className={`${iconCls} text-[#FF6B6B]`} />;
    } else if (cat === 'archive') {
      icon = <Archive className={`${iconCls} text-[#F5C451]`} />;
    }

    return (
      <div className={boxCls}>
        {icon}
        {size === 'lg' && badge && (
          <span className="text-[9px] font-mono uppercase tracking-wider text-[#8C96A6]">{badge}</span>
        )}
      </div>
    );
  };

  return (
    <div
      className={`rounded-[4px] border bg-[#11151C] p-4 space-y-3 transition-colors ${
        dragOver ? 'border-[#34D399] bg-[#34D399]/5' : 'border-[#222B38]'
      }`}
      onDragOver={(e) => {
        e.preventDefault();
        if (isAttached) setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        if (isAttached && e.dataTransfer.files?.length) {
          void handleUploadFiles(e.dataTransfer.files);
        }
      }}
    >
      {/* Storage Roots + Quick Shortcuts */}
      <div className="flex flex-wrap items-center gap-1.5">
        {storageRoots.map((rt, idx) => (
          <button
            key={`${rt.path}-${idx}`}
            type="button"
            disabled={!isAttached}
            onClick={() => void navigateTo(rt.path)}
            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-mono rounded-[3px] border cursor-pointer disabled:opacity-40 ${
              currentPath === rt.path
                ? 'border-[#34D399]/60 bg-[#34D399]/15 text-[#34D399]'
                : 'border-[#45D6FF]/30 bg-[#0D1015] text-[#45D6FF] hover:border-[#45D6FF]/60'
            }`}
          >
            <HardDrive className="w-3 h-3" />
            <span>{rt.label}</span>
          </button>
        ))}
        {quickShortcuts.map((shortcut) => (
          <button
            key={shortcut.label}
            type="button"
            disabled={!isAttached}
            onClick={() => void navigateTo(shortcut.path)}
            className={`px-2 py-1 text-[11px] font-mono rounded-[3px] border cursor-pointer disabled:opacity-40 ${
              currentPath === shortcut.path
                ? 'border-[#34D399]/50 bg-[#34D399]/10 text-[#34D399]'
                : 'border-[#222B38] bg-[#0D1015] text-[#8C96A6] hover:text-[#E8EDF4]'
            }`}
          >
            {shortcut.label}
          </button>
        ))}
        <button
          type="button"
          disabled={!isAttached}
          onClick={() => void handleOpenSystemFilesUi(isRestrictedAndroidDir ? currentPath : '')}
          title="Launch Android's built-in DocumentsUI file manager on the device (allows on-device Android/data & Android/obb access on Android 13+)"
          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-mono rounded-[3px] border border-[#45D6FF]/35 bg-[#0D1015] text-[#45D6FF] hover:border-[#45D6FF]/70 cursor-pointer disabled:opacity-40"
        >
          <ExternalLink className="w-3 h-3" />
          <span>System Files</span>
        </button>
      </div>

      {/* Navigation + Breadcrumbs + Action Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center gap-2">
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            disabled={!isAttached || navIndex <= 0}
            onClick={() => void navigateHistory(-1)}
            title="Back"
            className="p-1.5 rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[#E8EDF4] disabled:opacity-35 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!isAttached || navIndex >= navHistory.length - 1}
            onClick={() => void navigateHistory(1)}
            title="Forward"
            className="p-1.5 rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[#E8EDF4] disabled:opacity-35 cursor-pointer"
          >
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!isAttached || !parentPath}
            onClick={() => parentPath && void navigateTo(parentPath)}
            title="Up one level"
            className="p-1.5 rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[#45D6FF] disabled:opacity-35 cursor-pointer"
          >
            <ArrowUp className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Editable Breadcrumb / Path Bar */}
        <div className="flex-1 min-w-0 flex items-center gap-1 px-2.5 py-1 rounded-[3px] border border-[#222B38] bg-[#07080B] overflow-x-auto scrollbar-thin">
          {editingPath ? (
            <form
              className="flex-1 flex items-center gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                setEditingPath(false);
                if (pathDraft.trim()) void navigateTo(pathDraft.trim());
              }}
            >
              <input
                type="text"
                autoFocus
                value={pathDraft}
                onChange={(e) => setPathDraft(e.target.value)}
                onBlur={() => setEditingPath(false)}
                className="flex-1 bg-transparent text-xs font-mono text-[#E8EDF4] focus:outline-none"
              />
            </form>
          ) : (
            <div className="flex items-center gap-0.5 text-xs font-mono whitespace-nowrap flex-1 min-w-0">
              {breadcrumbs.map((crumb, idx) => (
                <React.Fragment key={`${crumb.path}-${idx}`}>
                  {idx > 0 && <ChevronRight className="w-3 h-3 text-[#8C96A6] shrink-0" />}
                  <button
                    type="button"
                    disabled={!isAttached}
                    onClick={() => void navigateTo(crumb.path)}
                    className="px-1 py-0.5 rounded-[2px] text-[#E8EDF4] hover:text-[#34D399] hover:bg-[#171D26] cursor-pointer"
                  >
                    {crumb.label}
                  </button>
                </React.Fragment>
              ))}
              <button
                type="button"
                disabled={!isAttached}
                onClick={() => {
                  setPathDraft(currentPath);
                  setEditingPath(true);
                }}
                title="Edit path directly"
                className="ml-auto pl-2 text-[#8C96A6] hover:text-[#45D6FF] cursor-pointer shrink-0"
              >
                <Pencil className="w-3 h-3" />
              </button>
            </div>
          )}
        </div>

        {/* Action buttons */}
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => handleUploadFiles(e.target.files, false)}
          />
          <input
            ref={shareInputRef}
            type="file"
            className="hidden"
            onChange={(e) => handleUploadFiles(e.target.files, true)}
          />
          <button
            type="button"
            disabled={!isAttached}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] bg-[#34D399] text-[#07080B] font-semibold disabled:opacity-40 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Upload</span>
          </button>
          <button
            type="button"
            disabled={!isAttached}
            onClick={() => shareInputRef.current?.click()}
            title="Upload file and open immediately on phone"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF] hover:bg-[#45D6FF]/20 disabled:opacity-40 cursor-pointer"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span>Share to Phone</span>
          </button>
          <button
            type="button"
            disabled={!isAttached}
            onClick={() => {
              setCreateMode((m) => (m === 'folder' ? null : 'folder'));
              setCreateName('');
            }}
            className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[#E8EDF4] disabled:opacity-40 cursor-pointer"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span>Folder</span>
          </button>
          <button
            type="button"
            disabled={!isAttached}
            onClick={() => {
              setCreateMode((m) => (m === 'file' ? null : 'file'));
              setCreateName('');
            }}
            className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[#E8EDF4] disabled:opacity-40 cursor-pointer"
          >
            <FilePlus className="w-3.5 h-3.5" />
            <span>New File</span>
          </button>
          <button
            type="button"
            disabled={!isAttached}
            onClick={() => void loadDirectory(currentPath)}
            title="Refresh"
            className="p-1.5 rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[#8C96A6] hover:text-[#E8EDF4] disabled:opacity-40 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${filesBusy ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Filter / Search / Sort / View Controls */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex-1 min-w-[200px] flex items-center gap-1.5">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-[#8C96A6] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={fileFilter}
              onChange={(e) => {
                setFileFilter(e.target.value);
                if (!e.target.value.trim()) setSearchResults(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && searchMode) void handleRecursiveSearch();
              }}
              placeholder={searchMode ? 'Recursive search in subdirs (Enter)...' : 'Filter current folder...'}
              className="w-full bg-[#07080B] border border-[#222B38] rounded-[3px] pl-8 pr-2.5 py-1.5 text-xs font-mono text-[#E8EDF4]"
            />
          </div>
          <button
            type="button"
            disabled={!isAttached}
            onClick={() => {
              const next = !searchMode;
              setSearchMode(next);
              if (!next) setSearchResults(null);
              else if (fileFilter.trim()) void handleRecursiveSearch();
            }}
            className={`px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border cursor-pointer disabled:opacity-40 ${
              searchMode || searchResults
                ? 'border-[#45D6FF]/50 bg-[#45D6FF]/10 text-[#45D6FF]'
                : 'border-[#222B38] bg-[#0D1015] text-[#8C96A6]'
            }`}
          >
            {searchBusy ? 'Searching...' : 'Deep Search'}
          </button>
        </div>

        <select
          value={`${sortBy}:${sortDir}`}
          onChange={(e) => {
            const [f, d] = e.target.value.split(':') as [SortField, 'asc' | 'desc'];
            setSortBy(f);
            setSortDir(d);
          }}
          className="bg-[#0D1015] border border-[#222B38] rounded-[3px] px-2 py-1.5 text-[11px] font-mono text-[#E8EDF4]"
        >
          <option value="name:asc">Name (A-Z)</option>
          <option value="name:desc">Name (Z-A)</option>
          <option value="modifiedAt:desc">Newest</option>
          <option value="modifiedAt:asc">Oldest</option>
          <option value="size:desc">Largest</option>
          <option value="size:asc">Smallest</option>
          <option value="type:asc">Type</option>
        </select>

        <button
          type="button"
          onClick={() => setShowHidden((v) => !v)}
          className={`px-2 py-1.5 text-[11px] font-mono rounded-[3px] border cursor-pointer ${
            showHidden
              ? 'border-[#34D399]/50 bg-[#34D399]/10 text-[#34D399]'
              : 'border-[#222B38] bg-[#0D1015] text-[#8C96A6]'
          }`}
        >
          Hidden
        </button>

        <div className="inline-flex rounded-[3px] border border-[#222B38] overflow-hidden">
          <button
            type="button"
            onClick={() => setViewMode('grid')}
            title="Grid View with Previews"
            className={`p-1.5 cursor-pointer ${
              viewMode === 'grid' ? 'bg-[#34D399]/15 text-[#34D399]' : 'bg-[#0D1015] text-[#8C96A6]'
            }`}
          >
            <Grid className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setViewMode('list')}
            title="List View"
            className={`p-1.5 cursor-pointer ${
              viewMode === 'list' ? 'bg-[#34D399]/15 text-[#34D399]' : 'bg-[#0D1015] text-[#8C96A6]'
            }`}
          >
            <List className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Create Folder / File Bar */}
      {createMode && (
        <div className="flex items-center gap-2 p-2.5 rounded-[3px] border border-[#222B38] bg-[#0D1015]">
          <input
            type="text"
            autoFocus
            value={createName}
            onChange={(e) => setCreateName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void handleCreate()}
            placeholder={createMode === 'folder' ? 'New folder name...' : 'New file name (e.g. notes.txt)...'}
            className="flex-1 bg-[#07080B] border border-[#222B38] rounded-[3px] px-2.5 py-1 text-xs font-mono text-[#E8EDF4]"
          />
          <button
            type="button"
            onClick={() => void handleCreate()}
            className="px-3 py-1 text-xs font-mono rounded-[3px] bg-[#34D399] text-[#07080B] font-semibold cursor-pointer"
          >
            Create
          </button>
          <button
            type="button"
            onClick={() => setCreateMode(null)}
            className="px-2 py-1 text-xs font-mono rounded-[3px] border border-[#222B38] text-[#8C96A6] cursor-pointer"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Bulk Selection Bar */}
      {selectedEntries.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-[3px] border border-[#34D399]/40 bg-[#34D399]/10 text-xs font-mono">
          <span className="text-[#34D399]">{selectedEntries.length} selected</span>
          <div className="flex items-center gap-2">
            {selectedEntries.some((e) => !e.isDir) && (
              <button
                type="button"
                onClick={() => {
                  void (async () => {
                    for (const e of selectedEntries.filter((x) => !x.isDir)) {
                      await handleDownloadFile(e);
                    }
                  })();
                }}
                className="px-2.5 py-1 rounded-[2px] bg-[#0D1015] border border-[#222B38] text-[#34D399] cursor-pointer"
              >
                Download Files
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleDeleteEntries(selectedEntries)}
              className="px-2.5 py-1 rounded-[2px] bg-[#0D1015] border border-[#FF6B6B]/40 text-[#FF6B6B] cursor-pointer"
            >
              Delete Selected
            </button>
            <button
              type="button"
              onClick={() => setSelectedPaths(new Set())}
              className="px-2 py-1 text-[#8C96A6] cursor-pointer"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {uploadQueue.length > 0 && (
        <div className="rounded-[3px] border border-[#222B38] bg-[#0D1015] p-2.5 space-y-2 text-[11px] font-mono">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#E8EDF4] uppercase tracking-wider text-[10px]">
              Transfer Queue ({uploadQueue.length})
            </span>
            <button
              type="button"
              onClick={() =>
                setUploadQueue((prev) =>
                  prev.filter((j) => j.status === 'queued' || j.status === 'uploading' || j.status === 'paused')
                )
              }
              className="text-[10px] text-[#8C96A6] hover:text-[#E8EDF4] cursor-pointer"
            >
              Clear Finished
            </button>
          </div>
          <div className="space-y-1.5 max-h-40 overflow-y-auto">
            {uploadQueue.map((job) => {
              const pct =
                job.file.size > 0
                  ? Math.min(100, Math.round((job.offset / job.file.size) * 100))
                  : job.status === 'done'
                    ? 100
                    : 0;
              return (
                <div
                  key={job.id}
                  className="p-2 rounded-[2px] border border-[#222B38] bg-[#07080B] space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#E8EDF4] truncate">
                      {job.file.name}
                      {job.openOnPhone ? ' → Phone' : ''}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[10px] text-[#45D6FF] tabular-nums">
                        {job.status === 'done'
                          ? 'Done'
                          : job.status === 'error'
                            ? 'Error'
                            : job.status === 'cancelled'
                              ? 'Cancelled'
                              : `${pct}% (${job.status})`}
                      </span>
                      {(job.status === 'queued' || job.status === 'uploading') && (
                        <button
                          type="button"
                          onClick={() =>
                            setUploadQueue((prev) =>
                              prev.map((x) => (x.id === job.id ? { ...x, status: 'paused' } : x))
                            )
                          }
                          title="Pause"
                          className="p-0.5 text-[#F5C451] hover:text-white cursor-pointer"
                        >
                          <Pause className="w-3 h-3" />
                        </button>
                      )}
                      {job.status === 'paused' && (
                        <button
                          type="button"
                          onClick={() => {
                            setUploadQueue((prev) =>
                              prev.map((x) => (x.id === job.id ? { ...x, status: 'queued' } : x))
                            );
                            window.setTimeout(() => void pumpUploadQueue(), 10);
                          }}
                          title="Resume"
                          className="p-0.5 text-[#34D399] hover:text-white cursor-pointer"
                        >
                          <Play className="w-3 h-3" />
                        </button>
                      )}
                      {(job.status === 'queued' || job.status === 'uploading' || job.status === 'paused') && (
                        <button
                          type="button"
                          onClick={() =>
                            setUploadQueue((prev) =>
                              prev.map((x) => (x.id === job.id ? { ...x, status: 'cancelled' } : x))
                            )
                          }
                          title="Cancel"
                          className="p-0.5 text-[#FF6B6B] hover:text-white cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="h-1 rounded-full bg-[#11151C] overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        job.status === 'error'
                          ? 'bg-[#FF6B6B]'
                          : job.status === 'done'
                            ? 'bg-[#4ADE80]'
                            : 'bg-[#34D399]'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {transferStatus && (
        <div className="px-3 py-2 rounded-[3px] border border-[#45D6FF]/40 bg-[#45D6FF]/10 text-xs font-mono text-[#45D6FF] flex items-center gap-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          <span>{transferStatus}</span>
        </div>
      )}

      {isAttached && isRestrictedAndroidDir && (
        <div className="px-3 py-2 rounded-[3px] border border-[#F5C451]/35 bg-[#F5C451]/10 text-[11px] font-mono text-[#E8EDF4] flex flex-wrap items-center justify-between gap-2">
          <span className="text-[#F5C451]">
            Android 13+ restricts remote SAF access to Android/data &amp; Android/obb. Grant per-app SAF in the companion or open the device&apos;s built-in DocumentsUI directly.
          </span>
          <button
            type="button"
            onClick={() => void handleOpenSystemFilesUi(currentPath)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[3px] border border-[#45D6FF]/50 bg-[#0D1015] text-[#45D6FF] hover:bg-[#45D6FF]/10 cursor-pointer shrink-0"
          >
            <ExternalLink className="w-3 h-3" />
            <span>Open System Files on Device</span>
          </button>
        </div>
      )}

      {/* Main Explorer Area */}
      {!isAttached ? (
        <div className="py-10 text-center text-xs font-mono text-[#8C96A6] border border-[#222B38] rounded-[3px]">
          Attach an online device to browse files.
        </div>
      ) : activeEntries.length === 0 ? (
        <div className="py-10 text-center text-xs font-mono text-[#8C96A6] border border-[#222B38] rounded-[3px]">
          {filesBusy || searchBusy ? 'Reading device directory...' : 'No matching files or folders'}
        </div>
      ) : viewMode === 'grid' ? (
        <div className="space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-2.5">
            {visibleEntries.map((entry, idx) => {
              const isSel = selectedPaths.has(entry.path);
              return (
                <div
                  key={`${entry.path}-${idx}`}
                  ref={supportsThumbnail(entry) ? (el) => registerThumbTarget(entry.path, el) : undefined}
                  className={`group relative rounded-[4px] border p-2 flex flex-col gap-2 transition-colors ${
                    isSel
                      ? 'border-[#34D399]/60 bg-[#34D399]/10'
                      : 'border-[#222B38] bg-[#0D1015] hover:border-[#45D6FF]/45'
                  }`}
                >
                <button
                  type="button"
                  onClick={() => toggleSelected(entry.path)}
                  className="absolute top-3 left-3 z-10 p-0.5 rounded-[2px] bg-[#07080B]/80 text-[#E8EDF4] opacity-80 hover:opacity-100 cursor-pointer"
                  title="Select"
                >
                  {isSel ? <CheckSquare className="w-3.5 h-3.5 text-[#34D399]" /> : <Square className="w-3.5 h-3.5" />}
                </button>

                <button
                  type="button"
                  onClick={() => (entry.isDir ? void navigateTo(entry.path) : void openViewer(entry))}
                  className="text-left cursor-pointer space-y-1.5"
                >
                  {renderPreviewBadge(entry, 'lg')}
                  <div className="text-[11px] font-mono text-[#E8EDF4] truncate" title={entry.name}>
                    {entry.name}
                  </div>
                </button>

                <div className="flex items-center justify-between text-[10px] font-mono text-[#8C96A6]">
                  <span>{entry.isDir ? 'Folder' : formatBytes(entry.size)}</span>
                  <div className="inline-flex items-center gap-1">
                    {!entry.isDir && getExt(entry.name) === 'apk' && (
                      <button
                        type="button"
                        onClick={() => void handleInstallApkFromExplorer(entry)}
                        title="Install APK on phone"
                        className="p-0.5 text-[#34D399] hover:text-white cursor-pointer"
                      >
                        <PackageCheck className="w-3 h-3" />
                      </button>
                    )}
                    {!entry.isDir && (
                      <button
                        type="button"
                        onClick={() => void handleSendToWhatsApp(entry)}
                        title="Send to WhatsApp"
                        className="p-0.5 text-[#34D399] hover:text-white cursor-pointer"
                      >
                        <MessageCircle className="w-3 h-3" />
                      </button>
                    )}
                    {!entry.isDir && (
                      <button
                        type="button"
                        onClick={() => void handleOpenOnPhone(entry)}
                        title="Open on phone"
                        className="p-0.5 text-[#45D6FF] hover:text-white cursor-pointer"
                      >
                        <Share2 className="w-3 h-3" />
                      </button>
                    )}
                    {!entry.isDir && (
                      <button
                        type="button"
                        onClick={() => void handleDownloadFile(entry)}
                        title="Download"
                        className="p-0.5 text-[#34D399] hover:text-white cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleInspectStat(entry)}
                      title="Info & Hashes"
                      className="p-0.5 text-[#45D6FF] hover:text-white cursor-pointer"
                    >
                      <Info className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setActionModal({ mode: 'rename', entry, value: entry.name })}
                      title="Rename"
                      className="p-0.5 text-[#F5C451] hover:text-white cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteEntries([entry])}
                      title="Delete"
                      className="p-0.5 text-[#FF6B6B] hover:text-white cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
          </div>
          {visibleCount < activeEntries.length && (
            <div ref={loadMoreRef} className="flex items-center justify-center py-2">
              <button
                type="button"
                onClick={() => setVisibleCount((c) => Math.min(activeEntries.length, c + 96))}
                className="px-3 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[#45D6FF] hover:border-[#45D6FF]/60 cursor-pointer"
              >
                Showing {visibleEntries.length} of {activeEntries.length} — Load more
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="overflow-x-auto border border-[#222B38] rounded-[3px]">
            <table className="w-full text-left text-xs font-mono">
              <thead className="bg-[#0D1015] border-b border-[#222B38] text-[#8C96A6] text-[10px] uppercase">
                <tr>
                  <th className="py-2 px-2 w-8"></th>
                  <th className="py-2 px-3">Preview / Name</th>
                  <th className="py-2 px-3">Size</th>
                  <th className="py-2 px-3 hidden sm:table-cell">Modified</th>
                  <th className="py-2 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#222B38]/60">
                {visibleEntries.map((entry, idx) => {
                  const isSel = selectedPaths.has(entry.path);
                  return (
                    <tr
                      key={`${entry.path}-${idx}`}
                      ref={supportsThumbnail(entry) ? (el) => registerThumbTarget(entry.path, el) : undefined}
                      className="hover:bg-[#171D26]/60"
                    >
                    <td className="py-2 px-2">
                      <button type="button" onClick={() => toggleSelected(entry.path)} className="cursor-pointer">
                        {isSel ? (
                          <CheckSquare className="w-3.5 h-3.5 text-[#34D399]" />
                        ) : (
                          <Square className="w-3.5 h-3.5 text-[#8C96A6]" />
                        )}
                      </button>
                    </td>
                    <td className="py-2 px-3">
                      <button
                        type="button"
                        onClick={() => (entry.isDir ? void navigateTo(entry.path) : void openViewer(entry))}
                        className="inline-flex items-center gap-2.5 text-left hover:underline cursor-pointer"
                      >
                        {renderPreviewBadge(entry, 'sm')}
                        <span className={entry.isDir ? 'text-[#45D6FF]' : 'text-[#E8EDF4]'}>{entry.name}</span>
                      </button>
                    </td>
                    <td className="py-2 px-3 text-[#8C96A6]">{entry.isDir ? '—' : formatBytes(entry.size)}</td>
                    <td className="py-2 px-3 text-[#8C96A6] hidden sm:table-cell">
                      {entry.modifiedAt ? formatTime(entry.modifiedAt) : '—'}
                    </td>
                    <td className="py-2 px-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        {!entry.isDir && (
                          <button
                            type="button"
                            onClick={() => void openViewer(entry)}
                            title="View / Edit"
                            className="p-1 rounded-[2px] border border-[#222B38] bg-[#0D1015] text-[#45D6FF] cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {!entry.isDir && getExt(entry.name) === 'apk' && (
                          <button
                            type="button"
                            onClick={() => void handleInstallApkFromExplorer(entry)}
                            title="Install APK on phone"
                            className="p-1 rounded-[2px] border border-[#34D399]/40 bg-[#34D399]/10 text-[#34D399] cursor-pointer"
                          >
                            <PackageCheck className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {!entry.isDir && (
                          <button
                            type="button"
                            onClick={() => void handleSendToWhatsApp(entry)}
                            title="Send to WhatsApp"
                            className="p-1 rounded-[2px] border border-[#34D399]/40 bg-[#34D399]/10 text-[#34D399] cursor-pointer"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {!entry.isDir && (
                          <button
                            type="button"
                            onClick={() => void handleOpenOnPhone(entry)}
                            title="Open on phone"
                            className="p-1 rounded-[2px] border border-[#222B38] bg-[#0D1015] text-[#45D6FF] cursor-pointer"
                          >
                            <Share2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {!entry.isDir && (
                          <button
                            type="button"
                            onClick={() => void handleDownloadFile(entry)}
                            title="Download"
                            className="p-1 rounded-[2px] border border-[#222B38] bg-[#0D1015] text-[#34D399] cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setActionModal({ mode: 'rename', entry, value: entry.name })}
                          title="Rename"
                          className="p-1 rounded-[2px] border border-[#222B38] bg-[#0D1015] text-[#F5C451] cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setActionModal({ mode: 'move', entry, value: entry.path })}
                          title="Move"
                          className="p-1 rounded-[2px] border border-[#222B38] bg-[#0D1015] text-[#8C96A6] cursor-pointer"
                        >
                          <Move className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleInspectStat(entry)}
                          title="Info & Checksums"
                          className="p-1 rounded-[2px] border border-[#222B38] bg-[#0D1015] text-[#45D6FF] cursor-pointer"
                        >
                          <Info className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteEntries([entry])}
                          title="Delete"
                          className="p-1 rounded-[2px] border border-[#222B38] bg-[#0D1015] text-[#FF6B6B] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              </tbody>
            </table>
          </div>
          {visibleCount < activeEntries.length && (
            <div ref={loadMoreRef} className="flex items-center justify-center py-2">
              <button
                type="button"
                onClick={() => setVisibleCount((c) => Math.min(activeEntries.length, c + 96))}
                className="px-3 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[#45D6FF] hover:border-[#45D6FF]/60 cursor-pointer"
              >
                Showing {visibleEntries.length} of {activeEntries.length} — Load more
              </button>
            </div>
          )}
        </div>
      )}

      {/* Rename / Copy / Move Modal */}
      {actionModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-[4px] border border-[#222B38] bg-[#11151C] p-4 space-y-3 font-mono">
            <div className="flex items-center justify-between text-xs uppercase tracking-wider text-[#E8EDF4]">
              <span>
                {actionModal.mode === 'rename'
                  ? `Rename ${actionModal.entry.name}`
                  : actionModal.mode === 'copy'
                    ? `Copy ${actionModal.entry.name} to:`
                    : `Move ${actionModal.entry.name} to:`}
              </span>
              <button type="button" onClick={() => setActionModal(null)} className="text-[#8C96A6] cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="text"
              autoFocus
              value={actionModal.value}
              onChange={(e) => setActionModal({ ...actionModal, value: e.target.value })}
              onKeyDown={(e) => e.key === 'Enter' && void handleActionSubmit()}
              className="w-full bg-[#07080B] border border-[#222B38] rounded-[3px] px-3 py-2 text-xs text-[#E8EDF4]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setActionModal(null)}
                className="px-3 py-1.5 text-xs rounded-[3px] border border-[#222B38] text-[#8C96A6] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleActionSubmit()}
                className="px-3 py-1.5 text-xs rounded-[3px] bg-[#34D399] text-[#07080B] font-semibold cursor-pointer"
              >
                Apply
              </button>
            </div>
          </div>
        </div>
      )}

      {/* File Info / Stat Modal */}
      {(statModal || statBusy) && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-[4px] border border-[#222B38] bg-[#11151C] p-4 space-y-3 font-mono text-xs">
            <div className="flex items-center justify-between text-[#E8EDF4] uppercase tracking-wider">
              <span>File Metadata & Checksums</span>
              <button type="button" onClick={() => setStatModal(null)} className="text-[#8C96A6] cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            {statBusy || !statModal ? (
              <div className="py-6 flex items-center justify-center gap-2 text-[#45D6FF]">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Computing metadata & hashes...</span>
              </div>
            ) : (
              <div className="space-y-2 text-[11px]">
                <div className="flex justify-between gap-3"><span className="text-[#8C96A6]">Name:</span><span className="text-[#E8EDF4] break-all">{statModal.name}</span></div>
                <div className="flex justify-between gap-3"><span className="text-[#8C96A6]">Path:</span><span className="text-[#45D6FF] break-all">{statModal.path}</span></div>
                <div className="flex justify-between gap-3"><span className="text-[#8C96A6]">Size:</span><span className="text-[#E8EDF4]">{statModal.isDir ? `${statModal.childCount ?? 0} items` : formatBytes(statModal.size)}</span></div>
                <div className="flex justify-between gap-3"><span className="text-[#8C96A6]">MIME:</span><span className="text-[#E8EDF4]">{statModal.mime || (statModal.isDir ? 'inode/directory' : 'application/octet-stream')}</span></div>
                <div className="flex justify-between gap-3"><span className="text-[#8C96A6]">Access:</span><span className="text-[#34D399]">{statModal.canRead ? 'R' : '-'}{statModal.canWrite ? 'W' : '-'}</span></div>
                {statModal.md5 && <div className="flex justify-between gap-3"><span className="text-[#8C96A6]">MD5:</span><span className="text-[#E8EDF4] break-all">{statModal.md5}</span></div>}
                {statModal.sha256 && <div className="flex justify-between gap-3"><span className="text-[#8C96A6]">SHA-256:</span><span className="text-[#E8EDF4] break-all">{statModal.sha256}</span></div>}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Multi-Format File Viewer & Editor Modal */}
      {viewerEntry && (
        <div className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-3 sm:p-6">
          <div className="w-full max-w-5xl max-h-[90vh] flex flex-col rounded-[4px] border border-[#222B38] bg-[#11151C] overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[#222B38] bg-[#0D1015] font-mono text-xs">
              <div className="min-w-0">
                <div className="text-[#E8EDF4] font-semibold truncate">{viewerEntry.name}</div>
                <div className="text-[10px] text-[#8C96A6] truncate">
                  {viewerEntry.path} · {formatBytes(viewerEntry.size)}
                  {viewerTruncated ? ' (truncated preview)' : ''}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {classifyEntry(viewerEntry) === 'image' && (
                  <>
                    <button
                      type="button"
                      onClick={() => setImageZoom((z) => Math.max(0.25, z - 0.25))}
                      className="p-1.5 rounded-[2px] border border-[#222B38] text-[#E8EDF4] cursor-pointer"
                      title="Zoom out"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setImageZoom((z) => Math.min(4, z + 0.25))}
                      className="p-1.5 rounded-[2px] border border-[#222B38] text-[#E8EDF4] cursor-pointer"
                      title="Zoom in"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setImageRotate((r) => (r + 90) % 360)}
                      className="p-1.5 rounded-[2px] border border-[#222B38] text-[#E8EDF4] cursor-pointer"
                      title="Rotate"
                    >
                      <RotateCw className="w-3.5 h-3.5" />
                    </button>
                    {galleryEntries.length > 1 && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            const idx = galleryEntries.findIndex((g) => g.path === viewerEntry.path);
                            const prev = galleryEntries[(idx - 1 + galleryEntries.length) % galleryEntries.length];
                            if (prev) void openViewer(prev);
                          }}
                          className="px-2 py-1 rounded-[2px] border border-[#222B38] text-[#45D6FF] cursor-pointer"
                        >
                          Prev
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const idx = galleryEntries.findIndex((g) => g.path === viewerEntry.path);
                            const next = galleryEntries[(idx + 1) % galleryEntries.length];
                            if (next) void openViewer(next);
                          }}
                          className="px-2 py-1 rounded-[2px] border border-[#222B38] text-[#45D6FF] cursor-pointer"
                        >
                          Next
                        </button>
                      </>
                    )}
                  </>
                )}

                {viewerText !== null && !viewerTruncated && (
                  viewerEditing ? (
                    <button
                      type="button"
                      disabled={viewerSaving}
                      onClick={() => void handleSaveViewerText()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[2px] bg-[#34D399] text-[#07080B] font-semibold cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{viewerSaving ? 'Saving...' : 'Save'}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setViewerEditing(true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[2px] border border-[#222B38] text-[#34D399] cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Edit</span>
                    </button>
                  )
                )}

                <button
                  type="button"
                  onClick={() => void navigator.clipboard.writeText(viewerEntry.path).then(() => notify('Path copied', 'ok'))}
                  className="p-1.5 rounded-[2px] border border-[#222B38] text-[#8C96A6] cursor-pointer"
                  title="Copy Path"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownloadFile(viewerEntry)}
                  className="p-1.5 rounded-[2px] border border-[#222B38] text-[#34D399] cursor-pointer"
                  title="Download"
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={closeViewer}
                  className="p-1.5 rounded-[2px] border border-[#222B38] text-[#FF6B6B] cursor-pointer"
                  title="Close"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto p-4 bg-[#07080B] flex items-center justify-center">
              {viewerBusy ? (
                <div className="py-16 flex flex-col items-center gap-2 font-mono text-xs text-[#45D6FF]">
                  <Loader2 className="w-6 h-6 animate-spin" />
                  <span>Loading {viewerEntry.name} ({viewerProgress}%)</span>
                </div>
              ) : viewerBlobUrl && classifyEntry(viewerEntry) === 'image' ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={viewerBlobUrl}
                  alt={viewerEntry.name}
                  style={{ transform: `scale(${imageZoom}) rotate(${imageRotate}deg)` }}
                  className="max-w-full max-h-[72vh] object-contain transition-transform"
                />
              ) : viewerBlobUrl && classifyEntry(viewerEntry) === 'video' ? (
                <video src={viewerBlobUrl} controls autoPlay className="max-w-full max-h-[72vh] rounded-[3px]" />
              ) : viewerBlobUrl && classifyEntry(viewerEntry) === 'audio' ? (
                <div className="w-full max-w-md p-6 rounded-[4px] border border-[#222B38] bg-[#11151C] space-y-4 text-center">
                  <Music className="w-10 h-10 text-[#C084FC] mx-auto" />
                  <div className="font-mono text-xs text-[#E8EDF4]">{viewerEntry.name}</div>
                  <audio src={viewerBlobUrl} controls autoPlay className="w-full" />
                </div>
              ) : viewerBlobUrl && classifyEntry(viewerEntry) === 'pdf' ? (
                <iframe src={viewerBlobUrl} title={viewerEntry.name} className="w-full h-[72vh] rounded-[3px] bg-white" />
              ) : viewerText !== null ? (
                viewerEditing ? (
                  <textarea
                    value={viewerText}
                    onChange={(e) => setViewerText(e.target.value)}
                    className="w-full h-[70vh] bg-[#0D1015] border border-[#222B38] rounded-[3px] p-3 font-mono text-xs text-[#E8EDF4] focus:outline-none resize-none"
                  />
                ) : (
                  <pre className="w-full h-[70vh] overflow-auto bg-[#0D1015] border border-[#222B38] rounded-[3px] p-3 font-mono text-xs text-[#E8EDF4] whitespace-pre-wrap break-words">
                    {viewerText}
                  </pre>
                )
              ) : viewerHex !== null ? (
                <pre className="w-full h-[70vh] overflow-auto bg-[#0D1015] border border-[#222B38] rounded-[3px] p-3 font-mono text-[11px] text-[#45D6FF]">
                  {viewerHex}
                </pre>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
