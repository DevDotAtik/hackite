'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Bookmark,
  Check,
  Clock,
  Copy,
  Dices,
  Flame,
  FlaskConical,
  Globe,
  Inbox,
  KeyRound,
  Link2,
  Loader2,
  Mail,
  MailPlus,
  Paperclip,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { ToolShell } from '@/components/tool/ToolShell';
import { ApiErrorBanner } from '@/components/ui/ApiErrorBanner';
import { CopyButton } from '@/components/ui/CopyButton';
import { useWorkbench } from '@/context/WorkbenchContext';
import { fetchEmailIntelligence, type LiveEmailIntel } from '@/lib/api/publicSources';
import {
  MAIL_PROVIDERS,
  type MailProviderId,
  type TempMailMessageDetail,
  type TempMailMessageSummary,
  type TempMailbox,
} from '@/lib/tempMail/types';

const ACTIVE_KEY = 'hackite_tempmail_active_v1';
const BOXES_KEY = 'hackite_tempmail_boxes_v1';

const ADJECTIVES = ['cyber', 'ghost', 'null', 'neon', 'cipher', 'zero', 'delta', 'recon', 'vortex', 'kestrel'];
const NOUNS = ['node', 'relay', 'probe', 'vault', 'pulse', 'proxy', 'beacon', 'trace', 'socket', 'signal'];

function randomAlias(): string {
  const adj = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)];
  const noun = NOUNS[Math.floor(Math.random() * NOUNS.length)];
  const num = Math.floor(100 + Math.random() * 900);
  return `${adj}.${noun}${num}`;
}

function extractOtps(text: string): string[] {
  const matches = new Set<string>();
  const contextPattern = /(?:code|otp|pin|token|verification|verify|passcode)[^\d\n]{0,24}(\b\d{4,8}\b)/gi;
  let m: RegExpExecArray | null;
  while ((m = contextPattern.exec(text)) !== null) {
    matches.add(m[1]);
  }
  if (matches.size === 0) {
    const fallback = text.match(/\b\d{6}\b/g) ?? [];
    fallback.slice(0, 3).forEach((c) => matches.add(c));
  }
  return Array.from(matches).slice(0, 4);
}

function extractUrls(text: string): string[] {
  const raw = text.match(/https?:\/\/[^\s<>"')\]}]+/gi) ?? [];
  return Array.from(new Set(raw.map((u) => u.replace(/[.,;:!?]+$/, '')))).slice(0, 8);
}

function fmtTime(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return iso;
  }
}

const SAMPLE_SECURITY_MAIL: TempMailMessageDetail = {
  id: 'local-sample-1',
  from: 'security-alerts@acme-auth-demo.example',
  fromName: 'ACME Security Verification',
  to: 'operator@hackite.local',
  subject: 'Your verification code is 849201 — Sign-in attempt',
  intro: 'Use verification code 849201 within 10 minutes or review the suspicious sign-in link.',
  date: new Date().toISOString(),
  seen: false,
  text: [
    'Security Notice — New sign-in verification requested.',
    '',
    'Verification OTP: 849201',
    'Review login activity: https://example.com/security/review?session=demo_849201',
    '',
    'If you did not request this code, inspect the raw SMTP headers before trusting the sender.',
  ].join('\n'),
  html: `<!doctype html><html><body style="background:#080A09;color:#E6F0E8;font-family:Inter,system-ui,sans-serif;padding:20px;line-height:1.55;">
    <div style="border:1px solid #1F2A23;border-radius:6px;padding:20px;background:#0C100E;">
      <p style="color:#A3FF6F;font-family:monospace;font-size:12px;margin:0 0 8px;">LOCAL SANDBOX PREVIEW // SAMPLE MESSAGE</p>
      <h2 style="margin:0 0 12px;font-size:18px;color:#E6F0E8;">Verification Code Requested</h2>
      <p style="color:#84958B;font-size:14px;">Enter this one-time verification code to complete your test workflow:</p>
      <div style="margin:14px 0;padding:12px 16px;background:#030404;border:1px solid #A3FF6F;border-radius:4px;font-family:monospace;font-size:22px;letter-spacing:4px;color:#A3FF6F;display:inline-block;">849201</div>
      <p style="color:#84958B;font-size:13px;">Or review session telemetry: <a href="https://example.com/security/review?session=demo_849201" style="color:#45D6FF;">https://example.com/security/review?session=demo_849201</a></p>
    </div>
  </body></html>`,
  rawSource: [
    'Delivered-To: operator@hackite.local',
    'Received: from mail-relay.acme-auth-demo.example (198.51.100.42) by mx.hackite.local with ESMTPS; ' + new Date().toUTCString(),
    'Authentication-Results: mx.hackite.local; spf=pass smtp.mailfrom=acme-auth-demo.example; dkim=pass; dmarc=pass',
    'From: ACME Security Verification <security-alerts@acme-auth-demo.example>',
    'To: operator@hackite.local',
    'Subject: Your verification code is 849201 — Sign-in attempt',
    'Message-ID: <sample-849201@acme-auth-demo.example>',
  ].join('\n'),
};

export const TempEmailPage: React.FC = () => {
  const { consumePivot, logActivity, saveInvestigation, openTool, pushToast } = useWorkbench();

  const [hydrated, setHydrated] = useState(false);
  const [provider, setProvider] = useState<MailProviderId>('mailtm');
  const [domains, setDomains] = useState<string[]>([]);
  const [selectedDomain, setSelectedDomain] = useState('');
  const [aliasInput, setAliasInput] = useState('');
  const [domainsLoading, setDomainsLoading] = useState(false);

  const [boxes, setBoxes] = useState<TempMailbox[]>([]);
  const [activeBox, setActiveBox] = useState<TempMailbox | null>(null);
  const [creating, setCreating] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [burning, setBurning] = useState(false);
  const [apiError, setApiError] = useState('');

  const [messages, setMessages] = useState<TempMailMessageSummary[]>([]);
  const [selectedMsgId, setSelectedMsgId] = useState<string | null>(null);
  const [detail, setDetail] = useState<TempMailMessageDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [viewMode, setViewMode] = useState<'preview' | 'text' | 'raw'>('preview');
  const [msgFilter, setMsgFilter] = useState('');

  const [pollSec, setPollSec] = useState<number>(10);
  const [countdown, setCountdown] = useState<number>(10);
  const [copiedAddr, setCopiedAddr] = useState(false);

  const [domainIntel, setDomainIntel] = useState<LiveEmailIntel | null>(null);
  const [intelLoading, setIntelLoading] = useState(false);

  const activeBoxRef = useRef<TempMailbox | null>(null);
  activeBoxRef.current = activeBox;

  // Hydrate saved mailboxes from localStorage
  useEffect(() => {
    try {
      const rawBoxes = localStorage.getItem(BOXES_KEY);
      const parsedBoxes = rawBoxes ? (JSON.parse(rawBoxes) as TempMailbox[]) : [];
      if (Array.isArray(parsedBoxes)) setBoxes(parsedBoxes);

      const rawActive = localStorage.getItem(ACTIVE_KEY);
      const parsedActive = rawActive ? (JSON.parse(rawActive) as TempMailbox) : null;
      if (parsedActive?.address) {
        setActiveBox(parsedActive);
        setProvider(parsedActive.provider);
      } else if (parsedBoxes.length > 0) {
        setActiveBox(parsedBoxes[0]);
        setProvider(parsedBoxes[0].provider);
      }
    } catch {
      // ignore storage errors
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(BOXES_KEY, JSON.stringify(boxes));
      if (activeBox) localStorage.setItem(ACTIVE_KEY, JSON.stringify(activeBox));
      else localStorage.removeItem(ACTIVE_KEY);
    } catch {
      // ignore storage errors
    }
  }, [boxes, activeBox, hydrated]);

  // Load domains when provider changes
  const loadDomains = useCallback(async (prov: MailProviderId) => {
    setDomainsLoading(true);
    try {
      const res = await fetch(`/api/temp-mail?action=domains&provider=${prov}`);
      const data = (await res.json()) as { domains?: string[]; error?: string };
      if (!res.ok) throw new Error(data.error || 'Unable to load domains');
      const list = data.domains ?? [];
      setDomains(list);
      setSelectedDomain(list[0] ?? '');
    } catch (err) {
      const fallback = MAIL_PROVIDERS.find((p) => p.id === prov)?.defaultDomains ?? [];
      setDomains(fallback);
      setSelectedDomain(fallback[0] ?? '');
      if (fallback.length === 0) {
        setApiError(err instanceof Error ? err.message : 'Failed to fetch provider domains');
      }
    } finally {
      setDomainsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDomains(provider);
  }, [provider, loadDomains]);

  // Check if pivoted with an alias/provider query
  useEffect(() => {
    const pv = consumePivot('temp-mail');
    if (pv) setAliasInput(pv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const syncInbox = useCallback(
    async (boxOverride?: TempMailbox | null, silent = false) => {
      const box = boxOverride ?? activeBoxRef.current;
      if (!box) return;
      if (!silent) setSyncing(true);
      setApiError('');
      try {
        const res = await fetch('/api/temp-mail', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'list', mailbox: box }),
        });
        const data = (await res.json()) as {
          messages?: TempMailMessageSummary[];
          refreshedToken?: string;
          error?: string;
        };
        if (!res.ok) throw new Error(data.error || 'Inbox sync failed');

        if (data.refreshedToken && data.refreshedToken !== box.token) {
          const updated = { ...box, token: data.refreshedToken };
          setActiveBox(updated);
          setBoxes((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
        }

        const nextMsgs = data.messages ?? [];
        setMessages((prev) => {
          const hadSample = prev.some((m) => m.id === SAMPLE_SECURITY_MAIL.id);
          return hadSample ? [SAMPLE_SECURITY_MAIL, ...nextMsgs] : nextMsgs;
        });
        setCountdown(pollSec);
      } catch (err) {
        if (!silent) {
          setApiError(err instanceof Error ? err.message : 'Failed to poll inbox');
        }
      } finally {
        if (!silent) setSyncing(false);
      }
    },
    [pollSec]
  );

  // Sync automatically whenever activeBox switches
  useEffect(() => {
    if (!activeBox) {
      setMessages([]);
      setSelectedMsgId(null);
      setDetail(null);
      setDomainIntel(null);
      return;
    }
    setSelectedMsgId(null);
    setDetail(null);
    void syncInbox(activeBox);
    // Check live DNS/MX posture for the active mailbox domain
    setIntelLoading(true);
    void fetchEmailIntelligence(activeBox.address)
      .then((res) => setDomainIntel(res))
      .catch(() => setDomainIntel(null))
      .finally(() => setIntelLoading(false));
  }, [activeBox?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-refresh polling countdown
  useEffect(() => {
    if (!activeBox || pollSec <= 0) return;
    setCountdown(pollSec);
    const id = window.setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          void syncInbox(activeBoxRef.current, true);
          return pollSec;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [activeBox?.id, pollSec, syncInbox]);

  const createMailbox = async (e?: React.FormEvent, customAlias?: string) => {
    e?.preventDefault();
    setCreating(true);
    setApiError('');
    const t0 = performance.now();
    try {
      const res = await fetch('/api/temp-mail', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create',
          provider,
          alias: (customAlias ?? aliasInput).trim() || undefined,
          domain: selectedDomain || undefined,
        }),
      });
      const data = (await res.json()) as { mailbox?: TempMailbox; error?: string };
      if (!res.ok || !data.mailbox) {
        throw new Error(data.error || 'Could not provision temporary mailbox');
      }
      const created = data.mailbox;
      setBoxes((prev) => [created, ...prev.filter((b) => b.address !== created.address)].slice(0, 6));
      setActiveBox(created);
      setAliasInput('');
      pushToast('Temporary mailbox provisioned', 'success', created.address);
      logActivity({
        toolId: 'temp-mail',
        target: created.address,
        result: `Provisioned via ${MAIL_PROVIDERS.find((p) => p.id === provider)?.shortName ?? provider}`,
        status: 'ok',
        durationMs: Math.round(performance.now() - t0),
      });
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Failed to provision mailbox');
    } finally {
      setCreating(false);
    }
  };

  const openMessage = async (msg: TempMailMessageSummary) => {
    setSelectedMsgId(msg.id);
    if (msg.id === SAMPLE_SECURITY_MAIL.id) {
      setDetail(SAMPLE_SECURITY_MAIL);
      return;
    }
    if (!activeBox) return;
    setDetailLoading(true);
    try {
      const res = await fetch('/api/temp-mail', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'read', mailbox: activeBox, messageId: msg.id }),
      });
      const data = (await res.json()) as {
        message?: TempMailMessageDetail;
        refreshedToken?: string;
        error?: string;
      };
      if (!res.ok || !data.message) throw new Error(data.error || 'Could not open message');
      setDetail(data.message);
      setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, seen: true } : m)));
      if (data.refreshedToken && data.refreshedToken !== activeBox.token) {
        const updated = { ...activeBox, token: data.refreshedToken };
        setActiveBox(updated);
        setBoxes((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
      }
      logActivity({
        toolId: 'temp-mail',
        target: activeBox.address,
        result: `Read "${data.message.subject}" from ${data.message.from}`,
        status: 'info',
      });
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to fetch email content', 'error');
    } finally {
      setDetailLoading(false);
    }
  };

  const deleteMessage = async (msgId: string) => {
    if (msgId === SAMPLE_SECURITY_MAIL.id) {
      setMessages((prev) => prev.filter((m) => m.id !== msgId));
      if (selectedMsgId === msgId) {
        setSelectedMsgId(null);
        setDetail(null);
      }
      return;
    }
    if (!activeBox) return;
    try {
      const res = await fetch('/api/temp-mail', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'deleteMessage', mailbox: activeBox, messageId: msgId }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        throw new Error(data.error || 'Delete failed');
      }
      setMessages((prev) => prev.filter((m) => m.id !== msgId));
      if (selectedMsgId === msgId) {
        setSelectedMsgId(null);
        setDetail(null);
      }
      pushToast('Message deleted', 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not delete message', 'error');
    }
  };

  const burnInbox = async (target: TempMailbox) => {
    setBurning(true);
    try {
      await fetch('/api/temp-mail', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'burnInbox', mailbox: target }),
      });
    } catch {
      // Remove locally even if upstream already expired
    } finally {
      setBurning(false);
    }
    const remaining = boxes.filter((b) => b.id !== target.id);
    setBoxes(remaining);
    if (activeBox?.id === target.id) {
      setActiveBox(remaining[0] ?? null);
    }
    pushToast('Mailbox burned', 'warn', target.address);
  };

  const copyAddress = async () => {
    if (!activeBox) return;
    try {
      await navigator.clipboard.writeText(activeBox.address);
      setCopiedAddr(true);
      pushToast('Copied temporary email', 'success', activeBox.address);
      window.setTimeout(() => setCopiedAddr(false), 1600);
    } catch {
      pushToast('Clipboard unavailable', 'warn');
    }
  };

  const injectSamplePreview = () => {
    setMessages((prev) =>
      prev.some((m) => m.id === SAMPLE_SECURITY_MAIL.id) ? prev : [SAMPLE_SECURITY_MAIL, ...prev]
    );
    setSelectedMsgId(SAMPLE_SECURITY_MAIL.id);
    setDetail(SAMPLE_SECURITY_MAIL);
    pushToast('Loaded local sample message preview', 'info');
  };

  const activeProviderMeta = MAIL_PROVIDERS.find((p) => p.id === provider)!;

  const visibleMessages = useMemo(() => {
    const q = msgFilter.trim().toLowerCase();
    if (!q) return messages;
    return messages.filter(
      (m) =>
        m.subject.toLowerCase().includes(q) ||
        m.from.toLowerCase().includes(q) ||
        m.intro.toLowerCase().includes(q)
    );
  }, [messages, msgFilter]);

  const extractedOtps = useMemo(
    () => (detail ? extractOtps(`${detail.subject}\n${detail.text}`) : []),
    [detail]
  );

  const extractedUrls = useMemo(
    () => (detail ? extractUrls(`${detail.text}\n${detail.html}`) : []),
    [detail]
  );

  const sandboxedHtml = useMemo(() => {
    if (!detail?.html) return '';
    return `<!doctype html><html><head><meta charset="utf-8"><style>
      body{margin:0;padding:16px;background:#080A09;color:#E6F0E8;font-family:Inter,system-ui,-apple-system,sans-serif;font-size:13px;line-height:1.55;word-break:break-word;}
      a{color:#45D6FF;}
      img{max-width:100%;height:auto;}
      pre,code{font-family:monospace;background:#030404;padding:2px 4px;border-radius:3px;}
    </style></head><body>${detail.html}</body></html>`;
  }, [detail]);

  return (
    <ToolShell
      toolId="temp-mail"
      onReset={() => {
        setActiveBox(null);
        setBoxes([]);
        setMessages([]);
        setDetail(null);
        setApiError('');
      }}
      rightSlot={
        activeBox ? (
          <button
            type="button"
            onClick={() => void syncInbox()}
            disabled={syncing}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono border border-[#1F2A23] bg-[#080A09] hover:border-[#A3FF6F]/50 text-[#E6F0E8] rounded-[3px] cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 ${syncing ? 'animate-spin text-[#A3FF6F]' : 'text-[#A3FF6F]'}`} />
            <span>{syncing ? 'Syncing...' : pollSec > 0 ? `Sync (${countdown}s)` : 'Sync now'}</span>
          </button>
        ) : undefined
      }
    >
      <div className="space-y-5">
        {/* Mail Service Provider Selector */}
        <section className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
          {MAIL_PROVIDERS.map((p) => {
            const selected = provider === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setProvider(p.id)}
                className={`text-left p-3.5 rounded-[4px] border transition-colors cursor-pointer ${
                  selected
                    ? 'bg-[#0C100E] border-[#A3FF6F]/60 text-[#E6F0E8]'
                    : 'bg-[#080A09] border-[#1F2A23] text-[#84958B] hover:border-[#2A362E] hover:text-[#E6F0E8]'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="inline-flex items-center gap-1.5 text-xs font-mono font-semibold">
                    <Server className={`w-3.5 h-3.5 ${selected ? 'text-[#A3FF6F]' : 'text-[#84958B]'}`} />
                    {p.name}
                  </span>
                  <span
                    className={`text-[9px] font-mono px-1.5 py-0.5 rounded-[2px] border ${
                      selected
                        ? 'border-[#A3FF6F]/40 bg-[#A3FF6F]/10 text-[#A3FF6F]'
                        : 'border-[#1F2A23] text-[#84958B]'
                    }`}
                  >
                    {p.protocol}
                  </span>
                </div>
                <p className="text-[11px] text-[#84958B] leading-relaxed">{p.description}</p>
              </button>
            );
          })}
        </section>

        {/* Generator Form */}
        <form
          onSubmit={(e) => void createMailbox(e)}
          className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
            <span className="text-[#84958B] uppercase tracking-wider">
              Provision Cloud Mailbox · <span className="text-[#A3FF6F]">{activeProviderMeta.name}</span>
            </span>
            <span className="text-[#84958B]">
              {domainsLoading ? 'Fetching domains...' : `${domains.length} domain(s) ready`}
            </span>
          </div>

          <div className="flex flex-col lg:flex-row gap-2.5">
            <div className="flex-1 flex items-center bg-[#030404] border border-[#1F2A23] focus-within:border-[#A3FF6F]/60 rounded-[3px] overflow-hidden">
              <input
                type="text"
                value={aliasInput}
                onChange={(e) => setAliasInput(e.target.value)}
                placeholder="Custom alias (leave blank for random)"
                aria-label="Email alias"
                className="flex-1 min-w-0 bg-transparent px-3 py-2.5 text-sm font-mono text-[#E6F0E8] placeholder:text-[#84958B]/60 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setAliasInput(randomAlias())}
                title="Generate random alias"
                className="px-2.5 py-2 text-[#84958B] hover:text-[#A3FF6F] border-l border-[#1F2A23] cursor-pointer"
              >
                <Dices className="w-4 h-4" />
              </button>
              <span className="px-2.5 text-sm font-mono text-[#84958B] select-none">@</span>
              <select
                value={selectedDomain}
                onChange={(e) => setSelectedDomain(e.target.value)}
                disabled={domainsLoading || domains.length <= 1}
                aria-label="Email domain"
                className="bg-[#080A09] border-l border-[#1F2A23] px-3 py-2.5 text-xs sm:text-sm font-mono text-[#45D6FF] focus:outline-none disabled:opacity-75"
              >
                {domains.length === 0 ? (
                  <option value="">loading...</option>
                ) : (
                  domains.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))
                )}
              </select>
            </div>

            <button
              type="submit"
              disabled={creating || domainsLoading}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#A3FF6F] hover:bg-[#b8ff8f] disabled:opacity-50 text-[#030404] font-mono text-xs font-semibold rounded-[3px] cursor-pointer shrink-0"
            >
              {creating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <MailPlus className="w-3.5 h-3.5" />}
              <span>{creating ? 'Provisioning...' : 'Generate Inbox'}</span>
            </button>
          </div>
        </form>

        {apiError && <ApiErrorBanner message={apiError} onRetry={() => void syncInbox()} />}

        {/* Active Mailbox Banner + Saved Mailbox Switcher */}
        {activeBox ? (
          <section className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 sm:p-5 space-y-4 corner-brackets">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono">
                  <span className="inline-flex items-center gap-1.5 text-[#A3FF6F]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#A3FF6F] animate-status-dot" />
                    ACTIVE INBOX
                  </span>
                  <span className="text-[#2A362E]">//</span>
                  <span className="text-[#45D6FF]">
                    {MAIL_PROVIDERS.find((p) => p.id === activeBox.provider)?.name ?? activeBox.provider}
                  </span>
                  <span className="text-[#2A362E]">//</span>
                  <span className="text-[#84958B]">Created {fmtTime(activeBox.createdAt)}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <code className="text-base sm:text-xl font-mono font-bold text-[#E6F0E8] break-all select-all">
                    {activeBox.address}
                  </code>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void copyAddress()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-mono font-semibold bg-[#A3FF6F] hover:bg-[#b8ff8f] text-[#030404] rounded-[3px] cursor-pointer"
                >
                  {copiedAddr ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedAddr ? 'Copied' : 'Copy Address'}</span>
                </button>

                <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-[#080A09] border border-[#1F2A23] rounded-[3px] text-[11px] font-mono text-[#84958B]">
                  <Clock className="w-3 h-3 text-[#45D6FF]" />
                  <span>Auto:</span>
                  <select
                    value={pollSec}
                    onChange={(e) => setPollSec(Number(e.target.value))}
                    aria-label="Auto-refresh interval"
                    className="bg-transparent text-[#E6F0E8] focus:outline-none cursor-pointer"
                  >
                    <option value={5} className="bg-[#080A09]">5s</option>
                    <option value={10} className="bg-[#080A09]">10s</option>
                    <option value={30} className="bg-[#080A09]">30s</option>
                    <option value={0} className="bg-[#080A09]">Manual</option>
                  </select>
                </div>

                <button
                  type="button"
                  onClick={() => void burnInbox(activeBox)}
                  disabled={burning}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-mono border border-[#FF5555]/40 text-[#FF5555] hover:bg-[#FF5555]/10 rounded-[3px] cursor-pointer disabled:opacity-50"
                >
                  <Flame className="w-3.5 h-3.5" />
                  <span>Burn</span>
                </button>
              </div>
            </div>

            {/* Domain DNS & Mail System Telemetry Strip */}
            <div className="pt-3 border-t border-[#1F2A23] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
              <div className="flex flex-wrap items-center gap-3 text-[#84958B]">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#45D6FF]" />
                  <span>Domain Posture:</span>
                  {intelLoading ? (
                    <span className="text-[#84958B]">checking MX/SPF...</span>
                  ) : domainIntel ? (
                    <span className="text-[#E6F0E8]">
                      MX {domainIntel.mxRecords.length} · DMARC {domainIntel.dmarcPolicy.toUpperCase()} ·{' '}
                      <span className={domainIntel.disposable ? 'text-[#F5C451]' : 'text-[#A3FF6F]'}>
                        {domainIntel.disposable ? 'FLAGGED DISPOSABLE' : 'CLEAN'}
                      </span>
                    </span>
                  ) : (
                    <span>unavailable</span>
                  )}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => openTool('email-intelligence', activeBox.address)}
                  className="inline-flex items-center gap-1 text-[#45D6FF] hover:underline cursor-pointer"
                >
                  <span>Email Intel</span>
                  <ArrowUpRight className="w-3 h-3" />
                </button>
                <span className="text-[#1F2A23]">|</span>
                <button
                  type="button"
                  onClick={() => openTool('dns-lookup', activeBox.domain)}
                  className="inline-flex items-center gap-1 text-[#A3FF6F] hover:underline cursor-pointer"
                >
                  <span>DNS MX</span>
                  <ArrowUpRight className="w-3 h-3" />
                </button>
              </div>
            </div>

            {/* Multi-mailbox switcher */}
            {boxes.length > 1 && (
              <div className="pt-3 border-t border-[#1F2A23]/70 flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-mono uppercase tracking-wider text-[#84958B] mr-1">
                  Saved Inboxes:
                </span>
                {boxes.map((b) => {
                  const isCurrent = b.id === activeBox.id;
                  return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => setActiveBox(b)}
                      className={`px-2.5 py-1 rounded-[2px] border text-[11px] font-mono transition-colors cursor-pointer ${
                        isCurrent
                          ? 'bg-[#121815] border-[#A3FF6F]/55 text-[#A3FF6F]'
                          : 'bg-[#080A09] border-[#1F2A23] text-[#84958B] hover:text-[#E6F0E8]'
                      }`}
                    >
                      {b.address}
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        ) : (
          <div className="bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-2 text-[10px] font-mono uppercase tracking-widest text-[#A3FF6F]">
                <Mail className="w-3.5 h-3.5" />
                <span>Cloud Temp Mail Ready</span>
              </div>
              <h2 className="text-base font-semibold text-[#E6F0E8]">
                Generate a disposable cloud inbox in one click
              </h2>
              <p className="text-xs text-[#84958B] max-w-xl leading-relaxed">
                Pick a mail service above (Mail.tm Cloud, GuerrillaMail, or Maildrop), enter an optional
                alias, and press Generate Inbox. Incoming emails poll automatically with OTP detection,
                URL extraction, and SMTP header pivoting.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void createMailbox(undefined, randomAlias())}
              disabled={creating || domainsLoading}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#A3FF6F] hover:bg-[#b8ff8f] text-[#030404] font-mono text-xs font-semibold rounded-[3px] cursor-pointer shrink-0"
            >
              <MailPlus className="w-4 h-4" />
              <span>Quick Generate</span>
            </button>
          </div>
        )}

        {/* Split Mail Client System */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          {/* Inbox List */}
          <div className="lg:col-span-5 bg-[#0C100E] border border-[#1F2A23] rounded-[4px] flex flex-col overflow-hidden min-h-[420px]">
            <div className="px-4 py-2.5 border-b border-[#1F2A23] bg-[#080A09] flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-[11px] font-mono font-semibold uppercase tracking-wider text-[#E6F0E8]">
                <Inbox className="w-3.5 h-3.5 text-[#A3FF6F]" />
                <span>Inbox ({messages.length})</span>
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={injectSamplePreview}
                  title="Load a local sample message to test OTP/URL/header extraction"
                  className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-mono border border-[#1F2A23] bg-[#030404] hover:border-[#45D6FF]/50 text-[#84958B] hover:text-[#45D6FF] rounded-[2px] cursor-pointer"
                >
                  <FlaskConical className="w-3 h-3" />
                  <span>Test Sample</span>
                </button>
              </div>
            </div>

            <div className="p-2.5 border-b border-[#1F2A23]/70">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#84958B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={msgFilter}
                  onChange={(e) => setMsgFilter(e.target.value)}
                  placeholder="Filter sender or subject..."
                  className="w-full bg-[#030404] border border-[#1F2A23] focus:border-[#A3FF6F]/60 rounded-[3px] pl-8 pr-3 py-1.5 text-xs font-mono text-[#E6F0E8]"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-[#1F2A23]/60">
              {visibleMessages.length === 0 ? (
                <div className="p-8 text-center space-y-2">
                  <Mail className="w-7 h-7 text-[#2A362E] mx-auto" />
                  <p className="text-xs font-mono text-[#E6F0E8]">
                    {activeBox ? 'Waiting for incoming mail...' : 'No active inbox selected'}
                  </p>
                  <p className="text-[11px] text-[#84958B] max-w-xs mx-auto leading-relaxed">
                    {activeBox
                      ? `Send any email to ${activeBox.address}. Polling checks every ${pollSec || 'manual'}s, or click "Test Sample" to preview security triage.`
                      : 'Generate a temporary mailbox above or click "Test Sample" to preview the mail reader.'}
                  </p>
                </div>
              ) : (
                visibleMessages.map((m) => {
                  const isSel = selectedMsgId === m.id;
                  return (
                    <div
                      key={m.id}
                      onClick={() => void openMessage(m)}
                      className={`group p-3.5 transition-colors cursor-pointer relative ${
                        isSel ? 'bg-[#121815]' : 'hover:bg-[#080A09]'
                      }`}
                    >
                      {isSel && <span className="absolute left-0 top-1 bottom-1 w-[2px] bg-[#A3FF6F]" />}
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            {!m.seen && <span className="w-1.5 h-1.5 rounded-full bg-[#A3FF6F] shrink-0" />}
                            <span className="text-xs font-medium text-[#E6F0E8] truncate">
                              {m.fromName ? `${m.fromName} <${m.from}>` : m.from}
                            </span>
                          </div>
                          <div className="text-xs font-mono text-[#45D6FF] truncate mt-1">
                            {m.subject}
                          </div>
                          {m.intro && (
                            <p className="text-[11px] text-[#84958B] line-clamp-1 mt-1">{m.intro}</p>
                          )}
                        </div>
                        <div className="flex flex-col items-end gap-1.5 shrink-0">
                          <span className="text-[10px] font-mono text-[#84958B] tabular-nums">
                            {fmtTime(m.date)}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void deleteMessage(m.id);
                            }}
                            title="Delete message"
                            className="p-1 text-[#84958B] hover:text-[#FF5555] opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Message Reader & Security Triage */}
          <div className="lg:col-span-7 bg-[#0C100E] border border-[#1F2A23] rounded-[4px] flex flex-col overflow-hidden min-h-[420px]">
            <div className="px-4 py-2.5 border-b border-[#1F2A23] bg-[#080A09] flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-mono font-semibold uppercase tracking-wider text-[#E6F0E8]">
                Message Reader &amp; Triage
              </span>

              {detail && (
                <div className="inline-flex border border-[#1F2A23] rounded-[3px] bg-[#030404] p-0.5 text-[10px] font-mono">
                  {(
                    [
                      { id: 'preview', label: 'Safe HTML' },
                      { id: 'text', label: 'Plain Text' },
                      { id: 'raw', label: 'Raw / SMTP' },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setViewMode(t.id)}
                      className={`px-2.5 py-1 rounded-[2px] cursor-pointer transition-colors ${
                        viewMode === t.id
                          ? 'bg-[#121815] text-[#A3FF6F]'
                          : 'text-[#84958B] hover:text-[#E6F0E8]'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {detailLoading ? (
              <div className="flex-1 flex items-center justify-center p-8 text-xs font-mono text-[#84958B] gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-[#A3FF6F]" />
                <span>Decrypting / fetching message payload...</span>
              </div>
            ) : !detail ? (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-2">
                <Globe className="w-7 h-7 text-[#2A362E]" />
                <p className="text-xs font-mono text-[#84958B]">
                  Select a message from the inbox to inspect content, OTPs, URLs, and SMTP headers.
                </p>
              </div>
            ) : (
              <div className="flex-1 flex flex-col divide-y divide-[#1F2A23]">
                {/* Email Metadata Header */}
                <div className="p-4 space-y-2.5 bg-[#080A09]/50">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h3 className="text-sm sm:text-base font-semibold text-[#E6F0E8] break-words">
                      {detail.subject}
                    </h3>
                    <button
                      type="button"
                      onClick={() =>
                        saveInvestigation({
                          toolId: 'temp-mail',
                          target: detail.from,
                          summary: `Subject: ${detail.subject} (${detail.to})`,
                          severity: extractedUrls.length > 0 ? 'warn' : 'info',
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[10px] font-mono border border-[#1F2A23] bg-[#030404] hover:border-[#A3FF6F]/50 text-[#E6F0E8] rounded-[2px] cursor-pointer shrink-0"
                    >
                      <Bookmark className="w-3 h-3 text-[#A3FF6F]" />
                      <span>Save Finding</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] font-mono">
                    <div className="truncate">
                      <span className="text-[#84958B]">FROM </span>
                      <span className="text-[#E6F0E8]">{detail.from}</span>
                    </div>
                    <div className="truncate">
                      <span className="text-[#84958B]">TO </span>
                      <span className="text-[#45D6FF]">{detail.to}</span>
                    </div>
                  </div>

                  {/* Extracted OTPs & Links */}
                  {(extractedOtps.length > 0 || extractedUrls.length > 0) && (
                    <div className="pt-2 flex flex-wrap items-center gap-2">
                      {extractedOtps.map((otp, idx) => (
                        <div
                          key={`${otp}-${idx}`}
                          className="inline-flex items-center gap-1.5 px-2 py-1 rounded-[2px] border border-[#A3FF6F]/45 bg-[#A3FF6F]/10 text-[11px] font-mono text-[#A3FF6F]"
                        >
                          <KeyRound className="w-3 h-3" />
                          <span>OTP: {otp}</span>
                          <CopyButton value={otp} label="" className="px-1 py-0 border-0 bg-transparent" />
                        </div>
                      ))}

                      {extractedUrls.slice(0, 3).map((url, idx) => (
                        <button
                          key={`${url}-${idx}`}
                          type="button"
                          onClick={() => openTool('url-analyzer', url)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-[2px] border border-[#45D6FF]/35 bg-[#45D6FF]/10 text-[11px] font-mono text-[#45D6FF] hover:bg-[#45D6FF]/20 cursor-pointer max-w-[260px]"
                          title={`Inspect in URL Analyzer: ${url}`}
                        >
                          <Link2 className="w-3 h-3 shrink-0" />
                          <span className="truncate">{url.replace(/^https?:\/\//, '')}</span>
                          <ArrowUpRight className="w-3 h-3 shrink-0" />
                        </button>
                      ))}
                    </div>
                  )}

                  {detail.attachments && detail.attachments.length > 0 && (
                    <div className="pt-1 flex flex-wrap gap-1.5">
                      {detail.attachments.map((att) => (
                        <span
                          key={att.id}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono bg-[#030404] border border-[#1F2A23] rounded-[2px] text-[#F5C451]"
                        >
                          <Paperclip className="w-3 h-3" />
                          {att.filename} ({Math.max(1, Math.round(att.size / 1024))} KB)
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Body View */}
                <div className="flex-1 p-4 overflow-auto">
                  {viewMode === 'preview' && detail.html ? (
                    <iframe
                      title="Sandboxed email HTML preview"
                      sandbox=""
                      srcDoc={sandboxedHtml}
                      className="w-full min-h-[280px] h-full border border-[#1F2A23] rounded-[3px] bg-[#080A09]"
                    />
                  ) : viewMode === 'raw' ? (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[10px] font-mono text-[#84958B] uppercase tracking-wider">
                          Raw RFC-822 / SMTP Envelope
                        </span>
                        <div className="flex items-center gap-2">
                          {detail.rawSource && (
                            <button
                              type="button"
                              onClick={() => openTool('email-header-analyzer', detail.rawSource)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[10px] font-mono border border-[#A3FF6F]/40 bg-[#A3FF6F]/10 text-[#A3FF6F] rounded-[2px] cursor-pointer"
                            >
                              <span>Analyze Headers</span>
                              <ArrowUpRight className="w-3 h-3" />
                            </button>
                          )}
                          <CopyButton value={detail.rawSource || detail.text} label="Copy Raw" />
                        </div>
                      </div>

                      {detail.headersSummary && (
                        <div className="grid grid-cols-2 gap-2 p-3 bg-[#030404] border border-[#1F2A23] rounded-[3px] text-[11px] font-mono">
                          <div><span className="text-[#84958B]">IP:</span> {detail.headersSummary.ip || '—'}</div>
                          <div><span className="text-[#84958B]">HELO:</span> {detail.headersSummary.helo || '—'}</div>
                          <div className="truncate"><span className="text-[#84958B]">MAIL FROM:</span> {detail.headersSummary.mailfrom || '—'}</div>
                          <div className="truncate"><span className="text-[#84958B]">RCPT TO:</span> {detail.headersSummary.rcptto || '—'}</div>
                        </div>
                      )}

                      <pre className="p-3 bg-[#030404] border border-[#1F2A23] rounded-[3px] font-mono text-[11px] text-[#E6F0E8] whitespace-pre-wrap break-all leading-relaxed">
                        {detail.rawSource || detail.text || 'Raw source unavailable for this mail provider.'}
                      </pre>
                    </div>
                  ) : (
                    <pre className="p-3 bg-[#030404] border border-[#1F2A23] rounded-[3px] font-mono text-xs text-[#E6F0E8] whitespace-pre-wrap break-words leading-relaxed">
                      {detail.text || '(Empty body)'}
                    </pre>
                  )}
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </ToolShell>
  );
};
