'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { getToolById } from '@/config/tools';
import { INITIAL_ACTIVITY, INITIAL_INVESTIGATIONS, INITIAL_NOTIFICATIONS } from '@/data/samples';
import {
  type OperatorSession,
  clearSession,
  fetchServerSession,
  logoutAdmin,
  persistSession,
} from '@/lib/auth/session';
import { ROUTES, isWorkspacePath, toolIdFromPath, toolPath } from '@/routes/paths';
import type {
  AccessIntent,
  ActivityEntry,
  ActivityStatus,
  NotificationItem,
  SavedInvestigation,
  ToastItem,
  ToolId,
  WorkspaceSettings,
} from '@/types/workbench';

const STORAGE_KEYS = {
  favorites: 'blackops_favorites_v1',
  activity: 'blackops_activity_v1',
  investigations: 'blackops_investigations_v1',
  recentSearches: 'blackops_recent_searches_v1',
  settings: 'blackops_settings_v1',
  sidebarCollapsed: 'blackops_sidebar_collapsed_v1',
};

const CHECKLIST_KEYS = [
  'blackops_web_checklist_v1',
  'blackops_web_checklist_custom_v1',
  'blackops_web_checklist_notes_v1',
];

const DEFAULT_FAVORITES: ToolId[] = [
  'osint-toolkit',
  'port-scanner',
  'http-inspector',
  'url-analyzer',
  'hash-generator',
];

const DEFAULT_SEARCHES = ['port scanner', 'dns', 'sha256', 'url analyzer'];

const DEFAULT_SETTINGS: WorkspaceSettings = {
  operatorHandle: 'atikkhanxyz',
  compactMode: false,
  terminalScanlines: true,
  terminalFontSize: 12,
  fastSimulations: false,
  showModeBadges: true,
  autoLogActivity: true,
};

function readStorage<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeStorage(key: string, value: unknown) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage can be unavailable (private mode / quota); state still lives in memory.
  }
}

export interface RedirectTarget {
  pathname: string;
  search?: string;
  openSearch?: boolean;
}

interface WorkbenchContextValue {
  // ---- Navigation (backed by Next.js App Router) ----
  /** Tool resolved from the current route; falls back to the overview. */
  activeTool: ToolId;
  /** Where a signed-out visitor was heading, shown on the login page. */
  accessIntent: AccessIntent | null;
  /** Stored redirect target to return to after signing in. */
  redirectTarget: RedirectTarget | null;
  setRedirectTarget: React.Dispatch<React.SetStateAction<RedirectTarget | null>>;
  /** Whether the command palette should open once upon entering the workspace. */
  pendingOpenSearch: boolean;
  consumePendingOpenSearch: () => boolean;
  goHome: () => void;
  enterWorkspace: (toolId?: ToolId, openSearch?: boolean) => void;
  /** Navigate to a tool page. A target is carried as a shareable `?q=` parameter. */
  openTool: (toolId: ToolId, prefillTarget?: string) => void;
  /** Read the `?q=` target addressed to a tool page, if the route carries one. */
  consumePivot: (toolId: ToolId) => string | null;

  // ---- Session ----
  session: OperatorSession | null;
  sessionReady: boolean;
  establishSession: (session: OperatorSession, remember: boolean) => void;
  endSession: () => void;

  // ---- Favorites, activity, investigations ----
  favorites: ToolId[];
  isFavorite: (toolId: ToolId) => boolean;
  toggleFavorite: (toolId: ToolId) => void;

  activity: ActivityEntry[];
  logActivity: (entry: {
    toolId: ToolId;
    target: string;
    result: string;
    status: ActivityStatus;
    durationMs?: number;
  }) => void;
  clearActivity: () => void;

  investigations: SavedInvestigation[];
  saveInvestigation: (item: {
    toolId: ToolId;
    target: string;
    summary: string;
    severity: ActivityStatus;
  }) => void;
  removeInvestigation: (id: string) => void;

  // ---- Search history, notifications, toasts ----
  recentSearches: string[];
  addRecentSearch: (query: string) => void;
  removeRecentSearch: (query: string) => void;
  clearRecentSearches: () => void;

  notifications: NotificationItem[];
  unreadCount: number;
  alertUnreadCount: number;
  pushNotification: (entry: {
    title: string;
    detail: string;
    tone?: ActivityStatus;
    toolId?: ToolId;
  }) => void;
  dismissNotification: (id: string) => void;
  clearNotifications: () => void;
  markAllNotificationsRead: () => void;

  toasts: ToastItem[];
  pushToast: (message: string, tone?: ToastItem['tone'], detail?: string) => void;
  dismissToast: (id: string) => void;

  // ---- Workspace chrome ----
  terminalOpen: boolean;
  setTerminalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  paletteOpen: boolean;
  setPaletteOpen: React.Dispatch<React.SetStateAction<boolean>>;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: React.Dispatch<React.SetStateAction<boolean>>;
  mobileMenuOpen: boolean;
  setMobileMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;

  // ---- Preferences ----
  settings: WorkspaceSettings;
  updateSettings: (patch: Partial<WorkspaceSettings>) => void;
  resetAllData: () => void;
  simDelay: (baseMs?: number) => number;
}

const WorkbenchContext = createContext<WorkbenchContextValue | null>(null);

export const WorkbenchProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const router = useRouter();
  const pathname = usePathname() ?? '/';
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;

  const [hydrated, setHydrated] = useState(false);
  const [sessionReady, setSessionReady] = useState(false);
  const [session, setSession] = useState<OperatorSession | null>(null);
  const [favorites, setFavorites] = useState<ToolId[]>(DEFAULT_FAVORITES);
  const [activity, setActivity] = useState<ActivityEntry[]>(INITIAL_ACTIVITY);
  const [investigations, setInvestigations] = useState<SavedInvestigation[]>(INITIAL_INVESTIGATIONS);
  const [recentSearches, setRecentSearches] = useState<string[]>(DEFAULT_SEARCHES);
  const [settings, setSettings] = useState<WorkspaceSettings>(DEFAULT_SETTINGS);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>(INITIAL_NOTIFICATIONS);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const lastNotifRef = useRef<{ sig: string; ts: number }>({ sig: '', ts: 0 });
  const [redirectTarget, setRedirectTarget] = useState<RedirectTarget | null>(null);
  const pendingOpenSearchRef = useRef(false);
  const [pendingOpenSearch, setPendingOpenSearch] = useState(false);

  // Hydrate persisted client state after mount and verify server admin session.
  useEffect(() => {
    setFavorites(readStorage(STORAGE_KEYS.favorites, DEFAULT_FAVORITES));
    setActivity(readStorage(STORAGE_KEYS.activity, INITIAL_ACTIVITY));
    setInvestigations(readStorage(STORAGE_KEYS.investigations, INITIAL_INVESTIGATIONS));
    setRecentSearches(readStorage(STORAGE_KEYS.recentSearches, DEFAULT_SEARCHES));
    setSettings({
      ...DEFAULT_SETTINGS,
      ...readStorage<Partial<WorkspaceSettings>>(STORAGE_KEYS.settings, {}),
    });
    setSidebarCollapsed(readStorage(STORAGE_KEYS.sidebarCollapsed, false));
    setHydrated(true);

    let active = true;
    void fetchServerSession().then((serverSession) => {
      if (!active) return;
      if (serverSession) {
        setSession(serverSession);
        setSettings((prev) => ({
          ...prev,
          operatorHandle: serverSession.handle,
        }));
      } else {
        clearSession();
        setSession(null);
      }
      setSessionReady(true);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    writeStorage(STORAGE_KEYS.favorites, favorites);
  }, [favorites, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    writeStorage(STORAGE_KEYS.activity, activity);
  }, [activity, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    writeStorage(STORAGE_KEYS.investigations, investigations);
  }, [investigations, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    writeStorage(STORAGE_KEYS.recentSearches, recentSearches);
  }, [recentSearches, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    writeStorage(STORAGE_KEYS.settings, settings);
  }, [settings, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    writeStorage(STORAGE_KEYS.sidebarCollapsed, sidebarCollapsed);
  }, [sidebarCollapsed, hydrated]);

  // ---- Toasts ---------------------------------------------------------------

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushNotification = useCallback(
    (entry: {
      title: string;
      detail: string;
      tone?: ActivityStatus;
      toolId?: ToolId;
    }) => {
      const now = Date.now();
      const tone = entry.tone ?? 'info';
      const sig = `${tone}::${entry.detail.trim()}`;
      if (sig === lastNotifRef.current.sig && now - lastNotifRef.current.ts < 4000) {
        return;
      }
      lastNotifRef.current = { sig, ts: now };

      const id = `n_${now}_${Math.random().toString(36).slice(2, 6)}`;
      const time = new Date(now).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      });
      setNotifications((prev) => [
        {
          id,
          title: entry.title,
          detail: entry.detail,
          time,
          read: false,
          tone,
          toolId: entry.toolId,
        },
        ...prev.slice(0, 29),
      ]);
    },
    []
  );

  const dismissNotification = useCallback((id: string) => {
    setNotifications((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const clearNotifications = useCallback(() => {
    setNotifications([]);
  }, []);

  const pushToast = useCallback(
    (message: string, tone: ToastItem['tone'] = 'success', detail?: string) => {
      const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-3), { id, message, detail, tone }]);
      if (tone === 'error') {
        const currentTool = toolIdFromPath(pathnameRef.current) ?? 'overview';
        pushNotification({
          title: detail ? message : 'Error Alert',
          detail: detail || message,
          tone: 'alert',
          toolId: currentTool,
        });
      }
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3100);
    },
    [pushNotification]
  );

  // ---- Navigation -----------------------------------------------------------

  const activeTool = useMemo<ToolId>(
    () => toolIdFromPath(pathname) ?? 'overview',
    [pathname]
  );

  const accessIntent = useMemo<AccessIntent | null>(() => {
    if (!redirectTarget) return null;
    const toolId = toolIdFromPath(redirectTarget.pathname);
    if (!toolId) return null;
    return {
      toolId,
      prefill: new URLSearchParams(redirectTarget.search ?? '').get('q') ?? undefined,
      openSearch: Boolean(redirectTarget.openSearch),
    };
  }, [redirectTarget]);

  const consumePendingOpenSearch = useCallback(() => {
    if (!pendingOpenSearchRef.current) return false;
    pendingOpenSearchRef.current = false;
    setPendingOpenSearch(false);
    return true;
  }, []);

  const goHome = useCallback(() => {
    setMobileMenuOpen(false);
    router.push(ROUTES.home);
  }, [router]);

  const openTool = useCallback(
    (toolId: ToolId, prefillTarget?: string) => {
      setMobileMenuOpen(false);
      router.push(toolPath(toolId, prefillTarget));
    },
    [router]
  );

  const enterWorkspace = useCallback(
    (toolId: ToolId = 'overview', openSearch = false) => {
      const target = toolPath(toolId);
      if (openSearch) {
        pendingOpenSearchRef.current = true;
        setPendingOpenSearch(true);
      }
      if (!session) {
        setRedirectTarget({ pathname: target, openSearch });
        router.push(ROUTES.login);
        return;
      }
      router.push(target);
    },
    [router, session]
  );

  // Stable identity on purpose: pages call this from mount effects.
  const consumePivot = useCallback((toolId: ToolId): string | null => {
    if (typeof window === 'undefined') return null;
    if (toolIdFromPath(pathnameRef.current) !== toolId) return null;
    const target = new URLSearchParams(window.location.search).get('q');
    return target && target.trim() ? target : null;
  }, []);

  // ---- Session --------------------------------------------------------------

  const establishSession = useCallback(
    (next: OperatorSession, remember: boolean) => {
      persistSession(next, remember);
      setSettings((prev) => ({
        ...prev,
        operatorHandle: next.handle,
      }));
      // RedirectIfSignedIn routes to the intended destination once session is set.
      setSession(next);
      pushToast(`Access granted · ${next.handle}`, 'success', 'Admin session established');
    },
    [pushToast]
  );

  const endSession = useCallback(() => {
    clearSession();
    void logoutAdmin();
    setSession(null);
    setRedirectTarget(null);
    setPaletteOpen(false);
    setTerminalOpen(false);
    setMobileMenuOpen(false);
    router.replace(ROUTES.login);
    pushToast('Session ended', 'info', 'Sign back in to open the workspace');
  }, [router, pushToast]);

  // Global Ctrl+K / Cmd+K
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        const path = pathnameRef.current;
        if (isWorkspacePath(path)) {
          e.preventDefault();
          setPaletteOpen((prev) => !prev);
        } else if (path === ROUTES.home) {
          e.preventDefault();
          enterWorkspace('overview', true);
        }
      } else if (e.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enterWorkspace]);

  // ---- Favorites & activity -------------------------------------------------

  const isFavorite = useCallback((toolId: ToolId) => favorites.includes(toolId), [favorites]);

  const toggleFavorite = useCallback(
    (toolId: ToolId) => {
      const tool = getToolById(toolId);
      const exists = favorites.includes(toolId);
      setFavorites((prev) => (exists ? prev.filter((id) => id !== toolId) : [...prev, toolId]));
      pushToast(
        exists ? `Removed ${tool.shortName}` : `Pinned ${tool.shortName}`,
        'info',
        exists ? 'Removed from favorites' : 'Added to favorites'
      );
    },
    [favorites, pushToast]
  );

  const logActivity = useCallback(
    (entry: {
      toolId: ToolId;
      target: string;
      result: string;
      status: ActivityStatus;
      durationMs?: number;
    }) => {
      if (!settings.autoLogActivity) return;
      const tool = getToolById(entry.toolId);
      const record: ActivityEntry = {
        id: `act_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        toolId: entry.toolId,
        toolName: tool.name,
        target: entry.target,
        timestamp: new Date().toTimeString().slice(0, 8),
        result: entry.result,
        status: entry.status,
        durationMs: entry.durationMs,
      };
      setActivity((prev) => [record, ...prev].slice(0, 60));

      if (entry.status === 'alert' || entry.status === 'warn') {
        setNotifications((prev) => [
          {
            id: `n_${Date.now()}`,
            title: `${tool.shortName} · ${entry.status === 'alert' ? 'Finding flagged' : 'Review suggested'}`,
            detail: `${entry.target} — ${entry.result}`,
            time: 'Just now',
            read: false,
            tone: entry.status,
            toolId: entry.toolId,
          },
          ...prev.slice(0, 14),
        ]);
      }
    },
    [settings.autoLogActivity]
  );

  const clearActivity = useCallback(() => {
    setActivity([]);
    pushToast('Activity log cleared', 'info');
  }, [pushToast]);

  const saveInvestigation = useCallback(
    (item: { toolId: ToolId; target: string; summary: string; severity: ActivityStatus }) => {
      const tool = getToolById(item.toolId);
      setInvestigations((prev) => [
        {
          id: `inv_${Date.now()}`,
          toolId: item.toolId,
          toolName: tool.name,
          target: item.target,
          summary: item.summary,
          savedAt: `Today, ${new Date().toTimeString().slice(0, 5)}`,
          severity: item.severity,
        },
        ...prev,
      ]);
      pushToast('Investigation saved', 'success', `${tool.shortName} · ${item.target}`);
    },
    [pushToast]
  );

  const removeInvestigation = useCallback(
    (id: string) => {
      setInvestigations((prev) => prev.filter((i) => i.id !== id));
      pushToast('Investigation removed', 'info');
    },
    [pushToast]
  );

  // ---- Search history & notifications ---------------------------------------

  const addRecentSearch = useCallback((query: string) => {
    const q = query.trim();
    if (!q || q.startsWith('>')) return;
    setRecentSearches((prev) =>
      [q, ...prev.filter((item) => item.toLowerCase() !== q.toLowerCase())].slice(0, 6)
    );
  }, []);

  const removeRecentSearch = useCallback((query: string) => {
    setRecentSearches((prev) => prev.filter((item) => item !== query));
  }, []);

  const clearRecentSearches = useCallback(() => setRecentSearches([]), []);

  const markAllNotificationsRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  }, []);

  // ---- Preferences ----------------------------------------------------------

  const updateSettings = useCallback((patch: Partial<WorkspaceSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const resetAllData = useCallback(() => {
    setFavorites(DEFAULT_FAVORITES);
    setActivity(INITIAL_ACTIVITY);
    setInvestigations(INITIAL_INVESTIGATIONS);
    setRecentSearches(DEFAULT_SEARCHES);
    setSettings((prev) => ({ ...DEFAULT_SETTINGS, operatorHandle: prev.operatorHandle }));
    setNotifications(INITIAL_NOTIFICATIONS);
    try {
      [...Object.values(STORAGE_KEYS), ...CHECKLIST_KEYS].forEach((key) => localStorage.removeItem(key));
    } catch {
      // ignore storage failures
    }
    pushToast('Workbench reset to defaults', 'warn');
  }, [pushToast]);

  const simDelay = useCallback(
    (baseMs = 580) => (settings.fastSimulations ? Math.min(180, Math.round(baseMs * 0.3)) : baseMs),
    [settings.fastSimulations]
  );

  const unreadCount = notifications.filter((n) => !n.read).length;
  const alertUnreadCount = notifications.filter((n) => !n.read && n.tone === 'alert').length;

  return (
    <WorkbenchContext.Provider
      value={{
        activeTool,
        accessIntent,
        redirectTarget,
        setRedirectTarget,
        pendingOpenSearch,
        consumePendingOpenSearch,
        goHome,
        enterWorkspace,
        openTool,
        consumePivot,
        session,
        sessionReady,
        establishSession,
        endSession,
        favorites,
        isFavorite,
        toggleFavorite,
        activity,
        logActivity,
        clearActivity,
        investigations,
        saveInvestigation,
        removeInvestigation,
        recentSearches,
        addRecentSearch,
        removeRecentSearch,
        clearRecentSearches,
        notifications,
        unreadCount,
        alertUnreadCount,
        pushNotification,
        dismissNotification,
        clearNotifications,
        markAllNotificationsRead,
        toasts,
        pushToast,
        dismissToast,
        terminalOpen,
        setTerminalOpen,
        paletteOpen,
        setPaletteOpen,
        sidebarCollapsed,
        setSidebarCollapsed,
        mobileMenuOpen,
        setMobileMenuOpen,
        settings,
        updateSettings,
        resetAllData,
        simDelay,
      }}
    >
      {children}
    </WorkbenchContext.Provider>
  );
};

export function useWorkbench() {
  const ctx = useContext(WorkbenchContext);
  if (!ctx) throw new Error('useWorkbench must be used inside WorkbenchProvider');
  return ctx;
}
