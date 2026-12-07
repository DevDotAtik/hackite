'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCheck,
  ChevronRight,
  Home,
  LogOut,
  Menu,
  PanelLeft,
  Search,
  Settings,
  Shield,
  Smartphone,
  SquareTerminal,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { useAirLink } from '@/context/AirLinkContext';
import { useWorkbench } from '@/context/WorkbenchContext';
import { getCategoryById, getToolById } from '@/config/tools';

export const Header: React.FC = () => {
  const {
    activeTool,
    openTool,
    goHome,
    setPaletteOpen,
    setMobileMenuOpen,
    sidebarCollapsed,
    setSidebarCollapsed,
    notifications,
    unreadCount,
    alertUnreadCount,
    markAllNotificationsRead,
    dismissNotification,
    clearNotifications,
    settings,
    session,
    endSession,
    terminalOpen,
    setTerminalOpen,
  } = useWorkbench();
  const { connState, device, telemetry, savedDevices } = useAirLink();
  const onlineSavedCount = savedDevices.filter((d) => d.online).length;

  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const notifRef = useRef<HTMLDivElement | null>(null);
  const profileRef = useRef<HTMLDivElement | null>(null);

  const tool = getToolById(activeTool);
  const category = getCategoryById(tool.category);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const toneDot = (tone: string) => {
    if (tone === 'alert') return 'bg-[#FF5555]';
    if (tone === 'warn') return 'bg-[#F5C451]';
    if (tone === 'ok') return 'bg-[#A3FF6F]';
    return 'bg-[#45D6FF]';
  };

  return (
    <header className="sticky top-0 z-20 h-14 bg-[#030404]/90 backdrop-blur-md border-b border-[#1F2A23] px-3 sm:px-5 flex items-center justify-between gap-2.5 sm:gap-4">
      {/* Left: Drawer trigger + Breadcrumbs */}
      <div className="flex items-center gap-2 min-w-0 shrink-0">
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          aria-label="Open navigation menu"
          className="lg:hidden p-2 rounded-[3px] border border-[#1F2A23] bg-[#080A09] text-[#E6F0E8] hover:border-[#2A362E] cursor-pointer"
        >
          <Menu className="w-4 h-4" />
        </button>

        {sidebarCollapsed && (
          <button
            type="button"
            onClick={() => setSidebarCollapsed(false)}
            title="Expand sidebar"
            className="hidden lg:inline-flex p-1.5 rounded-[3px] border border-[#1F2A23] bg-[#080A09] text-[#84958B] hover:text-[#E6F0E8] cursor-pointer"
          >
            <PanelLeft className="w-4 h-4" />
          </button>
        )}

        <nav
          aria-label="Breadcrumb"
          className="hidden sm:flex items-center gap-1.5 text-[11px] font-mono min-w-0"
        >
          <button
            type="button"
            onClick={() => openTool('overview')}
            className="text-[#84958B] hover:text-[#A3FF6F] transition-colors cursor-pointer tracking-wider"
          >
            Hack<span className="text-[#A3FF6F]">ITE</span>
          </button>
          <ChevronRight className="w-3 h-3 text-[#1F2A23] shrink-0" />
          <span className="text-[#84958B] hidden xl:inline truncate">
            {category.shortLabel.toUpperCase()}
          </span>
          <ChevronRight className="w-3 h-3 text-[#1F2A23] hidden xl:inline shrink-0" />
          <span className="text-[#E6F0E8] font-medium truncate max-w-[160px]">
            {tool.shortName}
          </span>
        </nav>
      </div>

      {/* Center: Prominent Global Search Trigger */}
      <button
        type="button"
        onClick={() => setPaletteOpen(true)}
        className="flex-1 max-w-xl h-9 px-3 rounded-[3px] bg-[#080A09] border border-[#1F2A23] hover:border-[#2F3D33] text-left flex items-center gap-2.5 transition-colors cursor-pointer group min-w-0"
      >
        <Search className="w-3.5 h-3.5 text-[#84958B] group-hover:text-[#A3FF6F] transition-colors shrink-0" />
        <span className="text-xs font-mono text-[#84958B] truncate flex-1">
          <span className="hidden md:inline">
            Search tools, commands, categories... (Ctrl + K)
          </span>
          <span className="md:hidden">Search tools...</span>
        </span>
        <kbd className="hidden sm:inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-mono bg-[#0C100E] border border-[#1F2A23] rounded-[2px] text-[#E6F0E8] shrink-0">
          Ctrl+K
        </kbd>
      </button>

      {/* Right: AirLink + Terminal + Notifications + Operator Menu */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={() => openTool('device-link')}
          title="AirLink Device Bridge"
          className={`hidden sm:inline-flex items-center gap-1.5 h-9 px-2.5 rounded-[3px] border text-[11px] font-mono transition-colors cursor-pointer ${
            connState === 'paired' && device
              ? 'border-[#4ADE80]/40 bg-[#4ADE80]/10 text-[#4ADE80]'
              : onlineSavedCount > 0
                ? 'border-[#45D6FF]/40 bg-[#45D6FF]/10 text-[#45D6FF]'
                : 'border-[#1F2A23] bg-[#080A09] text-[#84958B] hover:text-[#E6F0E8] hover:border-[#2A362E]'
          }`}
        >
          <Smartphone className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate max-w-[180px]">
            {connState === 'paired' && device
              ? `${device.name || device.model}${telemetry ? ` · ${telemetry.screenOn ? 'Active' : 'Idle'} · ${telemetry.batteryLevel}%` : ''}`
              : onlineSavedCount > 0
                ? `${onlineSavedCount} Online`
                : 'AirLink'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setTerminalOpen((v) => !v)}
          aria-pressed={terminalOpen}
          title="Toggle terminal (`)"
          aria-label="Toggle terminal"
          className={`relative p-2 rounded-[3px] border transition-colors cursor-pointer ${
            terminalOpen
              ? 'border-[#A3FF6F]/50 bg-[#A3FF6F]/10 text-[#A3FF6F]'
              : 'border-[#1F2A23] bg-[#080A09] text-[#84958B] hover:text-[#E6F0E8] hover:border-[#2A362E]'
          }`}
        >
          <SquareTerminal className="w-4 h-4" />
        </button>

        {/* Notifications dropdown */}
        <div ref={notifRef} className="relative">
          <button
            type="button"
            onClick={() => {
              setNotifOpen((v) => !v);
              setProfileOpen(false);
            }}
            aria-label={
              alertUnreadCount > 0
                ? `Notifications (${alertUnreadCount} unread error alerts)`
                : 'Notifications'
            }
            title={
              alertUnreadCount > 0
                ? `${alertUnreadCount} active alert${alertUnreadCount > 1 ? 's' : ''}`
                : 'Notifications'
            }
            className={`relative inline-flex items-center gap-1.5 h-9 px-2 rounded-[3px] border transition-colors cursor-pointer ${
              alertUnreadCount > 0
                ? 'border-[#FF5555]/60 bg-[#FF5555]/15 text-[#FF5555] hover:bg-[#FF5555]/20'
                : 'border-[#1F2A23] bg-[#080A09] text-[#84958B] hover:text-[#E6F0E8] hover:border-[#2A362E]'
            }`}
          >
            <Bell className={`w-4 h-4 ${alertUnreadCount > 0 ? 'animate-pulse' : ''}`} />
            {alertUnreadCount > 0 ? (
              <span className="inline-flex items-center gap-1 text-[10px] font-mono font-semibold text-[#FF5555]">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#FF5555] opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-[#FF5555]" />
                </span>
                <span className="hidden sm:inline">ALERT</span>
                <span>({alertUnreadCount})</span>
              </span>
            ) : (
              unreadCount > 0 && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#A3FF6F]" />
              )
            )}
          </button>

          {notifOpen && (
            <div className="absolute right-0 mt-2 w-80 sm:w-96 max-w-[calc(100vw-1.5rem)] bg-[#0C100E] border border-[#1F2A23] rounded-[4px] shadow-[0_18px_48px_rgba(0,0,0,0.75)] overflow-hidden z-50">
              <div className="px-3.5 py-2.5 border-b border-[#1F2A23] flex items-center justify-between gap-2 bg-[#080A09]">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[11px] font-mono font-semibold tracking-wider text-[#E6F0E8] truncate">
                    NOTIFICATIONS {unreadCount > 0 ? `(${unreadCount})` : ''}
                  </span>
                  {alertUnreadCount > 0 && (
                    <span className="px-1.5 py-0.5 text-[9px] font-mono font-semibold rounded-[2px] border border-[#FF5555]/50 bg-[#FF5555]/15 text-[#FF5555] shrink-0">
                      {alertUnreadCount} ALERT{alertUnreadCount > 1 ? 'S' : ''}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={markAllNotificationsRead}
                      className="inline-flex items-center gap-1 text-[10px] font-mono text-[#A3FF6F] hover:underline cursor-pointer"
                    >
                      <CheckCheck className="w-3 h-3" />
                      <span>Mark read</span>
                    </button>
                  )}
                  {notifications.length > 0 && (
                    <button
                      type="button"
                      onClick={clearNotifications}
                      title="Clear all notifications"
                      className="inline-flex items-center gap-1 text-[10px] font-mono text-[#84958B] hover:text-[#FF5555] cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
              <div className="max-h-80 overflow-y-auto divide-y divide-[#1F2A23]/60">
                {notifications.length === 0 ? (
                  <div className="px-4 py-6 text-center text-[11px] font-mono text-[#84958B]">
                    No notifications or alerts.
                  </div>
                ) : (
                  notifications.map((n) => {
                    const isAlert = n.tone === 'alert';
                    return (
                      <div
                        key={n.id}
                        className={`px-3.5 py-2.5 text-xs transition-colors flex items-start justify-between gap-2 ${
                          isAlert
                            ? 'border-l-2 border-l-[#FF5555] bg-[#FF5555]/[0.06]'
                            : ''
                        } ${n.read ? 'opacity-65' : ''}`}
                      >
                        <div
                          onClick={() => {
                            if (n.toolId) openTool(n.toolId);
                            setNotifOpen(false);
                          }}
                          className={`flex-1 min-w-0 ${n.toolId ? 'cursor-pointer' : ''}`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 font-medium text-[#E6F0E8] truncate">
                              {isAlert ? (
                                <AlertTriangle className="w-3 h-3 text-[#FF5555] shrink-0" />
                              ) : (
                                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${toneDot(n.tone)}`} />
                              )}
                              <span className={`truncate ${isAlert ? 'text-[#FF8080]' : ''}`}>
                                {n.title}
                              </span>
                            </span>
                            <span className="text-[10px] font-mono text-[#84958B] shrink-0">
                              {n.time}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#B8C4BC] mt-1 leading-snug break-words">
                            {n.detail}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            dismissNotification(n.id);
                          }}
                          aria-label="Dismiss notification"
                          className="p-1 text-[#84958B] hover:text-[#FF5555] rounded-[2px] cursor-pointer shrink-0"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>

        {/* Profile / settings dropdown */}
        <div ref={profileRef} className="relative">
          <button
            type="button"
            onClick={() => {
              setProfileOpen((v) => !v);
              setNotifOpen(false);
            }}
            aria-label="Operator profile and settings"
            className="flex items-center gap-2 h-9 px-2.5 rounded-[3px] border border-[#1F2A23] bg-[#080A09] hover:border-[#2A362E] text-[#E6F0E8] transition-colors cursor-pointer"
          >
            <div className="w-5 h-5 rounded-[2px] bg-[#121815] border border-[#A3FF6F]/40 flex items-center justify-center text-[#A3FF6F]">
              <User className="w-3 h-3" />
            </div>
            <span className="hidden md:inline text-[11px] font-mono truncate max-w-[96px]">
              {settings.operatorHandle}
            </span>
          </button>

          {profileOpen && (
            <div className="absolute right-0 mt-2 w-56 bg-[#0C100E] border border-[#1F2A23] rounded-[4px] shadow-[0_18px_48px_rgba(0,0,0,0.75)] overflow-hidden z-50 font-mono text-xs">
              <div className="px-3.5 py-3 border-b border-[#1F2A23] bg-[#080A09]">
                <div className="text-[#E6F0E8] font-semibold truncate">
                  {settings.operatorHandle}
                </div>
                <div className="flex items-center gap-1.5 text-xs text-[#A3FF6F] mt-1">
                  <Shield className="w-3.5 h-3.5" />
                  <span>{session?.method === 'guest' ? 'GUEST SANDBOX' : 'OPERATOR SESSION'}</span>
                </div>
              </div>
              <div className="p-1.5 space-y-0.5">
                <button
                  type="button"
                  onClick={() => {
                    openTool('settings');
                    setProfileOpen(false);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-[2px] text-[#E6F0E8] hover:bg-[#121815] transition-colors cursor-pointer text-left"
                >
                  <Settings className="w-3.5 h-3.5 text-[#84958B]" />
                  <span>Workspace Settings</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen(false);
                    goHome();
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-[2px] text-[#84958B] hover:text-[#E6F0E8] hover:bg-[#121815] transition-colors cursor-pointer text-left"
                >
                  <Home className="w-3.5 h-3.5" />
                  <span>Landing Page</span>
                </button>
                <div className="my-1 border-t border-[#1F2A23]" />
                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen(false);
                    endSession();
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-[2px] text-[#FF5555] hover:bg-[#FF5555]/10 transition-colors cursor-pointer text-left"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>End session</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
