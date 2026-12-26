/** Where the operator was heading before being sent to the login screen. */
export interface AccessIntent {
  toolId: ToolId;
  prefill?: string;
  openSearch?: boolean;
}

export type CategoryId =
  | 'general'
  | 'recon'
  | 'pentest'
  | 'network'
  | 'social'
  | 'utilities'
  | 'automation'
  | 'system';

export type ToolId =
  // GENERAL
  | 'overview'
  | 'terminal'
  | 'recent-activity'
  | 'favorites'
  // RECON
  | 'osint-toolkit'
  | 'domain-lookup'
  | 'dns-lookup'
  | 'whois-lookup'
  | 'ip-lookup'
  | 'subdomain-finder'
  | 'username-search'
  | 'email-intelligence'
  | 'breach-lookup'
  // PENTEST
  | 'port-scanner'
  | 'cve-lookup'
  | 'http-inspector'
  | 'route-discovery'
  | 'security-headers'
  | 'ssl-checker'
  | 'web-checklist'
  | 'active-port-scanner'
  | 'malware-sandbox'
  // NETWORK
  | 'ip-calculator'
  | 'dns-resolver'
  | 'network-diagnostics'
  | 'packet-capture'
  // SOCIAL ENGINEERING LAB
  | 'phishing-simulator'
  | 'email-header-analyzer'
  | 'url-analyzer'
  | 'lookalike-domain'
  // UTILITIES
  | 'hash-generator'
  | 'hash-identifier'
  | 'base64-codec'
  | 'jwt-inspector'
  | 'password-strength'
  | 'ioc-regex'
  | 'temp-mail'
  | 'device-link'
  | 'media-downloader'
  // AUTOMATION
  | 'youtube-shorts'
  // SYSTEM
  | 'settings';

export type ExecutionMode = 'local' | 'live-free' | 'educational' | 'unavailable' | 'system';

export interface ToolDefinition {
  id: ToolId;
  name: string;
  shortName: string;
  category: CategoryId;
  description: string;
  icon: string;
  tags: string[];
  mode: ExecutionMode;
  providers?: string[];
  disabledTag?: 'PAID API' | 'CLI ONLY' | 'KEY REQ';
  disabledReason?: string;
  disabledDetail?: string;
  cliAlternative?: string;
  alternativeToolId?: ToolId;
  alternativeLabel?: string;
  alternativeUrl?: string;
  featured?: boolean;
  quickLaunch?: boolean;
  priority?: boolean;
  shortcutCode?: string;
}

export interface CategoryDefinition {
  id: CategoryId;
  label: string;
  shortLabel: string;
  icon: string;
  description: string;
  defaultOpen?: boolean;
}

export type ActivityStatus = 'ok' | 'warn' | 'alert' | 'info';

export interface ActivityEntry {
  id: string;
  toolId: ToolId;
  toolName: string;
  target: string;
  timestamp: string;
  result: string;
  status: ActivityStatus;
  durationMs?: number;
}

export interface SavedInvestigation {
  id: string;
  toolId: ToolId;
  toolName: string;
  target: string;
  summary: string;
  savedAt: string;
  notes?: string;
  severity: ActivityStatus;
}

export interface NotificationItem {
  id: string;
  title: string;
  detail: string;
  time: string;
  read: boolean;
  tone: ActivityStatus;
  toolId?: ToolId;
}

export interface ToastItem {
  id: string;
  message: string;
  detail?: string;
  tone: 'success' | 'info' | 'warn' | 'error';
}

export interface WorkspaceSettings {
  operatorHandle: string;
  compactMode: boolean;
  terminalFontSize: number;
  terminalScanlines: boolean;
  fastSimulations: boolean;
  showModeBadges: boolean;
  autoLogActivity: boolean;
}
