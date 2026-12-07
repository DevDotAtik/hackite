import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { requireAdminApiAuth } from '@/lib/auth/adminAuth';
import {
  MAIL_PROVIDERS,
  type MailProviderId,
  type TempMailMessageDetail,
  type TempMailMessageSummary,
  type TempMailbox,
} from '@/lib/tempMail/types';

export const dynamic = 'force-dynamic';

const MAILTM_BASE = 'https://api.mail.tm';
const GUERRILLA_BASE = 'https://api.guerrillamail.com/ajax.php';
const MAILDROP_GRAPHQL = 'https://api.maildrop.cc/graphql';

const TIMEOUT_MS = 9000;

function jsonError(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

function sanitizeAlias(raw?: string): string {
  const cleaned = (raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '')
    .replace(/^[._-]+|[._-]+$/g, '');
  if (cleaned.length >= 3) return cleaned.slice(0, 32);
  return `hackite-${crypto.randomBytes(4).toString('hex')}`;
}

function randomPassword(): string {
  return `${crypto.randomBytes(12).toString('hex')}!A9`;
}

async function fetchJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        ...(init.headers ?? {}),
      },
    });
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    if (!res.ok) {
      const detail =
        (parsed as { 'hydra:description'?: string; detail?: string; error?: string; message?: string } | null)?.[
          'hydra:description'
        ] ??
        (parsed as { detail?: string; error?: string; message?: string } | null)?.detail ??
        (parsed as { error?: string; message?: string } | null)?.error ??
        (parsed as { message?: string } | null)?.message ??
        `Upstream mail service returned HTTP ${res.status}`;
      const err = new Error(detail) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }
    return parsed as T;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Mail service request timed out');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchText(url: string, headers: Record<string, string> = {}): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      cache: 'no-store',
      headers,
    });
    if (!res.ok) return '';
    return await res.text();
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ---- Provider: Mail.tm ------------------------------------------------------

type HydraOrArray<T> = T[] | { 'hydra:member'?: T[] };

function unwrapList<T>(data: HydraOrArray<T>): T[] {
  return Array.isArray(data) ? data : (data['hydra:member'] ?? []);
}

async function mailtmDomains(): Promise<string[]> {
  const data = await fetchJson<
    HydraOrArray<{ domain: string; isActive: boolean; isPrivate: boolean }>
  >(`${MAILTM_BASE}/domains`);
  return unwrapList(data)
    .filter((d) => d.isActive && !d.isPrivate)
    .map((d) => d.domain);
}

async function mailtmToken(address: string, password: string): Promise<{ token: string; id: string }> {
  return fetchJson<{ token: string; id: string }>(`${MAILTM_BASE}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ address, password }),
  });
}

async function mailtmCreate(aliasInput?: string, domainInput?: string): Promise<TempMailbox> {
  const domains = await mailtmDomains();
  if (!domains.length) throw new Error('No active Mail.tm domains available right now.');
  const domain = domainInput && domains.includes(domainInput) ? domainInput : domains[0];
  let alias = sanitizeAlias(aliasInput);
  const password = randomPassword();

  let account: { id: string; address: string; createdAt: string } | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const address = `${alias}@${domain}`;
    try {
      account = await fetchJson<{ id: string; address: string; createdAt: string }>(
        `${MAILTM_BASE}/accounts`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ address, password }),
        }
      );
      break;
    } catch (err) {
      const status = (err as { status?: number }).status;
      if (attempt === 0 && status === 422 && !aliasInput?.trim()) {
        alias = sanitizeAlias();
        continue;
      }
      throw err;
    }
  }

  if (!account) throw new Error('Failed to provision Mail.tm account.');
  const auth = await mailtmToken(account.address, password);
  return {
    id: `mailtm:${account.id}`,
    provider: 'mailtm',
    address: account.address,
    alias,
    domain,
    createdAt: account.createdAt ?? new Date().toISOString(),
    token: auth.token,
    accountId: account.id,
    password,
  };
}

async function mailtmFetchWithAuth<T>(
  mailbox: TempMailbox,
  path: string,
  init: RequestInit = {}
): Promise<{ data: T; refreshedToken?: string }> {
  const run = (tok: string) =>
    fetchJson<T>(`${MAILTM_BASE}${path}`, {
      ...init,
      headers: {
        ...(init.headers ?? {}),
        Authorization: `Bearer ${tok}`,
      },
    });

  if (!mailbox.token && mailbox.password) {
    const auth = await mailtmToken(mailbox.address, mailbox.password);
    return { data: await run(auth.token), refreshedToken: auth.token };
  }

  try {
    return { data: await run(mailbox.token ?? '') };
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status === 401 && mailbox.password) {
      const auth = await mailtmToken(mailbox.address, mailbox.password);
      return { data: await run(auth.token), refreshedToken: auth.token };
    }
    throw err;
  }
}

async function mailtmList(
  mailbox: TempMailbox
): Promise<{ messages: TempMailMessageSummary[]; refreshedToken?: string }> {
  interface RawMsg {
    id: string;
    from?: { address?: string; name?: string };
    to?: { address?: string }[];
    subject?: string;
    intro?: string;
    createdAt?: string;
    seen?: boolean;
    hasAttachments?: boolean;
    size?: number;
  }
  const { data, refreshedToken } = await mailtmFetchWithAuth<HydraOrArray<RawMsg>>(
    mailbox,
    '/messages'
  );
  const messages: TempMailMessageSummary[] = unwrapList(data).map((m) => ({
    id: m.id,
    from: m.from?.address ?? 'unknown',
    fromName: m.from?.name || undefined,
    to: m.to?.[0]?.address ?? mailbox.address,
    subject: m.subject || '(no subject)',
    intro: m.intro || '',
    date: m.createdAt || new Date().toISOString(),
    seen: Boolean(m.seen),
    hasAttachments: Boolean(m.hasAttachments),
    size: m.size,
  }));
  return { messages, refreshedToken };
}

async function mailtmRead(
  mailbox: TempMailbox,
  messageId: string
): Promise<{ message: TempMailMessageDetail; refreshedToken?: string }> {
  interface RawDetail {
    id: string;
    from?: { address?: string; name?: string };
    to?: { address?: string }[];
    subject?: string;
    intro?: string;
    text?: string;
    html?: string[];
    createdAt?: string;
    seen?: boolean;
    hasAttachments?: boolean;
    attachments?: { id: string; filename: string; contentType: string; size: number }[];
    size?: number;
    downloadUrl?: string;
  }
  const { data, refreshedToken } = await mailtmFetchWithAuth<RawDetail>(
    mailbox,
    `/messages/${encodeURIComponent(messageId)}`
  );
  const token = refreshedToken ?? mailbox.token ?? '';
  let rawSource = '';
  if (data.downloadUrl && token) {
    rawSource = await fetchText(`${MAILTM_BASE}${data.downloadUrl}`, {
      Authorization: `Bearer ${token}`,
    });
  }
  const html = Array.isArray(data.html) ? data.html.join('\n') : '';
  const text = data.text || (html ? stripHtml(html) : data.intro || '');
  return {
    refreshedToken,
    message: {
      id: data.id,
      from: data.from?.address ?? 'unknown',
      fromName: data.from?.name || undefined,
      to: data.to?.[0]?.address ?? mailbox.address,
      subject: data.subject || '(no subject)',
      intro: data.intro || text.slice(0, 140),
      date: data.createdAt || new Date().toISOString(),
      seen: Boolean(data.seen),
      hasAttachments: Boolean(data.hasAttachments),
      size: data.size,
      text,
      html,
      rawSource: rawSource || undefined,
      attachments: data.attachments ?? [],
    },
  };
}

// ---- Provider: GuerrillaMail ------------------------------------------------

const GUERRILLA_DOMAINS =
  MAIL_PROVIDERS.find((p) => p.id === 'guerrilla')?.defaultDomains ?? ['guerrillamailblock.com'];

async function guerrillaCreate(aliasInput?: string, domainInput?: string): Promise<TempMailbox> {
  const init = await fetchJson<{
    email_addr: string;
    email_timestamp: number;
    alias: string;
    sid_token: string;
  }>(`${GUERRILLA_BASE}?f=get_email_address`);

  let sid = init.sid_token;
  let actualEmail = init.email_addr;

  if (aliasInput?.trim()) {
    const clean = sanitizeAlias(aliasInput);
    const updated = await fetchJson<{
      email_addr: string;
      email_timestamp: number;
      alias: string;
      sid_token: string;
    }>(`${GUERRILLA_BASE}?f=set_email_user&email_user=${encodeURIComponent(clean)}&sid_token=${encodeURIComponent(sid)}`);
    sid = updated.sid_token || sid;
    actualEmail = updated.email_addr;
  }

  const [userPart, defaultDomain] = actualEmail.split('@');
  const domain =
    domainInput && GUERRILLA_DOMAINS.includes(domainInput)
      ? domainInput
      : defaultDomain || 'guerrillamailblock.com';
  const address = `${userPart}@${domain}`;

  return {
    id: `guerrilla:${userPart}:${Date.now()}`,
    provider: 'guerrilla',
    address,
    alias: userPart,
    domain,
    createdAt: new Date().toISOString(),
    token: sid,
  };
}

async function guerrillaList(mailbox: TempMailbox): Promise<TempMailMessageSummary[]> {
  if (!mailbox.token) throw new Error('Missing GuerrillaMail session token.');
  const data = await fetchJson<{
    list?: {
      mail_id: string;
      mail_from: string;
      mail_subject: string;
      mail_excerpt: string;
      mail_timestamp: string;
      mail_read: string;
      mail_date: string;
    }[];
  }>(`${GUERRILLA_BASE}?f=get_email_list&offset=0&sid_token=${encodeURIComponent(mailbox.token)}`);

  return (data.list ?? []).map((m) => ({
    id: String(m.mail_id),
    from: m.mail_from || 'unknown',
    to: mailbox.address,
    subject: m.mail_subject || '(no subject)',
    intro: m.mail_excerpt || '',
    date: m.mail_timestamp
      ? new Date(Number(m.mail_timestamp) * 1000).toISOString()
      : new Date().toISOString(),
    seen: m.mail_read === '1',
  }));
}

async function guerrillaRead(
  mailbox: TempMailbox,
  messageId: string
): Promise<TempMailMessageDetail> {
  if (!mailbox.token) throw new Error('Missing GuerrillaMail session token.');
  const data = await fetchJson<{
    mail_id: string;
    mail_from: string;
    mail_subject: string;
    mail_body: string;
    mail_timestamp: string;
    mail_recipient?: string;
    content_type?: string;
  }>(
    `${GUERRILLA_BASE}?f=fetch_email&email_id=${encodeURIComponent(messageId)}&sid_token=${encodeURIComponent(mailbox.token)}`
  );

  const body = data.mail_body || '';
  const looksHtml = /<[a-z][\s\S]*>/i.test(body);
  return {
    id: String(data.mail_id || messageId),
    from: data.mail_from || 'unknown',
    to: data.mail_recipient || mailbox.address,
    subject: data.mail_subject || '(no subject)',
    intro: stripHtml(body).slice(0, 140),
    date: data.mail_timestamp
      ? new Date(Number(data.mail_timestamp) * 1000).toISOString()
      : new Date().toISOString(),
    seen: true,
    html: looksHtml ? body : '',
    text: looksHtml ? stripHtml(body) : body,
  };
}

// ---- Provider: Maildrop.cc --------------------------------------------------

async function maildropGraphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const res = await fetchJson<{ data?: T; errors?: { message: string }[] }>(MAILDROP_GRAPHQL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  if (res.errors?.length) {
    throw new Error(res.errors.map((e) => e.message).join('; '));
  }
  if (!res.data) throw new Error('Empty response from Maildrop GraphQL');
  return res.data;
}

async function maildropCreate(aliasInput?: string): Promise<TempMailbox> {
  const alias = sanitizeAlias(aliasInput);
  await maildropGraphql<{ inbox: { id: string }[] }>(
    `query($mailbox: String!) { inbox(mailbox: $mailbox) { id } }`,
    { mailbox: alias }
  );
  return {
    id: `maildrop:${alias}:${Date.now()}`,
    provider: 'maildrop',
    address: `${alias}@maildrop.cc`,
    alias,
    domain: 'maildrop.cc',
    createdAt: new Date().toISOString(),
  };
}

async function maildropList(mailbox: TempMailbox): Promise<TempMailMessageSummary[]> {
  const data = await maildropGraphql<{
    inbox?: { id: string; headerfrom: string; subject: string; date: string }[];
  }>(
    `query($mailbox: String!) { inbox(mailbox: $mailbox) { id headerfrom subject date } }`,
    { mailbox: mailbox.alias }
  );
  return (data.inbox ?? []).map((m) => ({
    id: m.id,
    from: m.headerfrom || 'unknown',
    to: mailbox.address,
    subject: m.subject || '(no subject)',
    intro: '',
    date: m.date || new Date().toISOString(),
    seen: false,
  }));
}

async function maildropRead(mailbox: TempMailbox, messageId: string): Promise<TempMailMessageDetail> {
  const data = await maildropGraphql<{
    message?: {
      id: string;
      ip: string;
      helo: string;
      date: string;
      mailfrom: string;
      rcptto: string;
      headerfrom: string;
      subject: string;
      data: string;
      html: string;
    };
  }>(
    `query($mailbox: String!, $id: String!) {
      message(mailbox: $mailbox, id: $id) {
        id ip helo date mailfrom rcptto headerfrom subject data html
      }
    }`,
    { mailbox: mailbox.alias, id: messageId }
  );
  const m = data.message;
  if (!m) throw new Error('Message not found in Maildrop inbox.');
  const raw = m.data || '';
  const html = m.html || '';
  const text = html ? stripHtml(html) : raw;
  return {
    id: m.id,
    from: m.headerfrom || m.mailfrom || 'unknown',
    to: m.rcptto || mailbox.address,
    subject: m.subject || '(no subject)',
    intro: text.slice(0, 140),
    date: m.date || new Date().toISOString(),
    seen: true,
    html,
    text,
    rawSource: raw || undefined,
    headersSummary: {
      ip: m.ip,
      helo: m.helo,
      mailfrom: m.mailfrom,
      rcptto: m.rcptto,
    },
  };
}

// ---- Route Handlers ---------------------------------------------------------

export async function GET(req: NextRequest) {
  const auth = await requireAdminApiAuth();
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(req.url);
  const action = searchParams.get('action') ?? 'domains';
  const provider = (searchParams.get('provider') ?? 'mailtm') as MailProviderId;

  if (action !== 'domains') {
    return jsonError('Unsupported GET action', 400);
  }

  try {
    if (provider === 'mailtm') {
      const domains = await mailtmDomains();
      return NextResponse.json({ provider, domains });
    }
    if (provider === 'guerrilla') {
      return NextResponse.json({ provider, domains: GUERRILLA_DOMAINS });
    }
    if (provider === 'maildrop') {
      return NextResponse.json({ provider, domains: ['maildrop.cc'] });
    }
    return jsonError('Unknown mail provider', 400);
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : 'Failed to load domains', 502);
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdminApiAuth();
  if (!auth.ok) return auth.response;

  let body: {
    action?: string;
    provider?: MailProviderId;
    alias?: string;
    domain?: string;
    mailbox?: TempMailbox;
    messageId?: string;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return jsonError('Invalid JSON payload', 400);
  }

  const action = body.action;

  try {
    if (action === 'create') {
      const provider = body.provider ?? 'mailtm';
      if (provider === 'mailtm') {
        const mailbox = await mailtmCreate(body.alias, body.domain);
        return NextResponse.json({ mailbox });
      }
      if (provider === 'guerrilla') {
        const mailbox = await guerrillaCreate(body.alias, body.domain);
        return NextResponse.json({ mailbox });
      }
      if (provider === 'maildrop') {
        const mailbox = await maildropCreate(body.alias);
        return NextResponse.json({ mailbox });
      }
      return jsonError('Unknown mail provider', 400);
    }

    const mailbox = body.mailbox;
    if (!mailbox || !mailbox.provider || !mailbox.address) {
      return jsonError('Missing active mailbox payload', 400);
    }

    if (action === 'list') {
      if (mailbox.provider === 'mailtm') {
        const result = await mailtmList(mailbox);
        return NextResponse.json(result);
      }
      if (mailbox.provider === 'guerrilla') {
        const messages = await guerrillaList(mailbox);
        return NextResponse.json({ messages });
      }
      if (mailbox.provider === 'maildrop') {
        const messages = await maildropList(mailbox);
        return NextResponse.json({ messages });
      }
    }

    if (action === 'read') {
      const messageId = body.messageId;
      if (!messageId) return jsonError('Missing messageId', 400);
      if (mailbox.provider === 'mailtm') {
        const result = await mailtmRead(mailbox, messageId);
        return NextResponse.json(result);
      }
      if (mailbox.provider === 'guerrilla') {
        const message = await guerrillaRead(mailbox, messageId);
        return NextResponse.json({ message });
      }
      if (mailbox.provider === 'maildrop') {
        const message = await maildropRead(mailbox, messageId);
        return NextResponse.json({ message });
      }
    }

    if (action === 'deleteMessage') {
      const messageId = body.messageId;
      if (!messageId) return jsonError('Missing messageId', 400);
      if (mailbox.provider === 'mailtm') {
        await mailtmFetchWithAuth(mailbox, `/messages/${encodeURIComponent(messageId)}`, {
          method: 'DELETE',
        });
        return NextResponse.json({ ok: true });
      }
      if (mailbox.provider === 'guerrilla') {
        await fetchJson(
          `${GUERRILLA_BASE}?f=del_email&email_ids[]=${encodeURIComponent(messageId)}&sid_token=${encodeURIComponent(mailbox.token ?? '')}`
        );
        return NextResponse.json({ ok: true });
      }
      if (mailbox.provider === 'maildrop') {
        await maildropGraphql(
          `mutation($mailbox: String!, $id: String!) { delete(mailbox: $mailbox, id: $id) }`,
          { mailbox: mailbox.alias, id: messageId }
        );
        return NextResponse.json({ ok: true });
      }
    }

    if (action === 'burnInbox') {
      if (mailbox.provider === 'mailtm' && mailbox.accountId) {
        await mailtmFetchWithAuth(mailbox, `/accounts/${encodeURIComponent(mailbox.accountId)}`, {
          method: 'DELETE',
        });
      } else if (mailbox.provider === 'guerrilla' && mailbox.token) {
        await fetchJson(
          `${GUERRILLA_BASE}?f=forget_me&email_addr=${encodeURIComponent(mailbox.address)}&sid_token=${encodeURIComponent(mailbox.token)}`
        );
      }
      return NextResponse.json({ ok: true });
    }

    return jsonError('Unsupported action', 400);
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : 'Mail service operation failed', 502);
  }
}
