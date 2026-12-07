// HackITE live operator shell engine.
// Every command runs live public-source lookups (lib/api/publicSources.ts)
// or offline cryptographic/parsing utilities (lib/security/*).
// Supports Unix pipes (grep/head/tail/wc/sort/uniq/cut/tr/nl/tac), &&/; chaining,
// aliases, history, man pages, Tab completion, and --full GUI hand-off.

import type {
  ActivityEntry,
  ActivityStatus,
  SavedInvestigation,
  ToolId,
  WorkspaceSettings,
} from '@/types/workbench';
import { toolPath } from '@/routes/paths';
import { ACTIVE_TOOLS, CATEGORIES, TOOLS, UNAVAILABLE_TOOLS, getToolById } from '@/config/tools';
import {
  PHISHING_SCENARIOS,
  SAMPLE_EMAIL_HEADERS,
  SAMPLE_JWT,
  WEB_CHECKLIST_ITEMS,
} from '@/data/samples';
import {
  analyzePassword,
  analyzeUrl,
  calculateSubnet,
  computeHash,
  decodeBase64,
  decodeJwt,
  encodeBase64,
  generateLookalikes,
  parseEmailHeaders,
} from '@/lib/security/analyzers';
import {
  CodecId,
  extractIocs,
  identifyHashExtended,
  runCodec,
  sha1Hex,
} from '@/lib/security/toolkit';
import {
  DOH_PROVIDERS,
  PORT_SERVICE_NAMES,
  checkPwnedPassword,
  checkUsernamesLive,
  clearApiCache,
  evaluateSecurityHeaders,
  fetchEmailIntelligence,
  fetchHackerTargetHeaders,
  fetchIpIntelligence,
  fetchMdnObservatory,
  fetchMitreCve,
  fetchMyPublicIp,
  fetchRdap,
  fetchShodanInternetDb,
  fetchSubdomainsLive,
  globalpingDiag,
  globalpingHttp,
  isIpv4,
  isPrivateIp,
  normalizeDomain,
  queryAllDnsRecords,
  queryDoH,
  queryDoHWithFailover,
  queryOsvPackage,
  verifyDomainResolvesDoH,
} from '@/lib/api/publicSources';

export type Tone = 'default' | 'ok' | 'info' | 'warn' | 'err' | 'muted' | 'accent';

export interface TermSegment {
  text: string;
  tone?: Tone;
  bold?: boolean;
}

export interface TermLine {
  segments: TermSegment[];
}

export type ShellAction =
  | { type: 'open-tool'; toolId: ToolId; prefill?: string }
  | { type: 'palette' }
  | { type: 'logout' }
  | { type: 'clear' }
  | { type: 'close' };

export interface ShellResult {
  lines: TermLine[];
  action?: ShellAction;
  cwd?: string;
  code: number;
}

export interface ShellContext {
  handle: string;
  cwd: string;
  startedAt: number;
  history: string[];
  aliases: Record<string, string>;
  favorites: ToolId[];
  activity: ActivityEntry[];
  investigations: SavedInvestigation[];
  settings: WorkspaceSettings;
  openTool: (toolId: ToolId, prefill?: string) => void;
  logActivity: (entry: {
    toolId: ToolId;
    target: string;
    result: string;
    status: ActivityStatus;
    durationMs?: number;
  }) => void;
  toggleFavorite: (toolId: ToolId) => void;
  openPalette: () => void;
  logout: () => void;
  setAliases: (aliases: Record<string, string>) => void;
  clearHistory: () => void;
}

export const line = (text: string, tone: Tone = 'default', bold = false): TermLine => ({
  segments: [{ text, tone, bold }],
});

export const segments = (...segs: TermSegment[]): TermLine => ({ segments: segs });

export const plain = (l: TermLine): string => l.segments.map((s) => s.text).join('');

function table(headers: string[], rows: (string | number)[][]): TermLine[] {
  if (rows.length === 0) return [line('  (no results)', 'muted')];
  const cells = rows.map((r) => r.map((c) => String(c)));
  const widths = headers.map((h, i) =>
    Math.max(h.length, ...cells.map((r) => (r[i] ?? '').length))
  );
  const fmt = (row: string[]) =>
    row.map((c, i) => (i === row.length - 1 ? c : c.padEnd(widths[i]))).join('  ');
  return [line(fmt(headers), 'muted'), ...cells.map((r) => line(fmt(r)))];
}

const ok = (lines: TermLine[], extra?: { action?: ShellAction; cwd?: string }): ShellResult => ({
  lines,
  code: 0,
  ...extra,
});

const fail = (message: string, hint?: string): ShellResult => ({
  lines: [line(`[!] ${message}`, 'err'), ...(hint ? [line(hint, 'muted')] : [])],
  code: 1,
});

const need = (usage: string, examples: string[] = []): ShellResult => ({
  lines: [line(`usage: ${usage}`, 'warn'), ...examples.map((e) => line(`  ${e}`, 'muted'))],
  code: 2,
});

const tip = (toolId: ToolId): TermLine =>
  line(`↳ open ${toolId}   ·   add --full to launch in GUI`, 'muted');

const errMsg = (e: unknown) => (e instanceof Error ? e.message : 'Request failed');

type Handler = (args: string[], ctx: ShellContext, stdin: string) => ShellResult | Promise<ShellResult>;

export interface CommandSpec {
  name: string;
  aliases: string[];
  usage: string;
  summary: string;
  group: string;
  toolId?: ToolId;
  examples?: string[];
  handler: Handler;
}

const ALGS = ['MD5', 'SHA-1', 'SHA-256', 'SHA-384', 'SHA-512', 'CRC32'] as const;

const findTool = (query: string) => {
  const q = query.trim().toLowerCase();
  return (
    TOOLS.find((t) => t.id === q) ??
    TOOLS.find((t) => t.name.toLowerCase() === q) ??
    TOOLS.find((t) => t.shortName.toLowerCase() === q) ??
    TOOLS.find((t) => t.name.toLowerCase().includes(q) || t.tags.some((tag) => tag === q))
  );
};

const log = (
  ctx: ShellContext,
  toolId: ToolId,
  target: string,
  result: string,
  status: ActivityStatus = 'info'
) => ctx.logActivity({ toolId, target, result, status });

const ASCII = [
  '  ▄▄▄▄▄▄▄▄▄▄▄▄▄▄  ',
  ' █▀▀▀▀▀▀▀▀▀▀▀▀█  ',
  ' █   H A C K   █  ',
  ' █    I T E    █  ',
  ' █▄▄▄▄▄▄▄▄▄▄▄▄█  ',
  '   ◢◤ Hack.I.T.E ◢◤ ',
];

const COMMANDS: CommandSpec[] = [
  // ---- General ------------------------------------------------------------
  {
    name: 'help',
    aliases: ['?'],
    usage: 'help [topic]',
    summary: 'List commands, or filter by group',
    group: 'General',
    handler: (args) => {
      const topic = args[0]?.toLowerCase();
      const groups = Array.from(new Set(COMMANDS.map((c) => c.group)));
      const selected = topic ? groups.filter((g) => g.toLowerCase().includes(topic)) : groups;
      if (topic && selected.length === 0) {
        return fail(`no help topic "${topic}"`, `groups: ${groups.join(', ')}`);
      }
      const lines: TermLine[] = [
        line('HackITE live operator shell — Intelligence Tools Explorer', 'accent', true),
        line('$ cmd [args] [--full]  |  pipes: grep, head, tail, wc, sort, uniq, cut, tr, nl, tac', 'muted'),
      ];
      for (const group of selected) {
        lines.push(line(''), line(group.toUpperCase(), 'info', true));
        for (const cmd of COMMANDS.filter((c) => c.group === group)) {
          const aliases = cmd.aliases.length ? ` (${cmd.aliases.join(', ')})` : '';
          lines.push(
            segments(
              { text: `  ${cmd.usage.padEnd(32)}`, tone: 'default' },
              { text: cmd.summary + aliases, tone: 'muted' }
            )
          );
        }
      }
      lines.push(line(''), line('man <cmd> for details · Tab completes · ↑↓ history · Ctrl+L clears', 'muted'));
      return ok(lines);
    },
  },
  {
    name: 'man',
    aliases: ['manpage'],
    usage: 'man <command>',
    summary: 'Show the manual page for a command',
    group: 'General',
    handler: (args) => {
      const name = args[0]?.toLowerCase();
      if (!name) return need('man <command>', ['man scan', 'man cve', 'man dns']);
      const cmd = COMMAND_MAP[name] ?? COMMANDS.find((c) => c.aliases.includes(name));
      if (!cmd) return fail(`no manual entry for ${name}`, 'Try "help" for the command index.');
      const lines: TermLine[] = [
        line(`${cmd.name.toUpperCase()} — ${cmd.summary}`, 'accent', true),
        line(''),
        line('SYNOPSIS', 'info', true),
        line(`    ${cmd.usage}`),
        line(''),
        line('GROUP', 'info', true),
        line(`    ${cmd.group}${cmd.toolId ? `  ·  workspace: ${cmd.toolId}` : ''}`),
      ];
      if (cmd.aliases.length) {
        lines.push(line(''), line('ALIASES', 'info', true), line(`    ${cmd.aliases.join(', ')}`));
      }
      if (cmd.examples?.length) {
        lines.push(line(''), line('EXAMPLES', 'info', true), ...cmd.examples.map((e) => line(`    $ ${e}`)));
      }
      lines.push(
        line(''),
        line('OPTIONS', 'info', true),
        line('    --full    Run inline, then open the matching workspace tool'),
        line('    --help    Print this manual page')
      );
      return ok(lines);
    },
  },
  { name: 'clear', aliases: ['cls'], usage: 'clear', summary: 'Clear the terminal buffer', group: 'General', handler: () => ok([], { action: { type: 'clear' } }) },
  {
    name: 'clearcache',
    aliases: ['flush'],
    usage: 'clearcache',
    summary: 'Flush session API cache',
    group: 'General',
    handler: () => ok([line(`[+] Flushed ${clearApiCache()} cached API response(s)`, 'ok')]),
  },
  {
    name: 'exit',
    aliases: ['quit', 'logout'],
    usage: 'exit',
    summary: 'End the operator session',
    group: 'General',
    handler: () => ok([line('Closing operator session…', 'muted')], { action: { type: 'logout' } }),
  },
  {
    name: 'history',
    aliases: ['hist'],
    usage: 'history [-c]',
    summary: 'Show or clear command history',
    group: 'General',
    handler: (args, ctx) => {
      if (args.includes('-c')) {
        ctx.clearHistory();
        return ok([line('[+] Command history cleared', 'ok')]);
      }
      if (!ctx.history.length) return ok([line('(history is empty)', 'muted')]);
      return ok(ctx.history.map((h, i) => segments({ text: `${String(i + 1).padStart(4)}  `, tone: 'muted' }, { text: h })));
    },
  },
  {
    name: 'alias',
    aliases: [],
    usage: "alias [name='command']",
    summary: 'List or define shell aliases',
    group: 'General',
    handler: (args, ctx) => {
      if (args.length === 0) {
        const entries = Object.entries(ctx.aliases);
        return ok([
          line('Shell aliases', 'accent', true),
          ...(entries.length ? entries.map(([k, v]) => line(`  ${k}='${v}'`)) : [line('  (none defined)', 'muted')]),
        ]);
      }
      const match = args.join(' ').match(/^([a-z0-9_-]+)=(.*)$/i);
      if (!match) return need("alias name='command'", ["alias d='domain'"]);
      const [, name, value] = match;
      if (COMMAND_MAP[name]) return fail(`cannot alias over command "${name}"`);
      const next = { ...ctx.aliases, [name]: value.replace(/^['"]|['"]$/g, '') };
      ctx.setAliases(next);
      return ok([line(`[+] alias ${name}='${next[name]}'`, 'ok')]);
    },
  },
  {
    name: 'unalias',
    aliases: [],
    usage: 'unalias <name>',
    summary: 'Remove a shell alias',
    group: 'General',
    handler: (args, ctx) => {
      const name = args[0];
      if (!name) return need('unalias <name>');
      if (!ctx.aliases[name]) return fail(`alias "${name}" not found`);
      const next = { ...ctx.aliases };
      delete next[name];
      ctx.setAliases(next);
      return ok([line(`[+] removed alias ${name}`, 'ok')]);
    },
  },
  { name: 'echo', aliases: [], usage: 'echo <text>', summary: 'Print text back', group: 'General', handler: (args) => ok([line(args.join(' ') || '')]) },
  { name: 'date', aliases: [], usage: 'date', summary: 'Show local date & time', group: 'General', handler: () => ok([line(new Date().toString())]) },
  {
    name: 'uptime',
    aliases: [],
    usage: 'uptime',
    summary: 'Show session uptime',
    group: 'General',
    handler: (_a, ctx) => {
      const secs = Math.max(0, Math.floor((Date.now() - ctx.startedAt) / 1000));
      const hh = String(Math.floor(secs / 3600)).padStart(2, '0');
      const mm = String(Math.floor((secs % 3600) / 60)).padStart(2, '0');
      const ss = String(secs % 60).padStart(2, '0');
      return ok([line(`up ${hh}:${mm}:${ss}, 1 operator, $0 external API cost`)]);
    },
  },
  { name: 'uname', aliases: [], usage: 'uname [-a]', summary: 'Print shell runtime info', group: 'General', handler: () => ok([line('HackITE 2.4-live-free browser-shell x86_64 (no-key public CORS APIs + WebCrypto)')]) },
  { name: 'whoami', aliases: [], usage: 'whoami', summary: 'Print signed-in operator handle', group: 'General', handler: (_a, ctx) => ok([line(`${ctx.handle} (local-session, zero external login)`, 'ok')]) },
  { name: 'pwd', aliases: [], usage: 'pwd', summary: 'Print working directory', group: 'General', handler: (_a, ctx) => ok([line(`/home/${ctx.handle}${ctx.cwd === '~' ? '' : '/' + ctx.cwd.replace(/^~\//, '')}`)]) },
  {
    name: 'cd',
    aliases: [],
    usage: 'cd <dir>',
    summary: 'Change directory (groups, tools, ~)',
    group: 'General',
    handler: (args) => {
      const target = args[0] ?? '~';
      if (target === '~' || target === '/' || target === '..') return ok([], { cwd: '~' });
      if (target === 'tools') return ok([], { cwd: '~/tools' });
      const group = CATEGORIES.find((c) => c.id === target.toLowerCase());
      if (group) return ok([], { cwd: `~/${group.id}` });
      const tool = findTool(target);
      if (tool) return ok([], { cwd: `~/tools/${tool.id}` });
      return fail(`cd: no such directory: ${target}`);
    },
  },
  {
    name: 'ls',
    aliases: ['dir'],
    usage: 'ls',
    summary: 'List categories or tools',
    group: 'General',
    handler: (_a, ctx) => {
      if (ctx.cwd === '~/tools') {
        return ok(table(['ID', 'NAME', 'MODE'], TOOLS.map((t) => [t.id, t.name, t.mode === 'unavailable' ? `OFF (${t.disabledTag})` : t.mode])));
      }
      const group = ctx.cwd.startsWith('~/') ? ctx.cwd.slice(2) : '';
      if (group && CATEGORIES.some((c) => c.id === group)) {
        return ok(table(['ID', 'NAME', 'MODE'], TOOLS.filter((t) => t.category === group).map((t) => [t.id, t.name, t.mode === 'unavailable' ? `OFF (${t.disabledTag})` : t.mode])));
      }
      return ok([
        ...table(['DIRECTORY', 'ACTIVE / GRAYED'], CATEGORIES.map((c) => {
          const all = TOOLS.filter((t) => t.category === c.id);
          const off = all.filter((t) => t.mode === 'unavailable').length;
          return [`${c.id}/`, `${all.length - off} active${off ? `, ${off} grayed` : ''}`];
        })),
      ]);
    },
  },
  {
    name: 'cat',
    aliases: [],
    usage: 'cat <tool>',
    summary: 'Describe a workspace tool & its live data sources',
    group: 'General',
    handler: (args) => {
      const name = args.join(' ');
      if (!name) return need('cat <tool>', ['cat port-scanner', 'cat breach-lookup']);
      const tool = findTool(name);
      if (!tool) return fail(`cat: ${name}: no such tool`);
      return ok([
        line(tool.name, tool.mode === 'unavailable' ? 'muted' : 'accent', true),
        line(tool.description),
        line(`id: ${tool.id}  group: ${tool.category}  mode: ${tool.mode}`, 'muted'),
        line(`route: #${toolPath(tool.id)}`, 'muted'),
        ...(tool.providers?.length ? [line(`sources: ${tool.providers.join(', ')}`, 'info')] : []),
        ...(tool.disabledReason ? [line(`disabled: ${tool.disabledReason}`, 'warn')] : []),
        ...(tool.cliAlternative ? [line(`cli: $ ${tool.cliAlternative}`, 'muted')] : []),
      ]);
    },
  },
  {
    name: 'env',
    aliases: [],
    usage: 'env',
    summary: 'Show shell environment',
    group: 'General',
    handler: (_a, ctx) =>
      ok([
        line(`OPERATOR=${ctx.handle}`),
        line('SHELL=/bin/hackite'),
        line(`PWD=${ctx.cwd}`),
        line('API_COST=0'),
        line('EXTERNAL_LOGIN=none'),
        line(`ACTIVE_TOOLS=${ACTIVE_TOOLS.length}`),
        line(`GRAYED_TOOLS=${UNAVAILABLE_TOOLS.length}`),
      ]),
  },
  {
    name: 'neofetch',
    aliases: ['fetch', 'banner'],
    usage: 'neofetch',
    summary: 'Print HackITE banner & specs',
    group: 'General',
    handler: (_a, ctx) =>
      ok([
        ...ASCII.map((a, i) =>
          segments(
            { text: a, tone: 'accent', bold: i === 0 },
            {
              text:
                i === 0
                  ? `  ${ctx.handle}@hackite`
                  : i === 1
                  ? '  ──────────────────────────'
                  : i === 2
                  ? '  Build   Hack.I.T.E 2.4 Live Free'
                  : i === 3
                  ? `  Tools   ${ACTIVE_TOOLS.length} free · ${UNAVAILABLE_TOOLS.length} grayed`
                  : i === 4
                  ? '  APIs    DoH · RDAP · Shodan · Globalping'
                  : '  Data    Public sources · local crypto',
              tone: i === 0 ? 'default' : 'muted',
              bold: i === 0,
            }
          )
        ),
      ]),
  },
  {
    name: 'sudo',
    aliases: [],
    usage: 'sudo <command>',
    summary: 'Elevate privileges',
    group: 'General',
    handler: (args) =>
      args.join(' ') === 'make me a sandwich'
        ? ok([line('[sudo] granted: sandwich.tar.gz not found.', 'ok')])
        : fail(`${args[0] || 'command'}: browser sandbox cannot elevate privileges.`),
  },

  // ---- Workspace ----------------------------------------------------------
  {
    name: 'status',
    aliases: ['hackite', 'blackops'],
    usage: 'status',
    summary: 'Show workbench & live API status',
    group: 'Workspace',
    toolId: 'overview',
    handler: (_a, ctx) =>
      ok([
        line('[+] HackITE (Intelligence Tools Explorer) ready (public sources · offline crypto)', 'ok'),
        line(`[+] ${ACTIVE_TOOLS.length} workable tools (${UNAVAILABLE_TOOLS.length} paid/CLI-only grayed out)`, 'ok'),
        line('[+] Live sources: DoH × 5, ICANN RDAP, Shodan InternetDB, Globalping, MDN Observatory, MITRE CVE, OSV.dev, HIBP k-Anon', 'info'),
        line(`[*] Pinned: ${ctx.favorites.length} · Activity: ${ctx.activity.length} · Saved: ${ctx.investigations.length}`, 'muted'),
      ]),
  },
  {
    name: 'tools',
    aliases: ['modules'],
    usage: 'tools [group|--grayed]',
    summary: 'List all active and grayed-out tools',
    group: 'Workspace',
    handler: (args) => {
      const f = args[0]?.toLowerCase();
      const filtered = TOOLS.filter(
        (t) => !f || t.category === f || (f === '--grayed' && t.mode === 'unavailable')
      );
      if (f && !filtered.length) return fail(`no tools matched "${f}"`);
      return ok(
        table(
          ['ID', 'NAME', 'GROUP', 'STATUS'],
          filtered.map((t) => [t.id, t.shortName, t.category, t.mode === 'unavailable' ? `GRAYED (${t.disabledTag})` : t.mode.toUpperCase()])
        )
      );
    },
  },
  {
    name: 'search',
    aliases: ['find'],
    usage: 'search <query>',
    summary: 'Search tools by name or tag',
    group: 'Workspace',
    handler: (args) => {
      const q = args.join(' ').toLowerCase();
      if (!q) return need('search <query>', ['search cve', 'search dns']);
      const hits = TOOLS.filter(
        (t) => t.name.toLowerCase().includes(q) || t.description.toLowerCase().includes(q) || t.tags.some((tag) => tag.includes(q))
      );
      if (!hits.length) return fail(`no tools matched "${q}"`);
      return ok(table(['ID', 'NAME', 'STATUS'], hits.map((t) => [t.id, t.name, t.mode === 'unavailable' ? `OFF (${t.disabledTag})` : t.mode])));
    },
  },
  {
    name: 'open',
    aliases: ['goto', 'launch'],
    usage: 'open <tool> [target]',
    summary: 'Open any tool workspace prefilled',
    group: 'Workspace',
    handler: (args) => {
      if (!args[0]) return need('open <tool> [target]', ['open port-scanner 45.33.32.156']);
      const tool = findTool(args[0]);
      if (!tool) return fail(`no tool named "${args[0]}"`, 'Run "tools" for valid ids.');
      const target = args.slice(1).join(' ').trim();
      return ok([line(`[+] launching ${tool.name}${target ? ` → ${target}` : ''}`, 'ok')], {
        action: { type: 'open-tool', toolId: tool.id, prefill: target || undefined },
      });
    },
  },
  {
    name: 'fav',
    aliases: ['favorites'],
    usage: 'fav [add|rm <tool>]',
    summary: 'List or update pinned tools',
    group: 'Workspace',
    toolId: 'favorites',
    handler: (args, ctx) => {
      const act = args[0];
      if (act === 'add' || act === 'rm') {
        const tool = findTool(args.slice(1).join(' '));
        if (!tool) return need(`fav ${act} <tool>`);
        if (tool.mode === 'unavailable') return fail(`cannot pin grayed-out tool "${tool.name}"`);
        const has = ctx.favorites.includes(tool.id);
        if ((act === 'add' && has) || (act === 'rm' && !has)) {
          return ok([line(`[=] ${tool.shortName} already ${has ? 'pinned' : 'unpinned'}`, 'muted')]);
        }
        ctx.toggleFavorite(tool.id);
        return ok([line(`[+] ${act === 'add' ? 'pinned' : 'unpinned'} ${tool.shortName}`, 'ok')]);
      }
      if (!ctx.favorites.length) return ok([line('No pinned tools.', 'muted')]);
      return ok(table(['ID', 'NAME'], ctx.favorites.map((id) => [id, getToolById(id).name])));
    },
  },
  {
    name: 'recent',
    aliases: ['last'],
    usage: 'recent',
    summary: 'Show recent operations',
    group: 'Workspace',
    toolId: 'recent-activity',
    handler: (_a, ctx) =>
      ctx.activity.length
        ? ok(table(['TIME', 'TOOL', 'TARGET', 'RESULT'], ctx.activity.slice(0, 10).map((a) => [a.timestamp, a.toolName, a.target.slice(0, 24), a.result.slice(0, 34)])))
        : ok([line('No operations logged yet.', 'muted')]),
  },
  {
    name: 'saved',
    aliases: ['investigations'],
    usage: 'saved',
    summary: 'List saved investigations',
    group: 'Workspace',
    toolId: 'recent-activity',
    handler: (_a, ctx) =>
      ctx.investigations.length
        ? ok(table(['SAVED', 'TOOL', 'TARGET'], ctx.investigations.map((i) => [i.savedAt, i.toolName, i.target])))
        : ok([line('No saved investigations.', 'muted')]),
  },
  {
    name: 'settings',
    aliases: ['prefs'],
    usage: 'settings',
    summary: 'Show active preferences',
    group: 'Workspace',
    toolId: 'settings',
    handler: (_a, ctx) =>
      ok([
        line(`operator   ${ctx.settings.operatorHandle}`),
        line(`font size  ${ctx.settings.terminalFontSize}px`),
        line(`scanlines  ${ctx.settings.terminalScanlines ? 'on' : 'off'}`),
        line(`auto log   ${ctx.settings.autoLogActivity ? 'on' : 'off'}`),
      ]),
  },
  { name: 'palette', aliases: ['command'], usage: 'palette', summary: 'Open Ctrl+K command palette', group: 'Workspace', handler: () => ok([line('[*] Opening command palette…', 'info')], { action: { type: 'palette' } }) },
  { name: 'close', aliases: [], usage: 'close', summary: 'Close the terminal dock', group: 'Workspace', handler: () => ok([], { action: { type: 'close' } }) },

  // ---- Live Free Recon ----------------------------------------------------
  {
    name: 'myip',
    aliases: ['publicip'],
    usage: 'myip',
    summary: 'Detect your live public IP address',
    group: 'Recon',
    toolId: 'ip-lookup',
    handler: async (_a, ctx) => {
      try {
        const ip = await fetchMyPublicIp();
        log(ctx, 'ip-lookup', ip, 'public IP detected [CLI]', 'info');
        return ok([line(ip, 'accent', true), line('Run "ip ' + ip + '" for full GeoIP, BGP & Shodan ports.', 'muted')]);
      } catch (e) {
        return fail(errMsg(e));
      }
    },
  },
  {
    name: 'dns',
    aliases: ['dig', 'host'],
    usage: 'dns <domain> [type]',
    summary: 'Live DNS-over-HTTPS record lookup',
    group: 'Recon',
    toolId: 'dns-lookup',
    examples: ['dns cloudflare.com', 'dns github.com MX', 'dns cloudflare.com | grep TXT'],
    handler: async (args, ctx) => {
      if (!args[0]) return need('dns <domain> [A|AAAA|MX|TXT|NS|CAA]');
      try {
        const dom = normalizeDomain(args[0]);
        const rt = args[1]?.toUpperCase();
        if (rt) {
          const r = await queryDoHWithFailover(dom, rt);
          log(ctx, 'dns-lookup', `${dom} (${rt})`, `${r.records.length} live records [CLI]`, 'ok');
          return ok([
            line(`;; ${r.statusName} · ${r.provider} · ${r.rttMs}ms${r.ad ? ' · DNSSEC AD' : ''}`, 'muted'),
            ...table(['TYPE', 'TTL', 'DATA'], r.records.map((x) => [x.type, `${x.ttl}s`, x.value])),
            tip('dns-lookup'),
          ]);
        }
        const all = await queryAllDnsRecords(dom);
        log(ctx, 'dns-lookup', dom, `${all.records.length} live records [CLI]`, 'ok');
        return ok([
          line(`;; ${all.statusName} · ${all.provider}${all.dnssec ? ' · DNSSEC AD' : ''}`, 'muted'),
          ...table(['TYPE', 'TTL', 'DATA'], all.records.map((x) => [x.type, `${x.ttl}s`, x.value])),
          ...(all.techStack.length ? [line(`stack: ${all.techStack.join(', ')}`, 'info')] : []),
          tip('dns-lookup'),
        ]);
      } catch (e) {
        return fail(errMsg(e));
      }
    },
  },
  {
    name: 'whois',
    aliases: ['rdap'],
    usage: 'whois <domain|ip|AS#>',
    summary: 'Live ICANN RDAP lookup (direct .io/.dev/.app)',
    group: 'Recon',
    toolId: 'whois-lookup',
    examples: ['whois github.com', 'whois github.io', 'whois AS13335'],
    handler: async (args, ctx) => {
      if (!args[0]) return need('whois <domain|ip|AS13335>');
      try {
        const r = await fetchRdap(args[0]);
        log(ctx, 'whois-lookup', r.query, `${r.registrar} [CLI]`, 'ok');
        return ok([
          line(`RDAP ${r.objectClass.toUpperCase()} — ${r.query}`, 'accent', true),
          line(`registrar   ${r.registrar}`),
          line(`created     ${r.createdDate}${r.domainAgeDays !== null ? ` (${r.domainAgeDays}d ago)` : ''}`),
          line(`updated     ${r.updatedDate}`),
          line(`expires     ${r.expiresDate}${r.daysUntilExpiry !== null ? ` (${r.daysUntilExpiry}d left)` : ''}`),
          ...(r.cidr ? [line(`cidr        ${r.cidr}`)] : []),
          ...(r.abuseEmail !== '—' ? [line(`abuse       ${r.abuseEmail}`)] : []),
          ...(r.nameservers.length ? [line(`ns          ${r.nameservers.join(', ')}`)] : []),
          ...(r.statusFlags.length ? [line(`status      ${r.statusFlags.join(', ')}`, 'muted')] : []),
          tip('whois-lookup'),
        ]);
      } catch (e) {
        return fail(errMsg(e), 'Some ccTLDs omit CORS headers; try https://client.rdap.org');
      }
    },
  },
  {
    name: 'domain',
    aliases: ['dom'],
    usage: 'domain <name>',
    summary: 'Live DNS + RDAP + tech stack + MDN grade',
    group: 'Recon',
    toolId: 'domain-lookup',
    examples: ['domain cloudflare.com', 'domain mozilla.org --full'],
    handler: async (args, ctx) => {
      if (!args[0]) return need('domain <name>');
      try {
        const dom = normalizeDomain(args[0]);
        const [dns, rdap, obs] = await Promise.allSettled([
          queryAllDnsRecords(dom),
          fetchRdap(dom),
          fetchMdnObservatory(dom),
        ]);
        if (dns.status === 'rejected') return fail(errMsg(dns.reason));
        const d = dns.value;
        const r = rdap.status === 'fulfilled' ? rdap.value : null;
        const m = obs.status === 'fulfilled' ? obs.value : null;
        log(ctx, 'domain-lookup', dom, `${d.records.length} DNS${m ? ` · MDN ${m.grade}` : ''} [CLI]`, 'ok');
        return ok([
          line(`${dom}  ·  ${d.records.length} DNS records${m ? `  ·  MDN ${m.grade} (${m.score})` : ''}`, 'accent', true),
          ...(r ? [line(`registrar ${r.registrar} · created ${r.createdDate} · expires ${r.expiresDate}`, 'info')] : [line('rdap: unavailable for this TLD', 'muted')]),
          ...(d.techStack.length ? [line(`stack: ${d.techStack.join(', ')}`)] : []),
          ...(d.spfAnalysis ? [line(`spf: ${d.spfAnalysis.policy} (${d.spfAnalysis.estimatedLookups}/10 lookups)`, d.spfAnalysis.severity === 'ok' ? 'ok' : 'warn')] : []),
          ...table(['TYPE', 'TTL', 'VALUE'], d.records.slice(0, 12).map((x) => [x.type, `${x.ttl}s`, x.value])),
          tip('domain-lookup'),
        ]);
      } catch (e) {
        return fail(errMsg(e));
      }
    },
  },
  {
    name: 'ip',
    aliases: ['ipinfo'],
    usage: 'ip <address|host>',
    summary: 'Live GeoIP, RIPE BGP, abuse & Shodan InternetDB',
    group: 'Recon',
    toolId: 'ip-lookup',
    examples: ['ip 1.1.1.1', 'ip 45.33.32.156'],
    handler: async (args, ctx) => {
      if (!args[0]) return need('ip <address|host>');
      try {
        const i = await fetchIpIntelligence(args[0]);
        log(ctx, 'ip-lookup', i.ip, `${i.asn} · ${i.countryCode} [CLI]`, 'ok');
        return ok([
          line(`${i.ip}  (${i.sources.join(' · ')})`, 'accent', true),
          line(`org      ${i.org} (${i.asn})`),
          line(`prefix   ${i.prefix}`),
          line(`location ${i.city}, ${i.region}, ${i.country} (${i.coords})`),
          line(`ptr      ${i.reversePtrs.join(', ') || 'none'}`),
          line(`abuse    ${i.abuseContacts.join(', ') || '—'}`),
          ...(i.internetDb ? [
            line(`ports    ${i.internetDb.ports.join(', ') || 'none indexed'}`, 'ok'),
            line(`cpes     ${i.internetDb.cpes.slice(0, 4).join(', ') || 'none'}`, 'muted'),
            line(`vulns    ${i.internetDb.vulns.length} CVE(s)${i.internetDb.vulns.length ? `: ${i.internetDb.vulns.slice(0, 5).join(', ')}` : ''}`, i.internetDb.vulns.length ? 'err' : 'ok'),
          ] : []),
          tip('ip-lookup'),
        ]);
      } catch (e) {
        return fail(errMsg(e));
      }
    },
  },
  {
    name: 'osint',
    aliases: ['intel'],
    usage: 'osint <domain|ip|email|handle>',
    summary: 'Live passive OSINT dossier from public sources',
    group: 'Recon',
    toolId: 'osint-toolkit',
    handler: async (args, ctx) => {
      const target = args.join(' ').trim();
      if (!target) return need('osint <domain|ip|email|handle>');
      if (isIpv4(target)) return COMMAND_MAP.ip.handler([target], ctx, '');
      if (target.includes('@')) return COMMAND_MAP.email.handler([target], ctx, '');
      if (target.includes('.')) return COMMAND_MAP.domain.handler([target], ctx, '');
      return COMMAND_MAP.username.handler([target], ctx, '');
    },
  },
  {
    name: 'subdomains',
    aliases: ['subs', 'subenum'],
    usage: 'subdomains <domain>',
    summary: 'Live Cert Spotter CT + HackerTarget discovery',
    group: 'Recon',
    toolId: 'subdomain-finder',
    handler: async (args, ctx) => {
      if (!args[0]) return need('subdomains <domain>');
      try {
        const res = await fetchSubdomainsLive(args[0]);
        log(ctx, 'subdomain-finder', res.domain, `${res.rows.length} hosts [CLI]`, 'ok');
        return ok([
          line(`${res.rows.length} hosts for ${res.domain} (${res.sources.join(', ') || 'none'})`, 'accent', true),
          ...res.warnings.map((w) => line(`[warn] ${w}`, 'warn')),
          ...table(['SUBDOMAIN', 'IP', 'SOURCE'], res.rows.slice(0, 25).map((r) => [r.subdomain, r.ip, r.source])),
          tip('subdomain-finder'),
        ]);
      } catch (e) {
        return fail(errMsg(e));
      }
    },
  },
  {
    name: 'username',
    aliases: ['handle'],
    usage: 'username <handle>',
    summary: 'Live check across 11 public CORS-open APIs',
    group: 'Recon',
    toolId: 'username-search',
    handler: async (args, ctx) => {
      const h = args[0]?.replace(/^@/, '');
      if (!h) return need('username <handle>');
      const rows = await checkUsernamesLive(h);
      const found = rows.filter((r) => r.status === 'found');
      log(ctx, 'username-search', `@${h}`, `${found.length}/${rows.length} live matches [CLI]`, 'info');
      return ok([
        line(`@${h} — ${found.length}/${rows.length} open APIs matched`, 'accent', true),
        ...table(['PLATFORM', 'DETAIL', 'URL'], found.map((r) => [r.platform, r.detail.slice(0, 32), r.url])),
        tip('username-search'),
      ]);
    },
  },
  {
    name: 'email',
    aliases: ['mail'],
    usage: 'email <address>',
    summary: 'Live Mailcheck.ai + DoH MX/SPF/DMARC + Gravatar',
    group: 'Recon',
    toolId: 'email-intelligence',
    handler: async (args, ctx) => {
      if (!args[0] || !args[0].includes('@')) return need('email <address>', ['email security@cloudflare.com']);
      try {
        const r = await fetchEmailIntelligence(args[0]);
        log(ctx, 'email-intelligence', r.email, `score ${r.deliverabilityScore}/100 [CLI]`, r.disposable ? 'alert' : 'ok');
        return ok([
          line(`${r.email}  ·  score ${r.deliverabilityScore}/100`, 'accent', true),
          line(`disposable ${r.disposable ? 'YES (HIGH RISK)' : 'no'} · role ${r.roleBased ? 'yes' : 'no'}`, r.disposable ? 'err' : 'ok'),
          line(`mx         ${r.mxRecords.map((m) => m.host).join(', ') || 'none'}`),
          line(`spf        ${r.spfRecord ?? 'missing'}`),
          line(`dmarc      ${r.dmarcPolicy}`),
          line(`gravatar   ${r.gravatar.found ? r.gravatar.displayName || 'found' : 'not found'}`, 'muted'),
          tip('email-intelligence'),
        ]);
      } catch (e) {
        return fail(errMsg(e));
      }
    },
  },

  // ---- Live Free Pentest --------------------------------------------------
  {
    name: 'scan',
    aliases: ['nmap', 'portscan', 'shodan'],
    usage: 'scan <ip|domain>',
    summary: 'Live passive ports, CPEs & CVEs (Shodan InternetDB)',
    group: 'Pentest',
    toolId: 'port-scanner',
    examples: ['scan 45.33.32.156', 'scan 1.1.1.1', 'scan github.com --full'],
    handler: async (args, ctx) => {
      const target = args.find((a) => !a.startsWith('-'));
      if (!target) return need('scan <public-ip|domain>');
      try {
        let ip = target;
        if (!isIpv4(ip)) {
          const dom = normalizeDomain(target);
          const dns = await queryDoHWithFailover(dom, 'A');
          const a = dns.records.find((r) => r.type === 'A');
          if (!a) return fail(`could not resolve ${dom} to IPv4`);
          ip = a.value;
        }
        if (isPrivateIp(ip)) return fail(`${ip} is private/RFC1918 — run local: nmap -sV ${ip}`);
        const d = await fetchShodanInternetDb(ip);
        log(ctx, 'port-scanner', ip, `${d.ports.length} ports · ${d.vulns.length} CVEs [CLI]`, d.vulns.length ? 'alert' : 'ok');
        return ok([
          line(`Shodan InternetDB (passive weekly index) → ${d.ip}`, 'accent', true),
          ...(d.ports.length
            ? table(['PORT', 'SERVICE', 'RISK'], d.ports.map((p) => [`${p}/tcp`, PORT_SERVICE_NAMES[p]?.service ?? 'unknown', (PORT_SERVICE_NAMES[p]?.risk ?? 'medium').toUpperCase()]))
            : [line('  (no open ports indexed)', 'muted')]),
          ...(d.cpes.length ? [line(`cpes: ${d.cpes.join(', ')}`, 'info')] : []),
          ...(d.vulns.length ? [line(`cves (${d.vulns.length}): ${d.vulns.slice(0, 10).join(', ')}${d.vulns.length > 10 ? ' …' : ''}`, 'err')] : []),
          tip('port-scanner'),
        ]);
      } catch (e) {
        return fail(errMsg(e));
      }
    },
  },
  {
    name: 'cve',
    aliases: ['vuln'],
    usage: 'cve <CVE-YYYY-NNNN>',
    summary: 'Live MITRE CVE Services v5 lookup',
    group: 'Pentest',
    toolId: 'cve-lookup',
    examples: ['cve CVE-2021-44228', 'cve CVE-2024-3094'],
    handler: async (args, ctx) => {
      if (!args[0]) return need('cve <CVE-ID>', ['cve CVE-2021-44228']);
      try {
        const r = await fetchMitreCve(args[0]);
        log(ctx, 'cve-lookup', r.id, `${r.cvssSeverity} ${r.cvssScore ?? ''} [CLI]`, 'warn');
        return ok([
          line(`${r.id}  [${r.cvssSeverity}${r.cvssScore !== null ? ` ${r.cvssScore}` : ''}]  ${r.state}`, r.cvssScore && r.cvssScore >= 7 ? 'err' : 'warn', true),
          line(r.title, 'accent'),
          line(r.description),
          ...(r.cvssVector ? [line(`vector: ${r.cvssVector}`, 'info')] : []),
          line(`published ${r.published} · updated ${r.updated} · CNA ${r.assigner}`, 'muted'),
          tip('cve-lookup'),
        ]);
      } catch (e) {
        return fail(errMsg(e));
      }
    },
  },
  {
    name: 'osv',
    aliases: ['auditpkg'],
    usage: 'osv <ecosystem> <pkg> [version]',
    summary: 'Live Google OSV.dev dependency audit',
    group: 'Pentest',
    toolId: 'cve-lookup',
    examples: ['osv npm lodash 4.17.15', 'osv PyPI requests 2.28.0'],
    handler: async (args, ctx) => {
      const [eco, pkg, ver] = args;
      if (!eco || !pkg) return need('osv <npm|PyPI|Go|crates.io|Maven> <package> [version]');
      try {
        const list = await queryOsvPackage(eco, pkg, ver);
        log(ctx, 'cve-lookup', `${eco}:${pkg}${ver ? `@${ver}` : ''}`, `${list.length} advisories [CLI]`, list.length ? 'warn' : 'ok');
        return ok([
          line(`OSV.dev: ${eco}:${pkg}${ver ? `@${ver}` : ''} — ${list.length} advisor${list.length === 1 ? 'y' : 'ies'}`, list.length ? 'warn' : 'ok', true),
          ...table(['ID', 'SEV', 'FIXED', 'SUMMARY'], list.slice(0, 12).map((v) => [v.id, v.severity, v.fixedVersions[0] ?? '—', v.summary.slice(0, 44)])),
          tip('cve-lookup'),
        ]);
      } catch (e) {
        return fail(errMsg(e));
      }
    },
  },
  {
    name: 'http',
    aliases: ['curl', 'req'],
    usage: 'http <url> [-X GET|HEAD]',
    summary: 'Live HTTP probe via Globalping (no CORS block)',
    group: 'Pentest',
    toolId: 'http-inspector',
    examples: ['http https://example.com/', 'http https://github.com/ -X HEAD'],
    handler: async (args, ctx) => {
      const mIdx = args.findIndex((a) => a === '-X' || a === '--request');
      const method = (mIdx >= 0 ? args[mIdx + 1] : 'HEAD')?.toUpperCase() as 'GET' | 'HEAD' | 'OPTIONS';
      const url = args.find((a, i) => !a.startsWith('-') && i !== mIdx + 1);
      if (!url) return need('http <url> [-X GET|HEAD]');
      try {
        const res = await globalpingHttp({ url, method: ['GET', 'HEAD', 'OPTIONS'].includes(method) ? method : 'GET' });
        log(ctx, 'http-inspector', `${method} ${url}`, `${res.statusCode} · ${res.timings.total}ms [CLI]`, res.statusCode >= 400 ? 'warn' : 'ok');
        return ok([
          line(`${method} ${url}  →  ${res.statusCode} ${res.statusCodeName}  (${res.timings.total}ms · ${res.probe.city}, ${res.probe.country})`, res.statusCode >= 400 ? 'warn' : 'ok', true),
          ...Object.entries(res.headers).map(([k, v]) => segments({ text: `${k}: `, tone: 'info' }, { text: Array.isArray(v) ? v.join('; ') : String(v) })),
          tip('http-inspector'),
        ]);
      } catch (e) {
        return fail(errMsg(e));
      }
    },
  },
  {
    name: 'headers',
    aliases: ['secheaders'],
    usage: 'headers <domain|url>',
    summary: 'Live security headers + MDN Observatory grade',
    group: 'Pentest',
    toolId: 'security-headers',
    handler: async (args, ctx) => {
      if (!args[0]) return need('headers <domain>');
      try {
        const host = normalizeDomain(args[0]);
        const target = /^https?:\/\//i.test(args[0]) ? args[0] : `https://${host}/`;
        const [gp, mdn] = await Promise.allSettled([
          globalpingHttp({ url: target, method: 'HEAD' }),
          fetchMdnObservatory(host),
        ]);
        const hdrs = gp.status === 'fulfilled' ? gp.value.headers : await fetchHackerTargetHeaders(target);
        const ev = evaluateSecurityHeaders(hdrs);
        const m = mdn.status === 'fulfilled' ? mdn.value : null;
        log(ctx, 'security-headers', host, `${ev.grade} (${ev.score})${m ? ` · MDN ${m.grade}` : ''} [CLI]`, ev.score >= 70 ? 'ok' : 'warn');
        return ok([
          line(`${host} — local ${ev.grade} (${ev.score}/100)${m ? ` · MDN Observatory ${m.grade} (${m.score})` : ''}`, ev.score >= 70 ? 'ok' : 'warn', true),
          ...table(['HEADER', 'STATUS', 'VALUE'], ev.checks.map((c) => [c.header, c.status.toUpperCase(), c.value.slice(0, 44)])),
          tip('security-headers'),
        ]);
      } catch (e) {
        return fail(errMsg(e));
      }
    },
  },
  {
    name: 'ssl',
    aliases: ['tls', 'cert'],
    usage: 'ssl <domain>',
    summary: 'Live X.509 certificate probe via Globalping',
    group: 'Pentest',
    toolId: 'ssl-checker',
    handler: async (args, ctx) => {
      if (!args[0]) return need('ssl <domain>');
      try {
        const dom = normalizeDomain(args[0]);
        const gp = await globalpingHttp({ url: `https://${dom}/`, method: 'HEAD' });
        if (!gp.tls) return fail('no TLS certificate returned');
        const days = gp.tls.expiresAt ? Math.round((new Date(gp.tls.expiresAt).getTime() - Date.now()) / 86_400_000) : null;
        log(ctx, 'ssl-checker', dom, `${gp.tls.protocol ?? 'TLS'} · ${days ?? '?'}d left [CLI]`, gp.tls.authorized ? 'ok' : 'alert');
        return ok([
          line(`${gp.tls.subject?.CN ?? dom}  [${gp.tls.authorized ? 'TRUSTED' : 'UNTRUSTED'}]`, gp.tls.authorized ? 'ok' : 'err', true),
          line(`protocol  ${gp.tls.protocol ?? '—'} · ${gp.tls.cipherName ?? '—'}`),
          line(`issuer    ${gp.tls.issuer?.CN ?? '—'} (${gp.tls.issuer?.O ?? '—'})`),
          line(`expires   ${gp.tls.expiresAt?.slice(0, 10) ?? '—'}${days !== null ? ` (${days} days)` : ''}`),
          line(`key       ${gp.tls.keyType ?? '—'} ${gp.tls.keyBits ?? ''} bits`),
          line(`sha256    ${gp.tls.fingerprint256 ?? '—'}`, 'muted'),
          tip('ssl-checker'),
        ]);
      } catch (e) {
        return fail(errMsg(e));
      }
    },
  },
  {
    name: 'checklist',
    aliases: ['owasp'],
    usage: 'checklist',
    summary: 'Show saved OWASP checklist progress',
    group: 'Pentest',
    toolId: 'web-checklist',
    handler: () => {
      let done: string[] = [];
      try { done = JSON.parse(localStorage.getItem('blackops_web_checklist_v1') ?? '[]') as string[]; } catch { done = []; }
      return ok([
        line(`OWASP checklist — ${done.length}/${WEB_CHECKLIST_ITEMS.length} complete`, 'accent', true),
        ...table(['', 'REF', 'SEV', 'ITEM'], WEB_CHECKLIST_ITEMS.map((i) => [done.includes(i.id) ? '✓' : '·', i.ref, i.severity, i.title])),
        tip('web-checklist'),
      ]);
    },
  },

  // ---- Network ------------------------------------------------------------
  {
    name: 'ipcalc',
    aliases: ['cidr', 'subnet', 'netmask'],
    usage: 'ipcalc <ip/prefix>',
    summary: 'Offline IPv4 CIDR subnet calculator',
    group: 'Network',
    toolId: 'ip-calculator',
    handler: (args) => {
      if (!args[0]) return need('ipcalc <ip/prefix>', ['ipcalc 10.14.22.5/24']);
      const s = calculateSubnet(args[0]);
      if (!s.valid) return fail(s.error ?? 'invalid CIDR');
      return ok([
        line(`NETWORK ${s.network}/${s.prefix}`, 'accent', true),
        line(`mask      ${s.subnetMask}  wildcard ${s.wildcardMask}`),
        line(`range     ${s.firstHost} – ${s.lastHost}  broadcast ${s.broadcast}`),
        line(`hosts     ${s.usableHosts.toLocaleString()} usable / ${s.totalAddresses.toLocaleString()} total · ${s.scope}`),
        tip('ip-calculator'),
      ]);
    },
  },
  {
    name: 'resolve',
    aliases: ['propagation'],
    usage: 'resolve <domain> [type]',
    summary: 'Compare 5 live DoH resolvers simultaneously',
    group: 'Network',
    toolId: 'dns-resolver',
    handler: async (args, ctx) => {
      if (!args[0]) return need('resolve <domain> [A|AAAA|MX|TXT]');
      const dom = normalizeDomain(args[0]);
      const qt = (args[1] ?? 'A').toUpperCase();
      const settled = await Promise.allSettled(DOH_PROVIDERS.map((p) => queryDoH(dom, qt, p.id, { skipCache: true })));
      log(ctx, 'dns-resolver', `${dom} (${qt})`, '5 DoH resolvers compared [CLI]', 'ok');
      return ok([
        line(`Live DoH propagation for ${dom} (${qt})`, 'accent', true),
        ...table(
          ['RESOLVER', 'IP', 'ANSWER', 'RTT'],
          DOH_PROVIDERS.map((p, i) => {
            const s = settled[i];
            if (s.status === 'fulfilled') {
              return [p.name, p.ip, s.value.records.map((r) => r.value).slice(0, 2).join(', ') || s.value.statusName, `${s.value.rttMs}ms`];
            }
            return [p.name, p.ip, 'ERROR', '—'];
          })
        ),
        tip('dns-resolver'),
      ]);
    },
  },
  {
    name: 'diag',
    aliases: ['ping', 'traceroute', 'mtr', 'trace'],
    usage: 'diag [ping|trace|mtr] <host>',
    summary: 'Live Globalping remote ping / traceroute / MTR',
    group: 'Network',
    toolId: 'network-diagnostics',
    examples: ['diag ping 1.1.1.1', 'diag trace cloudflare.com'],
    handler: async (args, ctx) => {
      const mArg = args[0]?.toLowerCase();
      const isMode = ['ping', 'trace', 'traceroute', 'mtr'].includes(mArg ?? '');
      const type: 'ping' | 'traceroute' | 'mtr' =
        mArg === 'mtr' ? 'mtr' : mArg === 'trace' || mArg === 'traceroute' ? 'traceroute' : 'ping';
      const host = isMode ? args[1] : args[0];
      if (!host) return need('diag [ping|trace|mtr] <public-host>', ['diag ping 1.1.1.1']);
      try {
        const res = await globalpingDiag({ target: host, type });
        log(ctx, 'network-diagnostics', `${type} ${host}`, `${res.probe.city}, ${res.probe.country} [CLI]`, 'ok');
        return ok([
          line(`probe: ${res.probe.city}, ${res.probe.country} (AS${res.probe.asn})`, 'info'),
          ...res.rawOutput.split(/\r?\n/).map((l) => line(l)),
          tip('network-diagnostics'),
        ]);
      } catch (e) {
        return fail(errMsg(e));
      }
    },
  },

  // ---- Social Engineering Lab --------------------------------------------
  {
    name: 'url',
    aliases: ['urlinspect'],
    usage: 'url <url>',
    summary: 'Offline URL anatomy & phishing risk score',
    group: 'Social Engineering',
    toolId: 'url-analyzer',
    handler: (args, ctx) => {
      const raw = args.join(' ').trim();
      if (!raw) return need('url <url>');
      const r = analyzeUrl(raw.replace(/^hxxp/i, 'http').replace(/\[\.\]/g, '.'));
      if (!r.valid) return fail(r.error ?? 'invalid URL');
      log(ctx, 'url-analyzer', r.hostname, `${r.riskScore}/100 ${r.verdict} [CLI]`, r.verdict === 'HIGH RISK' ? 'alert' : 'ok');
      return ok([
        line(`${r.riskScore}/100  ${r.verdict}`, r.verdict === 'HIGH RISK' ? 'err' : r.verdict === 'SUSPICIOUS' ? 'warn' : 'ok', true),
        line(`defanged  ${r.defanged}`, 'info'),
        ...r.indicators.filter((i) => i.severity !== 'pass').map((i) => line(`  [${i.severity.toUpperCase()}] ${i.label}`, i.severity === 'alert' ? 'err' : 'warn')),
        tip('url-analyzer'),
      ]);
    },
  },
  {
    name: 'lookalike',
    aliases: ['typosquat', 'dnstwist'],
    usage: 'lookalike [--check] <domain>',
    summary: 'Generate lookalikes (+ --check live DoH)',
    group: 'Social Engineering',
    toolId: 'lookalike-domain',
    handler: async (args, ctx) => {
      const doCheck = args.includes('--check');
      const dom = args.find((a) => !a.startsWith('-'));
      if (!dom) return need('lookalike [--check] <domain>');
      const rows = generateLookalikes(dom).slice(0, doCheck ? 10 : 14);
      if (doCheck) {
        const res = await Promise.all(rows.map((v) => verifyDomainResolvesDoH(v.domain)));
        res.forEach((r, i) => {
          rows[i].status = r.resolves ? 'RESOLVES' : 'NXDOMAIN';
          rows[i].ip = r.ip;
        });
      }
      log(ctx, 'lookalike-domain', dom, `${rows.length} variants${doCheck ? ' (DoH checked)' : ''} [CLI]`, 'info');
      return ok([
        line(`${rows.length} variants for ${dom}${doCheck ? ' (live DoH verified)' : ' (add --check to resolve live)'}`, 'accent', true),
        ...table(['DOMAIN', 'TECHNIQUE', 'STATUS', 'IP'], rows.map((v) => [v.domain, v.technique, v.status, v.ip ?? '—'])),
        tip('lookalike-domain'),
      ]);
    },
  },
  {
    name: 'mailhdr',
    aliases: ['smtp'],
    usage: 'mailhdr [raw|-]',
    summary: 'Parse raw SMTP headers offline',
    group: 'Social Engineering',
    toolId: 'email-header-analyzer',
    handler: (args, _ctx, stdin) => {
      const raw = stdin.trim() || args.join(' ').trim() || SAMPLE_EMAIL_HEADERS;
      const p = parseEmailHeaders(raw);
      return ok([
        line(`from: ${p.from}`),
        line(`reply-to: ${p.replyTo}`),
        line(`SPF ${p.spf} · DKIM ${p.dkim} · DMARC ${p.dmarc}`, p.dmarc === 'FAIL' ? 'err' : 'ok', true),
        ...p.hops.map((h) => line(`  hop ${h.index}: ${h.from} → ${h.by}`, 'muted')),
        tip('email-header-analyzer'),
      ]);
    },
  },
  {
    name: 'phish',
    aliases: ['awareness'],
    usage: 'phish [case]',
    summary: 'Educational phishing awareness scenarios',
    group: 'Social Engineering',
    toolId: 'phishing-simulator',
    handler: (args) => {
      const n = Number(args[0]);
      if (!Number.isInteger(n) || n < 1 || n > PHISHING_SCENARIOS.length) {
        return ok(table(['CASE', 'DIFFICULTY', 'SUBJECT'], PHISHING_SCENARIOS.map((s, i) => [`phish ${i + 1}`, s.difficulty, s.subject])));
      }
      const s = PHISHING_SCENARIOS[n - 1];
      return ok([
        line(`CASE ${n}: ${s.title} (${s.difficulty})`, 'accent', true),
        line(`From: ${s.fromName} <${s.fromEmail}>`),
        line(`Subject: ${s.subject}`),
        line(`Defanged link: ${s.previewLinkHref}`, 'warn'),
        tip('phishing-simulator'),
      ]);
    },
  },

  // ---- Utilities ----------------------------------------------------------
  {
    name: 'hash',
    aliases: ['sha256', 'md5', 'digest'],
    usage: 'hash [--all|-a ALG] <text|->',
    summary: 'Offline MD5/SHA-1/256/384/512/CRC32',
    group: 'Utilities',
    toolId: 'hash-generator',
    handler: async (args, _ctx, stdin) => {
      let alg = 'SHA-256';
      let all = false;
      const rest: string[] = [];
      for (let i = 0; i < args.length; i++) {
        if (args[i] === '--all') all = true;
        else if (args[i] === '-a') alg = (args[++i] ?? 'SHA-256').toUpperCase();
        else rest.push(args[i]);
      }
      let text = rest.join(' ');
      if (text === '-') text = stdin.replace(/\n$/, '');
      if (!text) return need('hash [--all|-a SHA-256] <text>');
      if (!ALGS.includes(alg as (typeof ALGS)[number])) return fail(`unknown algorithm "${alg}"`);
      const selected = all ? ALGS : [alg as (typeof ALGS)[number]];
      const out: TermLine[] = [];
      for (const a of selected) {
        out.push(segments({ text: `${a.padEnd(8)} `, tone: 'info' }, { text: await computeHash(text, a) }));
      }
      return ok(out);
    },
  },
  {
    name: 'hashid',
    aliases: ['identify'],
    usage: 'hashid <hash>',
    summary: 'Identify 25+ hash / KDF formats offline',
    group: 'Utilities',
    toolId: 'hash-identifier',
    handler: (args) => {
      const raw = args[0]?.trim();
      if (!raw) return need('hashid <hash>');
      const m = identifyHashExtended(raw);
      if (!m.length) return fail(`no known signature for length ${raw.length}`);
      return ok(table(['FORMAT', 'CONF', 'HASHCAT', 'JOHN'], m.map((x) => [x.name, x.confidence, x.hashcatMode, x.johnFormat])));
    },
  },
  {
    name: 'b64',
    aliases: ['base64'],
    usage: 'b64 [-d] <text|->',
    summary: 'UTF-8 safe Base64 encode/decode',
    group: 'Utilities',
    toolId: 'base64-codec',
    handler: (args, _ctx, stdin) => {
      const dec = args.includes('-d') || args.includes('--decode');
      const raw = args.filter((a) => a !== '-d' && a !== '--decode').join(' ') || stdin.trim();
      if (!raw) return need('b64 [-d] <text>');
      try {
        return ok([line(dec ? decodeBase64(raw).output : encodeBase64(raw), 'accent')]);
      } catch {
        return fail('invalid Base64 sequence');
      }
    },
  },
  {
    name: 'codec',
    aliases: ['encode'],
    usage: 'codec <hex|url|html|binary|rot13|defang> [-d] <text>',
    summary: 'Multi-codec offline encoder/decoder',
    group: 'Utilities',
    toolId: 'base64-codec',
    examples: ['codec hex "HackITE"', 'codec defang "https://evil.example/x"'],
    handler: (args, _ctx, stdin) => {
      const cid = args[0]?.toLowerCase() as CodecId;
      const valid: CodecId[] = ['hex', 'url', 'html', 'binary', 'rot13', 'defang'];
      if (!valid.includes(cid)) return need('codec <hex|url|html|binary|rot13|defang> [-d] <text>');
      const dec = args.includes('-d');
      const raw = args.slice(1).filter((a) => a !== '-d').join(' ') || stdin.trim();
      if (!raw) return need(`codec ${cid} [-d] <text>`);
      try {
        return ok([line(runCodec(cid, dec ? 'decode' : 'encode', raw), 'accent')]);
      } catch (e) {
        return fail(errMsg(e));
      }
    },
  },
  {
    name: 'jwt',
    aliases: ['token'],
    usage: 'jwt [token]',
    summary: 'Decode JWT offline & flag weaknesses',
    group: 'Utilities',
    toolId: 'jwt-inspector',
    handler: (args) => {
      const d = decodeJwt(args[0] ?? SAMPLE_JWT);
      if (!d.valid) return fail(d.error ?? 'invalid JWT');
      return ok([
        line('HEADER', 'info', true),
        line(JSON.stringify(d.header, null, 2)),
        line('PAYLOAD', 'info', true),
        line(JSON.stringify(d.payload, null, 2)),
        ...d.warnings.map((w) => line(`[${w.level.toUpperCase()}] ${w.text}`, w.level === 'alert' ? 'err' : w.level === 'warn' ? 'warn' : 'ok')),
        tip('jwt-inspector'),
      ]);
    },
  },
  {
    name: 'passwd',
    aliases: ['pw', 'entropy'],
    usage: 'passwd [--pwned] <passphrase>',
    summary: 'Offline entropy + optional live HIBP k-anon check',
    group: 'Utilities',
    toolId: 'password-strength',
    examples: ['passwd "amber-falcon-quartz-84"', 'passwd --pwned password'],
    handler: async (args) => {
      const checkHibp = args.includes('--pwned');
      const pw = args.filter((a) => a !== '--pwned').join(' ');
      if (!pw) return need('passwd [--pwned] <passphrase>');
      const p = analyzePassword(pw);
      const out: TermLine[] = [
        line(`${p.label} · ${p.entropyBits} bits · pool ${p.poolSize} · offline GPU: ${p.offlineCrack}`, p.score >= 3 ? 'ok' : 'warn', true),
      ];
      if (checkHibp) {
        try {
          const sha1 = await sha1Hex(pw);
          const h = await checkPwnedPassword(sha1);
          out.push(
            h.pwned
              ? line(`[HIBP] COMPROMISED — seen ${h.count.toLocaleString()} times (prefix ${h.prefix})`, 'err', true)
              : line(`[HIBP] Not found in 900M+ breached passwords (prefix ${h.prefix})`, 'ok')
          );
        } catch (e) {
          out.push(line(`[HIBP] ${errMsg(e)}`, 'warn'));
        }
      }
      return ok(out);
    },
  },
  {
    name: 'ioc',
    aliases: ['extract'],
    usage: 'ioc <text|->',
    summary: 'Extract IPs, URLs, domains, hashes & CVEs offline',
    group: 'Utilities',
    toolId: 'ioc-regex',
    handler: (args, _ctx, stdin) => {
      const text = stdin.trim() || args.join(' ').trim();
      if (!text) return need('ioc <text>  or  echo "..." | ioc');
      const r = extractIocs(text);
      const pairs: [string, string[]][] = [
        ['IPv4', r.ipv4],
        ['URLs', r.urls],
        ['Domains', r.domains],
        ['Emails', r.emails],
        ['CVEs', r.cves],
        ['SHA-256', r.sha256],
        ['SHA-1', r.sha1],
        ['MD5', r.md5],
        ['AWS Keys', r.awsKeys],
      ];
      const lines = pairs.filter(([, arr]) => arr.length).map(([k, arr]) => line(`${k.padEnd(9)} (${arr.length}): ${arr.join(', ')}`, 'info'));
      return ok(lines.length ? lines : [line('No IOCs detected.', 'muted')]);
    },
  },
  {
    name: 'tempmail',
    aliases: ['tmpmail', 'burner'],
    usage: 'tempmail [new [mailtm|guerrilla|maildrop] [alias] | check | read <id>]',
    summary: 'Create or check live disposable cloud email inboxes',
    group: 'Utilities',
    toolId: 'temp-mail',
    examples: ['tempmail new mailtm', 'tempmail new maildrop secops', 'tempmail check', 'tempmail --full'],
    handler: async (args, ctx) => {
      const sub = (args[0] ?? 'check').toLowerCase();
      const STORAGE_KEY = 'hackite_tempmail_active_v1';
      type SavedBox = { provider: string; address: string; alias: string; domain: string; id: string; createdAt: string; token?: string; accountId?: string; password?: string };
      const readBox = (): SavedBox | null => {
        try {
          const raw = localStorage.getItem(STORAGE_KEY);
          return raw ? (JSON.parse(raw) as SavedBox) : null;
        } catch {
          return null;
        }
      };

      if (sub === 'new' || sub === 'create') {
        const provArg = (args[1] ?? 'mailtm').toLowerCase();
        const provider = ['mailtm', 'guerrilla', 'maildrop'].includes(provArg) ? provArg : 'mailtm';
        const alias = ['mailtm', 'guerrilla', 'maildrop'].includes(provArg) ? args[2] : args[1];
        const res = await fetch('/api/temp-mail', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'create', provider, alias }),
        });
        const data = (await res.json()) as { mailbox?: SavedBox; error?: string };
        if (!res.ok || !data.mailbox) return fail(data.error || 'Failed to create temporary mailbox');
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(data.mailbox));
        } catch { /* ignore */ }
        log(ctx, 'temp-mail', data.mailbox.address, `Created ${provider} inbox [CLI]`, 'ok');
        return ok([
          line(`[+] Provisioned ${data.mailbox.address} (${provider})`, 'accent', true),
          line('Run "tempmail check" to poll incoming messages or "open temp-mail" for full mail UI.', 'muted'),
        ]);
      }

      const box = readBox();
      if (!box) {
        return fail('No active temp mailbox.', 'Run "tempmail new mailtm" (or guerrilla / maildrop) first.');
      }

      if (sub === 'read' && args[1]) {
        const res = await fetch('/api/temp-mail', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'read', mailbox: box, messageId: args[1] }),
        });
        const data = (await res.json()) as {
          message?: { from: string; subject: string; date: string; text: string };
          error?: string;
        };
        if (!res.ok || !data.message) return fail(data.error || 'Failed to read message');
        return ok([
          line(`From:    ${data.message.from}`, 'info'),
          line(`Subject: ${data.message.subject}`, 'accent', true),
          line(`Date:    ${data.message.date}`, 'muted'),
          line(''),
          ...data.message.text.split(/\r?\n/).slice(0, 35).map((l) => line(l)),
        ]);
      }

      const res = await fetch('/api/temp-mail', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'list', mailbox: box }),
      });
      const data = (await res.json()) as {
        messages?: { id: string; from: string; subject: string; date: string }[];
        error?: string;
      };
      if (!res.ok) return fail(data.error || 'Failed to poll inbox');
      const msgs = data.messages ?? [];
      const out: TermLine[] = [
        line(`${box.address}  ·  ${box.provider}  ·  ${msgs.length} message(s)`, 'accent', true),
      ];
      if (!msgs.length) {
        out.push(line('Inbox is empty. Send an email to this address and run "tempmail check".', 'muted'));
      } else {
        msgs.forEach((m) => {
          out.push(line(`  [${m.id}] ${m.from} — ${m.subject}`, 'info'));
        });
        out.push(tip('temp-mail'));
      }
      return ok(out);
    },
  },

  // ---- Grayed-Out / Unavailable Notices -----------------------------------
  {
    name: 'breach',
    aliases: ['hibp-email'],
    usage: 'breach <email>',
    summary: '[GRAYED OUT] Needs paid HIBP v3 API key',
    group: 'Unavailable (Paid / CLI)',
    toolId: 'breach-lookup',
    handler: () =>
      fail(
        'Email Breach Lookup is disabled (grayed out) — requires a paid Have I Been Pwned v3 API key.',
        'Free alternatives: https://haveibeenpwned.com/  or  "passwd --pwned <pass>" for free k-anonymity password checks.'
      ),
  },
  {
    name: 'sandbox',
    aliases: ['virustotal', 'vt'],
    usage: 'sandbox <file>',
    summary: '[GRAYED OUT] Needs VirusTotal account API key',
    group: 'Unavailable (Paid / CLI)',
    toolId: 'malware-sandbox',
    handler: () =>
      fail(
        'Malware Sandbox is disabled (grayed out) — multi-engine AV APIs require an API key & backend upload.',
        'Hash files offline in "open hash-generator", then paste SHA-256 on https://www.virustotal.com'
      ),
  },
  {
    name: 'pcap',
    aliases: ['tcpdump', 'sniff'],
    usage: 'pcap',
    summary: '[GRAYED OUT] Requires raw OS / libpcap socket',
    group: 'Unavailable (Paid / CLI)',
    toolId: 'packet-capture',
    handler: () =>
      fail(
        'Live Packet Sniffer is disabled (grayed out) — browsers cannot access raw NIC capture.',
        'Run locally: sudo tcpdump -i any -nn -s 0 -w capture.pcap'
      ),
  },
];

const COMMAND_MAP: Record<string, CommandSpec> = {};
for (const spec of COMMANDS) {
  COMMAND_MAP[spec.name] = spec;
  for (const a of spec.aliases) COMMAND_MAP[a] = spec;
}

export interface CommandInfo {
  name: string;
  aliases: string[];
  usage: string;
  summary: string;
  group: string;
  toolId?: ToolId;
  examples?: string[];
}

export const COMMAND_CATALOG: CommandInfo[] = COMMANDS.map((c) => ({
  name: c.name,
  aliases: c.aliases,
  usage: c.usage,
  summary: c.summary,
  group: c.group,
  toolId: c.toolId,
  examples: c.examples,
}));

export const PIPE_COMMANDS = ['grep', 'head', 'tail', 'wc', 'sort', 'uniq', 'cut', 'tr', 'nl', 'tac'];

type Filter = (args: string[], input: string) => string;

const FILTERS: Record<string, Filter> = {
  grep: (args, input) => {
    const ignoreCase = args.includes('-i');
    const invert = args.includes('-v');
    const pattern = args.filter((a) => !a.startsWith('-'))[0] ?? '';
    if (!pattern) return input;
    try {
      const re = new RegExp(pattern, ignoreCase ? 'i' : '');
      return input.split('\n').filter((l) => (invert ? !re.test(l) : re.test(l))).join('\n');
    } catch {
      const p = ignoreCase ? pattern.toLowerCase() : pattern;
      return input.split('\n').filter((l) => {
        const hay = ignoreCase ? l.toLowerCase() : l;
        return invert ? !hay.includes(p) : hay.includes(p);
      }).join('\n');
    }
  },
  head: (args, input) => {
    const nIdx = args.findIndex((a) => a === '-n');
    const n = Math.max(0, Number(nIdx >= 0 ? args[nIdx + 1] : args[0]) || 10);
    return input.split('\n').slice(0, n).join('\n');
  },
  tail: (args, input) => {
    const nIdx = args.findIndex((a) => a === '-n');
    const n = Math.max(0, Number(nIdx >= 0 ? args[nIdx + 1] : args[0]) || 10);
    return input.split('\n').slice(-n).join('\n');
  },
  wc: (args, input) => {
    const lines = input ? input.split('\n').length : 0;
    const words = input.split(/\s+/).filter(Boolean).length;
    const chars = input.length;
    if (args.includes('-l')) return String(lines);
    if (args.includes('-w')) return String(words);
    if (args.includes('-c')) return String(chars);
    return `${lines} ${words} ${chars}`;
  },
  sort: (args, input) => {
    const rows = args.includes('-u') ? Array.from(new Set(input.split('\n'))) : input.split('\n');
    rows.sort((a, b) => a.localeCompare(b));
    if (args.includes('-r')) rows.reverse();
    return rows.join('\n');
  },
  uniq: (args, input) => {
    const counts = args.includes('-c');
    const seen: { line: string; n: number }[] = [];
    for (const l of input.split('\n')) {
      const last = seen[seen.length - 1];
      if (last && last.line === l) last.n++;
      else seen.push({ line: l, n: 1 });
    }
    return seen.map((s) => (counts ? `${String(s.n).padStart(4)} ${s.line}` : s.line)).join('\n');
  },
  cut: (args, input) => {
    const dIdx = args.findIndex((a) => a === '-d');
    const fIdx = args.findIndex((a) => a === '-f');
    const delim = dIdx >= 0 ? args[dIdx + 1] ?? '\t' : '\t';
    const field = Math.max(1, Number(fIdx >= 0 ? args[fIdx + 1] : '1') || 1);
    return input.split('\n').map((l) => l.split(delim)[field - 1] ?? '').join('\n');
  },
  tr: (args, input) => {
    const [from, to] = args;
    if (!from || !to) return input;
    if (from === 'a-z' && to === 'A-Z') return input.toUpperCase();
    if (from === 'A-Z' && to === 'a-z') return input.toLowerCase();
    const map = new Map<string, string>();
    for (let i = 0; i < from.length; i++) map.set(from[i], to[i] ?? '');
    return input.split('').map((c) => map.get(c) ?? c).join('');
  },
  nl: (_args, input) => input.split('\n').map((l, i) => `${String(i + 1).padStart(4)}  ${l}`).join('\n'),
  tac: (_args, input) => input.split('\n').reverse().join('\n'),
};

export function tokenize(input: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote = '';
  let has = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < input.length) current += input[++i];
      else if (ch === quote) quote = '';
      else current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      has = true;
    } else if (ch === '\\' && i + 1 < input.length) {
      current += input[++i];
    } else if (/\s/.test(ch)) {
      if (current || has) tokens.push(current);
      current = '';
      has = false;
    } else {
      current += ch;
    }
  }
  if (current || has) tokens.push(current);
  return tokens;
}

function splitTop(input: string, sep: string): string[] {
  const out: string[] = [];
  let buf = '';
  let quote = '';
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      buf += ch;
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      buf += ch;
    } else if (input.startsWith(sep, i)) {
      out.push(buf);
      buf = '';
      i += sep.length - 1;
    } else {
      buf += ch;
    }
  }
  out.push(buf);
  return out;
}

function expandAliases(tokens: string[], aliases: Record<string, string>): string[] {
  let out = tokens;
  for (let i = 0; i < 3; i++) {
    const head = out[0];
    if (!head) break;
    const exp = aliases[head.toLowerCase()];
    if (!exp) break;
    out = [...tokenize(exp), ...out.slice(1)];
  }
  return out;
}

export async function executeCommand(raw: string, ctx: ShellContext): Promise<ShellResult> {
  const input = raw.trim();
  if (!input) return ok([]);
  if (input.startsWith('#')) return ok([line(input, 'muted')]);

  const expanded = input === '!!' ? ctx.history[0] ?? input : input;
  const steps = splitTop(expanded, ';').map((s) => s.trim()).filter(Boolean);
  const andParts: { text: string; and: boolean }[] = [];
  for (const s of steps) {
    splitTop(s, ' && ').forEach((p, i) => {
      if (p.trim()) andParts.push({ text: p.trim(), and: i > 0 });
    });
  }

  let lines: TermLine[] = [];
  let action: ShellAction | undefined;
  let cwd: string | undefined;
  let code = 0;

  for (const step of andParts) {
    if (step.and && code !== 0) continue;
    const stages = splitTop(step.text, '|').map((s) => tokenize(s)).filter((t) => t.length > 0);
    if (!stages.length) continue;

    let piped = '';
    for (let i = 0; i < stages.length; i++) {
      const tokens = expandAliases(stages[i], ctx.aliases);
      const name = tokens[0];
      const args = tokens.slice(1);
      const isLast = i === stages.length - 1;
      const lower = name.toLowerCase();

      if (FILTERS[lower]) {
        if (i === 0) {
          lines = lines.concat([line(`${lower}: missing piped input`, 'err'), line('hint: dns cloudflare.com | grep TXT', 'muted')]);
          code = 1;
          break;
        }
        piped = FILTERS[lower](args, piped);
        if (isLast) lines = lines.concat(piped ? piped.split('\n').map((l) => line(l)) : []);
        continue;
      }

      const spec = COMMAND_MAP[lower];
      if (!spec) {
        lines = lines.concat([
          line(`bash: ${name}: command not found`, 'err'),
          line('type "help" to list live commands · Tab completes', 'muted'),
        ]);
        code = 127;
        break;
      }

      if (args.includes('--help')) {
        const res = await COMMAND_MAP.man.handler([spec.name], ctx, '');
        if (isLast) lines = lines.concat(res.lines);
        piped = res.lines.map(plain).join('\n');
        continue;
      }

      const wantsFull = args.includes('--full') || args.includes('-f');
      const cleanArgs = args.filter((a) => a !== '--full' && a !== '-f');
      const res = await spec.handler(cleanArgs, ctx, piped);
      piped = res.lines.map(plain).join('\n');
      if (isLast) lines = lines.concat(res.lines);
      code = res.code;
      if (res.cwd) cwd = res.cwd;
      if (res.action) {
        action = res.action;
        if (isLast) lines = res.lines;
        break;
      }
      if (wantsFull && spec.toolId && res.code === 0) {
        const target = cleanArgs.filter((a) => !a.startsWith('-')).join(' ').trim();
        action = { type: 'open-tool', toolId: spec.toolId, prefill: target || undefined };
        lines = lines.concat(line(''), line(`[+] launching ${getToolById(spec.toolId).name}…`, 'ok'));
        break;
      }
    }
    if (action) break;
  }

  return { lines, action, cwd, code };
}

export function getCompletions(
  input: string,
  ctx: { aliases: Record<string, string> }
): { from: number; items: string[] } {
  const endsWithSpace = /\s$/.test(input);
  const trimmed = input.trim();
  const tokens = trimmed ? trimmed.split(/\s+/) : [];
  const currentToken = endsWithSpace ? '' : tokens[tokens.length - 1] ?? '';
  const from = input.length - currentToken.length;
  const first = (tokens[0] ?? '').toLowerCase();
  const commandNames = COMMAND_CATALOG.flatMap((c) => [c.name, ...c.aliases]);
  const toolIds = TOOLS.map((t) => t.id);

  let pool: string[] = [];
  if (tokens.length <= 1 && !endsWithSpace) {
    pool = [...commandNames, ...toolIds, ...Object.keys(ctx.aliases)];
  } else if (['open', 'goto', 'launch', 'cat', 'fav'].includes(first)) {
    pool = toolIds;
  } else if (['man', 'help', 'search'].includes(first)) {
    pool = COMMAND_CATALOG.map((c) => c.name);
  } else if (currentToken.startsWith('-')) {
    pool = ['--full', '--help', '--all', '--check', '--pwned', '--grayed'];
  } else {
    pool = Object.keys(ctx.aliases);
  }

  const needle = currentToken.toLowerCase();
  const items = Array.from(new Set(pool))
    .filter((v) => v.toLowerCase().startsWith(needle) && v.toLowerCase() !== needle)
    .sort((a, b) => a.length - b.length || a.localeCompare(b))
    .slice(0, 18);
  return { from, items };
}
