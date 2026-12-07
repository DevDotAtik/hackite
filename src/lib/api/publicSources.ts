// Real, cost-free, zero-login, zero-API-key, CORS-enabled public endpoints.
// Every endpoint here was verified to respond over HTTPS with browser CORS headers.
// No mock fabrication: failures surface honest errors + rate-limit hints.

import { sha256Hex } from '@/lib/security/sha256';

const CACHE_PREFIX = 'blackops_api_cache_v1:';

interface CacheEntry<T> {
  exp: number;
  data: T;
}

function cacheGet<T>(key: string): T | null {
  try {
    const raw = sessionStorage.getItem(CACHE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheEntry<T>;
    if (Date.now() > parsed.exp) {
      sessionStorage.removeItem(CACHE_PREFIX + key);
      return null;
    }
    return parsed.data;
  } catch {
    return null;
  }
}

function cacheSet<T>(key: string, data: T, ttlMs: number) {
  try {
    const entry: CacheEntry<T> = { exp: Date.now() + ttlMs, data };
    sessionStorage.setItem(CACHE_PREFIX + key, JSON.stringify(entry));
  } catch {
    // ignore quota / private mode
  }
}

export function clearApiCache(): number {
  let removed = 0;
  try {
    const keys: string[] = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith(CACHE_PREFIX)) keys.push(k);
    }
    keys.forEach((k) => {
      sessionStorage.removeItem(k);
      removed++;
    });
  } catch {
    // ignore
  }
  return removed;
}

export function countApiCache(): number {
  let n = 0;
  try {
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith(CACHE_PREFIX)) n++;
    }
  } catch {
    // ignore
  }
  return n;
}

export class ApiError extends Error {
  status?: number;
  retryAfter?: string | null;
  source: string;
  constructor(source: string, message: string, status?: number, retryAfter?: string | null) {
    super(message);
    this.source = source;
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 9000
): Promise<Response> {
  const controller = new AbortController();
  const id = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiError(url, `Request timed out after ${Math.round(timeoutMs / 1000)}s`);
    }
    throw new ApiError(
      url,
      'Network or CORS request blocked (check connectivity, VPN, or browser privacy shield).'
    );
  } finally {
    window.clearTimeout(id);
  }
}

export function normalizeDomain(input: string): string {
  const stripped = input
    .trim()
    .toLowerCase()
    .replace(/^hxxps?:\/\//i, '')
    .replace(/^https?:\/\//i, '')
    .replace(/\[\.\]/g, '.')
    .split(/[/?#]/)[0]
    .split('@')
    .pop()!
    .split(':')[0]
    .replace(/\.+$/, '')
    .replace(/^www\./, '');
  return stripped;
}

export function isIpv4(s: string): boolean {
  const m = s.trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  return [m[1], m[2], m[3], m[4]].every((o) => Number(o) <= 255);
}

export function isIpv6(s: string): boolean {
  const t = s.trim();
  return t.includes(':') && /^[0-9a-fA-F:]+$/.test(t) && t.length >= 3;
}

export function isPrivateIp(ip: string): boolean {
  const t = ip.trim();
  return (
    t.startsWith('10.') ||
    t.startsWith('127.') ||
    t.startsWith('192.168.') ||
    t.startsWith('169.254.') ||
    t.startsWith('0.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(t) ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(t) ||
    t === '::1' ||
    t.toLowerCase().startsWith('fe80:') ||
    t.toLowerCase().startsWith('fc') ||
    t.toLowerCase().startsWith('fd')
  );
}

// ============================================================================
// 1. DNS-OVER-HTTPS (Cloudflare, Cloudflare 1.1.1.2, Google, DNS.SB, AliDNS)
// ============================================================================

export type DohProviderId = 'cloudflare' | 'cloudflare-sec' | 'google' | 'dnssb' | 'alidns';

export const DOH_PROVIDERS: {
  id: DohProviderId;
  name: string;
  ip: string;
  note: string;
  buildUrl: (name: string, type: string) => string;
  headers?: Record<string, string>;
}[] = [
  {
    id: 'cloudflare',
    name: 'Cloudflare',
    ip: '1.1.1.1',
    note: 'Anycast · DNSSEC',
    buildUrl: (n, t) =>
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(n)}&type=${encodeURIComponent(t)}`,
    headers: { Accept: 'application/dns-json' },
  },
  {
    id: 'google',
    name: 'Google Public DNS',
    ip: '8.8.8.8',
    note: 'Anycast · DNSSEC',
    buildUrl: (n, t) =>
      `https://dns.google/resolve?name=${encodeURIComponent(n)}&type=${encodeURIComponent(t)}`,
  },
  {
    id: 'cloudflare-sec',
    name: 'Cloudflare Security',
    ip: '1.1.1.2',
    note: 'Malware-blocking filter',
    buildUrl: (n, t) =>
      `https://security.cloudflare-dns.com/dns-query?name=${encodeURIComponent(n)}&type=${encodeURIComponent(t)}`,
    headers: { Accept: 'application/dns-json' },
  },
  {
    id: 'dnssb',
    name: 'DNS.SB',
    ip: '185.222.222.222',
    note: 'Privacy · No logs',
    buildUrl: (n, t) =>
      `https://doh.sb/dns-query?name=${encodeURIComponent(n)}&type=${encodeURIComponent(t)}`,
    headers: { Accept: 'application/dns-json' },
  },
  {
    id: 'alidns',
    name: 'AliDNS',
    ip: '223.5.5.5',
    note: 'APAC vantage point',
    buildUrl: (n, t) =>
      `https://dns.alidns.com/resolve?name=${encodeURIComponent(n)}&type=${encodeURIComponent(t)}`,
  },
];

const DNS_TYPE_NAMES: Record<number, string> = {
  1: 'A',
  2: 'NS',
  5: 'CNAME',
  6: 'SOA',
  12: 'PTR',
  15: 'MX',
  16: 'TXT',
  28: 'AAAA',
  33: 'SRV',
  43: 'DS',
  46: 'RRSIG',
  48: 'DNSKEY',
  64: 'SVCB',
  65: 'HTTPS',
  257: 'CAA',
};

export const DNS_RCODES: Record<number, string> = {
  0: 'NOERROR',
  1: 'FORMERR',
  2: 'SERVFAIL',
  3: 'NXDOMAIN',
  4: 'NOTIMP',
  5: 'REFUSED',
};

export interface LiveDnsRecord {
  type: string;
  host: string;
  value: string;
  ttl: number;
  priority?: number;
}

export interface LiveDnsResponse {
  provider: string;
  status: number;
  statusName: string;
  ad: boolean; // DNSSEC Authenticated Data
  rttMs: number;
  records: LiveDnsRecord[];
}

interface RawDohAnswer {
  name?: string;
  type?: number;
  TTL?: number;
  data?: string;
}

interface RawDohPayload {
  Status?: number;
  AD?: boolean;
  Answer?: RawDohAnswer[];
  Authority?: RawDohAnswer[];
}

function cleanTxt(val: string): string {
  const s = val.trim();
  if (s.startsWith('"') && s.endsWith('"')) {
    return s
      .slice(1, -1)
      .replace(/"\s+"/g, '')
      .replace(/\\"/g, '"');
  }
  return s;
}

export async function queryDoH(
  name: string,
  type: string,
  providerId: DohProviderId = 'cloudflare',
  opts: { skipCache?: boolean; timeoutMs?: number } = {}
): Promise<LiveDnsResponse> {
  const prov = DOH_PROVIDERS.find((p) => p.id === providerId) ?? DOH_PROVIDERS[0];
  const upperType = type.toUpperCase();
  const cacheKey = `doh:${providerId}:${name.toLowerCase()}:${upperType}`;
  if (!opts.skipCache) {
    const cached = cacheGet<LiveDnsResponse>(cacheKey);
    if (cached) return cached;
  }

  const start = performance.now();
  const res = await fetchWithTimeout(
    prov.buildUrl(name, upperType),
    { headers: prov.headers },
    opts.timeoutMs ?? 6500
  );
  const rttMs = Math.max(1, Math.round(performance.now() - start));
  if (!res.ok) {
    throw new ApiError(prov.name, `${prov.name} DoH returned HTTP ${res.status}`, res.status);
  }
  const json = (await res.json()) as RawDohPayload;
  const status = json.Status ?? 0;
  const answers = Array.isArray(json.Answer) ? json.Answer : [];

  const records: LiveDnsRecord[] = answers.map((a) => {
    const recType = DNS_TYPE_NAMES[a.type ?? 0] ?? `TYPE${a.type ?? 0}`;
    const host = (a.name ?? name).replace(/\.$/, '');
    let value = String(a.data ?? '').trim();
    let priority: number | undefined;
    if (recType === 'MX') {
      const m = value.match(/^(\d+)\s+(.+)$/);
      if (m) {
        priority = Number(m[1]);
        value = m[2].replace(/\.$/, '');
      }
    } else if (recType === 'TXT') {
      value = cleanTxt(value);
    } else if (['NS', 'CNAME', 'PTR'].includes(recType)) {
      value = value.replace(/\.$/, '');
    }
    return {
      type: recType,
      host,
      value,
      ttl: a.TTL ?? 0,
      ...(priority !== undefined ? { priority } : {}),
    };
  });

  const out: LiveDnsResponse = {
    provider: prov.name,
    status,
    statusName: DNS_RCODES[status] ?? `RCODE_${status}`,
    ad: Boolean(json.AD),
    rttMs,
    records,
  };
  cacheSet(cacheKey, out, 90_000);
  return out;
}

export async function queryDoHWithFailover(
  name: string,
  type: string,
  primary: DohProviderId = 'cloudflare'
): Promise<LiveDnsResponse> {
  try {
    return await queryDoH(name, type, primary);
  } catch {
    const fallback: DohProviderId = primary === 'google' ? 'cloudflare' : 'google';
    return await queryDoH(name, type, fallback);
  }
}

export async function queryAllDnsRecords(
  rawDomain: string,
  providerId: DohProviderId = 'cloudflare'
): Promise<{
  domain: string;
  provider: string;
  dnssec: boolean;
  statusName: string;
  records: LiveDnsRecord[];
  dmarcRecord: string | null;
  spfRecord: string | null;
  spfAnalysis: SpfAnalysis | null;
  techStack: string[];
}> {
  const domain = normalizeDomain(rawDomain);
  const types = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'SOA', 'CAA'];
  const settled = await Promise.allSettled([
    ...types.map((t) => queryDoHWithFailover(domain, t, providerId)),
    queryDoHWithFailover(`_dmarc.${domain}`, 'TXT', providerId),
  ]);

  const records: LiveDnsRecord[] = [];
  let dnssec = false;
  let usedProvider = DOH_PROVIDERS.find((p) => p.id === providerId)?.name ?? 'Cloudflare';
  let statusName = 'NOERROR';
  let anySucceeded = false;

  settled.forEach((s, idx) => {
    if (s.status === 'fulfilled') {
      anySucceeded = true;
      usedProvider = s.value.provider;
      if (idx === 0) statusName = s.value.statusName;
      if (s.value.ad) dnssec = true;
      for (const r of s.value.records) {
        if (!records.some((x) => x.type === r.type && x.host === r.host && x.value === r.value)) {
          records.push(r);
        }
      }
    }
  });

  if (!anySucceeded) {
    throw new ApiError('DoH', 'All DNS-over-HTTPS queries failed. Check internet connectivity.');
  }

  const spfRecord =
    records.find((r) => r.type === 'TXT' && r.host === domain && r.value.toLowerCase().startsWith('v=spf1'))
      ?.value ?? null;
  const dmarcRecord =
    records.find((r) => r.type === 'TXT' && r.value.toLowerCase().startsWith('v=dmarc1'))?.value ?? null;

  return {
    domain,
    provider: usedProvider,
    dnssec,
    statusName,
    records,
    dmarcRecord,
    spfRecord,
    spfAnalysis: spfRecord ? parseSpfRecord(spfRecord) : null,
    techStack: fingerprintDnsStack(records),
  };
}

export interface SpfAnalysis {
  raw: string;
  policy: 'hardfail (-all)' | 'softfail (~all)' | 'neutral (?all)' | 'pass-all (+all — UNSAFE)' | 'missing all';
  severity: 'ok' | 'warn' | 'alert';
  lookupMechanisms: string[];
  estimatedLookups: number;
}

export function parseSpfRecord(spf: string): SpfAnalysis {
  const tokens = spf.trim().split(/\s+/);
  const lookupMechanisms = tokens.filter((t) =>
    /^[+\-~?]?(include:|a($|[:/])|mx($|[:/])|ptr($|:)|exists:|redirect=)/i.test(t)
  );
  const allTok = tokens.find((t) => /^[+\-~?]?all$/i.test(t))?.toLowerCase();
  let policy: SpfAnalysis['policy'] = 'missing all';
  let severity: SpfAnalysis['severity'] = 'warn';
  if (allTok === '-all') {
    policy = 'hardfail (-all)';
    severity = 'ok';
  } else if (allTok === '~all') {
    policy = 'softfail (~all)';
    severity = 'warn';
  } else if (allTok === '?all') {
    policy = 'neutral (?all)';
    severity = 'warn';
  } else if (allTok === '+all' || allTok === 'all') {
    policy = 'pass-all (+all — UNSAFE)';
    severity = 'alert';
  }
  if (lookupMechanisms.length > 10) severity = 'alert';
  return {
    raw: spf,
    policy,
    severity,
    lookupMechanisms,
    estimatedLookups: lookupMechanisms.length,
  };
}

const DNS_FINGERPRINTS: [RegExp, string][] = [
  [/cloudflare\.com/i, 'Cloudflare'],
  [/awsdns|amazonaws\.com|amazonses/i, 'AWS'],
  [/google\.com|google-site-verification|aspmx\.l\.google|smtp\.google/i, 'Google Workspace'],
  [/outlook\.com|ms=|microsoft|office365/i, 'Microsoft 365'],
  [/fastly/i, 'Fastly'],
  [/akamai|edgedns/i, 'Akamai'],
  [/vercel/i, 'Vercel'],
  [/netlify/i, 'Netlify'],
  [/digitalocean/i, 'DigitalOcean'],
  [/nsone\.net/i, 'NS1'],
  [/protonmail|protonverification/i, 'Proton Mail'],
  [/zoho/i, 'Zoho'],
  [/sendgrid/i, 'SendGrid'],
  [/mailgun/i, 'Mailgun'],
  [/postmarkapp|pm-bounces/i, 'Postmark'],
  [/mandrillapp|mailchimp/i, 'Mailchimp'],
  [/mimecast/i, 'Mimecast'],
  [/pphosted\.com|proofpoint/i, 'Proofpoint'],
  [/github-domain-verification|github/i, 'GitHub'],
  [/atlassian-domain-verification/i, 'Atlassian'],
  [/slack-domain-verification/i, 'Slack'],
  [/stripe-verification/i, 'Stripe'],
  [/docusign/i, 'DocuSign'],
  [/notion-domain-verification/i, 'Notion'],
  [/openai-domain-verification/i, 'OpenAI'],
  [/anthropic-domain-verification/i, 'Anthropic'],
  [/apple-domain-verification/i, 'Apple Business'],
  [/facebook-domain-verification/i, 'Meta Business'],
  [/hubspot/i, 'HubSpot'],
  [/salesforce|pardot/i, 'Salesforce'],
  [/zendesk/i, 'Zendesk'],
  [/okta/i, 'Okta'],
  [/1password/i, '1Password'],
  [/figma-domain-verification/i, 'Figma'],
  [/linear-domain-verification/i, 'Linear'],
  [/miro-verification/i, 'Miro'],
  [/canva-site-verification/i, 'Canva'],
  [/adobe-idp-site-verification/i, 'Adobe'],
  [/dropbox-domain-verification/i, 'Dropbox'],
  [/have-i-been-pwned-verification/i, 'HIBP Monitored'],
  [/letsencrypt\.org/i, "Let's Encrypt (CAA)"],
  [/digicert\.com/i, 'DigiCert (CAA)'],
  [/pki\.goog/i, 'Google Trust Services (CAA)'],
  [/sectigo\.com/i, 'Sectigo (CAA)'],
];

export function fingerprintDnsStack(records: LiveDnsRecord[]): string[] {
  const blob = records.map((r) => `${r.type} ${r.value}`).join('\n');
  const found = new Set<string>();
  for (const [re, label] of DNS_FINGERPRINTS) {
    if (re.test(blob)) found.add(label);
  }
  return Array.from(found);
}

// Reverse IPv4 PTR helper via DoH
export function toArpaName(ip: string): string {
  return `${ip.trim().split('.').reverse().join('.')}.in-addr.arpa`;
}

// ============================================================================
// 2. LIVE ICANN RDAP (WHOIS successor — direct registry table + rdap.org)
// ============================================================================

const DIRECT_RDAP_SERVERS: Record<string, string> = {
  com: 'https://rdap.verisign.com/com/v1/domain/',
  net: 'https://rdap.verisign.com/net/v1/domain/',
  org: 'https://rdap.publicinterestregistry.org/rdap/domain/',
  io: 'https://rdap.identitydigital.services/rdap/domain/',
  ai: 'https://rdap.identitydigital.services/rdap/domain/',
  me: 'https://rdap.identitydigital.services/rdap/domain/',
  sh: 'https://rdap.identitydigital.services/rdap/domain/',
  ac: 'https://rdap.identitydigital.services/rdap/domain/',
  info: 'https://rdap.identitydigital.services/rdap/domain/',
  pro: 'https://rdap.identitydigital.services/rdap/domain/',
  live: 'https://rdap.identitydigital.services/rdap/domain/',
  studio: 'https://rdap.identitydigital.services/rdap/domain/',
  tools: 'https://rdap.identitydigital.services/rdap/domain/',
  dev: 'https://pubapi.registry.google/rdap/domain/',
  app: 'https://pubapi.registry.google/rdap/domain/',
  page: 'https://pubapi.registry.google/rdap/domain/',
  new: 'https://pubapi.registry.google/rdap/domain/',
  how: 'https://pubapi.registry.google/rdap/domain/',
  foo: 'https://pubapi.registry.google/rdap/domain/',
};

export interface LiveRdapResult {
  query: string;
  objectClass: 'domain' | 'ip' | 'autnum';
  sourceUrl: string;
  handle: string;
  registrar: string;
  abuseEmail: string;
  createdDate: string;
  updatedDate: string;
  expiresDate: string;
  daysUntilExpiry: number | null;
  domainAgeDays: number | null;
  dnssecSigned: boolean | null;
  statusFlags: string[];
  nameservers: string[];
  networkName?: string;
  cidr?: string;
  country?: string;
  rawJson: string;
}

function extractVcardField(entity: Record<string, unknown>, fieldName: string): string {
  const vcard = entity.vcardArray as [string, unknown[][]] | undefined;
  if (!Array.isArray(vcard) || !Array.isArray(vcard[1])) return '';
  for (const row of vcard[1]) {
    if (Array.isArray(row) && String(row[0]).toLowerCase() === fieldName.toLowerCase()) {
      const val = row[3];
      if (typeof val === 'string') return val.trim();
      if (Array.isArray(val)) return val.filter(Boolean).join(' ').trim();
    }
  }
  return '';
}

function parseRdapPayload(
  query: string,
  objectClass: 'domain' | 'ip' | 'autnum',
  sourceUrl: string,
  data: Record<string, unknown>
): LiveRdapResult {
  const events = (Array.isArray(data.events) ? data.events : []) as {
    eventAction?: string;
    eventDate?: string;
  }[];
  const findEvent = (keys: string[]) => {
    const ev = events.find((e) => keys.includes(String(e.eventAction ?? '').toLowerCase()));
    return ev?.eventDate ? ev.eventDate.slice(0, 10) : '—';
  };
  const createdDate = findEvent(['registration', 'created']);
  const updatedDate = findEvent(['last changed', 'last update of rdap database']);
  const expiresDate = findEvent(['expiration']);

  const now = Date.now();
  const daysUntilExpiry =
    expiresDate !== '—' ? Math.round((new Date(expiresDate).getTime() - now) / 86_400_000) : null;
  const domainAgeDays =
    createdDate !== '—' ? Math.max(0, Math.round((now - new Date(createdDate).getTime()) / 86_400_000)) : null;

  const entities = (Array.isArray(data.entities) ? data.entities : []) as Record<string, unknown>[];
  let registrar = '—';
  let abuseEmail = '—';

  const scanEntities = (list: Record<string, unknown>[]) => {
    for (const ent of list) {
      const roles = (Array.isArray(ent.roles) ? ent.roles : []).map((r) => String(r).toLowerCase());
      const fn = extractVcardField(ent, 'fn') || extractVcardField(ent, 'org');
      const email = extractVcardField(ent, 'email');
      if (roles.includes('registrar') && fn && registrar === '—') registrar = fn;
      if (roles.includes('abuse') && email && abuseEmail === '—') abuseEmail = email;
      if (registrar === '—' && objectClass !== 'domain' && fn) registrar = fn;
      if (Array.isArray(ent.entities)) {
        scanEntities(ent.entities as Record<string, unknown>[]);
      }
    }
  };
  scanEntities(entities);

  const nameservers = (Array.isArray(data.nameservers) ? data.nameservers : [])
    .map((ns) => String((ns as { ldhName?: string }).ldhName ?? '').toLowerCase().replace(/\.$/, ''))
    .filter(Boolean);

  const statusFlags = (Array.isArray(data.status) ? data.status : []).map(String);
  const secureDNS = data.secureDNS as { delegationSigned?: boolean } | undefined;
  const dnssecSigned =
    typeof secureDNS?.delegationSigned === 'boolean' ? secureDNS.delegationSigned : null;

  const cidrArr = Array.isArray(data.cidr0_cidrs) ? (data.cidr0_cidrs as Record<string, unknown>[]) : [];
  const firstCidr = cidrArr[0];
  const cidr = firstCidr
    ? `${firstCidr.v4prefix ?? firstCidr.v6prefix}/${firstCidr.length}`
    : data.startAddress && data.endAddress
    ? `${data.startAddress} - ${data.endAddress}`
    : undefined;

  return {
    query: String(data.ldhName ?? data.handle ?? query).toLowerCase(),
    objectClass,
    sourceUrl,
    handle: String(data.handle ?? '—'),
    registrar,
    abuseEmail,
    createdDate,
    updatedDate,
    expiresDate,
    daysUntilExpiry,
    domainAgeDays,
    dnssecSigned,
    statusFlags,
    nameservers,
    networkName: typeof data.name === 'string' ? data.name : undefined,
    cidr,
    country: typeof data.country === 'string' ? data.country : undefined,
    rawJson: JSON.stringify(data, null, 2),
  };
}

export async function fetchRdap(rawInput: string): Promise<LiveRdapResult> {
  const trimmed = rawInput.trim();
  const isAsn = /^AS\d+$/i.test(trimmed);
  const isIpAddr = isIpv4(trimmed) || isIpv6(trimmed);
  const objectClass: 'domain' | 'ip' | 'autnum' = isAsn ? 'autnum' : isIpAddr ? 'ip' : 'domain';

  const normalized =
    objectClass === 'autnum'
      ? trimmed.toUpperCase().replace(/^AS/, '')
      : objectClass === 'ip'
      ? trimmed
      : normalizeDomain(trimmed);

  const cacheKey = `rdap:${objectClass}:${normalized}`;
  const cached = cacheGet<LiveRdapResult>(cacheKey);
  if (cached) return cached;

  const urls: string[] = [];
  if (objectClass === 'domain') {
    // Use apex registrable domain if user entered a subdomain (best-effort for standard 2-label TLDs)
    const parts = normalized.split('.');
    const tld = parts[parts.length - 1] ?? '';
    const direct = DIRECT_RDAP_SERVERS[tld];
    if (direct) urls.push(direct + encodeURIComponent(normalized));
    urls.push(`https://rdap.org/domain/${encodeURIComponent(normalized)}`);
  } else if (objectClass === 'ip') {
    urls.push(`https://rdap.org/ip/${encodeURIComponent(normalized)}`);
  } else {
    urls.push(`https://rdap.org/autnum/${encodeURIComponent(normalized)}`);
  }

  let lastErr: ApiError | null = null;
  for (const url of urls) {
    try {
      const res = await fetchWithTimeout(
        url,
        { headers: { Accept: 'application/rdap+json, application/json' } },
        8000
      );
      if (res.status === 404) {
        lastErr = new ApiError(
          'RDAP',
          `No RDAP record found for "${normalized}" (404 — unregistered, subdomain, or TLD not listed on this RDAP server).`,
          404
        );
        continue;
      }
      if (!res.ok) {
        lastErr = new ApiError('RDAP', `RDAP registry returned HTTP ${res.status}`, res.status);
        continue;
      }
      const data = (await res.json()) as Record<string, unknown>;
      const parsed = parseRdapPayload(normalized, objectClass, res.url || url, data);
      cacheSet(cacheKey, parsed, 10 * 60_000);
      return parsed;
    } catch (e) {
      lastErr =
        e instanceof ApiError
          ? e
          : new ApiError(
              'RDAP',
              'Registry RDAP redirect did not return CORS headers (common on some country-code TLDs).'
            );
    }
  }

  throw (
    lastErr ??
    new ApiError('RDAP', `RDAP lookup failed for ${normalized}. Try client.rdap.org directly.`)
  );
}

// ============================================================================
// 3. SHODAN INTERNETDB (Public CORS endpoint, weekly open ports / CPE / CVEs)
// ============================================================================

export interface InternetDbResult {
  ip: string;
  ports: number[];
  cpes: string[];
  hostnames: string[];
  tags: string[];
  vulns: string[];
  notIndexed?: boolean;
}

export const PORT_SERVICE_NAMES: Record<number, { service: string; risk: 'low' | 'medium' | 'high'; note: string }> = {
  21: { service: 'ftp', risk: 'high', note: 'Cleartext file transfer; prefer SFTP.' },
  22: { service: 'ssh', risk: 'medium', note: 'Remote shell; verify key-only auth & fail2ban.' },
  23: { service: 'telnet', risk: 'high', note: 'Unencrypted legacy remote shell — disable.' },
  25: { service: 'smtp', risk: 'medium', note: 'Mail relay; ensure STARTTLS & no open relay.' },
  53: { service: 'domain', risk: 'low', note: 'DNS listener; disable open recursion.' },
  80: { service: 'http', risk: 'low', note: 'Cleartext HTTP; redirect to HTTPS.' },
  110: { service: 'pop3', risk: 'high', note: 'Unencrypted mail retrieval; prefer 995.' },
  111: { service: 'rpcbind', risk: 'high', note: 'RPC portmapper should not be internet-exposed.' },
  123: { service: 'ntp', risk: 'low', note: 'Time sync; guard against monlist amplification.' },
  143: { service: 'imap', risk: 'medium', note: 'Mail access; prefer IMAPS 993.' },
  161: { service: 'snmp', risk: 'high', note: 'SNMP exposure risks info leak / amplification.' },
  389: { service: 'ldap', risk: 'high', note: 'Directory service; restrict to internal network.' },
  443: { service: 'https', risk: 'low', note: 'Encrypted HTTPS listener.' },
  445: { service: 'smb', risk: 'high', note: 'SMB file sharing — never expose publicly.' },
  465: { service: 'smtps', risk: 'low', note: 'Implicit TLS SMTP submission.' },
  500: { service: 'isakmp', risk: 'medium', note: 'IPsec VPN negotiation endpoint.' },
  587: { service: 'submission', risk: 'low', note: 'Authenticated mail submission.' },
  636: { service: 'ldaps', risk: 'medium', note: 'TLS LDAP; restrict scope.' },
  853: { service: 'dot/doq', risk: 'low', note: 'DNS over TLS / QUIC.' },
  993: { service: 'imaps', risk: 'low', note: 'Encrypted IMAP.' },
  995: { service: 'pop3s', risk: 'low', note: 'Encrypted POP3.' },
  1433: { service: 'mssql', risk: 'high', note: 'SQL Server database exposed to internet.' },
  1521: { service: 'oracle', risk: 'high', note: 'Oracle DB listener exposed.' },
  2082: { service: 'cpanel/cf-http', risk: 'low', note: 'cPanel or Cloudflare alternate HTTP port.' },
  2083: { service: 'cpanel-ssl/cf', risk: 'low', note: 'cPanel SSL or Cloudflare alt HTTPS.' },
  2086: { service: 'whm/cf-http', risk: 'low', note: 'WHM or Cloudflare alternate HTTP port.' },
  2087: { service: 'whm-ssl/cf', risk: 'low', note: 'WHM SSL or Cloudflare alt HTTPS.' },
  2095: { service: 'webmail/cf', risk: 'low', note: 'Webmail or Cloudflare alt HTTP.' },
  2096: { service: 'webmail-ssl/cf', risk: 'low', note: 'Webmail SSL or Cloudflare alt HTTPS.' },
  2222: { service: 'ssh-alt', risk: 'medium', note: 'Alternate SSH listener.' },
  2375: { service: 'docker-raw', risk: 'high', note: 'Unencrypted Docker daemon API — critical risk!' },
  3000: { service: 'http-dev', risk: 'medium', note: 'Common web app / Grafana / dev port.' },
  3306: { service: 'mysql', risk: 'high', note: 'MySQL database exposed — enforce allowlist.' },
  3389: { service: 'rdp', risk: 'high', note: 'Remote Desktop — high brute-force target.' },
  4443: { service: 'https-alt', risk: 'medium', note: 'Alternate HTTPS service.' },
  5000: { service: 'http-alt', risk: 'medium', note: 'Common API / registry port.' },
  5432: { service: 'postgresql', risk: 'high', note: 'PostgreSQL database exposed publicly.' },
  5900: { service: 'vnc', risk: 'high', note: 'VNC remote screen — tunnel over VPN/SSH.' },
  6379: { service: 'redis', risk: 'high', note: 'Redis cache should never face public internet.' },
  6443: { service: 'kubernetes-api', risk: 'high', note: 'Kubernetes API server endpoint.' },
  8000: { service: 'http-alt', risk: 'medium', note: 'Alternate HTTP server.' },
  8008: { service: 'http-alt', risk: 'medium', note: 'Alternate HTTP / proxy listener.' },
  8080: { service: 'http-proxy', risk: 'medium', note: 'Alternate HTTP / reverse proxy.' },
  8443: { service: 'https-alt', risk: 'medium', note: 'Alternate HTTPS / management console.' },
  8880: { service: 'http-alt/cf', risk: 'low', note: 'Alternate HTTP (or Cloudflare edge).' },
  9000: { service: 'http-alt', risk: 'medium', note: 'App / admin / PHP-FPM port.' },
  9090: { service: 'prometheus', risk: 'medium', note: 'Monitoring / metrics interface.' },
  9200: { service: 'elasticsearch', risk: 'high', note: 'Elasticsearch REST API.' },
  9929: { service: 'nping-echo', risk: 'low', note: 'Nping echo service (e.g. scanme.nmap.org).' },
  11211: { service: 'memcached', risk: 'high', note: 'Memcached exposed — amplification risk.' },
  27017: { service: 'mongodb', risk: 'high', note: 'MongoDB exposed publicly.' },
};

export async function fetchShodanInternetDb(ip: string): Promise<InternetDbResult> {
  const clean = ip.trim();
  if (isPrivateIp(clean)) {
    throw new ApiError(
      'Shodan InternetDB',
      `${clean} is a private/reserved address and cannot be queried in public internet indexes.`
    );
  }
  const cacheKey = `idb:${clean}`;
  const cached = cacheGet<InternetDbResult>(cacheKey);
  if (cached) return cached;

  const res = await fetchWithTimeout(
    `https://internetdb.shodan.io/${encodeURIComponent(clean)}`,
    {},
    7500
  );
  if (res.status === 404) {
    const empty: InternetDbResult = {
      ip: clean,
      ports: [],
      cpes: [],
      hostnames: [],
      tags: [],
      vulns: [],
      notIndexed: true,
    };
    cacheSet(cacheKey, empty, 5 * 60_000);
    return empty;
  }
  if (!res.ok) {
    throw new ApiError('Shodan InternetDB', `HTTP ${res.status} from internetdb.shodan.io`, res.status);
  }
  const data = (await res.json()) as Partial<InternetDbResult>;
  const out: InternetDbResult = {
    ip: data.ip ?? clean,
    ports: Array.isArray(data.ports) ? [...data.ports].sort((a, b) => a - b) : [],
    cpes: Array.isArray(data.cpes) ? data.cpes : [],
    hostnames: Array.isArray(data.hostnames) ? data.hostnames : [],
    tags: Array.isArray(data.tags) ? data.tags : [],
    vulns: Array.isArray(data.vulns) ? [...data.vulns].sort().reverse() : [],
  };
  cacheSet(cacheKey, out, 10 * 60_000);
  return out;
}

// ============================================================================
// 4. LIVE IP INTELLIGENCE (ipwho.is + GeoJS fallback + RIPE Stat + InternetDB)
// ============================================================================

export interface LiveIpIntel {
  ip: string;
  version: 'IPv4' | 'IPv6';
  isPrivate: boolean;
  country: string;
  countryCode: string;
  region: string;
  city: string;
  timezone: string;
  coords: string;
  asn: string;
  org: string;
  isp: string;
  domain: string;
  prefix: string;
  reversePtrs: string[];
  abuseContacts: string[];
  internetDb: InternetDbResult | null;
  sources: string[];
}

export async function fetchMyPublicIp(): Promise<string> {
  try {
    const r = await fetchWithTimeout('https://get.geojs.io/v1/ip.json', {}, 5000);
    if (r.ok) {
      const d = (await r.json()) as { ip?: string };
      if (d.ip) return d.ip;
    }
  } catch {
    // fallback
  }
  const r2 = await fetchWithTimeout('https://ipwho.is/', {}, 5000);
  if (!r2.ok) throw new ApiError('ipwho.is', 'Could not detect public IP address.');
  const d2 = (await r2.json()) as { ip?: string };
  if (!d2.ip) throw new ApiError('ipwho.is', 'No IP returned.');
  return d2.ip;
}

export async function fetchIpIntelligence(rawInput: string): Promise<LiveIpIntel> {
  let ip = rawInput.trim();
  if (!isIpv4(ip) && !isIpv6(ip)) {
    // Resolve hostname to IP first via live DoH
    const dom = normalizeDomain(ip);
    const dns = await queryDoHWithFailover(dom, 'A');
    const aRec = dns.records.find((r) => r.type === 'A');
    if (!aRec) {
      throw new ApiError('DoH', `Could not resolve "${dom}" to an IPv4 address.`);
    }
    ip = aRec.value;
  }

  if (isPrivateIp(ip)) {
    return {
      ip,
      version: ip.includes(':') ? 'IPv6' : 'IPv4',
      isPrivate: true,
      country: 'Private / Reserved Space',
      countryCode: 'LAN',
      region: 'Non-routable RFC 1918 / Local',
      city: 'Local Scope',
      timezone: 'Local',
      coords: '—',
      asn: 'N/A (Private)',
      org: 'Internal Local Network',
      isp: 'Not announced on public BGP',
      domain: '—',
      prefix: ip.startsWith('10.')
        ? '10.0.0.0/8'
        : ip.startsWith('192.168.')
        ? '192.168.0.0/16'
        : ip.startsWith('127.')
        ? '127.0.0.0/8'
        : '172.16.0.0/12',
      reversePtrs: [],
      abuseContacts: [],
      internetDb: null,
      sources: ['Local RFC check'],
    };
  }

  const cacheKey = `ipintel:${ip}`;
  const cached = cacheGet<LiveIpIntel>(cacheKey);
  if (cached) return cached;

  const sources: string[] = [];

  const [geoRes, ripeNetRes, ripePtrRes, ripeAbuseRes, idbRes] = await Promise.allSettled([
    fetchWithTimeout(`https://ipwho.is/${encodeURIComponent(ip)}`, {}, 6500).then((r) => r.json()),
    fetchWithTimeout(
      `https://stat.ripe.net/data/network-info/data.json?resource=${encodeURIComponent(ip)}`,
      {},
      6500
    ).then((r) => r.json()),
    fetchWithTimeout(
      `https://stat.ripe.net/data/reverse-dns-ip/data.json?resource=${encodeURIComponent(ip)}`,
      {},
      6500
    ).then((r) => r.json()),
    fetchWithTimeout(
      `https://stat.ripe.net/data/abuse-contact-finder/data.json?resource=${encodeURIComponent(ip)}`,
      {},
      6500
    ).then((r) => r.json()),
    isIpv4(ip) ? fetchShodanInternetDb(ip) : Promise.resolve(null),
  ]);

  let country = '—';
  let countryCode = '—';
  let region = '—';
  let city = '—';
  let timezone = '—';
  let coords = '—';
  let asn = '—';
  let org = '—';
  let isp = '—';
  let domain = '—';

  if (geoRes.status === 'fulfilled' && geoRes.value && geoRes.value.success !== false) {
    const g = geoRes.value as {
      country?: string;
      country_code?: string;
      region?: string;
      city?: string;
      latitude?: number;
      longitude?: number;
      timezone?: { id?: string; utc?: string };
      connection?: { asn?: number; org?: string; isp?: string; domain?: string };
    };
    country = g.country || '—';
    countryCode = g.country_code || '—';
    region = g.region || '—';
    city = g.city || '—';
    timezone = g.timezone?.id ? `${g.timezone.id} (${g.timezone.utc ?? ''})`.trim() : '—';
    if (typeof g.latitude === 'number' && typeof g.longitude === 'number') {
      coords = `${g.latitude.toFixed(4)}, ${g.longitude.toFixed(4)}`;
    }
    if (g.connection?.asn) asn = `AS${g.connection.asn}`;
    org = g.connection?.org || '—';
    isp = g.connection?.isp || '—';
    domain = g.connection?.domain || '—';
    sources.push('ipwho.is');
  } else {
    // Fallback to GeoJS
    try {
      const r = await fetchWithTimeout(
        `https://get.geojs.io/v1/ip/geo/${encodeURIComponent(ip)}.json`,
        {},
        5500
      );
      if (r.ok) {
        const g = (await r.json()) as {
          country?: string;
          country_code?: string;
          region?: string;
          city?: string;
          timezone?: string;
          latitude?: string;
          longitude?: string;
          asn?: number;
          organization_name?: string;
        };
        country = g.country || '—';
        countryCode = g.country_code || '—';
        region = g.region || '—';
        city = g.city || '—';
        timezone = g.timezone || '—';
        if (g.latitude && g.latitude !== 'nil' && g.longitude && g.longitude !== 'nil') {
          coords = `${g.latitude}, ${g.longitude}`;
        }
        if (g.asn) asn = `AS${g.asn}`;
        org = g.organization_name || '—';
        sources.push('GeoJS');
      }
    } catch {
      // keep fallback dashes
    }
  }

  let prefix = '—';
  if (ripeNetRes.status === 'fulfilled' && ripeNetRes.value?.data) {
    const d = ripeNetRes.value.data as { asns?: string[]; prefix?: string };
    if (d.prefix) prefix = d.prefix;
    if (asn === '—' && d.asns?.[0]) asn = `AS${d.asns[0]}`;
    sources.push('RIPE Stat');
  }

  let reversePtrs: string[] = [];
  if (ripePtrRes.status === 'fulfilled' && Array.isArray(ripePtrRes.value?.data?.result)) {
    reversePtrs = ripePtrRes.value.data.result as string[];
  } else if (isIpv4(ip)) {
    try {
      const ptr = await queryDoHWithFailover(toArpaName(ip), 'PTR');
      reversePtrs = ptr.records.map((r) => r.value);
    } catch {
      // ignore
    }
  }

  const abuseContacts =
    ripeAbuseRes.status === 'fulfilled' && Array.isArray(ripeAbuseRes.value?.data?.abuse_contacts)
      ? (ripeAbuseRes.value.data.abuse_contacts as string[])
      : [];

  const internetDb = idbRes.status === 'fulfilled' ? idbRes.value : null;
  if (internetDb) sources.push('Shodan InternetDB');

  if (sources.length === 0) {
    throw new ApiError('IP Lookup', 'All public IP intelligence providers failed or timed out.');
  }

  const out: LiveIpIntel = {
    ip,
    version: ip.includes(':') ? 'IPv6' : 'IPv4',
    isPrivate: false,
    country,
    countryCode,
    region,
    city,
    timezone,
    coords,
    asn,
    org,
    isp,
    domain,
    prefix,
    reversePtrs,
    abuseContacts,
    internetDb,
    sources: Array.from(new Set(sources)),
  };
  cacheSet(cacheKey, out, 5 * 60_000);
  return out;
}

// ============================================================================
// 5. GLOBALPING (Public worldwide probes: HTTP, TLS, ping, trace, mtr, dns)
//    250 free unauthenticated tests / hour / IP · CORS *
// ============================================================================

export interface GlobalpingProbeMeta {
  continent: string;
  country: string;
  city: string;
  asn: number;
  network: string;
  resolvers?: string[];
}

export interface GlobalpingTlsInfo {
  authorized: boolean;
  error?: string;
  protocol?: string;
  cipherName?: string;
  createdAt?: string;
  expiresAt?: string;
  issuer?: { C?: string; O?: string; CN?: string };
  subject?: { CN?: string; alt?: string };
  keyType?: string | null;
  keyBits?: number | null;
  serialNumber?: string;
  fingerprint256?: string;
  publicKey?: string | null;
}

export interface GlobalpingHttpResult {
  probe: GlobalpingProbeMeta;
  status: string;
  statusCode: number;
  statusCodeName: string;
  resolvedAddress: string;
  headers: Record<string, string | string[]>;
  rawHeaders: string;
  rawBody: string | null;
  truncated: boolean;
  timings: {
    total: number;
    dns: number;
    tcp: number;
    tls: number;
    firstByte: number;
    download: number;
  };
  tls: GlobalpingTlsInfo | null;
  rateLimitRemaining?: string | null;
  measurementId: string;
}

export interface GlobalpingDiagResult {
  probe: GlobalpingProbeMeta;
  status: string;
  resolvedAddress?: string;
  resolvedHostname?: string;
  rawOutput: string;
  stats?: { min?: number; max?: number; avg?: number; total?: number; rcv?: number; drop?: number; loss?: number };
  rateLimitRemaining?: string | null;
  measurementId: string;
}

export interface GlobalpingDnsProbeResult {
  probe: GlobalpingProbeMeta;
  resolver: string;
  statusCodeName: string;
  totalMs: number;
  answers: { name: string; type: string; ttl: number; value: string }[];
  rawOutput: string;
}

export const GLOBALPING_REGIONS = [
  { id: 'world', label: 'Auto (Global)', magic: undefined },
  { id: 'US', label: 'United States', magic: 'US' },
  { id: 'DE', label: 'Germany (EU)', magic: 'DE' },
  { id: 'GB', label: 'United Kingdom', magic: 'GB' },
  { id: 'JP', label: 'Japan (APAC)', magic: 'JP' },
  { id: 'SG', label: 'Singapore', magic: 'SG' },
  { id: 'AU', label: 'Australia', magic: 'AU' },
  { id: 'BR', label: 'Brazil (SA)', magic: 'BR' },
] as const;

async function runGlobalpingRaw(payload: Record<string, unknown>, maxWaitMs = 15_000): Promise<{
  id: string;
  results: { probe: GlobalpingProbeMeta; result: Record<string, unknown> }[];
  rateLimitRemaining: string | null;
}> {
  const createRes = await fetchWithTimeout(
    'https://api.globalping.io/v1/measurements',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    10_000
  );

  const remaining = createRes.headers.get('x-ratelimit-remaining');
  if (createRes.status === 429) {
    const retry = createRes.headers.get('retry-after');
    throw new ApiError(
      'Globalping',
      `Free hourly Globalping quota reached (250 tests/hr per IP).${retry ? ` Retry in ${retry}s.` : ''}`,
      429,
      retry
    );
  }
  if (!createRes.ok) {
    let msg = `Globalping returned HTTP ${createRes.status}`;
    try {
      const errBody = (await createRes.json()) as {
        error?: { message?: string; params?: Record<string, string> };
      };
      if (errBody.error?.message) {
        const extra = errBody.error.params ? ` (${Object.values(errBody.error.params).join('; ')})` : '';
        msg = `${errBody.error.message}${extra}`;
      }
    } catch {
      // ignore
    }
    throw new ApiError('Globalping', msg, createRes.status);
  }

  const created = (await createRes.json()) as { id?: string };
  if (!created.id) throw new ApiError('Globalping', 'Missing measurement ID from API.');

  const deadline = Date.now() + maxWaitMs;
  let wait = 750;
  while (Date.now() < deadline) {
    await new Promise((r) => window.setTimeout(r, wait));
    wait = Math.min(1300, wait + 200);
    const poll = await fetchWithTimeout(
      `https://api.globalping.io/v1/measurements/${encodeURIComponent(created.id)}`,
      {},
      8000
    );
    if (!poll.ok) continue;
    const data = (await poll.json()) as {
      status?: string;
      results?: { probe: GlobalpingProbeMeta; result: Record<string, unknown> }[];
    };
    if (data.status && data.status !== 'in-progress') {
      return {
        id: created.id,
        results: Array.isArray(data.results) ? data.results : [],
        rateLimitRemaining: remaining,
      };
    }
  }
  throw new ApiError('Globalping', 'Remote probe measurement timed out before completing.');
}

export async function globalpingHttp(opts: {
  url: string;
  method?: 'GET' | 'HEAD' | 'OPTIONS';
  headers?: Record<string, string>;
  region?: string;
  skipCache?: boolean;
}): Promise<GlobalpingHttpResult> {
  const withScheme = /^https?:\/\//i.test(opts.url.trim())
    ? opts.url.trim()
    : `https://${opts.url.trim()}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new ApiError('HTTP Inspector', 'Invalid URL format.');
  }

  const method = opts.method ?? 'GET';
  const region = opts.region && opts.region !== 'world' ? opts.region : undefined;
  const cacheKey = `gp-http:${method}:${parsed.href}:${region ?? 'auto'}`;
  if (!opts.skipCache && (!opts.headers || Object.keys(opts.headers).length === 0)) {
    const cached = cacheGet<GlobalpingHttpResult>(cacheKey);
    if (cached) return cached;
  }

  const protocol = parsed.protocol === 'http:' ? 'HTTP' : 'HTTPS';
  const port = parsed.port ? Number(parsed.port) : undefined;
  const reqObj: Record<string, unknown> = {
    method,
    path: parsed.pathname || '/',
  };
  if (parsed.search) reqObj.query = parsed.search.slice(1);
  if (opts.headers && Object.keys(opts.headers).length > 0) {
    reqObj.headers = opts.headers;
  }

  const body: Record<string, unknown> = {
    target: parsed.hostname,
    type: 'http',
    limit: 1,
    measurementOptions: {
      protocol,
      ...(port ? { port } : {}),
      request: reqObj,
    },
  };
  if (region) body.locations = [{ magic: region }];

  const raw = await runGlobalpingRaw(body, 14_000);
  const first = raw.results[0];
  if (!first) throw new ApiError('Globalping', 'No probe returned a result.');
  const r = first.result;
  if (r.status === 'failed') {
    throw new ApiError(
      'Globalping',
      String(r.rawOutput || 'Remote probe failed to connect to the target host.')
    );
  }
  const t = (r.timings ?? {}) as Record<string, number | null>;
  const out: GlobalpingHttpResult = {
    probe: first.probe,
    status: String(r.status ?? 'finished'),
    statusCode: Number(r.statusCode ?? 0),
    statusCodeName: String(r.statusCodeName ?? ''),
    resolvedAddress: String(r.resolvedAddress ?? '—'),
    headers: (r.headers as Record<string, string | string[]>) ?? {},
    rawHeaders: String(r.rawHeaders ?? ''),
    rawBody: typeof r.rawBody === 'string' ? r.rawBody : null,
    truncated: Boolean(r.truncated),
    timings: {
      total: Number(t.total ?? 0),
      dns: Number(t.dns ?? 0),
      tcp: Number(t.tcp ?? 0),
      tls: Number(t.tls ?? 0),
      firstByte: Number(t.firstByte ?? 0),
      download: Number(t.download ?? 0),
    },
    tls: (r.tls as GlobalpingTlsInfo | null) ?? null,
    rateLimitRemaining: raw.rateLimitRemaining,
    measurementId: raw.id,
  };
  cacheSet(cacheKey, out, 60_000);
  return out;
}

export async function globalpingDiag(opts: {
  target: string;
  type: 'ping' | 'traceroute' | 'mtr';
  region?: string;
  packets?: number;
}): Promise<GlobalpingDiagResult> {
  const clean = normalizeDomain(opts.target);
  if (!clean) throw new ApiError('Globalping', 'Enter a public IP or domain.');
  if (isPrivateIp(clean)) {
    throw new ApiError('Globalping', 'Private/RFC 1918 addresses cannot be reached by public probes.');
  }
  const region = opts.region && opts.region !== 'world' ? opts.region : undefined;
  const payload: Record<string, unknown> = {
    target: clean,
    type: opts.type,
    limit: 1,
    ...(opts.type === 'ping' ? { measurementOptions: { packets: opts.packets ?? 4 } } : {}),
    ...(opts.type === 'mtr' ? { measurementOptions: { packets: opts.packets ?? 3 } } : {}),
  };
  if (region) payload.locations = [{ magic: region }];

  const raw = await runGlobalpingRaw(payload, 20_000);
  const first = raw.results[0];
  if (!first) throw new ApiError('Globalping', 'No online probe responded for that region.');
  const r = first.result;
  return {
    probe: first.probe,
    status: String(r.status ?? 'finished'),
    resolvedAddress: typeof r.resolvedAddress === 'string' ? r.resolvedAddress : undefined,
    resolvedHostname: typeof r.resolvedHostname === 'string' ? r.resolvedHostname : undefined,
    rawOutput: String(r.rawOutput ?? '(empty output)'),
    stats: r.stats as GlobalpingDiagResult['stats'],
    rateLimitRemaining: raw.rateLimitRemaining,
    measurementId: raw.id,
  };
}

export async function globalpingDns(
  target: string,
  queryType = 'A'
): Promise<{ results: GlobalpingDnsProbeResult[]; rateLimitRemaining: string | null }> {
  const clean = normalizeDomain(target);
  const raw = await runGlobalpingRaw(
    {
      target: clean,
      type: 'dns',
      locations: [
        { country: 'US' },
        { country: 'DE' },
        { country: 'GB' },
        { country: 'JP' },
        { country: 'AU' },
      ],
      measurementOptions: { query: { type: queryType.toUpperCase() } },
    },
    14_000
  );
  return {
    rateLimitRemaining: raw.rateLimitRemaining,
    results: raw.results.map((item) => {
      const r = item.result;
      const ans = Array.isArray(r.answers) ? (r.answers as Record<string, unknown>[]) : [];
      return {
        probe: item.probe,
        resolver: String(r.resolver ?? 'default'),
        statusCodeName: String(r.statusCodeName ?? r.status ?? 'OK'),
        totalMs: Number((r.timings as { total?: number } | undefined)?.total ?? 0),
        answers: ans.map((a) => ({
          name: String(a.name ?? clean).replace(/\.$/, ''),
          type: String(a.type ?? queryType),
          ttl: Number(a.ttl ?? 0),
          value: String(a.value ?? ''),
        })),
        rawOutput: String(r.rawOutput ?? ''),
      };
    }),
  };
}

// ============================================================================
// 6. MDN HTTP OBSERVATORY v2 (Official Mozilla header security scan, CORS *)
// ============================================================================

export interface MdnObservatoryResult {
  id: number;
  grade: string;
  score: number;
  statusCode: number;
  testsPassed: number;
  testsFailed: number;
  testsQuantity: number;
  scannedAt: string;
  detailsUrl: string;
}

export async function fetchMdnObservatory(rawHost: string): Promise<MdnObservatoryResult> {
  const host = normalizeDomain(rawHost);
  const cacheKey = `mdn-obs:${host}`;
  const cached = cacheGet<MdnObservatoryResult>(cacheKey);
  if (cached) return cached;

  const res = await fetchWithTimeout(
    `https://observatory-api.mdn.mozilla.net/api/v2/scan?host=${encodeURIComponent(host)}`,
    { method: 'POST' },
    14_000
  );
  if (!res.ok) {
    throw new ApiError('MDN Observatory', `MDN Observatory returned HTTP ${res.status}`, res.status);
  }
  const d = (await res.json()) as {
    id?: number;
    error?: string | null;
    grade?: string;
    score?: number;
    status_code?: number;
    tests_passed?: number;
    tests_failed?: number;
    tests_quantity?: number;
    scanned_at?: string;
    details_url?: string;
  };
  if (d.error) throw new ApiError('MDN Observatory', d.error);

  const out: MdnObservatoryResult = {
    id: d.id ?? 0,
    grade: d.grade ?? '—',
    score: d.score ?? 0,
    statusCode: d.status_code ?? 0,
    testsPassed: d.tests_passed ?? 0,
    testsFailed: d.tests_failed ?? 0,
    testsQuantity: d.tests_quantity ?? 0,
    scannedAt: d.scanned_at ?? new Date().toISOString(),
    detailsUrl:
      d.details_url ?? `https://developer.mozilla.org/en-US/observatory/analyze?host=${encodeURIComponent(host)}`,
  };
  cacheSet(cacheKey, out, 5 * 60_000);
  return out;
}

export async function fetchHackerTargetHeaders(rawUrl: string): Promise<Record<string, string>> {
  const target = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
  const res = await fetchWithTimeout(
    `https://api.hackertarget.com/httpheaders/?q=${encodeURIComponent(target)}`,
    {},
    8000
  );
  if (!res.ok) throw new ApiError('HackerTarget', `HTTP ${res.status}`, res.status);
  const txt = await res.text();
  if (/API count exceeded|error check your search/i.test(txt)) {
    throw new ApiError('HackerTarget', txt.trim());
  }
  const map: Record<string, string> = {};
  for (const line of txt.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx > 0 && !line.startsWith('HTTP/')) {
      const k = line.slice(0, idx).trim().toLowerCase();
      const v = line.slice(idx + 1).trim();
      map[k] = map[k] ? `${map[k]}; ${v}` : v;
    }
  }
  return map;
}

// Evaluate real HTTP response headers for hardening posture
export interface EvaluatedHeaderCheck {
  header: string;
  status: 'present' | 'warn' | 'missing';
  value: string;
  recommendation: string;
  weight: number;
}

export function evaluateSecurityHeaders(headers: Record<string, string | string[]>): {
  score: number;
  grade: string;
  checks: EvaluatedHeaderCheck[];
  leaks: { header: string; value: string }[];
} {
  const get = (k: string) => {
    const v = headers[k.toLowerCase()];
    if (Array.isArray(v)) return v.join('; ');
    return typeof v === 'string' ? v : '';
  };

  const hsts = get('strict-transport-security');
  const csp = get('content-security-policy');
  const xcto = get('x-content-type-options');
  const xfo = get('x-frame-options');
  const refp = get('referrer-policy');
  const perm = get('permissions-policy');
  const coop = get('cross-origin-opener-policy');
  const corp = get('cross-origin-resource-policy');

  const hstsMaxAge = Number(hsts.match(/max-age=(\d+)/i)?.[1] ?? 0);
  const cspWeak = /'unsafe-inline'|'unsafe-eval'|default-src\s+\*/i.test(csp);
  const cspHasFrameAnc = /frame-ancestors/i.test(csp);

  const checks: EvaluatedHeaderCheck[] = [
    {
      header: 'Strict-Transport-Security',
      status: !hsts ? 'missing' : hstsMaxAge >= 15_552_000 ? 'present' : 'warn',
      value: hsts || 'Not set',
      recommendation: !hsts
        ? 'Add Strict-Transport-Security: max-age=31536000; includeSubDomains; preload.'
        : hstsMaxAge < 15_552_000
        ? `max-age=${hstsMaxAge}s is shorter than 6 months (15552000s).`
        : 'Enforces HTTPS for returning visitors.',
      weight: 20,
    },
    {
      header: 'Content-Security-Policy',
      status: !csp ? 'missing' : cspWeak ? 'warn' : 'present',
      value: csp || 'Not set',
      recommendation: !csp
        ? "Define a CSP (e.g. default-src 'self'; object-src 'none'; frame-ancestors 'none')."
        : cspWeak
        ? "Policy contains 'unsafe-inline', 'unsafe-eval', or wildcard default-src — tighten with nonces/hashes."
        : 'Strong CSP restricts script execution and framing.',
      weight: 25,
    },
    {
      header: 'X-Content-Type-Options',
      status: xcto.toLowerCase().includes('nosniff') ? 'present' : xcto ? 'warn' : 'missing',
      value: xcto || 'Not set',
      recommendation: xcto.toLowerCase().includes('nosniff')
        ? 'Prevents MIME-type sniffing.'
        : 'Set X-Content-Type-Options: nosniff.',
      weight: 12,
    },
    {
      header: 'X-Frame-Options',
      status:
        /^(deny|sameorigin)$/i.test(xfo.trim())
          ? 'present'
          : cspHasFrameAnc
          ? 'present'
          : xfo
          ? 'warn'
          : 'missing',
      value: xfo || (cspHasFrameAnc ? 'Covered by CSP frame-ancestors' : 'Not set'),
      recommendation:
        xfo || cspHasFrameAnc
          ? 'Clickjacking protection active.'
          : 'Set X-Frame-Options: DENY (or CSP frame-ancestors).',
      weight: 12,
    },
    {
      header: 'Referrer-Policy',
      status: !refp
        ? 'missing'
        : /unsafe-url|no-referrer-when-downgrade/i.test(refp)
        ? 'warn'
        : 'present',
      value: refp || 'Not set',
      recommendation: !refp
        ? 'Set Referrer-Policy: strict-origin-when-cross-origin or no-referrer.'
        : 'Limits cross-origin URL/query leakage.',
      weight: 10,
    },
    {
      header: 'Permissions-Policy',
      status: perm ? 'present' : 'missing',
      value: perm || 'Not set',
      recommendation: perm
        ? 'Restricts browser hardware / sensor features.'
        : 'Set Permissions-Policy to disable unused APIs (camera=(), microphone=(), geolocation=()).',
      weight: 8,
    },
    {
      header: 'Cross-Origin-Opener-Policy',
      status: coop ? 'present' : 'missing',
      value: coop || 'Not set',
      recommendation: coop
        ? 'Helps isolate top-level browsing context.'
        : 'Consider Cross-Origin-Opener-Policy: same-origin.',
      weight: 7,
    },
    {
      header: 'Cross-Origin-Resource-Policy',
      status: corp ? (/same-origin|same-site/i.test(corp) ? 'present' : 'warn') : 'missing',
      value: corp || 'Not set',
      recommendation: corp
        ? 'Controls cross-origin resource embedding.'
        : 'Consider Cross-Origin-Resource-Policy: same-origin where public embed is not required.',
      weight: 6,
    },
  ];

  const leaks: { header: string; value: string }[] = [];
  for (const h of ['server', 'x-powered-by', 'x-aspnet-version', 'x-generator']) {
    const val = get(h);
    if (val) leaks.push({ header: h, value: val });
  }

  const score = checks.reduce(
    (sum, c) => sum + (c.status === 'present' ? c.weight : c.status === 'warn' ? Math.round(c.weight * 0.5) : 0),
    0
  );
  const grade =
    score >= 92 ? 'A+' : score >= 82 ? 'A' : score >= 70 ? 'B' : score >= 55 ? 'C' : score >= 40 ? 'D' : 'F';
  return { score, grade, checks, leaks };
}

// ============================================================================
// 7. CERTIFICATE TRANSPARENCY & SUBDOMAIN DISCOVERY (Cert Spotter + HackerTarget + DoH)
// ============================================================================

export interface CtIssuance {
  id: string;
  dnsNames: string[];
  issuer: string;
  notBefore: string;
  notAfter: string;
  sha256: string;
}

export async function fetchCertSpotter(rawDomain: string): Promise<CtIssuance[]> {
  const domain = normalizeDomain(rawDomain);
  const cacheKey = `ct:${domain}`;
  const cached = cacheGet<CtIssuance[]>(cacheKey);
  if (cached) return cached;

  const res = await fetchWithTimeout(
    `https://api.certspotter.com/v1/issuances?domain=${encodeURIComponent(
      domain
    )}&include_subdomains=true&expand=dns_names&expand=issuer`,
    {},
    10_000
  );
  if (res.status === 429) {
    throw new ApiError(
      'Cert Spotter',
      'Cert Spotter rate limit reached (10 full-domain queries/hr). Try HackerTarget or crt.sh.',
      429
    );
  }
  if (!res.ok) throw new ApiError('Cert Spotter', `HTTP ${res.status}`, res.status);
  const rows = (await res.json()) as {
    id?: string;
    dns_names?: string[];
    issuer?: { friendly_name?: string; name?: string };
    not_before?: string;
    not_after?: string;
    cert_sha256?: string;
  }[];

  const mapped: CtIssuance[] = rows.map((r) => ({
    id: String(r.id ?? ''),
    dnsNames: Array.isArray(r.dns_names) ? r.dns_names : [],
    issuer: r.issuer?.friendly_name || r.issuer?.name || 'Unknown CA',
    notBefore: (r.not_before ?? '').slice(0, 10) || '—',
    notAfter: (r.not_after ?? '').slice(0, 10) || '—',
    sha256: r.cert_sha256 ?? '',
  }));
  cacheSet(cacheKey, mapped, 15 * 60_000);
  return mapped;
}

export interface LiveSubdomainRow {
  subdomain: string;
  ip: string;
  source: string;
}

export async function fetchSubdomainsLive(rawDomain: string): Promise<{
  domain: string;
  rows: LiveSubdomainRow[];
  warnings: string[];
  sources: string[];
}> {
  const domain = normalizeDomain(rawDomain);
  const map = new Map<string, { ip: string; sources: Set<string> }>();
  const warnings: string[] = [];
  const usedSources: string[] = [];

  const add = (host: string, ip: string, src: string) => {
    const clean = host.trim().toLowerCase().replace(/^\*\./, '').replace(/\.$/, '');
    if (!clean || (clean !== domain && !clean.endsWith(`.${domain}`))) return;
    const prev = map.get(clean);
    if (prev) {
      if (ip && !prev.ip) prev.ip = ip;
      prev.sources.add(src);
    } else {
      map.set(clean, { ip, sources: new Set([src]) });
    }
  };

  const [htRes, ctRes] = await Promise.allSettled([
    fetchWithTimeout(
      `https://api.hackertarget.com/hostsearch/?q=${encodeURIComponent(domain)}`,
      {},
      8000
    ).then(async (r) => {
      const txt = await r.text();
      if (!r.ok || /API count exceeded|error check your search/i.test(txt)) {
        throw new ApiError('HackerTarget', txt.trim() || `HTTP ${r.status}`, r.status);
      }
      return txt;
    }),
    fetchCertSpotter(domain),
  ]);

  if (htRes.status === 'fulfilled') {
    usedSources.push('HackerTarget');
    for (const ln of htRes.value.split(/\r?\n/)) {
      const [h, ip] = ln.split(',');
      if (h && ip) add(h, ip.trim(), 'HackerTarget');
    }
  } else {
    warnings.push(`HackerTarget: ${htRes.reason instanceof Error ? htRes.reason.message : 'unavailable'}`);
  }

  if (ctRes.status === 'fulfilled') {
    usedSources.push('Cert Spotter CT');
    for (const c of ctRes.value) {
      for (const name of c.dnsNames) add(name, '', 'Cert Spotter');
    }
  } else {
    warnings.push(`Cert Spotter: ${ctRes.reason instanceof Error ? ctRes.reason.message : 'unavailable'}`);
  }

  const rows: LiveSubdomainRow[] = Array.from(map.entries())
    .map(([subdomain, v]) => ({
      subdomain,
      ip: v.ip || '—',
      source: Array.from(v.sources).join(' + '),
    }))
    .sort((a, b) => a.subdomain.localeCompare(b.subdomain))
    .slice(0, 150);

  return { domain, rows, warnings, sources: usedSources };
}

export const COMMON_SUBDOMAIN_PREFIXES = [
  'www', 'api', 'app', 'auth', 'sso', 'login', 'mail', 'mx', 'smtp', 'webmail',
  'dev', 'staging', 'beta', 'docs', 'status', 'blog', 'cdn', 'static', 'assets',
  'vpn', 'git', 'admin', 'portal', 'ns1', 'ns2',
];

export async function probeCommonSubdomainsDoH(rawDomain: string): Promise<LiveSubdomainRow[]> {
  const domain = normalizeDomain(rawDomain);
  const found: LiveSubdomainRow[] = [];
  // Batch in groups of 8 to be polite to Cloudflare DoH
  for (let i = 0; i < COMMON_SUBDOMAIN_PREFIXES.length; i += 8) {
    const batch = COMMON_SUBDOMAIN_PREFIXES.slice(i, i + 8);
    const res = await Promise.allSettled(
      batch.map(async (sub) => {
        const fqdn = `${sub}.${domain}`;
        const ans = await queryDoHWithFailover(fqdn, 'A');
        const firstA = ans.records.find((r) => r.type === 'A' || r.type === 'CNAME');
        if (ans.status === 0 && firstA) {
          return { subdomain: fqdn, ip: firstA.value, source: 'Live DoH Probe' };
        }
        return null;
      })
    );
    for (const r of res) {
      if (r.status === 'fulfilled' && r.value) found.push(r.value);
    }
  }
  return found;
}

// ============================================================================
// 8. LIVE USERNAME SEARCH (11 public CORS-open sources + manual list)
// ============================================================================

export interface LiveUsernameResult {
  platform: string;
  category: 'Code' | 'Security' | 'Social' | 'Community';
  url: string;
  status: 'found' | 'not-found' | 'error';
  detail: string;
  avatar?: string;
}

export const MANUAL_USERNAME_PLATFORMS: {
  platform: string;
  category: string;
  reason: string;
  urlFor: (u: string) => string;
}[] = [
  { platform: 'X / Twitter', category: 'Social', reason: 'Paid API / login wall', urlFor: (u) => `https://x.com/${u}` },
  { platform: 'Reddit', category: 'Community', reason: 'Blocks anonymous CORS', urlFor: (u) => `https://www.reddit.com/user/${u}` },
  { platform: 'LinkedIn', category: 'Social', reason: 'Login wall / no public API', urlFor: (u) => `https://www.linkedin.com/in/${u}` },
  { platform: 'Instagram', category: 'Social', reason: 'Login wall / no public API', urlFor: (u) => `https://www.instagram.com/${u}/` },
  { platform: 'Hack The Box', category: 'Security', reason: 'Requires bearer token', urlFor: (u) => `https://app.hackthebox.com/users/${u}` },
  { platform: 'TryHackMe', category: 'Security', reason: 'No CORS header', urlFor: (u) => `https://tryhackme.com/p/${u}` },
  { platform: 'HackerOne', category: 'Security', reason: 'No CORS header', urlFor: (u) => `https://hackerone.com/${u}` },
];

export async function checkUsernamesLive(rawHandle: string): Promise<LiveUsernameResult[]> {
  const u = rawHandle.trim().replace(/^@/, '');
  const enc = encodeURIComponent(u);

  const checks: (() => Promise<LiveUsernameResult>)[] = [
    async () => {
      const url = `https://github.com/${enc}`;
      const r = await fetchWithTimeout(`https://api.github.com/users/${enc}`, {}, 6000);
      if (r.status === 404) return { platform: 'GitHub', category: 'Code', url, status: 'not-found', detail: '404 Not Found' };
      if (!r.ok) return { platform: 'GitHub', category: 'Code', url, status: 'error', detail: `HTTP ${r.status} (rate limit?)` };
      const d = (await r.json()) as { name?: string; public_repos?: number; followers?: number; avatar_url?: string };
      return {
        platform: 'GitHub',
        category: 'Code',
        url,
        status: 'found',
        detail: `${d.name ? `${d.name} · ` : ''}${d.public_repos ?? 0} repos · ${d.followers ?? 0} followers`,
        avatar: d.avatar_url,
      };
    },
    async () => {
      const url = `https://gitlab.com/${enc}`;
      const r = await fetchWithTimeout(`https://gitlab.com/api/v4/users?username=${enc}`, {}, 6000);
      if (!r.ok) return { platform: 'GitLab', category: 'Code', url, status: 'error', detail: `HTTP ${r.status}` };
      const arr = (await r.json()) as { name?: string; state?: string; avatar_url?: string; web_url?: string }[];
      if (!arr.length) return { platform: 'GitLab', category: 'Code', url, status: 'not-found', detail: 'No matching user' };
      return {
        platform: 'GitLab',
        category: 'Code',
        url: arr[0].web_url || url,
        status: 'found',
        detail: `${arr[0].name ?? u} · ${arr[0].state ?? 'active'}`,
        avatar: arr[0].avatar_url,
      };
    },
    async () => {
      const url = `https://codeberg.org/${enc}`;
      const r = await fetchWithTimeout(`https://codeberg.org/api/v1/users/${enc}`, {}, 6000);
      if (r.status === 404) return { platform: 'Codeberg', category: 'Code', url, status: 'not-found', detail: '404 Not Found' };
      if (!r.ok) return { platform: 'Codeberg', category: 'Code', url, status: 'error', detail: `HTTP ${r.status}` };
      const d = (await r.json()) as { full_name?: string; followers_count?: number; avatar_url?: string };
      return {
        platform: 'Codeberg',
        category: 'Code',
        url,
        status: 'found',
        detail: `${d.full_name || u} · ${d.followers_count ?? 0} followers`,
        avatar: d.avatar_url,
      };
    },
    async () => {
      const url = `https://www.npmjs.com/~${enc}`;
      const r = await fetchWithTimeout(
        `https://registry.npmjs.org/-/v1/search?text=maintainer:${enc}&size=1`,
        {},
        6000
      );
      if (!r.ok) return { platform: 'npm Registry', category: 'Code', url, status: 'error', detail: `HTTP ${r.status}` };
      const d = (await r.json()) as { total?: number };
      if (!d.total) return { platform: 'npm Registry', category: 'Code', url, status: 'not-found', detail: '0 published packages' };
      return {
        platform: 'npm Registry',
        category: 'Code',
        url,
        status: 'found',
        detail: `${d.total} published package${d.total === 1 ? '' : 's'}`,
      };
    },
    async () => {
      const url = `https://dev.to/${enc}`;
      const r = await fetchWithTimeout(`https://dev.to/api/users/by_username?url=${enc}`, {}, 6000);
      if (r.status === 404) return { platform: 'DEV Community', category: 'Community', url, status: 'not-found', detail: '404 Not Found' };
      if (!r.ok) return { platform: 'DEV Community', category: 'Community', url, status: 'error', detail: `HTTP ${r.status}` };
      const d = (await r.json()) as { name?: string; joined_at?: string; profile_image?: string };
      return {
        platform: 'DEV Community',
        category: 'Community',
        url,
        status: 'found',
        detail: `${d.name || u}${d.joined_at ? ` · joined ${d.joined_at}` : ''}`,
        avatar: d.profile_image,
      };
    },
    async () => {
      const url = `https://news.ycombinator.com/user?id=${enc}`;
      const r = await fetchWithTimeout(`https://hacker-news.firebaseio.com/v0/user/${enc}.json`, {}, 6000);
      if (!r.ok) return { platform: 'Hacker News', category: 'Community', url, status: 'error', detail: `HTTP ${r.status}` };
      const d = (await r.json()) as { karma?: number; created?: number } | null;
      if (!d) return { platform: 'Hacker News', category: 'Community', url, status: 'not-found', detail: 'No account' };
      const yr = d.created ? new Date(d.created * 1000).getFullYear() : '';
      return {
        platform: 'Hacker News',
        category: 'Community',
        url,
        status: 'found',
        detail: `${d.karma ?? 0} karma${yr ? ` · since ${yr}` : ''}`,
      };
    },
    async () => {
      const actor = u.includes('.') ? u : `${u}.bsky.social`;
      const url = `https://bsky.app/profile/${encodeURIComponent(actor)}`;
      const r = await fetchWithTimeout(
        `https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(actor)}`,
        {},
        6000
      );
      if (r.status === 400 || r.status === 404) {
        return { platform: 'Bluesky', category: 'Social', url, status: 'not-found', detail: 'Profile not found' };
      }
      if (!r.ok) return { platform: 'Bluesky', category: 'Social', url, status: 'error', detail: `HTTP ${r.status}` };
      const d = (await r.json()) as { displayName?: string; followersCount?: number; avatar?: string };
      return {
        platform: 'Bluesky',
        category: 'Social',
        url,
        status: 'found',
        detail: `${d.displayName || actor} · ${d.followersCount ?? 0} followers`,
        avatar: d.avatar,
      };
    },
    async () => {
      const url = `https://infosec.exchange/@${enc}`;
      const r = await fetchWithTimeout(
        `https://infosec.exchange/api/v1/accounts/lookup?acct=${enc}`,
        {},
        6000
      );
      if (r.status === 404) return { platform: 'infosec.exchange', category: 'Security', url, status: 'not-found', detail: 'Not found' };
      if (!r.ok) return { platform: 'infosec.exchange', category: 'Security', url, status: 'error', detail: `HTTP ${r.status}` };
      const d = (await r.json()) as { display_name?: string; followers_count?: number; avatar?: string; url?: string };
      return {
        platform: 'infosec.exchange',
        category: 'Security',
        url: d.url || url,
        status: 'found',
        detail: `${d.display_name || u} · ${d.followers_count ?? 0} followers`,
        avatar: d.avatar,
      };
    },
    async () => {
      const url = `https://mastodon.social/@${enc}`;
      const r = await fetchWithTimeout(
        `https://mastodon.social/api/v1/accounts/lookup?acct=${enc}`,
        {},
        6000
      );
      if (r.status === 404) return { platform: 'Mastodon.social', category: 'Social', url, status: 'not-found', detail: 'Not found' };
      if (!r.ok) return { platform: 'Mastodon.social', category: 'Social', url, status: 'error', detail: `HTTP ${r.status}` };
      const d = (await r.json()) as { display_name?: string; followers_count?: number; avatar?: string; url?: string };
      return {
        platform: 'Mastodon.social',
        category: 'Social',
        url: d.url || url,
        status: 'found',
        detail: `${d.display_name || u} · ${d.followers_count ?? 0} followers`,
        avatar: d.avatar,
      };
    },
    async () => {
      const url = `https://en.wikipedia.org/wiki/User:${enc}`;
      const r = await fetchWithTimeout(
        `https://en.wikipedia.org/w/api.php?action=query&list=users&ususers=${enc}&usprop=editcount|registration&format=json&origin=*`,
        {},
        6000
      );
      if (!r.ok) return { platform: 'Wikipedia (en)', category: 'Community', url, status: 'error', detail: `HTTP ${r.status}` };
      const d = (await r.json()) as {
        query?: { users?: { missing?: string; invalid?: string; editcount?: number; registration?: string }[] };
      };
      const usr = d.query?.users?.[0];
      if (!usr || 'missing' in usr || 'invalid' in usr) {
        return { platform: 'Wikipedia (en)', category: 'Community', url, status: 'not-found', detail: 'No account' };
      }
      return {
        platform: 'Wikipedia (en)',
        category: 'Community',
        url,
        status: 'found',
        detail: `${usr.editcount ?? 0} edits${usr.registration ? ` · ${usr.registration.slice(0, 10)}` : ''}`,
      };
    },
    async () => {
      const url = `https://lichess.org/@/${enc}`;
      const r = await fetchWithTimeout(`https://lichess.org/api/user/${enc}`, {}, 6000);
      if (r.status === 404) return { platform: 'Lichess', category: 'Community', url, status: 'not-found', detail: '404 Not Found' };
      if (!r.ok) return { platform: 'Lichess', category: 'Community', url, status: 'error', detail: `HTTP ${r.status}` };
      const d = (await r.json()) as { username?: string; count?: { all?: number } };
      return {
        platform: 'Lichess',
        category: 'Community',
        url,
        status: 'found',
        detail: `${d.username || u} · ${d.count?.all ?? 0} games`,
      };
    },
  ];

  const settled = await Promise.allSettled(checks.map((fn) => fn()));
  return settled.map((s, idx) =>
    s.status === 'fulfilled'
      ? s.value
      : {
          platform: `Check #${idx + 1}`,
          category: 'Community',
          url: '',
          status: 'error',
          detail: s.reason instanceof Error ? s.reason.message : 'Timeout / blocked',
        }
  );
}

// ============================================================================
// 9. EMAIL INTELLIGENCE (Mailcheck.ai + Kickbox + Live DoH + Gravatar)
// ============================================================================

export interface LiveEmailIntel {
  email: string;
  local: string;
  domain: string;
  roleBased: boolean;
  disposable: boolean;
  spam: boolean | null;
  publicProvider: boolean | null;
  domainAgeDays: number | null;
  mxRecords: { priority?: number; host: string }[];
  nullMx: boolean;
  spfRecord: string | null;
  spfAnalysis: SpfAnalysis | null;
  dmarcRecord: string | null;
  dmarcPolicy: string;
  mtaSts: string | null;
  gravatar: { found: boolean; displayName?: string; profileUrl?: string; avatarUrl?: string };
  deliverabilityScore: number;
  sources: string[];
}

const ROLE_ALIASES = new Set([
  'admin', 'administrator', 'info', 'support', 'sales', 'contact', 'security', 'secops',
  'abuse', 'postmaster', 'hostmaster', 'webmaster', 'noreply', 'no-reply', 'billing',
  'finance', 'hr', 'jobs', 'legal', 'privacy', 'hello', 'team', 'ops', 'root',
]);

export async function fetchEmailIntelligence(rawEmail: string): Promise<LiveEmailIntel> {
  const email = rawEmail.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ApiError('Email Intel', 'Invalid email address syntax.');
  }
  const [local, domain] = email.split('@');
  const emailSha256 = await sha256Hex(email);
  const sources: string[] = [];

  const [mxRes, txtRes, dmarcRes, stsRes, mcRes, kbRes, gravRes] = await Promise.allSettled([
    queryDoHWithFailover(domain, 'MX'),
    queryDoHWithFailover(domain, 'TXT'),
    queryDoHWithFailover(`_dmarc.${domain}`, 'TXT'),
    queryDoHWithFailover(`_mta-sts.${domain}`, 'TXT'),
    fetchWithTimeout(`https://api.mailcheck.ai/domain/${encodeURIComponent(domain)}`, {}, 6500).then((r) =>
      r.ok ? r.json() : null
    ),
    fetchWithTimeout(`https://open.kickbox.com/v1/disposable/${encodeURIComponent(domain)}`, {}, 5000).then((r) =>
      r.ok ? r.json() : null
    ),
    fetchWithTimeout(`https://api.gravatar.com/v3/profiles/${emailSha256}`, {}, 5000).then((r) =>
      r.ok ? r.json() : null
    ),
  ]);

  const mxRecords =
    mxRes.status === 'fulfilled'
      ? mxRes.value.records
          .filter((r) => r.type === 'MX')
          .sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0))
          .map((r) => ({ priority: r.priority, host: r.value }))
      : [];
  if (mxRes.status === 'fulfilled') sources.push(`${mxRes.value.provider} DoH`);

  const nullMx = mxRecords.length === 1 && (mxRecords[0].host === '' || mxRecords[0].host === '.');
  const spfRecord =
    txtRes.status === 'fulfilled'
      ? txtRes.value.records.find((r) => r.value.toLowerCase().startsWith('v=spf1'))?.value ?? null
      : null;
  const spfAnalysis = spfRecord ? parseSpfRecord(spfRecord) : null;
  const dmarcRecord =
    dmarcRes.status === 'fulfilled'
      ? dmarcRes.value.records.find((r) => r.value.toLowerCase().startsWith('v=dmarc1'))?.value ?? null
      : null;
  const dmarcMatch = dmarcRecord?.match(/\bp=([a-z]+)/i);
  const dmarcPolicy = dmarcMatch ? dmarcMatch[1].toLowerCase() : 'none (missing)';
  const mtaSts =
    stsRes.status === 'fulfilled'
      ? stsRes.value.records.find((r) => r.value.toLowerCase().startsWith('v=stsv1'))?.value ?? null
      : null;

  let disposable = false;
  let spam: boolean | null = null;
  let publicProvider: boolean | null = null;
  let domainAgeDays: number | null = null;

  if (mcRes.status === 'fulfilled' && mcRes.value) {
    const mc = mcRes.value as {
      disposable?: boolean;
      spam?: boolean;
      public_domain?: boolean;
      domain_age_in_days?: number;
    };
    if (typeof mc.disposable === 'boolean') disposable = mc.disposable;
    if (typeof mc.spam === 'boolean') spam = mc.spam;
    if (typeof mc.public_domain === 'boolean') publicProvider = mc.public_domain;
    if (typeof mc.domain_age_in_days === 'number') domainAgeDays = mc.domain_age_in_days;
    sources.push('Mailcheck.ai');
  }
  if (kbRes.status === 'fulfilled' && kbRes.value) {
    const kb = kbRes.value as { disposable?: boolean };
    if (kb.disposable) disposable = true;
    sources.push('Kickbox');
  }

  let gravatar: LiveEmailIntel['gravatar'] = { found: false };
  if (gravRes.status === 'fulfilled' && gravRes.value) {
    const g = gravRes.value as { display_name?: string; profile_url?: string; avatar_url?: string };
    gravatar = {
      found: true,
      displayName: g.display_name,
      profileUrl: g.profile_url,
      avatarUrl: g.avatar_url,
    };
    sources.push('Gravatar');
  }

  let score = 0;
  if (mxRecords.length > 0 && !nullMx) score += 30;
  if (spfRecord) score += spfAnalysis?.severity === 'ok' ? 25 : spfAnalysis?.severity === 'warn' ? 16 : 5;
  if (dmarcRecord) score += dmarcPolicy === 'reject' ? 25 : dmarcPolicy === 'quarantine' ? 18 : 10;
  if (mtaSts) score += 10;
  if (!disposable && !spam) score += 10;
  if (disposable) score = Math.max(0, score - 40);

  return {
    email,
    local,
    domain,
    roleBased: ROLE_ALIASES.has(local.split('+')[0]),
    disposable,
    spam,
    publicProvider,
    domainAgeDays,
    mxRecords,
    nullMx,
    spfRecord,
    spfAnalysis,
    dmarcRecord,
    dmarcPolicy,
    mtaSts,
    gravatar,
    deliverabilityScore: Math.min(100, score),
    sources: Array.from(new Set(sources)),
  };
}

// ============================================================================
// 10. HIBP PWNED PASSWORDS (Public k-anonymity SHA-1 prefix range lookup)
// ============================================================================

export async function checkPwnedPassword(sha1UpperHex: string): Promise<{
  pwned: boolean;
  count: number;
  prefix: string;
}> {
  const clean = sha1UpperHex.trim().toUpperCase();
  const prefix = clean.slice(0, 5);
  const suffix = clean.slice(5);
  const res = await fetchWithTimeout(
    `https://api.pwnedpasswords.com/range/${prefix}`,
    { headers: { 'Add-Padding': 'true' } },
    7000
  );
  if (!res.ok) {
    throw new ApiError('HIBP Pwned Passwords', `HTTP ${res.status}`, res.status);
  }
  const text = await res.text();
  for (const line of text.split(/\r?\n/)) {
    const [s, c] = line.split(':');
    if (s && s.trim().toUpperCase() === suffix) {
      const count = Number(c?.trim() ?? 0);
      return { pwned: count > 0, count, prefix };
    }
  }
  return { pwned: false, count: 0, prefix };
}

// ============================================================================
// 11. MITRE CVE v5 + GOOGLE OSV.DEV (Public vulnerability databases)
// ============================================================================

export interface LiveCveRecord {
  id: string;
  state: string;
  title: string;
  description: string;
  published: string;
  updated: string;
  assigner: string;
  cvssScore: number | null;
  cvssSeverity: string;
  cvssVector: string;
  cwes: string[];
  affected: { vendor: string; product: string; versions: string }[];
  references: string[];
}

export async function fetchMitreCve(rawId: string): Promise<LiveCveRecord> {
  const id = rawId.trim().toUpperCase();
  if (!/^CVE-\d{4}-\d{4,}$/.test(id)) {
    throw new ApiError('MITRE CVE', 'Enter a valid CVE identifier (e.g. CVE-2021-44228 or CVE-2024-3094).');
  }
  const cacheKey = `cve:${id}`;
  const cached = cacheGet<LiveCveRecord>(cacheKey);
  if (cached) return cached;

  const res = await fetchWithTimeout(
    `https://cveawg.mitre.org/api/cve/${encodeURIComponent(id)}`,
    {},
    9000
  );
  if (res.status === 404) {
    throw new ApiError('MITRE CVE', `${id} was not found in MITRE CVE Services.`, 404);
  }
  if (!res.ok) throw new ApiError('MITRE CVE', `HTTP ${res.status}`, res.status);

  const d = (await res.json()) as {
    cveMetadata?: {
      cveId?: string;
      state?: string;
      datePublished?: string;
      dateUpdated?: string;
      assignerShortName?: string;
    };
    containers?: {
      cna?: {
        title?: string;
        descriptions?: { lang?: string; value?: string }[];
        metrics?: Record<string, { baseScore?: number; baseSeverity?: string; vectorString?: string }>[];
        problemTypes?: { descriptions?: { cweId?: string; description?: string }[] }[];
        affected?: { vendor?: string; product?: string; versions?: { version?: string; lessThan?: string; lessThanOrEqual?: string; status?: string }[] }[];
        references?: { url?: string }[];
      };
      adp?: {
        metrics?: Record<string, { baseScore?: number; baseSeverity?: string; vectorString?: string }>[];
      }[];
    };
  };

  const meta = d.cveMetadata ?? {};
  const cna = d.containers?.cna ?? {};
  const desc =
    cna.descriptions?.find((x) => x.lang?.startsWith('en'))?.value ??
    cna.descriptions?.[0]?.value ??
    'No English description published.';

  let cvssScore: number | null = null;
  let cvssSeverity = 'UNKNOWN';
  let cvssVector = '';
  const allMetrics = [
    ...(cna.metrics ?? []),
    ...((d.containers?.adp ?? []).flatMap((a) => a.metrics ?? [])),
  ];
  for (const m of allMetrics) {
    const obj = m.cvssV4_0 ?? m.cvssV3_1 ?? m.cvssV3_0 ?? m.cvssV2_0;
    if (obj && typeof obj.baseScore === 'number') {
      cvssScore = obj.baseScore;
      cvssSeverity = obj.baseSeverity ?? (cvssScore >= 9 ? 'CRITICAL' : cvssScore >= 7 ? 'HIGH' : cvssScore >= 4 ? 'MEDIUM' : 'LOW');
      cvssVector = obj.vectorString ?? '';
      break;
    }
  }

  const cwes = Array.from(
    new Set(
      (cna.problemTypes ?? [])
        .flatMap((pt) => pt.descriptions ?? [])
        .map((pd) => (pd.cweId ? `${pd.cweId}${pd.description ? ` — ${pd.description}` : ''}` : pd.description ?? ''))
        .filter(Boolean)
    )
  ).slice(0, 6);

  const affected = (cna.affected ?? []).slice(0, 10).map((a) => ({
    vendor: a.vendor ?? '—',
    product: a.product ?? '—',
    versions:
      (a.versions ?? [])
        .slice(0, 3)
        .map((v) =>
          v.lessThan
            ? `${v.version ?? '*'} < ${v.lessThan}`
            : v.lessThanOrEqual
            ? `${v.version ?? '*'} ≤ ${v.lessThanOrEqual}`
            : v.version ?? '*'
        )
        .join(', ') || 'See references',
  }));

  const references = Array.from(
    new Set((cna.references ?? []).map((r) => r.url).filter((u): u is string => Boolean(u)))
  ).slice(0, 12);

  const out: LiveCveRecord = {
    id: meta.cveId ?? id,
    state: meta.state ?? 'PUBLISHED',
    title: cna.title ?? id,
    description: desc,
    published: (meta.datePublished ?? '').slice(0, 10) || '—',
    updated: (meta.dateUpdated ?? '').slice(0, 10) || '—',
    assigner: meta.assignerShortName ?? 'MITRE',
    cvssScore,
    cvssSeverity,
    cvssVector,
    cwes,
    affected,
    references,
  };
  cacheSet(cacheKey, out, 30 * 60_000);
  return out;
}

export interface OsvVulnerability {
  id: string;
  aliases: string[];
  summary: string;
  severity: string;
  published: string;
  fixedVersions: string[];
  references: string[];
}

export const OSV_ECOSYSTEMS = [
  'npm',
  'PyPI',
  'Go',
  'crates.io',
  'Maven',
  'NuGet',
  'Packagist',
  'RubyGems',
  'Debian',
  'Alpine',
] as const;

export async function queryOsvPackage(
  ecosystem: string,
  pkgName: string,
  version?: string
): Promise<OsvVulnerability[]> {
  const name = pkgName.trim();
  if (!name) throw new ApiError('OSV.dev', 'Enter a package name (e.g. lodash, requests, gin).');

  const cacheKey = `osv:${ecosystem}:${name}:${version ?? 'any'}`;
  const cached = cacheGet<OsvVulnerability[]>(cacheKey);
  if (cached) return cached;

  const payload: Record<string, unknown> = {
    package: { name, ecosystem },
    ...(version?.trim() ? { version: version.trim() } : {}),
  };

  const res = await fetchWithTimeout(
    'https://api.osv.dev/v1/query',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    10_000
  );
  if (!res.ok) throw new ApiError('OSV.dev', `HTTP ${res.status}`, res.status);
  const d = (await res.json()) as {
    vulns?: {
      id?: string;
      aliases?: string[];
      summary?: string;
      details?: string;
      published?: string;
      database_specific?: { severity?: string };
      severity?: { type?: string; score?: string }[];
      affected?: { ranges?: { events?: { fixed?: string }[] }[] }[];
      references?: { url?: string }[];
    }[];
  };

  const list: OsvVulnerability[] = (d.vulns ?? []).slice(0, 40).map((v) => {
    const fixed = Array.from(
      new Set(
        (v.affected ?? [])
          .flatMap((a) => a.ranges ?? [])
          .flatMap((r) => r.events ?? [])
          .map((e) => e.fixed)
          .filter((x): x is string => Boolean(x))
      )
    ).slice(0, 4);

    return {
      id: v.id ?? 'OSV',
      aliases: v.aliases ?? [],
      summary: v.summary || v.details?.slice(0, 160) || 'No summary provided.',
      severity: (v.database_specific?.severity || v.severity?.[0]?.type || 'UNKNOWN').toUpperCase(),
      published: (v.published ?? '').slice(0, 10) || '—',
      fixedVersions: fixed,
      references: (v.references ?? []).map((r) => r.url).filter((u): u is string => Boolean(u)).slice(0, 3),
    };
  });
  cacheSet(cacheKey, list, 15 * 60_000);
  return list;
}

// ============================================================================
// 12. LIVE LOOKALIKE DOMAIN DNS CHECK (Real DoH A / NS resolution)
// ============================================================================

export async function verifyDomainResolvesDoH(domain: string): Promise<{
  resolves: boolean;
  ip: string;
  rcode: string;
}> {
  try {
    const res = await queryDoHWithFailover(domain, 'A');
    const a = res.records.find((r) => r.type === 'A' || r.type === 'CNAME');
    if (res.status === 0 && a) {
      return { resolves: true, ip: a.value, rcode: 'NOERROR' };
    }
    if (res.status === 0) {
      const ns = await queryDoHWithFailover(domain, 'NS');
      if (ns.records.length > 0) {
        return { resolves: true, ip: `NS: ${ns.records[0].value}`, rcode: 'NOERROR' };
      }
    }
    return { resolves: false, ip: '—', rcode: res.statusName };
  } catch {
    return { resolves: false, ip: '—', rcode: 'ERROR' };
  }
}
