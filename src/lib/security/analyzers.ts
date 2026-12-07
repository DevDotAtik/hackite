// Real client-side cryptographic, encoding, parsing, and network math utilities

import { sha256Sync } from '@/lib/security/sha256';

// Pure-JS RFC 1321 MD5 implementation (UTF-8 aware)
export function md5(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const len = bytes.length;
  const wordCount = (((len + 8) >>> 6) + 1) * 16;
  const words = new Uint32Array(wordCount);

  for (let i = 0; i < len; i++) {
    words[i >>> 2] |= bytes[i] << ((i % 4) * 8);
  }
  words[len >>> 2] |= 0x80 << ((len % 4) * 8);
  const bitLen = len * 8;
  words[wordCount - 2] = bitLen >>> 0;
  words[wordCount - 1] = Math.floor(bitLen / 0x100000000) >>> 0;

  const s = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const K = new Uint32Array(64);
  for (let i = 0; i < 64; i++) {
    K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
  }

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  for (let i = 0; i < wordCount; i += 16) {
    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;

    for (let j = 0; j < 64; j++) {
      let F = 0;
      let g = 0;
      if (j < 16) {
        F = (B & C) | (~B & D);
        g = j;
      } else if (j < 32) {
        F = (D & B) | (~D & C);
        g = (5 * j + 1) % 16;
      } else if (j < 48) {
        F = B ^ C ^ D;
        g = (3 * j + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * j) % 16;
      }
      const sum = (F + A + K[j] + words[i + g]) >>> 0;
      A = D;
      D = C;
      C = B;
      B = (B + ((sum << s[j]) | (sum >>> (32 - s[j])))) >>> 0;
    }

    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const toHexLE = (n: number) =>
    [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');

  return toHexLE(a0) + toHexLE(b0) + toHexLE(c0) + toHexLE(d0);
}

// IEEE 802.3 CRC32
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return ((crc ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0');
}

export type HashAlgorithm = 'MD5' | 'SHA-1' | 'SHA-256' | 'SHA-384' | 'SHA-512' | 'CRC32';

export async function computeHash(input: string, algorithm: HashAlgorithm): Promise<string> {
  if (algorithm === 'MD5') return md5(input);
  if (algorithm === 'CRC32') return crc32(input);
  const data = new TextEncoder().encode(input);
  // Insecure origins have no crypto.subtle — keep SHA-256 working via the pure-JS implementation.
  if (algorithm === 'SHA-256' && !(typeof crypto !== 'undefined' && crypto.subtle)) {
    return sha256Sync(input);
  }
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const digest = await crypto.subtle.digest(algorithm, data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  throw new Error('Web Crypto API unavailable in this browser context.');
}

// UTF-8 safe Base64 encode/decode
export function encodeBase64(input: string, urlSafe = false): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  let encoded = btoa(binary);
  if (urlSafe) {
    encoded = encoded.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  return encoded;
}

export function decodeBase64(input: string): { output: string; byteLength: number; hexPreview: string } {
  let cleaned = input.trim().replace(/\s+/g, '');
  cleaned = cleaned.replace(/-/g, '+').replace(/_/g, '/');
  while (cleaned.length % 4 !== 0) {
    cleaned += '=';
  }
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const output = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  const hexPreview = Array.from(bytes.slice(0, 48))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join(' ');
  return { output, byteLength: bytes.length, hexPreview };
}

// URL Analyzer
export interface UrlIndicator {
  id: string;
  label: string;
  severity: 'pass' | 'warn' | 'alert';
  detail: string;
}

export interface UrlAnalysisResult {
  valid: boolean;
  error?: string;
  normalized: string;
  defanged: string;
  protocol: string;
  username: string;
  password: string;
  hostname: string;
  port: string;
  tld: string;
  subdomains: string[];
  pathname: string;
  search: string;
  hash: string;
  params: { key: string; value: string; suspicious: boolean }[];
  riskScore: number;
  verdict: 'LOW RISK' | 'SUSPICIOUS' | 'HIGH RISK';
  indicators: UrlIndicator[];
}

const SUSPICIOUS_TLDS = new Set([
  'zip', 'mov', 'xyz', 'top', 'gq', 'tk', 'ml', 'cf', 'ga', 'click', 'link', 'work', 'support', 'buzz', 'icu', 'ru',
]);
const BRAND_KEYWORDS = [
  'paypal', 'microsoft', 'office365', 'login', 'okta', 'apple', 'icloud', 'google', 'amazon', 'aws', 'github', 'chase', 'stripe', 'docusign', 'verify', 'signin', 'account-update', 'secure',
];
const REDIRECT_KEYS = ['redirect', 'url', 'next', 'return', 'returnurl', 'goto', 'target', 'dest', 'continue', 'redir', 'out'];

export function analyzeUrl(raw: string): UrlAnalysisResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      valid: false,
      error: 'Enter a URL to inspect.',
      normalized: '',
      defanged: '',
      protocol: '',
      username: '',
      password: '',
      hostname: '',
      port: '',
      tld: '',
      subdomains: [],
      pathname: '',
      search: '',
      hash: '',
      params: [],
      riskScore: 0,
      verdict: 'LOW RISK',
      indicators: [],
    };
  }

  let parsed: URL;
  try {
    const withScheme = /^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`;
    parsed = new URL(withScheme);
  } catch {
    return {
      valid: false,
      error: 'Unable to parse URL structure. Check scheme, brackets, or invalid host characters.',
      normalized: trimmed,
      defanged: trimmed.replace(/^http/i, 'hxxp').replace(/\./g, '[.]'),
      protocol: '',
      username: '',
      password: '',
      hostname: '',
      port: '',
      tld: '',
      subdomains: [],
      pathname: '',
      search: '',
      hash: '',
      params: [],
      riskScore: 0,
      verdict: 'LOW RISK',
      indicators: [],
    };
  }

  const host = parsed.hostname.toLowerCase();
  const isIp = /^(\d{1,3}\.){3}\d{1,3}$/.test(host) || host.startsWith('[');
  const parts = isIp ? [host] : host.split('.');
  const tld = isIp ? 'IP-LITERAL' : parts[parts.length - 1] ?? '';
  const subdomains = !isIp && parts.length > 2 ? parts.slice(0, -2) : [];
  const baseDomain = !isIp && parts.length >= 2 ? parts.slice(-2).join('.') : host;

  const params: { key: string; value: string; suspicious: boolean }[] = [];
  parsed.searchParams.forEach((value, key) => {
    const k = key.toLowerCase();
    const looksLikeUrl = /^https?:\/\//i.test(value) || value.includes('//');
    const isRedir = REDIRECT_KEYS.includes(k) && (looksLikeUrl || value.length > 12);
    const hasScript = /<script|javascript:|onerror=|onload=/i.test(value);
    const hasSql = /(\bunion\b|\bselect\b|\bor\s+1=1\b|--)/i.test(value);
    params.push({ key, value, suspicious: isRedir || hasScript || hasSql });
  });

  const indicators: UrlIndicator[] = [];
  let risk = 0;

  // 1. Transport protocol
  if (parsed.protocol === 'https:') {
    indicators.push({
      id: 'proto',
      label: 'Transport encryption (HTTPS)',
      severity: 'pass',
      detail: 'Uses HTTPS scheme. Note: TLS does not verify domain legitimacy.',
    });
  } else if (parsed.protocol === 'http:') {
    risk += 18;
    indicators.push({
      id: 'proto',
      label: 'Cleartext HTTP scheme',
      severity: 'warn',
      detail: 'Traffic is unencrypted and vulnerable to interception or injection.',
    });
  } else {
    risk += 35;
    indicators.push({
      id: 'proto',
      label: `Non-standard protocol (${parsed.protocol})`,
      severity: 'alert',
      detail: 'Unusual URI scheme detected outside standard web navigation.',
    });
  }

  // 2. Credential userinfo (@ trick)
  if (parsed.username || parsed.password || trimmed.includes('@')) {
    const hasAuth = Boolean(parsed.username || parsed.password);
    if (hasAuth) {
      risk += 35;
      indicators.push({
        id: 'auth',
        label: 'Embedded userinfo (@) authority obfuscation',
        severity: 'alert',
        detail: `Contains "${parsed.username}@" before real destination "${host}". Classic phishing lure.`,
      });
    } else {
      indicators.push({
        id: 'auth',
        label: 'No embedded URL credentials',
        severity: 'pass',
        detail: 'Authority section contains no username/password prefix.',
      });
    }
  } else {
    indicators.push({
      id: 'auth',
      label: 'No embedded URL credentials',
      severity: 'pass',
      detail: 'Authority section contains no "@" host-masking pattern.',
    });
  }

  // 3. Raw IP address host
  if (isIp) {
    risk += 28;
    indicators.push({
      id: 'ip',
      label: 'Raw IP address hostname',
      severity: 'alert',
      detail: `Points directly to ${host} instead of an accountable domain name.`,
    });
  } else {
    indicators.push({
      id: 'ip',
      label: 'Standard DNS hostname',
      severity: 'pass',
      detail: `Resolves via registrable domain "${baseDomain}".`,
    });
  }

  // 4. Punycode / IDN homograph
  if (host.includes('xn--')) {
    risk += 30;
    indicators.push({
      id: 'punycode',
      label: 'Punycode / IDN encoding detected (xn--)',
      severity: 'alert',
      detail: 'Internationalized domain may mask Unicode lookalike characters (homograph risk).',
    });
  } else {
    indicators.push({
      id: 'punycode',
      label: 'No Punycode (IDN) obfuscation',
      severity: 'pass',
      detail: 'Pure ASCII hostname without xn-- prefix.',
    });
  }

  // 5. Subdomain depth
  if (subdomains.length >= 3) {
    risk += 20;
    indicators.push({
      id: 'subdepth',
      label: `Excessive subdomain nesting (${subdomains.length} levels)`,
      severity: 'alert',
      detail: `Deep prefix "${subdomains.join('.')}" may push the real domain out of view on mobile.`,
    });
  } else if (subdomains.length === 2) {
    risk += 8;
    indicators.push({
      id: 'subdepth',
      label: 'Multi-level subdomain structure',
      severity: 'warn',
      detail: `Verify "${baseDomain}" is the intended parent organization.`,
    });
  } else {
    indicators.push({
      id: 'subdepth',
      label: 'Normal subdomain depth',
      severity: 'pass',
      detail: subdomains.length ? `Single subdomain: "${subdomains[0]}".` : 'Apex domain with no subdomain prefix.',
    });
  }

  // 6. TLD risk
  if (!isIp && SUSPICIOUS_TLDS.has(tld)) {
    risk += 16;
    indicators.push({
      id: 'tld',
      label: `Elevated-abuse TLD (.${tld})`,
      severity: 'warn',
      detail: `The .${tld} namespace frequently appears in disposable phishing campaigns.`,
    });
  } else {
    indicators.push({
      id: 'tld',
      label: `Top-level domain (.${tld})`,
      severity: 'pass',
      detail: 'Not flagged on the elevated-abuse disposable TLD list.',
    });
  }

  // 7. Brand / lure keywords in subdomain or path
  const subAndPath = `${subdomains.join('.')}${parsed.pathname}`.toLowerCase();
  const matchedBrands = BRAND_KEYWORDS.filter(
    (kw) => subAndPath.includes(kw) && !baseDomain.startsWith(`${kw}.`)
  );
  if (matchedBrands.length >= 2) {
    risk += 26;
    indicators.push({
      id: 'brand',
      label: `Multiple lure keywords (${matchedBrands.slice(0, 3).join(', ')})`,
      severity: 'alert',
      detail: `Auth/brand terms appear outside apex domain "${baseDomain}".`,
    });
  } else if (matchedBrands.length === 1) {
    risk += 10;
    indicators.push({
      id: 'brand',
      label: `Auth/brand keyword detected ("${matchedBrands[0]}")`,
      severity: 'warn',
      detail: `Confirm "${baseDomain}" is genuinely affiliated with this service.`,
    });
  } else {
    indicators.push({
      id: 'brand',
      label: 'No deceptive brand-lure keywords',
      severity: 'pass',
      detail: 'Subdomain and path contain no common impersonation strings.',
    });
  }

  // 8. Suspicious query parameters / open redirects
  const badParams = params.filter((p) => p.suspicious);
  if (badParams.length > 0) {
    risk += 20;
    indicators.push({
      id: 'params',
      label: `Suspicious query parameters (${badParams.map((p) => p.key).join(', ')})`,
      severity: 'warn',
      detail: 'Possible open-redirect chain or injection payload inside query string.',
    });
  } else {
    indicators.push({
      id: 'params',
      label: 'Clean query parameters',
      severity: 'pass',
      detail: params.length ? `${params.length} parameter(s) parsed with no redirect chains.` : 'No query string present.',
    });
  }

  // 9. Non-standard port
  if (parsed.port && !['80', '443'].includes(parsed.port)) {
    risk += 12;
    indicators.push({
      id: 'port',
      label: `Non-standard port (:${parsed.port})`,
      severity: 'warn',
      detail: 'Legitimate consumer portals rarely expose login forms on alternate ports.',
    });
  }

  // 10. Excessive length / percent encoding
  const pctMatches = trimmed.match(/%[0-9a-fA-F]{2}/g) ?? [];
  if (trimmed.length > 140 || pctMatches.length >= 6) {
    risk += 12;
    indicators.push({
      id: 'obfusc',
      label: `Length / encoding complexity (${trimmed.length} chars, ${pctMatches.length} encoded bytes)`,
      severity: 'warn',
      detail: 'Long or heavily percent-encoded URLs can obscure malicious targets.',
    });
  }

  // 11. Hyphen density
  const hyphenCount = (host.match(/-/g) ?? []).length;
  if (hyphenCount >= 3) {
    risk += 12;
    indicators.push({
      id: 'hyphens',
      label: `High hyphen count in host (${hyphenCount})`,
      severity: 'warn',
      detail: 'Compound hyphenated domains are common in lookalike infrastructure.',
    });
  }

  // 12. Executable / double extension download
  if (/\.(pdf|docx?|xlsx?)\.(exe|scr|js|vbs|zip|iso|msi|bat)$/i.test(parsed.pathname)) {
    risk += 35;
    indicators.push({
      id: 'ext',
      label: 'Double-extension executable masquerade',
      severity: 'alert',
      detail: 'Path mimics a document name while delivering an executable extension.',
    });
  }

  const clamped = Math.min(100, risk);
  const verdict = clamped >= 55 ? 'HIGH RISK' : clamped >= 25 ? 'SUSPICIOUS' : 'LOW RISK';
  const defanged = parsed.href
    .replace(/^https:/i, 'hxxps:')
    .replace(/^http:/i, 'hxxp:')
    .replace(parsed.hostname, parsed.hostname.replace(/\./g, '[.]'));

  return {
    valid: true,
    normalized: parsed.href,
    defanged,
    protocol: parsed.protocol.replace(':', ''),
    username: parsed.username,
    password: parsed.password,
    hostname: parsed.hostname,
    port: parsed.port || (parsed.protocol === 'https:' ? '443 (default)' : parsed.protocol === 'http:' ? '80 (default)' : 'none'),
    tld,
    subdomains,
    pathname: parsed.pathname || '/',
    search: parsed.search,
    hash: parsed.hash,
    params,
    riskScore: clamped,
    verdict,
    indicators,
  };
}

// IPv4 CIDR Calculator
export interface SubnetInfo {
  valid: boolean;
  error?: string;
  inputIp: string;
  prefix: number;
  network: string;
  broadcast: string;
  firstHost: string;
  lastHost: string;
  subnetMask: string;
  wildcardMask: string;
  totalAddresses: number;
  usableHosts: number;
  ipClass: string;
  scope: string;
  binaryIp: string;
  binaryMask: string;
  binaryNetwork: string;
}

function ipToInt(ip: string): number | null {
  const parts = ip.trim().split('.');
  if (parts.length !== 4) return null;
  let acc = 0;
  for (const p of parts) {
    if (!/^\d+$/.test(p)) return null;
    const n = Number(p);
    if (n < 0 || n > 255) return null;
    acc = (acc * 256 + n) >>> 0;
  }
  return acc;
}

function intToIp(n: number): string {
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}

function intToBinary(n: number): string {
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
    .map((o) => o.toString(2).padStart(8, '0'))
    .join('.');
}

export function calculateSubnet(cidrInput: string): SubnetInfo {
  const cleaned = cidrInput.trim();
  const [ipPart, prefixPart] = cleaned.split('/');
  const ipInt = ipToInt(ipPart ?? '');
  const prefix = prefixPart === undefined ? 24 : Number(prefixPart);

  if (ipInt === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) {
    return {
      valid: false,
      error: 'Enter a valid IPv4 CIDR notation (e.g. 10.14.22.5/24 or 192.168.1.0/26).',
      inputIp: '',
      prefix: 0,
      network: '',
      broadcast: '',
      firstHost: '',
      lastHost: '',
      subnetMask: '',
      wildcardMask: '',
      totalAddresses: 0,
      usableHosts: 0,
      ipClass: '',
      scope: '',
      binaryIp: '',
      binaryMask: '',
      binaryNetwork: '',
    };
  }

  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const wildcard = (~mask) >>> 0;
  const network = (ipInt & mask) >>> 0;
  const broadcast = (network | wildcard) >>> 0;
  const totalAddresses = Math.pow(2, 32 - prefix);
  const usableHosts = prefix === 32 ? 1 : prefix === 31 ? 2 : Math.max(0, totalAddresses - 2);
  const firstHost = prefix >= 31 ? network : (network + 1) >>> 0;
  const lastHost = prefix >= 31 ? broadcast : (broadcast - 1) >>> 0;

  const firstOctet = (ipInt >>> 24) & 255;
  const secondOctet = (ipInt >>> 16) & 255;
  const ipClass =
    firstOctet < 128 ? 'Class A' : firstOctet < 192 ? 'Class B' : firstOctet < 224 ? 'Class C' : firstOctet < 240 ? 'Class D (Multicast)' : 'Class E (Reserved)';

  let scope = 'Public Routable';
  if (firstOctet === 10 || (firstOctet === 172 && secondOctet >= 16 && secondOctet <= 31) || (firstOctet === 192 && secondOctet === 168)) {
    scope = 'RFC 1918 Private';
  } else if (firstOctet === 127) {
    scope = 'Loopback (RFC 1122)';
  } else if (firstOctet === 100 && secondOctet >= 64 && secondOctet <= 127) {
    scope = 'CGNAT Shared (RFC 6598)';
  } else if (firstOctet === 169 && secondOctet === 254) {
    scope = 'Link-Local (APIPA)';
  } else if (firstOctet >= 224) {
    scope = 'Multicast / Reserved';
  }

  return {
    valid: true,
    inputIp: intToIp(ipInt),
    prefix,
    network: intToIp(network),
    broadcast: intToIp(broadcast),
    firstHost: intToIp(firstHost),
    lastHost: intToIp(lastHost),
    subnetMask: intToIp(mask),
    wildcardMask: intToIp(wildcard),
    totalAddresses,
    usableHosts,
    ipClass,
    scope,
    binaryIp: intToBinary(ipInt),
    binaryMask: intToBinary(mask),
    binaryNetwork: intToBinary(network),
  };
}

// Hash Identifier
export interface HashCandidate {
  name: string;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  hashcatMode: string;
  johnFormat: string;
  bits: string;
  notes: string;
}

export function identifyHash(raw: string): HashCandidate[] {
  const h = raw.trim();
  if (!h) return [];

  const matches: HashCandidate[] = [];
  const isHex = /^[a-fA-F0-9]+$/.test(h);

  if (/^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(h)) {
    matches.push({ name: 'bcrypt', confidence: 'HIGH', hashcatMode: '3200', johnFormat: 'bcrypt', bits: '184-bit', notes: 'Blowfish-based salted adaptive KDF.' });
  }
  if (/^\$argon2(i|d|id)\$v=\d+\$/.test(h)) {
    matches.push({ name: 'Argon2', confidence: 'HIGH', hashcatMode: 'N/A (custom)', johnFormat: 'argon2', bits: 'Variable', notes: 'Memory-hard modern password hashing scheme.' });
  }
  if (/^\$6\$/.test(h)) {
    matches.push({ name: 'SHA-512 crypt ($6$)', confidence: 'HIGH', hashcatMode: '1800', johnFormat: 'sha512crypt', bits: '512-bit', notes: 'Standard Linux /etc/shadow password hash.' });
  }
  if (/^\$5\$/.test(h)) {
    matches.push({ name: 'SHA-256 crypt ($5$)', confidence: 'HIGH', hashcatMode: '7400', johnFormat: 'sha256crypt', bits: '256-bit', notes: 'Unix SHA-256 salted shadow format.' });
  }
  if (/^\$1\$/.test(h)) {
    matches.push({ name: 'MD5 crypt ($1$)', confidence: 'HIGH', hashcatMode: '500', johnFormat: 'md5crypt', bits: '128-bit', notes: 'Legacy Unix MD5 salted shadow hash.' });
  }
  if (/^\*[a-fA-F0-9]{40}$/.test(h)) {
    matches.push({ name: 'MySQL 4.1+ / SHA1(SHA1)', confidence: 'HIGH', hashcatMode: '300', johnFormat: 'mysql-sha1', bits: '160-bit', notes: 'Double SHA-1 prefixed with asterisk.' });
  }
  if (/^eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/.test(h)) {
    matches.push({ name: 'JWT (Not a raw hash)', confidence: 'HIGH', hashcatMode: '16500', johnFormat: 'HMAC-SHA256', bits: 'Signed token', notes: 'Open this inside the JWT Inspector tool to decode claims.' });
  }

  if (isHex) {
    if (h.length === 8) {
      matches.push({ name: 'CRC32 / Adler-32', confidence: 'MEDIUM', hashcatMode: '11500', johnFormat: 'crc32', bits: '32-bit', notes: 'Non-cryptographic integrity checksum.' });
    } else if (h.length === 32) {
      matches.push({ name: 'MD5', confidence: 'HIGH', hashcatMode: '0', johnFormat: 'raw-md5', bits: '128-bit', notes: 'Legacy fast digest; cryptographically broken for collision resistance.' });
      matches.push({ name: 'NTLM', confidence: 'MEDIUM', hashcatMode: '1000', johnFormat: 'nt', bits: '128-bit', notes: 'Windows MD4(UTF-16LE(pass)) format shares identical 32-hex layout.' });
      matches.push({ name: 'MD4', confidence: 'LOW', hashcatMode: '900', johnFormat: 'raw-md4', bits: '128-bit', notes: 'Predecessor to MD5.' });
    } else if (h.length === 40) {
      matches.push({ name: 'SHA-1', confidence: 'HIGH', hashcatMode: '100', johnFormat: 'raw-sha1', bits: '160-bit', notes: 'Deprecated for signatures; common in Git commits.' });
      matches.push({ name: 'RIPEMD-160', confidence: 'LOW', hashcatMode: '6000', johnFormat: 'ripemd-160', bits: '160-bit', notes: 'Same 40-hex output length as SHA-1.' });
    } else if (h.length === 56) {
      matches.push({ name: 'SHA-224', confidence: 'HIGH', hashcatMode: '1300', johnFormat: 'raw-sha224', bits: '224-bit', notes: 'Truncated member of SHA-2 family.' });
    } else if (h.length === 64) {
      matches.push({ name: 'SHA-256', confidence: 'HIGH', hashcatMode: '1400', johnFormat: 'raw-sha256', bits: '256-bit', notes: 'Standard SHA-2 cryptographic digest.' });
      matches.push({ name: 'SHA3-256 / Keccak-256', confidence: 'MEDIUM', hashcatMode: '17400', johnFormat: 'raw-sha3', bits: '256-bit', notes: 'Identical 64-hex output length.' });
      matches.push({ name: 'BLAKE2s-256', confidence: 'LOW', hashcatMode: '600', johnFormat: 'blake2', bits: '256-bit', notes: 'High-speed modern cryptographic hash.' });
    } else if (h.length === 96) {
      matches.push({ name: 'SHA-384', confidence: 'HIGH', hashcatMode: '10800', johnFormat: 'raw-sha384', bits: '384-bit', notes: 'Truncated SHA-512 variant.' });
    } else if (h.length === 128) {
      matches.push({ name: 'SHA-512', confidence: 'HIGH', hashcatMode: '1700', johnFormat: 'raw-sha512', bits: '512-bit', notes: 'High-security SHA-2 family digest.' });
      matches.push({ name: 'Whirlpool', confidence: 'LOW', hashcatMode: '6100', johnFormat: 'whirlpool', bits: '512-bit', notes: 'Same 128-hex length as SHA-512.' });
    }
  }

  return matches;
}

// JWT Decoder
export interface DecodedJwt {
  valid: boolean;
  error?: string;
  header?: Record<string, unknown>;
  payload?: Record<string, unknown>;
  signature?: string;
  warnings: { level: 'alert' | 'warn' | 'ok'; text: string }[];
}

export function decodeJwt(token: string): DecodedJwt {
  const parts = token.trim().split('.');
  if (parts.length !== 3) {
    return { valid: false, error: 'JWT must contain exactly 3 dot-separated segments (header.payload.signature).', warnings: [] };
  }
  try {
    const header = JSON.parse(decodeBase64(parts[0]).output) as Record<string, unknown>;
    const payload = JSON.parse(decodeBase64(parts[1]).output) as Record<string, unknown>;
    const signature = parts[2];
    const warnings: { level: 'alert' | 'warn' | 'ok'; text: string }[] = [];

    const alg = String(header.alg ?? '').toUpperCase();
    if (alg === 'NONE' || !alg) {
      warnings.push({ level: 'alert', text: 'Unsigned token (alg: none). Never accept in production auth verification.' });
    } else if (alg.startsWith('HS')) {
      warnings.push({ level: 'warn', text: `Symmetric HMAC algorithm (${alg}). Ensure strong secret entropy & avoid RS→HS confusion.` });
    } else {
      warnings.push({ level: 'ok', text: `Asymmetric signing algorithm declared (${alg}).` });
    }

    if (!signature) {
      warnings.push({ level: 'alert', text: 'Signature segment is empty.' });
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof payload.exp === 'number') {
      if (payload.exp < nowSec) {
        warnings.push({ level: 'warn', text: `Token expired at ${new Date(payload.exp * 1000).toISOString()}.` });
      } else {
        const hrs = Math.round((payload.exp - nowSec) / 3600);
        warnings.push({ level: 'ok', text: `Expires in ~${hrs}h (${new Date(payload.exp * 1000).toISOString()}).` });
      }
    } else {
      warnings.push({ level: 'warn', text: 'Missing expiration (exp) claim — non-expiring bearer tokens increase hijack impact.' });
    }

    if (payload.role === 'admin' || payload.admin === true) {
      warnings.push({ level: 'warn', text: 'Privileged claim detected inside token payload (signature must be enforced server-side).' });
    }

    return { valid: true, header, payload, signature, warnings };
  } catch {
    return { valid: false, error: 'Failed to Base64URL-decode or parse JSON inside header/payload.', warnings: [] };
  }
}

// Password strength estimator (100% local)
export interface PasswordAnalysis {
  length: number;
  poolSize: number;
  entropyBits: number;
  score: number; // 0-4
  label: string;
  offlineCrack: string;
  onlineCrack: string;
  hasLower: boolean;
  hasUpper: boolean;
  hasDigit: boolean;
  hasSymbol: boolean;
  notes: string[];
}

function formatDuration(seconds: number): string {
  if (seconds < 1) return 'Instant (<1 sec)';
  if (seconds < 60) return `${Math.round(seconds)} seconds`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} minutes`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} hours`;
  if (seconds < 31536000) return `${Math.round(seconds / 86400)} days`;
  const years = seconds / 31536000;
  if (years < 1000) return `${Math.round(years)} years`;
  if (years < 1e6) return `${(years / 1000).toFixed(1)}k years`;
  if (years < 1e9) return `${(years / 1e6).toFixed(1)}M years`;
  return 'Centuries (1B+ yrs)';
}

export function analyzePassword(pw: string): PasswordAnalysis {
  const hasLower = /[a-z]/.test(pw);
  const hasUpper = /[A-Z]/.test(pw);
  const hasDigit = /\d/.test(pw);
  const hasSymbol = /[^a-zA-Z0-9]/.test(pw);

  let poolSize = 0;
  if (hasLower) poolSize += 26;
  if (hasUpper) poolSize += 26;
  if (hasDigit) poolSize += 10;
  if (hasSymbol) poolSize += 33;

  const notes: string[] = [];
  let penalty = 0;

  if (/(.)\1{2,}/.test(pw)) {
    penalty += 12;
    notes.push('Repeated consecutive characters reduce effective entropy.');
  }
  if (/1234|abcd|qwerty|password|admin|welcome|letmein|hackite|blackops|2024|2025|2026/i.test(pw)) {
    penalty += 22;
    notes.push('Contains a common keyboard sequence, year, or dictionary word.');
  }
  if (pw.length > 0 && pw.length < 12) {
    notes.push('NIST/OWASP recommend at least 12–16 characters for operator accounts.');
  }
  if (pw.length >= 16 && hasLower && hasUpper && hasDigit && hasSymbol && penalty === 0) {
    notes.push('Strong length and balanced character distribution.');
  }

  const rawEntropy = pw.length > 0 && poolSize > 0 ? pw.length * Math.log2(poolSize) : 0;
  const entropyBits = Math.max(0, Math.round((rawEntropy - penalty) * 10) / 10);

  const guesses = Math.pow(2, entropyBits);
  const offlineCrack = formatDuration(guesses / 1e10); // 10B guesses/s fast GPU array
  const onlineCrack = formatDuration(guesses / 100); // 100/s throttled

  let score = 0;
  let label = 'EMPTY';
  if (pw.length > 0) {
    if (entropyBits < 32) { score = 1; label = 'CRITICAL'; }
    else if (entropyBits < 52) { score = 2; label = 'WEAK'; }
    else if (entropyBits < 72) { score = 3; label = 'MODERATE'; }
    else { score = 4; label = 'STRONG'; }
  }

  return {
    length: pw.length,
    poolSize,
    entropyBits,
    score,
    label,
    offlineCrack: pw ? offlineCrack : '—',
    onlineCrack: pw ? onlineCrack : '—',
    hasLower,
    hasUpper,
    hasDigit,
    hasSymbol,
    notes,
  };
}

// Lookalike Domain Generator (defensive monitoring — verified via live DoH)
export interface LookalikeVariant {
  domain: string;
  technique: string;
  risk: 'HIGH' | 'MEDIUM' | 'LOW';
  status: 'UNCHECKED' | 'RESOLVES' | 'NXDOMAIN' | 'ERROR';
  ip?: string;
}

export function generateLookalikes(rawDomain: string): LookalikeVariant[] {
  const clean = rawDomain.trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0].replace(/^www\./, '');
  const parts = clean.split('.');
  if (parts.length < 2 || !parts[0]) return [];

  const label = parts[0];
  const tld = parts.slice(1).join('.');
  const out: { domain: string; technique: string; risk: 'HIGH' | 'MEDIUM' | 'LOW' }[] = [];
  const seen = new Set<string>([clean]);

  const push = (d: string, technique: string, risk: 'HIGH' | 'MEDIUM' | 'LOW') => {
    if (d && !seen.has(d)) {
      seen.add(d);
      out.push({ domain: d, technique, risk });
    }
  };

  // Homoglyphs / visual confusables
  const glyphs: Record<string, string[]> = {
    o: ['0'],
    l: ['1', 'i'],
    i: ['1', 'l'],
    e: ['3'],
    m: ['rn'],
    w: ['vv'],
    a: ['4'],
    s: ['5'],
  };
  for (let i = 0; i < label.length; i++) {
    const ch = label[i];
    if (glyphs[ch]) {
      for (const rep of glyphs[ch]) {
        push(`${label.slice(0, i)}${rep}${label.slice(i + 1)}.${tld}`, 'Homoglyph / Confusable', 'HIGH');
      }
    }
  }

  // Omission
  if (label.length > 4) {
    push(`${label.slice(0, 1)}${label.slice(2)}.${tld}`, 'Character Omission', 'MEDIUM');
    push(`${label.slice(0, label.length - 2)}${label.slice(label.length - 1)}.${tld}`, 'Character Omission', 'MEDIUM');
  }

  // Transposition
  for (let i = 0; i < Math.min(label.length - 1, 3); i++) {
    if (label[i] !== label[i + 1]) {
      push(`${label.slice(0, i)}${label[i + 1]}${label[i]}${label.slice(i + 2)}.${tld}`, 'Transposition', 'MEDIUM');
    }
  }

  // Lure hyphenation
  for (const suffix of ['login', 'secure', 'auth', 'portal', 'support']) {
    push(`${label}-${suffix}.${tld}`, 'Combo-squatting', 'HIGH');
  }

  // TLD swaps
  for (const altTld of ['com', 'net', 'org', 'co', 'io', 'security', 'xyz', 'app']) {
    if (altTld !== tld) {
      push(`${label}.${altTld}`, 'TLD Swap', altTld === 'co' || altTld === 'com' ? 'HIGH' : 'LOW');
    }
  }

  return out.slice(0, 20).map((v) => ({ ...v, status: 'UNCHECKED' as const }));
}

// Email Header Parser (local SMTP trace)
export interface ParsedEmailHeaders {
  from: string;
  to: string;
  subject: string;
  date: string;
  returnPath: string;
  replyTo: string;
  messageId: string;
  spf: 'PASS' | 'FAIL' | 'SOFTFAIL' | 'UNKNOWN';
  dkim: 'PASS' | 'FAIL' | 'UNKNOWN';
  dmarc: 'PASS' | 'FAIL' | 'UNKNOWN';
  hops: { index: number; from: string; by: string; raw: string }[];
  flags: { severity: 'pass' | 'warn' | 'alert'; label: string; detail: string }[];
  allHeaders: { name: string; value: string }[];
}

export function parseEmailHeaders(raw: string): ParsedEmailHeaders {
  const unfolded = raw.replace(/\r?\n([ \t]+)/g, ' ');
  const lines = unfolded.split(/\r?\n/).filter((l) => l.trim().includes(':'));
  const allHeaders = lines.map((line) => {
    const idx = line.indexOf(':');
    return {
      name: line.slice(0, idx).trim(),
      value: line.slice(idx + 1).trim(),
    };
  });

  const get = (name: string) =>
    allHeaders.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? '—';

  const from = get('From');
  const to = get('To');
  const subject = get('Subject');
  const date = get('Date');
  const returnPath = get('Return-Path');
  const replyTo = get('Reply-To');
  const messageId = get('Message-ID');

  const authBlob = allHeaders
    .filter((h) => ['authentication-results', 'received-spf', 'arc-authentication-results'].includes(h.name.toLowerCase()))
    .map((h) => h.value.toLowerCase())
    .join(' ');

  const spf = authBlob.includes('spf=pass') || authBlob.startsWith('pass')
    ? 'PASS'
    : authBlob.includes('spf=softfail') || authBlob.includes('softfail')
    ? 'SOFTFAIL'
    : authBlob.includes('spf=fail') || authBlob.includes('fail')
    ? 'FAIL'
    : 'UNKNOWN';

  const dkim = authBlob.includes('dkim=pass')
    ? 'PASS'
    : authBlob.includes('dkim=fail')
    ? 'FAIL'
    : 'UNKNOWN';

  const dmarc = authBlob.includes('dmarc=pass')
    ? 'PASS'
    : authBlob.includes('dmarc=fail')
    ? 'FAIL'
    : 'UNKNOWN';

  const hops = allHeaders
    .filter((h) => h.name.toLowerCase() === 'received')
    .reverse()
    .map((h, i) => {
      const fromMatch = h.value.match(/from\s+([^\s;()]+)/i);
      const byMatch = h.value.match(/by\s+([^\s;()]+)/i);
      return {
        index: i + 1,
        from: fromMatch?.[1] ?? 'unknown-relay',
        by: byMatch?.[1] ?? 'destination-mx',
        raw: h.value,
      };
    });

  const extractDomain = (val: string) => {
    const m = val.match(/@([a-zA-Z0-9.-]+)/);
    return m?.[1]?.toLowerCase() ?? '';
  };

  const fromDom = extractDomain(from);
  const rpDom = extractDomain(returnPath);
  const rtDom = extractDomain(replyTo);

  const flags: { severity: 'pass' | 'warn' | 'alert'; label: string; detail: string }[] = [];

  if (spf === 'PASS' && dkim === 'PASS' && dmarc === 'PASS') {
    flags.push({ severity: 'pass', label: 'SPF, DKIM & DMARC aligned', detail: 'All three primary SMTP sender checks report PASS.' });
  } else {
    if (spf === 'FAIL' || spf === 'SOFTFAIL') {
      flags.push({ severity: 'alert', label: `SPF verdict: ${spf}`, detail: 'Originating relay IP is not explicitly authorized by the sender domain.' });
    }
    if (dkim === 'FAIL') {
      flags.push({ severity: 'alert', label: 'DKIM signature verification failed', detail: 'Message body/headers may have been altered in transit or spoofed.' });
    }
    if (dmarc === 'FAIL') {
      flags.push({ severity: 'alert', label: 'DMARC alignment failed', detail: 'Header From domain did not align with authenticated SPF/DKIM domains.' });
    }
  }

  if (fromDom && rpDom && fromDom !== rpDom) {
    flags.push({
      severity: 'warn',
      label: 'From / Return-Path domain mismatch',
      detail: `From uses "${fromDom}" while envelope Return-Path points to "${rpDom}".`,
    });
  } else if (fromDom && rpDom) {
    flags.push({ severity: 'pass', label: 'Envelope matches From domain', detail: `Both aligned to "${fromDom}".` });
  }

  if (fromDom && rtDom && fromDom !== rtDom) {
    flags.push({
      severity: 'alert',
      label: 'Reply-To redirects outside sender domain',
      detail: `Replies route to "${rtDom}" instead of "${fromDom}". Common BEC indicator.`,
    });
  }

  return { from, to, subject, date, returnPath, replyTo, messageId, spf, dkim, dmarc, hops, flags, allHeaders };
}
