// Extended 100% local, zero-cost security utilities:
// - Pure-JS SHA-1 (FIPS 180-4) fallback for HIBP k-anonymity on non-HTTPS origins
// - Binary / File MD5, CRC32, SHA-1/256/384/512 + HMAC-SHA256/512
// - Real Web Crypto JWT HMAC (HS256/HS384/HS512) signature verifier
// - Versatile multi-codec (Hex, URL, HTML Entities, Binary, ROT13, Defang/Refang)
// - IPv4 subnet splitter, containment checker, IPv6 expand/compress
// - IOC Extractor (IPv4, IPv6, URLs, Domains, Emails, MD5/SHA1/SHA256, CVEs, AWS keys, JWTs)
// - Extended hash identifier additions + CSPRNG passphrase generator

import { HashAlgorithm, HashCandidate, identifyHash } from '@/lib/security/analyzers';
import { sha256Sync } from '@/lib/security/sha256';

// Pure-JS SHA-1 for environments lacking crypto.subtle
export function sha1Sync(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const len = bytes.length;
  const padded = new Uint8Array((((len + 9) + 63) >> 6) << 6);
  padded.set(bytes);
  padded[len] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor((len * 8) / 0x100000000));
  view.setUint32(padded.length - 4, (len * 8) >>> 0);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;
  const w = new Uint32Array(80);
  const rol = (n: number, c: number) => (n << c) | (n >>> (32 - c));

  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 80; i++) w[i] = rol(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1) >>> 0;

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;

    for (let i = 0; i < 80; i++) {
      let f = 0;
      let k = 0;
      if (i < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }
      const temp = (rol(a, 5) + f + e + k + w[i]) >>> 0;
      e = d;
      d = c;
      c = rol(b, 30) >>> 0;
      b = a;
      a = temp;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }

  return [h0, h1, h2, h3, h4].map((x) => x.toString(16).padStart(8, '0')).join('');
}

export async function sha1Hex(text: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle?.digest) {
    try {
      const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text));
      return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
    } catch {
      // fall through
    }
  }
  return sha1Sync(text);
}

// Byte-level MD5 & CRC32 for offline drag-and-drop file hashing
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32Bytes(bytes: Uint8Array): string {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return ((crc ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0');
}

export function md5Bytes(bytes: Uint8Array): string {
  const len = bytes.length;
  const wordCount = (((len + 8) >>> 6) + 1) * 16;
  const words = new Uint32Array(wordCount);
  for (let i = 0; i < len; i++) words[i >>> 2] |= bytes[i] << ((i % 4) * 8);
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
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  for (let i = 0; i < wordCount; i += 16) {
    let A = a0, B = b0, C = c0, D = d0;
    for (let j = 0; j < 64; j++) {
      const F = j < 16 ? (B & C) | (~B & D) : j < 32 ? (D & B) | (~D & C) : j < 48 ? B ^ C ^ D : C ^ (B | ~D);
      const g = j < 16 ? j : j < 32 ? (5 * j + 1) % 16 : j < 48 ? (3 * j + 5) % 16 : (7 * j) % 16;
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

  const le = (n: number) =>
    [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  return le(a0) + le(b0) + le(c0) + le(d0);
}

export async function computeBytesHash(bytes: Uint8Array, algorithm: HashAlgorithm): Promise<string> {
  if (algorithm === 'MD5') return md5Bytes(bytes);
  if (algorithm === 'CRC32') return crc32Bytes(bytes);
  if (typeof crypto !== 'undefined' && crypto.subtle?.digest) {
    const buf = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(buf).set(bytes);
    const digest = await crypto.subtle.digest(algorithm, buf);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  if (algorithm === 'SHA-256') return sha256Sync(new TextDecoder().decode(bytes));
  if (algorithm === 'SHA-1') return sha1Sync(new TextDecoder().decode(bytes));
  return 'Requires HTTPS / Web Crypto';
}

export async function computeHmac(
  message: string,
  secret: string,
  alg: 'SHA-256' | 'SHA-512' = 'SHA-256'
): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('Web Crypto HMAC requires a secure browser context (HTTPS / localhost).');
  }
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: alg },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
}

// Real Web Crypto JWT HMAC (HS256 / HS384 / HS512) verifier
export async function verifyJwtHmac(
  token: string,
  secret: string
): Promise<{ status: 'valid' | 'invalid' | 'unsupported'; message: string }> {
  const parts = token.trim().split('.');
  if (parts.length !== 3) return { status: 'invalid', message: 'Malformed JWT (expected 3 segments).' };
  let alg = '';
  try {
    const hdrJson = atob(parts[0].replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(parts[0].length / 4) * 4, '='));
    alg = String((JSON.parse(hdrJson) as { alg?: string }).alg ?? '').toUpperCase();
  } catch {
    return { status: 'invalid', message: 'Cannot parse JWT header JSON.' };
  }
  const map: Record<string, 'SHA-256' | 'SHA-384' | 'SHA-512'> = {
    HS256: 'SHA-256',
    HS384: 'SHA-384',
    HS512: 'SHA-512',
  };
  const hashName = map[alg];
  if (!hashName) {
    return {
      status: 'unsupported',
      message: `Local secret check supports HS256/HS384/HS512 (token declares ${alg || 'none'}).`,
    };
  }
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    return { status: 'unsupported', message: 'Web Crypto unavailable on this origin.' };
  }
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: hashName },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(`${parts[0]}.${parts[1]}`));
  const bytes = new Uint8Array(sigBuf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  const computed = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const match = computed === parts[2];
  return match
    ? { status: 'valid', message: `${alg} signature verified — token integrity confirmed.` }
    : { status: 'invalid', message: `${alg} signature mismatch — wrong secret or modified payload.` };
}

// Multi-codec transforms
export type CodecId = 'base64' | 'base64url' | 'url' | 'hex' | 'html' | 'binary' | 'rot13' | 'defang';

export function runCodec(codec: CodecId, mode: 'encode' | 'decode', input: string): string {
  if (!input) return '';
  if (codec === 'url') {
    return mode === 'encode' ? encodeURIComponent(input) : decodeURIComponent(input.replace(/\+/g, ' '));
  }
  if (codec === 'hex') {
    if (mode === 'encode') {
      return Array.from(new TextEncoder().encode(input), (b) => b.toString(16).padStart(2, '0')).join(' ');
    }
    const clean = input.replace(/0x/gi, '').replace(/[^0-9a-fA-F]/g, '');
    if (clean.length % 2 !== 0) throw new Error('Hex string must have an even number of nibbles.');
    const out = new Uint8Array(clean.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    return new TextDecoder('utf-8', { fatal: false }).decode(out);
  }
  if (codec === 'html') {
    if (mode === 'encode') {
      return input
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }
    return input
      .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
  }
  if (codec === 'binary') {
    if (mode === 'encode') {
      return Array.from(new TextEncoder().encode(input), (b) => b.toString(2).padStart(8, '0')).join(' ');
    }
    const clean = input.replace(/[^01]/g, '');
    if (clean.length % 8 !== 0) throw new Error('Binary input length must be a multiple of 8 bits.');
    const bytes = new Uint8Array(clean.length / 8);
    for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(clean.slice(i * 8, i * 8 + 8), 2);
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }
  if (codec === 'rot13') {
    return input.replace(/[a-zA-Z]/g, (c) => {
      const base = c <= 'Z' ? 65 : 97;
      return String.fromCharCode(((c.charCodeAt(0) - base + 13) % 26) + base);
    });
  }
  if (codec === 'defang') {
    return mode === 'encode' ? defangText(input) : refangText(input);
  }
  return input;
}

export function defangText(text: string): string {
  return text
    .replace(/\bhttps:\/\//gi, 'hxxps://')
    .replace(/\bhttp:\/\//gi, 'hxxp://')
    .replace(/\bftp:\/\//gi, 'fxp://')
    .replace(/\./g, '[.]')
    .replace(/@/g, '[@]');
}

export function refangText(text: string): string {
  return text
    .replace(/\bhxxps:\/\//gi, 'https://')
    .replace(/\bhxxp:\/\//gi, 'http://')
    .replace(/\bfxp:\/\//gi, 'ftp://')
    .replace(/\[\.\]|\(\.\)/g, '.')
    .replace(/\[@\]|\(@\)/g, '@')
    .replace(/\[:\]/g, ':');
}

// IPv4 subnet splitter + IP containment + IPv6 expand/compress
function parseIpv4(ip: string): number | null {
  const parts = ip.trim().split('.');
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d+$/.test(p)) return null;
    const o = Number(p);
    if (o < 0 || o > 255) return null;
    n = (n * 256 + o) >>> 0;
  }
  return n;
}

function fmtIpv4(n: number): string {
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}

export function splitSubnet(
  cidr: string,
  newPrefix: number,
  maxBlocks = 16
): { cidr: string; range: string; broadcast: string; usable: number }[] {
  const [ipPart, prefPart] = cidr.trim().split('/');
  const base = parseIpv4(ipPart ?? '');
  const oldPrefix = Number(prefPart ?? 24);
  if (base === null || newPrefix <= oldPrefix || newPrefix > 32) return [];
  const oldMask = oldPrefix === 0 ? 0 : (0xffffffff << (32 - oldPrefix)) >>> 0;
  const net = (base & oldMask) >>> 0;
  const totalBlocks = Math.pow(2, newPrefix - oldPrefix);
  const blockSize = Math.pow(2, 32 - newPrefix);
  const out: { cidr: string; range: string; broadcast: string; usable: number }[] = [];
  const count = Math.min(totalBlocks, maxBlocks);
  for (let i = 0; i < count; i++) {
    const start = (net + i * blockSize) >>> 0;
    const end = (start + blockSize - 1) >>> 0;
    const usable = newPrefix === 32 ? 1 : newPrefix === 31 ? 2 : Math.max(0, blockSize - 2);
    out.push({
      cidr: `${fmtIpv4(start)}/${newPrefix}`,
      range: newPrefix >= 31 ? `${fmtIpv4(start)} – ${fmtIpv4(end)}` : `${fmtIpv4((start + 1) >>> 0)} – ${fmtIpv4((end - 1) >>> 0)}`,
      broadcast: fmtIpv4(end),
      usable,
    });
  }
  return out;
}

export function ipInCidr(testIp: string, cidr: string): boolean | null {
  const [netIp, prefStr] = cidr.trim().split('/');
  const a = parseIpv4(testIp);
  const b = parseIpv4(netIp ?? '');
  const pref = Number(prefStr ?? 24);
  if (a === null || b === null || !Number.isInteger(pref) || pref < 0 || pref > 32) return null;
  const mask = pref === 0 ? 0 : (0xffffffff << (32 - pref)) >>> 0;
  return ((a & mask) >>> 0) === ((b & mask) >>> 0);
}

export function normalizeIpv6(raw: string): { valid: boolean; expanded?: string; compressed?: string; error?: string } {
  const cleaned = raw.trim().split('/')[0].toLowerCase();
  if (!cleaned || !cleaned.includes(':')) return { valid: false, error: 'Enter an IPv6 address containing colons.' };
  const halves = cleaned.split('::');
  if (halves.length > 2) return { valid: false, error: 'Invalid IPv6: multiple "::" compressions.' };
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 0)) {
    return { valid: false, error: 'Invalid IPv6 hextet count.' };
  }
  const full = [...left, ...Array(Math.max(0, missing)).fill('0'), ...right];
  if (!full.every((h) => /^[0-9a-f]{1,4}$/.test(h))) {
    return { valid: false, error: 'Invalid hexadecimal hextet.' };
  }
  const expanded = full.map((h) => h.padStart(4, '0')).join(':');
  const stripped = full.map((h) => h.replace(/^0+/, '') || '0');
  // Find longest run of zeros >= 2
  let bestStart = -1, bestLen = 0, curStart = -1, curLen = 0;
  for (let i = 0; i < 8; i++) {
    if (stripped[i] === '0') {
      if (curStart === -1) curStart = i;
      curLen++;
      if (curLen > bestLen) {
        bestStart = curStart;
        bestLen = curLen;
      }
    } else {
      curStart = -1;
      curLen = 0;
    }
  }
  let compressed = stripped.join(':');
  if (bestLen >= 2) {
    const before = stripped.slice(0, bestStart).join(':');
    const after = stripped.slice(bestStart + bestLen).join(':');
    compressed = `${before}::${after}`;
  }
  return { valid: true, expanded, compressed };
}

// Extended Hash Classifier (wraps identifyHash with 12 extra real-world formats)
export function identifyHashExtended(raw: string): HashCandidate[] {
  const h = raw.trim();
  if (!h) return [];
  const extra: HashCandidate[] = [];

  if (/^\$y\$/.test(h)) {
    extra.push({ name: 'yescrypt ($y$)', confidence: 'HIGH', hashcatMode: 'N/A', johnFormat: 'yescrypt', bits: 'Adaptive', notes: 'Modern default Debian/Ubuntu/Fedora /etc/shadow hash.' });
  }
  if (/^\$P\$[./0-9A-Za-z]{31}$/.test(h) || /^\$H\$[./0-9A-Za-z]{31}$/.test(h)) {
    extra.push({ name: 'phpass (WordPress / phpBB)', confidence: 'HIGH', hashcatMode: '400', johnFormat: 'phpass', bits: '128-bit salted', notes: 'Iterative portable MD5 hash used by WordPress.' });
  }
  if (/^pbkdf2_sha256\$\d+\$/.test(h)) {
    extra.push({ name: 'Django PBKDF2-SHA256', confidence: 'HIGH', hashcatMode: '10000', johnFormat: 'django', bits: '256-bit', notes: 'Standard Django password storage format.' });
  }
  if (/^sha1\$[^$]+\$[a-f0-9]{40}$/i.test(h)) {
    extra.push({ name: 'Django SHA-1 (legacy)', confidence: 'HIGH', hashcatMode: '124', johnFormat: 'django', bits: '160-bit', notes: 'Legacy salted SHA-1 Django format.' });
  }
  if (/^md5[a-f0-9]{32}$/i.test(h)) {
    extra.push({ name: 'PostgreSQL MD5', confidence: 'HIGH', hashcatMode: '12', johnFormat: 'postgres', bits: '128-bit', notes: 'md5(password + username) prefixed with "md5".' });
  }
  if (/^SCRAM-SHA-256\$\d+:/.test(h)) {
    extra.push({ name: 'PostgreSQL SCRAM-SHA-256', confidence: 'HIGH', hashcatMode: '28600', johnFormat: 'pg-scram', bits: '256-bit', notes: 'Modern PostgreSQL salted challenge-response digest.' });
  }
  if (/^\$krb5asrep\$23\$/.test(h)) {
    extra.push({ name: 'Kerberos 5 AS-REP (etype 23)', confidence: 'HIGH', hashcatMode: '18200', johnFormat: 'krb5asrep', bits: 'RC4-HMAC', notes: 'Kerberos AS-REP Roasting ticket hash.' });
  }
  if (/^\$krb5tgs\$23\$/.test(h)) {
    extra.push({ name: 'Kerberos 5 TGS-REP (etype 23)', confidence: 'HIGH', hashcatMode: '13100', johnFormat: 'krb5tgs', bits: 'RC4-HMAC', notes: 'Kerberoasting service ticket hash.' });
  }
  if (/^[^:\s]+::[^:\s]*:[a-f0-9]{16}:[a-f0-9]{32}:[a-f0-9]+$/i.test(h)) {
    extra.push({ name: 'NetNTLMv2', confidence: 'HIGH', hashcatMode: '5600', johnFormat: 'netntlmv2', bits: 'HMAC-MD5', notes: 'Windows network challenge-response authentication hash.' });
  }
  if (/^\$scrypt\$|^scrypt:\d+:\d+:\d+\$/.test(h)) {
    extra.push({ name: 'scrypt', confidence: 'HIGH', hashcatMode: '8900', johnFormat: 'scrypt', bits: 'Memory-hard', notes: 'Werkzeug / standard scrypt salted KDF.' });
  }
  if (/^\$9\$[./0-9A-Za-z]{14}\$[./0-9A-Za-z]{43}$/.test(h)) {
    extra.push({ name: 'Cisco IOS Type 9 (scrypt)', confidence: 'HIGH', hashcatMode: '9300', johnFormat: 'cisco9', bits: '256-bit', notes: 'Cisco IOS scrypt secret hash.' });
  }
  if (/^\{SSHA\}[A-Za-z0-9+/]+=*$/.test(h)) {
    extra.push({ name: 'OpenLDAP SSHA (Salted SHA-1)', confidence: 'HIGH', hashcatMode: '111', johnFormat: 'nsldaps', bits: '160-bit+', notes: 'Base64-encoded SHA-1 + salt LDAP secret.' });
  }
  if (/^sha256:[a-f0-9]{64}$/i.test(h)) {
    extra.push({ name: 'OCI / Docker SHA-256 Digest', confidence: 'HIGH', hashcatMode: '1400', johnFormat: 'raw-sha256', bits: '256-bit', notes: 'Container image or manifest content digest.' });
  }

  return [...extra, ...identifyHash(h)];
}

// IOC Extractor (100% local DFIR / threat triage helper)
export interface ExtractedIocs {
  ipv4: string[];
  urls: string[];
  domains: string[];
  emails: string[];
  cves: string[];
  sha256: string[];
  sha1: string[];
  md5: string[];
  jwts: string[];
  awsKeys: string[];
}

export function extractIocs(raw: string): ExtractedIocs {
  // Refang first so defanged reports like hxxps://evil[.]com are caught seamlessly
  const text = refangText(raw);
  const uniq = (arr: string[]) => Array.from(new Set(arr));

  const urls = uniq(text.match(/\bhttps?:\/\/[^\s"'<>)\]]+/gi) ?? []);
  const emails = uniq((text.match(/\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/g) ?? []).map((e) => e.toLowerCase()));
  const ipv4 = uniq(
    (text.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g) ?? []).filter((ip) =>
      ip.split('.').every((o) => Number(o) <= 255)
    )
  );
  const cves = uniq((text.match(/\bCVE-\d{4}-\d{4,7}\b/gi) ?? []).map((c) => c.toUpperCase()));
  const jwts = uniq(text.match(/\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*\b/g) ?? []);
  const awsKeys = uniq(text.match(/\b(?:AKIA|ASIA|AROA|AIDA)[0-9A-Z]{16}\b/g) ?? []);

  const sha256 = uniq((text.match(/\b[a-fA-F0-9]{64}\b/g) ?? []).map((h) => h.toLowerCase()));
  const sha256Set = new Set(sha256);
  const sha1 = uniq(
    (text.match(/\b[a-fA-F0-9]{40}\b/g) ?? [])
      .map((h) => h.toLowerCase())
      .filter((h) => !Array.from(sha256Set).some((s) => s.includes(h)))
  );
  const md5 = uniq((text.match(/\b[a-fA-F0-9]{32}\b/g) ?? []).map((h) => h.toLowerCase()));

  const fileExts = new Set(['exe', 'dll', 'pdf', 'png', 'jpg', 'jpeg', 'gif', 'svg', 'js', 'ts', 'tsx', 'jsx', 'css', 'json', 'xml', 'txt', 'log', 'zip', 'tar', 'gz', 'iso', 'doc', 'docx', 'xls', 'xlsx', 'py', 'sh', 'md', 'yml', 'yaml', 'env', 'pcap', 'eml', 'csv']);
  const domainMatches = text.match(/\b(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,14}\b/g) ?? [];
  const domains = uniq(
    domainMatches
      .map((d) => d.toLowerCase())
      .filter((d) => {
        const tld = d.split('.').pop() ?? '';
        return !fileExts.has(tld) && !/^\d+\.\d+/.test(d);
      })
  );

  return { ipv4, urls, domains, emails, cves, sha256, sha1, md5, jwts, awsKeys };
}

// Diceware-style offline CSPRNG passphrase generator
const WORDLIST = [
  'amber', 'anchor', 'anvil', 'apex', 'arctic', 'arrow', 'aspen', 'atlas', 'aurora', 'badge',
  'basalt', 'beacon', 'bison', 'blade', 'bolt', 'bramble', 'brass', 'breeze', 'bridge', 'bronze',
  'canyon', 'carbon', 'cedar', 'cipher', 'citadel', 'cobalt', 'comet', 'compass', 'copper', 'coral',
  'crater', 'crest', 'crimson', 'crow', 'crystal', 'current', 'dagger', 'delta', 'drift', 'dune',
  'echo', 'ember', 'falcon', 'fathom', 'fern', 'flint', 'forge', 'frost', 'gale', 'garnet',
  'glacier', 'granite', 'gravel', 'harbor', 'hawk', 'hazel', 'helium', 'horizon', 'hound', 'indigo',
  'iron', 'ivory', 'jackal', 'jade', 'jasper', 'kestrel', 'kindle', 'kinetic', 'lantern', 'larch',
  'laser', 'laurel', 'ledge', 'lichen', 'linden', 'lotus', 'lynx', 'magnet', 'maple', 'marble',
  'matrix', 'meadow', 'mercury', 'mesa', 'meteor', 'mint', 'mirage', 'monolith', 'moss', 'nebula',
  'nickel', 'nimbus', 'north', 'oak', 'obsidian', 'ochre', 'olive', 'onyx', 'opal', 'orbit',
  'osprey', 'otter', 'oxide', 'panther', 'pebble', 'pelican', 'phantom', 'photon', 'pine', 'pioneer',
  'plasma', 'plume', 'polar', 'prism', 'pulse', 'puma', 'quartz', 'quiver', 'radar', 'raven',
  'reef', 'relay', 'ridge', 'ripple', 'river', 'rocket', 'rowan', 'ruby', 'sable', 'saffron',
  'sage', 'salmon', 'sapphire', 'scarab', 'sector', 'sequoia', 'shadow', 'shale', 'shield', 'sierra',
  'signal', 'silver', 'slate', 'solstice', 'sonar', 'spark', 'spruce', 'starling', 'static', 'steel',
  'stone', 'storm', 'strata', 'summit', 'talon', 'tempest', 'thistle', 'thorn', 'thunder', 'timber',
  'titan', 'topaz', 'torch', 'torrent', 'tundra', 'turbine', 'umber', 'valor', 'vector', 'velvet',
  'vertex', 'vesper', 'viper', 'vortex', 'walnut', 'warden', 'willow', 'winter', 'wolf', 'zenith',
];

export function generateDicewarePassphrase(wordCount = 5, sep = '-'): string {
  const buf = new Uint32Array(wordCount + 1);
  crypto.getRandomValues(buf);
  const words = Array.from({ length: wordCount }, (_, i) => WORDLIST[buf[i] % WORDLIST.length]);
  const digit = (buf[wordCount] % 90) + 10;
  return `${words.join(sep)}${sep}${digit}`;
}
