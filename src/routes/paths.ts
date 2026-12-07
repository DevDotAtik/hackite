import { TOOLS } from '@/config/tools';
import type { ToolId } from '@/types/workbench';

/** Top-level routes. Every workspace page lives under `/app`. */
export const ROUTES = {
  home: '/',
  login: '/login',
  workspace: '/app',
  overview: '/app/overview',
} as const;

/** Categories whose pages sit directly under `/app` (e.g. `/app/overview`, `/app/settings`). */
const TOP_LEVEL_CATEGORIES = new Set(['general', 'system']);

/** Route segment relative to `/app`, e.g. `overview` or `recon/dns-lookup`. */
export function toolSegment(id: ToolId): string {
  const tool = TOOLS.find((t) => t.id === id);
  if (!tool || TOP_LEVEL_CATEGORIES.has(tool.category)) return id;
  return `${tool.category}/${id}`;
}

/** Absolute route for a tool. An optional target becomes a shareable `?q=` deep link. */
export function toolPath(id: ToolId, query?: string): string {
  const base = `${ROUTES.workspace}/${toolSegment(id)}`;
  const q = query?.trim();
  return q ? `${base}?q=${encodeURIComponent(q)}` : base;
}

const SEGMENT_TO_TOOL = new Map<string, ToolId>(TOOLS.map((t) => [toolSegment(t.id), t.id]));

/** Resolve the tool a pathname points at, or null when it is not a tool page. */
export function toolIdFromPath(pathname: string): ToolId | null {
  const prefix = `${ROUTES.workspace}/`;
  if (!pathname.startsWith(prefix)) return null;
  const segment = pathname.slice(prefix.length).replace(/\/+$/, '');
  return SEGMENT_TO_TOOL.get(segment) ?? null;
}

export const isWorkspacePath = (pathname: string): boolean =>
  pathname === ROUTES.workspace || pathname.startsWith(`${ROUTES.workspace}/`);
