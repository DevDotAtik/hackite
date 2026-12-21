'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  MessageCircle,
  Monitor,
  Play,
  RefreshCw,
  Search,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { base64ToUint8Array } from '@/lib/deviceLink/client';
import type {
  FileThumbnailBatchResult,
  FileThumbnailResult,
  GalleryAlbumSummary,
  GalleryCategory,
  GalleryListResult,
  GalleryMediaItem,
} from '@/lib/deviceLink/protocol';
import { useAirLink } from '@/context/AirLinkContext';
import { useWorkbench } from '@/context/WorkbenchContext';
import { formatBytes, formatDateTime, formatDuration } from './airlinkHelpers';

function dateBucketLabel(ms: number): string {
  if (!ms || ms <= 0) return 'Unknown Date';
  const target = new Date(ms);
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const yesterdayStart = todayStart - 86_400_000;
  if (ms >= todayStart) return 'Today';
  if (ms >= yesterdayStart) return 'Yesterday';
  return target.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

export const AirLinkGalleryPanel: React.FC = () => {
  const { pushToast } = useWorkbench();
  const { client, connState, setErrorBanner } = useAirLink();
  const isAttached = connState === 'paired';

  const [category, setCategory] = useState<GalleryCategory>('all');
  const [selectedAlbum, setSelectedAlbum] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [items, setItems] = useState<GalleryMediaItem[]>([]);
  const [albums, setAlbums] = useState<GalleryAlbumSummary[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [batchBusy, setBatchBusy] = useState(false);

  // Lightbox viewer
  const [viewerItem, setViewerItem] = useState<GalleryMediaItem | null>(null);
  const [viewerBlobUrl, setViewerBlobUrl] = useState<string | null>(null);
  const [viewerLoading, setViewerLoading] = useState(false);

  // Thumbnail queue with IntersectionObserver (matching high-speed FileExplorer batch loader)
  const thumbCacheRef = useRef<Map<string, string>>(new Map());
  const thumbRequestedRef = useRef<Set<string>>(new Set());
  const thumbQueueRef = useRef<string[]>([]);
  const thumbPumpActiveRef = useRef(false);
  const observerRef = useRef<IntersectionObserver | null>(null);
  const isAttachedRef = useRef(isAttached);
  isAttachedRef.current = isAttached;

  const pumpThumbnails = useCallback(async () => {
    if (thumbPumpActiveRef.current || !client || !isAttachedRef.current) return;
    thumbPumpActiveRef.current = true;
    try {
      while (thumbQueueRef.current.length > 0 && isAttachedRef.current) {
        const batch = thumbQueueRef.current.splice(0, 12);
        try {
          const res = await client.call<FileThumbnailBatchResult>(
            'files.thumbnails_batch',
            { paths: batch, maxSize: 220 },
            25_000
          );
          const nextEntries: Record<string, string> = {};
          for (const t of res?.thumbnails ?? ([] as FileThumbnailResult[])) {
            if (t.dataBase64) {
              const url = `data:${t.mime || 'image/jpeg'};base64,${t.dataBase64}`;
              thumbCacheRef.current.set(t.path, url);
              nextEntries[t.path] = url;
            }
          }
          if (Object.keys(nextEntries).length > 0) {
            setThumbs((prev) => ({ ...prev, ...nextEntries }));
          }
        } catch {
          // Skip transient batch error
        }
      }
    } finally {
      thumbPumpActiveRef.current = false;
    }
  }, [client]);

  const enqueueThumb = useCallback(
    (path: string) => {
      if (!path || thumbCacheRef.current.has(path) || thumbRequestedRef.current.has(path)) return;
      thumbRequestedRef.current.add(path);
      thumbQueueRef.current.push(path);
      void pumpThumbnails();
    },
    [pumpThumbnails]
  );

  useEffect(() => {
    const obs = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const p = (entry.target as HTMLElement).dataset.path;
          if (p) enqueueThumb(p);
          obs.unobserve(entry.target);
        }
      },
      { rootMargin: '280px' }
    );
    observerRef.current = obs;
    return () => {
      obs.disconnect();
      observerRef.current = null;
    };
  }, [enqueueThumb]);

  const registerThumbEl = useCallback((el: HTMLElement | null) => {
    if (el && observerRef.current) {
      observerRef.current.observe(el);
    }
  }, []);

  const loadGallery = useCallback(
    async (opts?: { reset?: boolean; offset?: number }) => {
      if (!client || !isAttached) return;
      const reset = opts?.reset ?? true;
      const offset = reset ? 0 : (opts?.offset ?? items.length);
      if (reset) setBusy(true);
      else setLoadingMore(true);

      try {
        const res = await client.call<GalleryListResult>(
          'gallery.list',
          {
            category,
            album: selectedAlbum || undefined,
            query: searchQuery.trim() || undefined,
            offset,
            limit: 60,
          },
          25_000
        );
        const list = res?.entries ?? [];
        setAlbums(res?.albums ?? []);
        setTotalCount(res?.totalCount ?? list.length);
        setHasMore(Boolean(res?.hasMore));
        if (reset) {
          setItems(list);
          setSelectedPaths(new Set());
        } else {
          setItems((prev) => {
            const seen = new Set(prev.map((i) => i.path));
            return [...prev, ...list.filter((i) => !seen.has(i.path))];
          });
        }
        // Eagerly enqueue the first screenful of thumbnails
        for (const item of list.slice(0, 24)) {
          enqueueThumb(item.path);
        }
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Failed to load MediaStore gallery');
      } finally {
        setBusy(false);
        setLoadingMore(false);
      }
    },
    [category, client, enqueueThumb, isAttached, items.length, searchQuery, selectedAlbum, setErrorBanner]
  );

  useEffect(() => {
    if (isAttached) {
      void loadGallery({ reset: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAttached, category, selectedAlbum]);

  const readWholeMediaBlob = async (item: GalleryMediaItem): Promise<Blob> => {
    if (!client) throw new Error('Not connected');
    const chunkSize = 256 * 1024;
    let offset = 0;
    const parts: Uint8Array[] = [];
    while (true) {
      const res = await client.call<{ dataBase64: string; bytesRead: number; eof: boolean }>(
        'files.read_chunk',
        { path: item.path, offset, length: chunkSize },
        20_000
      );
      if (res.dataBase64) parts.push(base64ToUint8Array(res.dataBase64));
      offset += res.bytesRead || 0;
      if (res.eof || (res.bytesRead || 0) === 0) break;
    }
    const total = parts.reduce((acc, c) => acc + c.byteLength, 0);
    const merged = new Uint8Array(total);
    let cursor = 0;
    for (const c of parts) {
      merged.set(c, cursor);
      cursor += c.byteLength;
    }
    return new Blob([merged], { type: item.mime || (item.isVideo ? 'video/mp4' : 'image/jpeg') });
  };

  const handleOpenViewer = async (item: GalleryMediaItem) => {
    if (!isAttached) return;
    if (viewerBlobUrl) URL.revokeObjectURL(viewerBlobUrl);
    setViewerItem(item);
    setViewerBlobUrl(null);
    setViewerLoading(true);
    try {
      const blob = await readWholeMediaBlob(item);
      setViewerBlobUrl(URL.createObjectURL(blob));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : `Failed to load ${item.name}`);
    } finally {
      setViewerLoading(false);
    }
  };

  const closeViewer = () => {
    if (viewerBlobUrl) URL.revokeObjectURL(viewerBlobUrl);
    setViewerItem(null);
    setViewerBlobUrl(null);
  };

  const handleDownloadItems = async (targets: GalleryMediaItem[]) => {
    if (!isAttached || targets.length === 0) return;
    setBatchBusy(true);
    try {
      for (const item of targets) {
        const blob = await readWholeMediaBlob(item);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = item.name;
        a.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      }
      pushToast(`Downloaded ${targets.length} item${targets.length === 1 ? '' : 's'}`, 'success');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Download failed');
    } finally {
      setBatchBusy(false);
    }
  };

  const handleDeleteItems = async (targets: GalleryMediaItem[]) => {
    if (!client || !isAttached || targets.length === 0) return;
    setBatchBusy(true);
    try {
      const paths = targets.map((t) => t.path);
      const res = await client.call<{ deleted?: number }>('gallery.delete', { paths });
      const pathSet = new Set(paths);
      setItems((prev) => prev.filter((i) => !pathSet.has(i.path)));
      setSelectedPaths((prev) => {
        const next = new Set(prev);
        for (const p of paths) next.delete(p);
        return next;
      });
      setTotalCount((c) => Math.max(0, c - (res?.deleted ?? targets.length)));
      if (viewerItem && pathSet.has(viewerItem.path)) closeViewer();
      pushToast(`Deleted ${res?.deleted ?? targets.length} media item(s) from phone`, 'success');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setBatchBusy(false);
    }
  };

  const toggleSelect = (path: string) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const groupedByDate = useMemo(() => {
    const groups: { label: string; items: GalleryMediaItem[] }[] = [];
    const map = new Map<string, GalleryMediaItem[]>();
    for (const item of items) {
      const lbl = dateBucketLabel(item.modifiedAt);
      let arr = map.get(lbl);
      if (!arr) {
        arr = [];
        map.set(lbl, arr);
        groups.push({ label: lbl, items: arr });
      }
      arr.push(item);
    }
    return groups;
  }, [items]);

  const selectedItems = useMemo(
    () => items.filter((i) => selectedPaths.has(i.path)),
    [items, selectedPaths]
  );

  const viewerIdx = useMemo(
    () => (viewerItem ? items.findIndex((i) => i.path === viewerItem.path) : -1),
    [items, viewerItem]
  );

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3">
      {/* Toolbar */}
      <div className="rounded-[4px] border border-[#222B38] bg-[#11151C] p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
            {(
              [
                { id: 'all', label: 'All Media', Icon: ImageIcon },
                { id: 'camera', label: 'Camera Roll', Icon: Camera },
                { id: 'screenshots', label: 'Screenshots', Icon: Monitor },
                { id: 'videos', label: 'Videos', Icon: Film },
                { id: 'downloads', label: 'Downloads', Icon: FolderOpen },
              ] as const
            ).map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setSelectedAlbum('');
                  setCategory(id);
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[3px] border cursor-pointer ${
                  category === id && !selectedAlbum
                    ? 'border-[#34D399]/60 bg-[#34D399]/15 text-[#34D399]'
                    : 'border-[#222B38] bg-[#0D1015] text-[#8C96A6] hover:text-[#E8EDF4]'
                }`}
              >
                <Icon className="w-3 h-3" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedAlbum}
              onChange={(e) => setSelectedAlbum(e.target.value)}
              className="bg-[#07080B] border border-[#222B38] rounded-[3px] px-2.5 py-1 text-[11px] font-mono text-[#E8EDF4]"
            >
              <option value="">All Albums ({totalCount})</option>
              {albums.map((a) => (
                <option key={a.name} value={a.name}>
                  {a.name} ({a.count})
                </option>
              ))}
            </select>

            <button
              type="button"
              disabled={!isAttached || busy}
              onClick={() => void loadGallery({ reset: true })}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[#34D399] hover:border-[#34D399]/50 disabled:opacity-40 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadGallery({ reset: true });
            }}
            className="flex items-center gap-2 flex-1 min-w-[220px] max-w-md"
          >
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-[#8C96A6] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search filenames or albums..."
                className="w-full bg-[#07080B] border border-[#222B38] rounded-[3px] pl-8 pr-2.5 py-1 text-xs font-mono text-[#E8EDF4]"
              />
            </div>
            <button
              type="submit"
              disabled={!isAttached || busy}
              className="px-2.5 py-1 text-[11px] font-mono rounded-[3px] border border-[#222B38] bg-[#0D1015] text-[#45D6FF] cursor-pointer"
            >
              Filter
            </button>
          </form>

          {selectedPaths.size > 0 && (
            <div className="flex items-center gap-2 text-[11px] font-mono">
              <span className="text-[#34D399]">{selectedPaths.size} selected</span>
              <button
                type="button"
                disabled={batchBusy}
                onClick={() => void handleDownloadItems(selectedItems)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[3px] bg-[#34D399] text-[#07080B] font-semibold cursor-pointer"
              >
                <Download className="w-3 h-3" />
                <span>Download</span>
              </button>
              <button
                type="button"
                disabled={batchBusy}
                onClick={() => void handleDeleteItems(selectedItems)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[3px] border border-[#FF5A5A]/50 bg-[#FF5A5A]/15 text-[#FF8A8A] cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                <span>Delete</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedPaths(new Set())}
                className="px-2 py-1 text-[#8C96A6] hover:text-white cursor-pointer"
              >
                Clear
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Gallery Grid */}
      <div className="flex-1 min-h-0 overflow-y-auto space-y-5 pr-1">
        {!isAttached ? (
          <div className="rounded-[4px] border border-[#222B38] bg-[#11151C] p-10 text-center text-xs font-mono text-[#8C96A6]">
            Connect a device to browse its MediaStore photos and videos.
          </div>
        ) : busy && items.length === 0 ? (
          <div className="flex items-center justify-center py-12 text-xs font-mono text-[#8C96A6] gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-[#34D399]" />
            <span>Indexing phone photos &amp; videos...</span>
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-[4px] border border-[#222B38] bg-[#11151C] p-10 text-center text-xs font-mono text-[#8C96A6]">
            No photos or videos matched this filter.
          </div>
        ) : (
          groupedByDate.map((grp) => (
            <div key={grp.label} className="space-y-2">
              <div className="flex items-center justify-between text-xs font-mono text-[#8C96A6] border-b border-[#222B38]/70 pb-1">
                <span className="text-[#E8EDF4] font-semibold">{grp.label}</span>
                <span>{grp.items.length} items</span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-2.5">
                {grp.items.map((item) => {
                  const thumb = thumbs[item.path];
                  const selected = selectedPaths.has(item.path);
                  return (
                    <div
                      key={`${item.id}-${item.path}`}
                      ref={registerThumbEl}
                      data-path={item.path}
                      className={`group relative aspect-square rounded-[4px] border overflow-hidden bg-[#0D1015] ${
                        selected ? 'border-[#34D399] ring-1 ring-[#34D399]/60' : 'border-[#222B38]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => void handleOpenViewer(item)}
                        className="w-full h-full flex items-center justify-center cursor-pointer"
                      >
                        {thumb ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={thumb}
                            alt={item.name}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                          />
                        ) : item.isVideo ? (
                          <Film className="w-7 h-7 text-[#45D6FF]/60" />
                        ) : (
                          <ImageIcon className="w-7 h-7 text-[#8C96A6]/40" />
                        )}
                      </button>

                      {/* Selection Checkbox */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleSelect(item.path);
                        }}
                        className="absolute top-1.5 left-1.5 p-0.5 rounded-[2px] bg-[#07080B]/75 text-[#E8EDF4] opacity-85 hover:opacity-100 cursor-pointer"
                      >
                        {selected ? (
                          <CheckSquare className="w-3.5 h-3.5 text-[#34D399]" />
                        ) : (
                          <Square className="w-3.5 h-3.5 text-[#8C96A6]" />
                        )}
                      </button>

                      {/* Video Duration Badge */}
                      {item.isVideo && (
                        <span className="absolute bottom-1.5 right-1.5 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[2px] bg-[#07080B]/85 text-[9px] font-mono text-[#E8EDF4]">
                          <Play className="w-2.5 h-2.5 text-[#45D6FF]" />
                          <span>{formatDuration(item.durationMs)}</span>
                        </span>
                      )}

                      {/* Hover Quick Actions */}
                      <div className="absolute top-1.5 right-1.5 hidden group-hover:flex items-center gap-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDownloadItems([item]);
                          }}
                          title="Download"
                          className="p-1 rounded-[2px] bg-[#07080B]/80 text-[#34D399] hover:text-white cursor-pointer"
                        >
                          <Download className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}

        {hasMore && (
          <div className="flex justify-center py-3">
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => void loadGallery({ reset: false, offset: items.length })}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-mono rounded-[3px] border border-[#222B38] bg-[#11151C] text-[#45D6FF] hover:border-[#45D6FF]/50 cursor-pointer"
            >
              {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Load More ({items.length} of {totalCount})</span>
            </button>
          </div>
        )}
      </div>

      {/* Lightbox Viewer */}
      {viewerItem && (
        <div className="fixed inset-0 z-50 bg-black/90 backdrop-blur-sm flex flex-col">
          <div className="px-4 py-3 border-b border-[#222B38] bg-[#0D1015] flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-mono font-semibold text-[#E8EDF4] truncate">
                {viewerItem.name}
              </div>
              <div className="text-[10px] font-mono text-[#8C96A6]">
                {viewerItem.album} · {formatBytes(viewerItem.size)}
                {viewerItem.width > 0 ? ` · ${viewerItem.width}×${viewerItem.height}` : ''} ·{' '}
                {formatDateTime(viewerItem.modifiedAt)}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  if (!client) return;
                  void client
                    .call('whatsapp.share_file', { path: viewerItem.path })
                    .then(() => pushToast('Opened WhatsApp share sheet', 'success'))
                    .catch((e) => setErrorBanner(e instanceof Error ? e.message : 'Share failed'));
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono rounded-[3px] border border-[#34D399]/40 bg-[#34D399]/10 text-[#34D399] cursor-pointer"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>WhatsApp</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!client) return;
                  void client
                    .call('files.open_on_phone', { path: viewerItem.path })
                    .then(() => pushToast('Opened on phone', 'info'))
                    .catch((e) => setErrorBanner(e instanceof Error ? e.message : 'Open failed'));
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono rounded-[3px] border border-[#222B38] bg-[#11151C] text-[#45D6FF] cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open on Phone</span>
              </button>
              <button
                type="button"
                disabled={batchBusy}
                onClick={() => void handleDownloadItems([viewerItem])}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono rounded-[3px] bg-[#34D399] text-[#07080B] font-semibold cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download</span>
              </button>
              <button
                type="button"
                disabled={batchBusy}
                onClick={() => void handleDeleteItems([viewerItem])}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono rounded-[3px] border border-[#FF5A5A]/50 bg-[#FF5A5A]/15 text-[#FF8A8A] cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete</span>
              </button>
              <button
                type="button"
                onClick={closeViewer}
                className="p-1 text-[#8C96A6] hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div className="flex-1 min-h-0 relative flex items-center justify-center p-4">
            {viewerIdx > 0 && (
              <button
                type="button"
                onClick={() => void handleOpenViewer(items[viewerIdx - 1])}
                className="absolute left-3 p-2 rounded-full bg-[#11151C]/80 border border-[#222B38] text-[#E8EDF4] hover:border-[#34D399] cursor-pointer"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}

            {viewerLoading || !viewerBlobUrl ? (
              <div className="flex items-center gap-2 text-xs font-mono text-[#8C96A6]">
                <Loader2 className="w-5 h-5 animate-spin text-[#34D399]" />
                <span>Loading full resolution from phone...</span>
              </div>
            ) : viewerItem.isVideo ? (
              <video
                src={viewerBlobUrl}
                controls
                autoPlay
                className="max-h-full max-w-full rounded-[4px]"
              />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={viewerBlobUrl}
                alt={viewerItem.name}
                className="max-h-full max-w-full object-contain rounded-[4px]"
              />
            )}

            {viewerIdx >= 0 && viewerIdx < items.length - 1 && (
              <button
                type="button"
                onClick={() => void handleOpenViewer(items[viewerIdx + 1])}
                className="absolute right-3 p-2 rounded-full bg-[#11151C]/80 border border-[#222B38] text-[#E8EDF4] hover:border-[#34D399] cursor-pointer"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
