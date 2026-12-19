#!/usr/bin/env node

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const DEFAULT_ROUTES = [
  'health', 'status', 'version', 'users', 'products', 'auth/login',
  'auth/profile', 'login', 'profile', 'docs', 'openapi.json', 'swagger.json',
];

const DEFAULTS = {
  concurrency: 4,
  requestsPerSecond: 5,
  timeoutMs: 8000,
  maxBodyBytes: 64 * 1024,
  maxSitemapBytes: 5 * 1024 * 1024,
  maxSitemaps: 20,
  maxSitemapUrls: 5000,
  maxSitemapProbes: 300,
  maxWordlistRoutes: 1000,
  discoverSitemaps: true,
  probeSitemapRoutes: true,
  detectSoft404: true,
  extractNested: true,
  nestedDepth: 2,
  maxNestedRoutes: 200,
  maxCandidates: 3000,
  skipRouteScan: false,
  rateLimitStopAfter: 3,
  maxConsecutiveErrors: 5,
  pathPrefixes: ['', '/api', '/api/v1', '/api/v2', '/v1'],
  sitemapPaths: [
    '/sitemap.xml', '/sitemap_index.xml', '/sitemap-index.xml',
    '/sitemap/sitemap.xml', '/sitemap/index.xml', '/sitemaps/sitemap.xml',
    '/wp-sitemap.xml', '/sitemap1.xml', '/sitemap-0.xml', '/sitemap.xml.gz',
  ],
  wordlistPath: path.join(__dirname, 'routes.txt'),
  outputDir: null,
  signal: null,
  userAgent: 'api-route-finder/1.0 (authorized, rate-limited discovery)',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');
const round = (n) => Math.round(n * 10) / 10;

function normalizeContentType(value) {
  return String(value || '').split(';')[0].trim().toLowerCase();
}

function isHtmlType(type) {
  return type === 'text/html' || type === 'application/xhtml+xml';
}

function isTextType(type) {
  return !type || type.startsWith('text/') || /(json|xml|javascript|x-www-form-urlencoded|graphql)/.test(type);
}

function parseTarget(input) {
  if (typeof input !== 'string' || !input.trim()) throw new TypeError('An API domain is required.');
  let raw = input.trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `https://${raw}`;
  const url = new URL(raw);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new TypeError('Only http and https targets are supported.');
  if (url.username || url.password) throw new TypeError('Credentials are not allowed in the target URL.');
  url.hash = '';
  url.search = '';
  let basePath = url.pathname.replace(/\/+$/, '');
  if (basePath === '/') basePath = '';
  return { input, origin: url.origin, basePath, baseUrl: url.origin + basePath };
}

function normalizePrefix(prefix) {
  const value = String(prefix || '').trim();
  if (!value || value === '/') return '';
  return `/${value.replace(/^\/+|\/+$/g, '')}`;
}

function effectivePrefixes(target, options) {
  if (target.basePath) return [''];
  return [...new Set(options.pathPrefixes.map(normalizePrefix))];
}

function resolveOptions(options) {
  const resolved = { ...DEFAULTS, ...(options || {}) };
  resolved.requestsPerSecond = clamp(Number(resolved.requestsPerSecond) || DEFAULTS.requestsPerSecond, 0.5, 20);
  resolved.concurrency = clamp(Math.floor(Number(resolved.concurrency) || DEFAULTS.concurrency), 1, 20);
  resolved.timeoutMs = clamp(Number(resolved.timeoutMs) || DEFAULTS.timeoutMs, 1000, 60000);
  resolved.maxBodyBytes = clamp(Number(resolved.maxBodyBytes) || DEFAULTS.maxBodyBytes, 1024, 1024 * 1024);
  resolved.maxSitemapBytes = clamp(Number(resolved.maxSitemapBytes) || DEFAULTS.maxSitemapBytes, 1024, 25 * 1024 * 1024);
  resolved.maxSitemaps = clamp(Number(resolved.maxSitemaps) || DEFAULTS.maxSitemaps, 1, 100);
  resolved.maxSitemapUrls = clamp(Number(resolved.maxSitemapUrls) || DEFAULTS.maxSitemapUrls, 1, 50000);
  resolved.maxSitemapProbes = clamp(Number(resolved.maxSitemapProbes) || DEFAULTS.maxSitemapProbes, 0, 5000);
  resolved.maxWordlistRoutes = clamp(Number(resolved.maxWordlistRoutes) || DEFAULTS.maxWordlistRoutes, 1, 5000);
  resolved.nestedDepth = clamp(resolved.nestedDepth === undefined ? DEFAULTS.nestedDepth : Number(resolved.nestedDepth), 0, 5);
  resolved.maxNestedRoutes = clamp(resolved.maxNestedRoutes === undefined ? DEFAULTS.maxNestedRoutes : Number(resolved.maxNestedRoutes), 0, 5000);
  resolved.maxCandidates = clamp(Number(resolved.maxCandidates) || DEFAULTS.maxCandidates, 1, 20000);
  resolved.rateLimitStopAfter = clamp(Number(resolved.rateLimitStopAfter) || DEFAULTS.rateLimitStopAfter, 1, 20);
  resolved.maxConsecutiveErrors = clamp(Number(resolved.maxConsecutiveErrors) || DEFAULTS.maxConsecutiveErrors, 1, 50);
  if (!Array.isArray(resolved.pathPrefixes)) resolved.pathPrefixes = DEFAULTS.pathPrefixes;
  if (!Array.isArray(resolved.sitemapPaths)) resolved.sitemapPaths = DEFAULTS.sitemapPaths;
  resolved.wordlistPath = path.resolve(String(resolved.wordlistPath));
  if (resolved.outputDir) resolved.outputDir = path.resolve(String(resolved.outputDir));
  return resolved;
}

class RateLimiter {
  constructor(requestsPerSecond) {
    this.interval = 1000 / requestsPerSecond;
    this.nextAt = 0;
    this.pausedUntil = 0;
  }
  async wait() {
    const now = Date.now();
    const startAt = Math.max(now, this.nextAt, this.pausedUntil);
    this.nextAt = startAt + this.interval;
    if (startAt > now) await sleep(startAt - now);
  }
  pause(milliseconds) {
    this.pausedUntil = Math.max(this.pausedUntil, Date.now() + milliseconds);
  }
}

function createJsonlLogger(file) {
  const stream = fs.createWriteStream(file, { flags: 'a', encoding: 'utf8' });
  let streamError = null;
  stream.on('error', (error) => { streamError = error; });
  async function write(event, data = {}) {
    if (streamError) throw streamError;
    const line = `${JSON.stringify({ ts: new Date().toISOString(), event, ...data })}\n`;
    if (!stream.write(line)) {
      await new Promise((resolve, reject) => {
        const onDrain = () => { cleanup(); resolve(); };
        const onError = (error) => { cleanup(); reject(error); };
        const cleanup = () => { stream.off('drain', onDrain); stream.off('error', onError); };
        stream.once('drain', onDrain);
        stream.once('error', onError);
      });
    }
  }
  async function close() {
    await new Promise((resolve, reject) => stream.end((error) => error ? reject(error) : resolve()));
  }
  return { write, close };
}

async function readBodyLimited(response, maxBytes) {
  if (!response.body) return { buffer: Buffer.alloc(0), bytes: 0, truncated: false };
  const reader = response.body.getReader();
  const chunks = [];
  let bytes = 0;
  let truncated = false;
  try {
    while (bytes < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
      const remaining = maxBytes - bytes;
      if (chunk.length > remaining) {
        chunks.push(chunk.subarray(0, remaining));
        bytes += remaining;
        truncated = true;
        break;
      }
      chunks.push(chunk);
      bytes += chunk.length;
    }
  } catch {
    truncated = true;
  } finally {
    try { await reader.cancel(); } catch { /* already closed */ }
  }
  return { buffer: Buffer.concat(chunks, bytes), bytes, truncated };
}

function createHttpClient({ options, limiter, state, signal, log }) {
  async function request(url, requestOptions = {}) {
    if (signal?.aborted || state.stopReason) {
      return { ok: false, aborted: true, error: state.stopReason || 'Scan aborted.' };
    }
    await limiter.wait();
    if (signal?.aborted || state.stopReason) {
      return { ok: false, aborted: true, error: state.stopReason || 'Scan aborted.' };
    }

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, options.timeoutMs);
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    const startedAt = performance.now();
    state.requests += 1;

    try {
      const response = await fetch(url, {
        method: requestOptions.method || 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'user-agent': options.userAgent,
          accept: requestOptions.accept || 'application/json, text/plain, text/html, application/xml;q=0.9, */*;q=0.8',
          'cache-control': 'no-cache',
          ...(requestOptions.headers || {}),
        },
      });
      const contentType = normalizeContentType(response.headers.get('content-type'));
      const headers = {
        contentType,
        contentLength: response.headers.get('content-length'),
        location: response.headers.get('location'),
        retryAfter: response.headers.get('retry-after'),
        server: response.headers.get('server'),
        poweredBy: response.headers.get('x-powered-by'),
      };
      const body = requestOptions.readBody
        ? await readBodyLimited(response, requestOptions.maxBytes || options.maxBodyBytes)
        : null;
      if (!requestOptions.readBody) {
        try { await response.body?.cancel(); } catch { /* no body */ }
      }
      return {
        ok: true,
        status: response.status,
        headers,
        contentType,
        contentLength: headers.contentLength,
        location: headers.location,
        retryAfter: headers.retryAfter,
        durationMs: round(performance.now() - startedAt),
        body,
        timedOut,
        aborted: false,
      };
    } catch (error) {
      return {
        ok: false,
        aborted: Boolean(signal?.aborted),
        timedOut,
        durationMs: round(performance.now() - startedAt),
        error: timedOut ? 'Request timed out.' : (signal?.aborted ? 'Scan aborted.' : String(error?.message || error)),
      };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  async function logRequest(event, url, result, extra = {}) {
    const entry = {
      url,
      status: result.status ?? null,
      contentType: result.contentType || null,
      contentLength: result.contentLength || null,
      location: result.location || null,
      retryAfter: result.retryAfter || null,
      durationMs: result.durationMs ?? null,
      ...extra,
    };
    if (!result.ok) entry.error = result.error || 'Request failed.';
    if (result.timedOut) entry.timedOut = true;
    await log(event, entry);
  }

  return { request, logRequest, limiter };
}

function decodeXmlEntities(value) {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function parseSitemapXml(xml, sitemapUrl) {
  const isIndex = /<(?:[\w.-]+:)?sitemapindex\b/i.test(xml);
  const isUrlset = /<(?:[\w.-]+:)?urlset\b/i.test(xml);
  if (!isIndex && !isUrlset) return { type: 'invalid', urls: [] };
  const urls = [];
  const pattern = /<(?:[\w.-]+:)?loc\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?loc\s*>/gi;
  for (const match of xml.matchAll(pattern)) {
    const text = decodeXmlEntities(match[1].trim());
    if (!text) continue;
    try { urls.push(new URL(text, sitemapUrl).href); } catch { /* invalid loc */ }
  }
  return { type: isIndex ? 'index' : 'urlset', urls };
}

function decompressBody(buffer, maxBytes) {
  if (!buffer || buffer.length < 2 || buffer[0] !== 0x1f || buffer[1] !== 0x8b) return buffer;
  try {
    return zlib.gunzipSync(buffer, { maxOutputLength: Math.max(maxBytes * 2, 1024 * 1024) });
  } catch {
    return buffer;
  }
}

function getAttribute(tag, name) {
  const match = tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return match ? (match[1] ?? match[2] ?? match[3] ?? '') : '';
}

function extractSitemapLinks(html, baseUrl) {
  const links = new Set();
  for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = match[0];
    if (!/\bsitemap\b/i.test(getAttribute(tag, 'rel'))) continue;
    const href = getAttribute(tag, 'href');
    if (href) {
      try { links.add(new URL(href, baseUrl).href); } catch { /* invalid href */ }
    }
  }
  for (const match of html.matchAll(/<a\b[^>]*>/gi)) {
    const href = getAttribute(match[0], 'href');
    if (href && /sitemap/i.test(href)) {
      try { links.add(new URL(href, baseUrl).href); } catch { /* invalid href */ }
    }
  }
  return [...links];
}

function parseRetryAfter(value) {
  if (!value) return 5000;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return clamp(seconds * 1000, 1000, 60000);
  const date = Date.parse(value);
  if (Number.isFinite(date)) return clamp(date - Date.now(), 1000, 60000);
  return 5000;
}

async function loadWordlist(options, log) {
  try {
    const raw = await fsp.readFile(options.wordlistPath, 'utf8');
    const routes = raw.split(/\r?\n/).map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'))
      .slice(0, options.maxWordlistRoutes);
    if (routes.length) {
      await log('wordlist_loaded', { path: options.wordlistPath, count: routes.length });
      return { routes, source: options.wordlistPath, warning: null };
    }
    await log('wordlist_empty', { path: options.wordlistPath, fallback: true });
    return { routes: DEFAULT_ROUTES, source: 'builtin', warning: 'Wordlist was empty; built-in routes used.' };
  } catch (error) {
    await log('wordlist_error', { path: options.wordlistPath, error: String(error.message || error) });
    return { routes: DEFAULT_ROUTES, source: 'builtin', warning: 'Wordlist could not be read; built-in routes used.' };
  }
}

function normalizeBodyForFingerprint(text, url) {
  const parsed = new URL(url);
  let normalized = String(text).replaceAll(parsed.href, '<URL>');
  normalized = normalized.replaceAll(parsed.origin, '<ORIGIN>');
  normalized = normalized.replace(/\.route-finder-[a-z0-9]+/gi, '<TOKEN>');
  const pathAndSearch = parsed.pathname + parsed.search;
  if (pathAndSearch.length > 1) {
    normalized = normalized.replaceAll(pathAndSearch, '<PATH>');
    const escaped = pathAndSearch.replace(/\//g, '\\/');
    normalized = normalized.replaceAll(escaped, '<PATH>');
  }
  if (parsed.pathname.length > 1) normalized = normalized.replaceAll(parsed.pathname, '<PATH>');
  return normalized;
}

function fingerprintBody(result, url) {
  if (!result.body || result.body.bytes === 0) {
    return { raw: null, normalized: null, bodyBytes: 0, truncated: Boolean(result.body?.truncated) };
  }
  const buffer = result.body.buffer;
  const raw = sha256(buffer);
  let normalized = raw;
  if (isTextType(result.contentType)) {
    normalized = sha256(Buffer.from(normalizeBodyForFingerprint(buffer.toString('utf8'), url)));
  }
  return { raw, normalized, bodyBytes: result.body.bytes, truncated: Boolean(result.body.truncated) };
}

function resolveLocation(baseUrl, location) {
  if (!location) return null;
  try { return new URL(location, baseUrl).href; } catch { return location; }
}

function baselineMatch(result, url, baselines) {
  if (![200, 201, 202, 204, 301, 302, 303, 307, 308, 401, 403].includes(result.status)) return null;
  const fingerprint = fingerprintBody(result, url);
  for (const baseline of baselines) {
    if (baseline.status !== result.status) continue;
    if ((baseline.contentType || '') !== (result.contentType || '')) continue;
    if (result.status >= 300 && result.status < 400) {
      if (resolveLocation(url, result.location) !== baseline.location) continue;
    }
    const exactMatch = Boolean(
      fingerprint.normalized && baseline.fingerprint.normalized &&
      fingerprint.normalized === baseline.fingerprint.normalized
    );
    const rawMatch = Boolean(
      fingerprint.raw && baseline.fingerprint.raw &&
      fingerprint.raw === baseline.fingerprint.raw
    );
    const htmlSameSize = isHtmlType(result.contentType) && fingerprint.bodyBytes > 0 &&
      fingerprint.bodyBytes === baseline.fingerprint.bodyBytes;
    const emptySame = fingerprint.bodyBytes === 0 && baseline.fingerprint.bodyBytes === 0;
    if (exactMatch || rawMatch || htmlSameSize || emptySame) {
      return { baseline, fingerprint };
    }
  }
  return { baseline: null, fingerprint };
}

async function collectBaselines({ target, options, prefixes, client, log, state }) {
  const baselines = [];
  const paths = [];
  for (const prefix of prefixes) {
    const token = crypto.randomBytes(5).toString('hex');
    paths.push(`${target.basePath}${normalizePrefix(prefix)}/.route-finder-${token}`);
  }
  if (target.basePath) {
    paths.push(`/.route-finder-${crypto.randomBytes(5).toString('hex')}`);
  }
  for (const candidatePath of [...new Set(paths)]) {
    if (state.stopReason) break;
    const url = new URL(candidatePath, target.origin).href;
    const result = await client.request(url, { readBody: true, accept: '*/*' });
    await client.logRequest('baseline_request', url, result);
    if (!result.ok) {
      if (result.aborted) break;
      continue;
    }
    if (result.status === 429) {
      state.rateLimitHits += 1;
      client.limiter.pause(parseRetryAfter(result.retryAfter));
      if (state.rateLimitHits >= options.rateLimitStopAfter) {
        state.stopReason = 'rate_limited';
        break;
      }
    }
    const fingerprint = fingerprintBody(result, url);
    const baseline = {
      url,
      status: result.status,
      contentType: result.contentType || null,
      contentLength: result.contentLength || null,
      location: resolveLocation(url, result.location),
      fingerprint,
      bodyBytes: fingerprint.bodyBytes,
    };
    baselines.push(baseline);
    await log('baseline_captured', {
      url, status: baseline.status, contentType: baseline.contentType,
      bodyBytes: baseline.bodyBytes, fingerprint: fingerprint.normalized,
    });
  }
  return baselines;
}

function isSameOrigin(value, origin) {
  try { return new URL(value).origin === origin; } catch { return false; }
}

function isSafeGetPath(pathname) {
  return !/(?:^|\/)(?:logout|signout|delete|remove|destroy|reset|unsubscribe|cancel|revoke|purge|clear|disable|shutdown)(?:[-_.\/]|$)/i.test(pathname);
}

async function discoverSitemaps({ target, options, client, log, state, limiter }) {
  const result = { sitemaps: [], sitemapRoutes: [], skipped: 0, truncated: false };
  if (!options.discoverSitemaps || state.stopReason) return result;

  const candidates = new Map();
  const addCandidate = async (value, source) => {
    let url;
    try { url = new URL(value, target.origin); } catch { return false; }
    if (url.origin !== target.origin) {
      result.skipped += 1;
      await log('sitemap_skipped', { url: url.href, source, reason: 'cross-origin' });
      return false;
    }
    url.hash = '';
    if (!candidates.has(url.href)) candidates.set(url.href, { url: url.href, source });
    return true;
  };

  for (const sitemapPath of options.sitemapPaths) await addCandidate(sitemapPath, 'common');
  if (target.basePath) await addCandidate(`${target.basePath}/sitemap.xml`, 'base-path');

  const robotsUrl = new URL('/robots.txt', target.origin).href;
  const robots = await client.request(robotsUrl, { readBody: true, maxBytes: 256 * 1024, accept: 'text/plain, */*' });
  await client.logRequest('robots_request', robotsUrl, robots);
  if (robots.ok && robots.status >= 200 && robots.status < 300) {
    const text = robots.body.buffer.toString('utf8');
    for (const match of text.matchAll(/^\s*sitemap\s*:\s*(\S+)\s*$/gim)) {
      await addCandidate(match[1], 'robots.txt');
    }
  }
  if (robots.ok && robots.status === 429) {
    state.rateLimitHits += 1;
    limiter.pause(parseRetryAfter(robots.retryAfter));
  }

  const rootUrl = new URL(target.basePath ? `${target.basePath}/` : '/', target.origin).href;
  const root = await client.request(rootUrl, { readBody: true, maxBytes: 1024 * 1024, accept: 'text/html, */*' });
  await client.logRequest('html_sitemap_request', rootUrl, root);
  if (root.ok && root.status >= 200 && root.status < 300 && root.body.bytes > 0) {
    const type = root.contentType || '';
    const bodyStart = root.body.buffer.subarray(0, 128).toString('utf8').trimStart();
    if (isHtmlType(type) || bodyStart.startsWith('<')) {
      const links = extractSitemapLinks(root.body.buffer.toString('utf8'), rootUrl);
      for (const link of links) await addCandidate(link, 'html-link');
      await log('html_sitemap_links', { count: links.length, links });
    }
  }

  const queue = [...candidates.values()];
  const seen = new Set();
  while (queue.length && result.sitemaps.length < options.maxSitemaps) {
    if (state.stopReason || options.signal?.aborted) break;
    const item = queue.shift();
    if (seen.has(item.url)) continue;
    seen.add(item.url);
    const response = await client.request(item.url, {
      readBody: true,
      maxBytes: options.maxSitemapBytes,
      accept: 'application/xml, text/xml, text/plain, */*',
    });
    await client.logRequest('sitemap_request', item.url, response, { source: item.source });
    if (!response.ok) {
      if (response.aborted) break;
      continue;
    }
    if (response.status === 429) {
      state.rateLimitHits += 1;
      limiter.pause(parseRetryAfter(response.retryAfter));
      if (state.rateLimitHits >= options.rateLimitStopAfter) state.stopReason = 'rate_limited';
      continue;
    }
    if (response.status < 200 || response.status >= 300) continue;

    const body = decompressBody(response.body.buffer, options.maxSitemapBytes);
    const parsed = parseSitemapXml(body.toString('utf8'), item.url);
    if (parsed.type === 'invalid') {
      await log('sitemap_invalid', { url: item.url, status: response.status, contentType: response.contentType });
      continue;
    }
    const sitemap = { url: item.url, type: parsed.type, locCount: parsed.urls.length, source: item.source };
    result.sitemaps.push(sitemap);
    await log('sitemap_found', sitemap);

    if (parsed.type === 'index') {
      for (const child of parsed.urls) await addCandidate(child, 'sitemap-index');
      continue;
    }
    for (const loc of parsed.urls) {
      if (!isSameOrigin(loc, target.origin)) {
        result.skipped += 1;
        continue;
      }
      if (result.sitemapRoutes.length >= options.maxSitemapUrls) {
        result.truncated = true;
        break;
      }
      if (!result.sitemapRoutes.some((entry) => entry.url === loc)) {
        result.sitemapRoutes.push({ url: loc, sitemapUrl: item.url });
      }
    }
  }
  if (queue.length) result.truncated = true;
  await log('sitemap_discovery_complete', {
    sitemaps: result.sitemaps.length,
    sitemapRoutes: result.sitemapRoutes.length,
    skipped: result.skipped,
    truncated: result.truncated,
  });
  return result;
}

function joinCandidatePath(basePath, prefix, route) {
  const pieces = [basePath, normalizePrefix(prefix), route]
    .map((piece) => String(piece || '').replace(/^\/+|\/+$/g, ''))
    .filter((piece) => piece && piece !== '/');
  return `/${pieces.join('/')}`;
}

async function buildCandidates({ target, routes, prefixes, sitemapRoutes, options, log }) {
  const candidates = new Map();
  const skipped = [];
  const add = (value, source, label) => {
    let url;
    try { url = new URL(value, target.origin); } catch { skipped.push({ value, reason: 'invalid-url' }); return; }
    if (url.origin !== target.origin) { skipped.push({ value, reason: 'cross-origin' }); return; }
    if (!isSafeGetPath(url.pathname)) { skipped.push({ value, reason: 'unsafe-get-path' }); return; }
    url.hash = '';
    const key = url.pathname + url.search;
    if (!candidates.has(key)) {
      candidates.set(key, { url: url.href, path: key, sources: new Set(), labels: new Set() });
    }
    const candidate = candidates.get(key);
    candidate.sources.add(source);
    if (label) candidate.labels.add(label);
  };

  for (const route of routes) {
    if (/^https?:\/\//i.test(route)) {
      add(route, 'wordlist', route);
    } else if (route.startsWith('/')) {
      add(new URL(route, target.origin).href, 'wordlist', route);
    } else {
      for (const prefix of prefixes) {
        add(new URL(joinCandidatePath(target.basePath, prefix, route), target.origin).href, 'wordlist', route);
      }
    }
  }

  if (options.probeSitemapRoutes) {
    for (const entry of sitemapRoutes) add(entry.url, 'sitemap', entry.sitemapUrl);
  }

  const all = [...candidates.values()].map((candidate) => ({
    ...candidate,
    sources: [...candidate.sources].sort(),
    labels: [...candidate.labels],
  }));
  const wordlistCandidates = all.filter((candidate) => candidate.sources.includes('wordlist'));
  const sitemapOnly = all.filter((candidate) => !candidate.sources.includes('wordlist'));
  const sitemapToProbe = options.probeSitemapRoutes ? sitemapOnly.slice(0, options.maxSitemapProbes) : [];
  const droppedSitemap = sitemapOnly.slice(sitemapToProbe.length);
  if (droppedSitemap.length) {
    await log('sitemap_probe_limit', {
      limit: options.maxSitemapProbes,
      dropped: droppedSitemap.length,
      note: 'Routes are still listed in sitemap-routes.txt.',
    });
  }
  return {
    toProbe: [...wordlistCandidates, ...sitemapToProbe],
    wordlistCount: wordlistCandidates.length,
    sitemapCount: sitemapOnly.length,
    droppedSitemap: droppedSitemap.length,
    skipped,
  };
}

const STATIC_EXTENSIONS = new Set([
  'js', 'mjs', 'cjs', 'css', 'map', 'png', 'jpg', 'jpeg', 'gif', 'svg', 'webp',
  'ico', 'woff', 'woff2', 'ttf', 'otf', 'eot', 'mp4', 'mp3', 'wav', 'pdf',
  'zip', 'gz', 'tar', 'rar', '7z', 'exe', 'dmg', 'bin', 'wasm', 'avif', 'bmp',
]);

function looksLikeRoute(value) {
  if (typeof value !== 'string') return false;
  const text = value.trim();
  if (!text || text.length > 500) return false;
  if (text.startsWith('/')) return true;
  if (/^https?:\/\//i.test(text)) return true;
  return false;
}

function expandPathTemplate(pathname) {
  return pathname
    .replace(/\{[^/{}]+\}/g, '1')
    .replace(/\/:[A-Za-z_][A-Za-z0-9_]*/g, '/1');
}

function extractRoutesFromValue(value, output, depth = 0) {
  if (depth > 6 || output.size >= 100) return;
  if (typeof value === 'string') {
    if (looksLikeRoute(value)) output.add(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) extractRoutesFromValue(item, output, depth + 1);
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      if (looksLikeRoute(key)) output.add(key);
      extractRoutesFromValue(child, output, depth + 1);
    }
  }
}

function extractNestedRoutes(result, candidate, target, options) {
  if (!options.extractNested || candidate.depth >= options.nestedDepth) return [];
  if (!result.ok || result.status < 200 || result.status >= 300) return [];
  if (!result.body || result.body.bytes === 0) return [];
  if (!isTextType(result.contentType)) return [];
  const text = result.body.buffer.toString('utf8');
  if (!text) return [];

  const values = new Set();
  const trimmed = text.trimStart();
  if (result.contentType.includes('json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try { extractRoutesFromValue(JSON.parse(text), values); } catch { /* truncated or non-JSON */ }
  }
  for (const match of text.matchAll(/"((?:\/|https?:\/\/)[^"\\\s<>]{1,500})"/g)) {
    values.add(match[1].replace(/\\\//g, '/'));
  }
  for (const match of text.matchAll(/(?:href|action)\s*=\s*["']([^"']{1,500})["']/gi)) {
    values.add(match[1]);
  }
  for (const match of text.matchAll(/<(?:[\w.-]+:)?loc\b[^>]*>([^<]{1,500})<\/(?:[\w.-]+:)?loc\s*>/gi)) {
    values.add(decodeXmlEntities(match[1].trim()));
  }

  const children = [];
  const seen = new Set();
  for (const value of values) {
    if (children.length >= 100) break;
    let url;
    try { url = new URL(value, candidate.url); } catch { continue; }
    if (url.origin !== target.origin) continue;
    url.hash = '';
    url.search = '';
    let pathname = expandPathTemplate(url.pathname);
    if (!pathname || pathname === '/' || pathname.length > 300) continue;
    if (/[{}]/.test(pathname)) continue;
    if (/\/\.route-finder-[a-z0-9]+/i.test(pathname)) continue;
    if (/\/(?:logout|signout|delete|remove|destroy)(?:\/|$)/i.test(pathname)) continue;
    if (target.basePath && pathname !== target.basePath && !pathname.startsWith(`${target.basePath}/`)) continue;
    const lastSegment = pathname.split('/').pop() || '';
    const extension = lastSegment.includes('.') ? lastSegment.split('.').pop().toLowerCase() : '';
    if (extension && STATIC_EXTENSIONS.has(extension)) continue;
    if (seen.has(pathname) || pathname === candidate.path) continue;
    seen.add(pathname);
    children.push({
      url: `${target.origin}${pathname}`,
      path: pathname,
      sources: ['nested'],
      labels: [candidate.url],
      depth: candidate.depth + 1,
      parentUrl: candidate.url,
    });
  }
  return children;
}

function classifyRoute(result, url, baselines) {
  if (!result.ok) return 'error';
  if (result.status === 404 || result.status === 410) return 'not_found';
  if (result.status === 429) return 'rate_limited';
  const matched = baselineMatch(result, url, baselines);
  if (matched?.baseline) {
    if (result.status >= 200 && result.status < 300) return 'soft_404';
    if (result.status >= 300 && result.status < 400) return 'soft_redirect';
    if (result.status === 401 || result.status === 403) return 'unverified_auth_wall';
  }
  if (result.status >= 200 && result.status < 300) return 'active';
  if ([301, 302, 303, 307, 308].includes(result.status)) return 'redirect';
  if (result.status === 401 || result.status === 403) return 'protected';
  if (result.status >= 500 && result.status < 600) return 'server_error';
  if (result.status >= 400 && result.status < 500) return 'exists';
  return 'other';
}

async function probeCandidates({ initialCandidates, target, options, client, log, state, limiter, baselines }) {
  const queue = initialCandidates.map((candidate) => ({ ...candidate, depth: 0, parentUrl: null }));
  const results = [];
  const seenPaths = new Set(queue.map((candidate) => candidate.path));
  let cursor = 0;
  let nestedAdded = 0;
  let nestedCapLogged = false;
  let consecutiveErrors = 0;

  const worker = async () => {
    while (!state.stopReason) {
      if (cursor >= queue.length) break;
      const candidate = queue[cursor];
      cursor += 1;
      const result = await client.request(candidate.url, {
        readBody: true,
        accept: 'application/json, text/plain, text/html, application/xml;q=0.9, */*;q=0.8',
      });

      if (!result.ok) {
        consecutiveErrors += 1;
        const route = {
          url: candidate.url,
          path: candidate.path,
          sources: candidate.sources,
          depth: candidate.depth,
          parentUrl: candidate.parentUrl,
          classification: 'error',
          status: null,
          durationMs: result.durationMs ?? null,
          error: result.error || 'Request failed.',
        };
        results.push(route);
        await log('route_result', route);
        if (result.aborted) break;
        if (consecutiveErrors >= options.maxConsecutiveErrors) {
          state.stopReason = 'too_many_network_errors';
          break;
        }
        continue;
      }
      consecutiveErrors = 0;
      if (result.status === 429) {
        state.rateLimitHits += 1;
        limiter.pause(parseRetryAfter(result.retryAfter));
      }

      const matched = baselineMatch(result, candidate.url, baselines);
      const classification = classifyRoute(result, candidate.url, baselines);
      const fingerprint = matched?.fingerprint || fingerprintBody(result, candidate.url);
      const route = {
        url: candidate.url,
        path: candidate.path,
        sources: candidate.sources,
        depth: candidate.depth,
        parentUrl: candidate.parentUrl,
        status: result.status,
        classification,
        durationMs: result.durationMs,
        contentType: result.contentType || null,
        contentLength: result.contentLength || null,
        location: result.location || null,
        bodyBytes: fingerprint.bodyBytes,
        bodyTruncated: fingerprint.truncated,
        fingerprint: fingerprint.normalized,
        baselineMatch: matched?.baseline?.url || null,
      };
      results.push(route);
      await log('route_result', route);

      if (state.rateLimitHits >= options.rateLimitStopAfter) {
        state.stopReason = 'rate_limited';
        break;
      }
      if (result.status === 429) continue;

      const canAddNested = options.extractNested &&
        candidate.depth < options.nestedDepth &&
        nestedAdded < options.maxNestedRoutes &&
        queue.length < options.maxCandidates;
      if (canAddNested) {
        const children = extractNestedRoutes(result, { ...candidate, depth: candidate.depth }, target, options);
        const addedChildren = [];
        for (const child of children) {
          if (seenPaths.has(child.path)) continue;
          if (nestedAdded >= options.maxNestedRoutes || queue.length >= options.maxCandidates) {
            if (!nestedCapLogged) {
              nestedCapLogged = true;
              await log('nested_limit_reached', {
                nestedAdded,
                queueSize: queue.length,
                maxNestedRoutes: options.maxNestedRoutes,
                maxCandidates: options.maxCandidates,
              });
            }
            break;
          }
          seenPaths.add(child.path);
          nestedAdded += 1;
          queue.push(child);
          addedChildren.push(child.path);
        }
        if (addedChildren.length) {
          await log('nested_routes_discovered', {
            parent: candidate.url,
            count: addedChildren.length,
            routes: addedChildren,
          });
        }
      }
    }
  };

  const workers = Array.from({ length: Math.min(options.concurrency, Math.max(queue.length, 1)) }, () => worker());
  await Promise.all(workers);
  return {
    results,
    nestedAdded,
    initialCandidates: initialCandidates.length,
    queuedCandidates: queue.length,
    unprocessed: Math.max(0, queue.length - results.length),
  };
}

const CONFIRMED_CLASSES = new Set(['active', 'redirect', 'protected', 'exists']);

function summarizeRoutes(results) {
  const sorted = [...results].sort((a, b) => a.path.localeCompare(b.path));
  const groups = {};
  for (const route of sorted) {
    if (!groups[route.classification]) groups[route.classification] = [];
    groups[route.classification].push(route);
  }
  const activeRoutes = groups.active || [];
  const redirectRoutes = groups.redirect || [];
  const protectedRoutes = groups.protected || [];
  const existsRoutes = groups.exists || [];
  const confirmedRoutes = sorted.filter((route) => CONFIRMED_CLASSES.has(route.classification));
  const counts = { total: sorted.length, confirmed: confirmedRoutes.length };
  for (const [name, list] of Object.entries(groups)) counts[name] = list.length;
  return {
    routes: sorted,
    groups,
    activeRoutes,
    redirectRoutes,
    protectedRoutes,
    existsRoutes,
    confirmedRoutes,
    counts,
  };
}

function outputSlug(target) {
  const value = `${target.origin.replace(/^https?:\/\//, '')}${target.basePath}`
    .replace(/[^a-z0-9._-]+/gi, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 100);
  return value || 'scan';
}

function outputPaths(outputDir) {
  return {
    report: path.join(outputDir, 'report.json'),
    log: path.join(outputDir, 'scan.log.jsonl'),
    routes: path.join(outputDir, 'routes.txt'),
    activeRoutes: path.join(outputDir, 'active-routes.txt'),
    confirmedRoutes: path.join(outputDir, 'confirmed-routes.txt'),
    sitemaps: path.join(outputDir, 'sitemaps.txt'),
    sitemapRoutes: path.join(outputDir, 'sitemap-routes.txt'),
  };
}

async function writeTextFile(file, lines) {
  const content = lines.length ? `${lines.join('\n')}\n` : '';
  await fsp.writeFile(file, content, 'utf8');
}

async function writeOutputs({ files, report, summary, sitemaps, sitemapRoutes }) {
  const routeLines = summary.confirmedRoutes.map((route) =>
    `${route.status}\t${route.classification}\t${route.url}\t${route.sources.join(',')}`
  );
  await writeTextFile(files.routes, routeLines);
  await writeTextFile(files.activeRoutes, summary.activeRoutes.map((route) => route.url));
  await writeTextFile(files.confirmedRoutes, summary.confirmedRoutes.map((route) => route.url));
  await writeTextFile(files.sitemaps, sitemaps.map((sitemap) => sitemap.url));
  await writeTextFile(files.sitemapRoutes, sitemapRoutes.map((entry) => entry.url));
  await fsp.writeFile(files.report, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
}

function sanitizedOptions(options) {
  return {
    concurrency: options.concurrency,
    requestsPerSecond: options.requestsPerSecond,
    timeoutMs: options.timeoutMs,
    maxBodyBytes: options.maxBodyBytes,
    maxSitemaps: options.maxSitemaps,
    maxSitemapUrls: options.maxSitemapUrls,
    maxSitemapProbes: options.maxSitemapProbes,
    maxWordlistRoutes: options.maxWordlistRoutes,
    discoverSitemaps: options.discoverSitemaps,
    probeSitemapRoutes: options.probeSitemapRoutes,
    detectSoft404: options.detectSoft404,
    extractNested: options.extractNested,
    nestedDepth: options.nestedDepth,
    maxNestedRoutes: options.maxNestedRoutes,
    maxCandidates: options.maxCandidates,
    skipRouteScan: options.skipRouteScan,
    pathPrefixes: options.pathPrefixes,
    wordlistPath: options.wordlistPath,
  };
}

async function findApiRoutes(input, userOptions = {}) {
  const target = parseTarget(input);
  const options = resolveOptions(userOptions);
  const startedAt = new Date().toISOString();
  const startMs = Date.now();
  const outputDir = options.outputDir || path.join(
    process.cwd(),
    'output',
    `${outputSlug(target)}-${startedAt.replace(/[:.]/g, '-')}`,
  );
  await fsp.mkdir(outputDir, { recursive: true });
  const files = outputPaths(outputDir);
  const logger = createJsonlLogger(files.log);
  const state = { requests: 0, rateLimitHits: 0, stopReason: null };
  if (options.signal?.aborted) state.stopReason = 'aborted';
  options.signal?.addEventListener('abort', () => {
    if (!state.stopReason) state.stopReason = 'aborted';
  }, { once: true });
  const limiter = new RateLimiter(options.requestsPerSecond);
  const client = createHttpClient({ options, limiter, state, signal: options.signal, log: logger.write });

  let wordlist = { routes: DEFAULT_ROUTES, source: 'builtin', warning: null };
  let baselines = [];
  let discovered = { sitemaps: [], sitemapRoutes: [], skipped: 0, truncated: false };
  let candidateInfo = { toProbe: [], wordlistCount: 0, sitemapCount: 0, droppedSitemap: 0, skipped: [] };
  let probeInfo = { results: [], nestedAdded: 0, initialCandidates: 0, queuedCandidates: 0, unprocessed: 0 };
  let fatalError = null;

  await logger.write('scan_start', {
    target,
    outputDir,
    options: sanitizedOptions(options),
  });

  try {
    if (!options.skipRouteScan) wordlist = await loadWordlist(options, logger.write);
    const prefixes = effectivePrefixes(target, options);
    await logger.write('scope_resolved', { origin: target.origin, basePath: target.basePath, prefixes });

    if (!options.skipRouteScan && !state.stopReason && options.detectSoft404) {
      baselines = await collectBaselines({ target, options, prefixes, client, log: logger.write, state });
    }
    if (!state.stopReason) {
      discovered = await discoverSitemaps({ target, options, client, log: logger.write, state, limiter });
    }

    if (options.skipRouteScan) {
      await logger.write('route_scan_skipped', { reason: 'skipRouteScan option' });
    } else if (!state.stopReason) {
      candidateInfo = await buildCandidates({
        target,
        routes: wordlist.routes,
        prefixes,
        sitemapRoutes: discovered.sitemapRoutes,
        options,
        log: logger.write,
      });
      let candidates = candidateInfo.toProbe;
      if (candidates.length > options.maxCandidates) {
        await logger.write('candidate_limit_reached', {
          limit: options.maxCandidates,
          dropped: candidates.length - options.maxCandidates,
        });
        candidateInfo.droppedByLimit = candidates.length - options.maxCandidates;
        candidates = candidates.slice(0, options.maxCandidates);
      }
      await logger.write('probe_start', {
        candidates: candidates.length,
        nestedDepth: options.nestedDepth,
        maxNestedRoutes: options.maxNestedRoutes,
      });
      probeInfo = await probeCandidates({
        initialCandidates: candidates,
        target,
        options,
        client,
        log: logger.write,
        state,
        limiter,
        baselines,
      });
    }
  } catch (error) {
    fatalError = error;
    await logger.write('scan_fatal', { error: String(error?.message || error), stack: String(error?.stack || '') });
  }

  const finishedAt = new Date().toISOString();
  const summary = summarizeRoutes(probeInfo.results);
  const report = {
    target,
    startedAt,
    finishedAt,
    durationMs: Date.now() - startMs,
    stoppedReason: state.stopReason,
    fatalError: fatalError ? String(fatalError.message || fatalError) : null,
    options: sanitizedOptions(options),
    wordlist: { source: wordlist.source, count: wordlist.routes.length, warning: wordlist.warning },
    baselines: baselines.map((baseline) => ({
      url: baseline.url,
      status: baseline.status,
      contentType: baseline.contentType,
      bodyBytes: baseline.bodyBytes,
      fingerprint: baseline.fingerprint.normalized,
      location: baseline.location,
    })),
    candidates: {
      wordlist: candidateInfo.wordlistCount,
      sitemap: candidateInfo.sitemapCount,
      sitemapDropped: candidateInfo.droppedSitemap,
      droppedByLimit: candidateInfo.droppedByLimit || 0,
      initial: probeInfo.initialCandidates,
      queued: probeInfo.queuedCandidates,
      nestedAdded: probeInfo.nestedAdded,
      unprocessed: probeInfo.unprocessed,
      skipped: candidateInfo.skipped,
    },
    requests: state.requests,
    rateLimitHits: state.rateLimitHits,
    sitemaps: discovered.sitemaps,
    sitemapRoutes: discovered.sitemapRoutes,
    counts: {
      ...summary.counts,
      sitemaps: discovered.sitemaps.length,
      sitemapRoutes: discovered.sitemapRoutes.length,
      sitemapSkipped: discovered.skipped,
      sitemapTruncated: discovered.truncated,
      requests: state.requests,
    },
    activeRoutes: summary.activeRoutes,
    redirectRoutes: summary.redirectRoutes,
    protectedRoutes: summary.protectedRoutes,
    existsRoutes: summary.existsRoutes,
    confirmedRoutes: summary.confirmedRoutes,
    routes: summary.routes,
    outputs: files,
  };

  try {
    await writeOutputs({
      files,
      report,
      summary,
      sitemaps: discovered.sitemaps,
      sitemapRoutes: discovered.sitemapRoutes,
    });
    await logger.write('scan_end', {
      counts: report.counts,
      stoppedReason: state.stopReason,
      fatalError: report.fatalError,
      outputs: files,
    });
  } catch (error) {
    fatalError = fatalError || error;
    try { await logger.write('output_error', { error: String(error?.message || error) }); } catch { /* log closed */ }
  } finally {
    await logger.close();
  }

  if (fatalError) throw fatalError;
  return report;
}

async function findSitemaps(input, userOptions = {}) {
  const report = await findApiRoutes(input, { ...userOptions, skipRouteScan: true });
  return {
    target: report.target,
    sitemaps: report.sitemaps,
    sitemapRoutes: report.sitemapRoutes,
    outputs: report.outputs,
    report,
  };
}

function printUsage() {
  console.log(`Usage:
  node api-route-finder.js <api-domain> [options]

Options:
  --out <dir>              Exact output directory
  --rate <n>               Requests per second (default 5, max 20)
  --concurrency <n>        Parallel requests (default 4, max 20)
  --timeout <ms>           Per-request timeout (default 8000)
  --wordlist <file>        Custom route wordlist
  --depth <n>              Nested route extraction depth (default 2)
  --max-nested <n>         Nested route cap (default 200)
  --no-nested              Disable nested route extraction
  --no-sitemap             Disable sitemap discovery
  --no-probe-sitemap       List sitemap routes without probing them
  --sitemap-only           Discover sitemaps without route brute force
  --help                    Show this help

Examples:
  node api-route-finder.js https://api.example.com
  node api-route-finder.js api.example.com --rate 3 --depth 3
  node api-route-finder.js api.example.com --sitemap-only

Only scan systems you own or have written permission to test.`);
}

function parseCliArgs(argv) {
  const options = {};
  let target = null;
  let sitemapOnly = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const nextValue = () => {
      index += 1;
      if (index >= argv.length) throw new Error(`Missing value for ${arg}`);
      return argv[index];
    };
    if (arg === '--help' || arg === '-h') return { help: true };
    else if (arg === '--out' || arg === '--output') options.outputDir = nextValue();
    else if (arg === '--rate') options.requestsPerSecond = Number(nextValue());
    else if (arg === '--concurrency') options.concurrency = Number(nextValue());
    else if (arg === '--timeout') options.timeoutMs = Number(nextValue());
    else if (arg === '--wordlist') options.wordlistPath = nextValue();
    else if (arg === '--depth') options.nestedDepth = Number(nextValue());
    else if (arg === '--max-nested') options.maxNestedRoutes = Number(nextValue());
    else if (arg === '--no-nested') options.extractNested = false;
    else if (arg === '--no-sitemap') options.discoverSitemaps = false;
    else if (arg === '--no-probe-sitemap') options.probeSitemapRoutes = false;
    else if (arg === '--sitemap-only') sitemapOnly = true;
    else if (arg.startsWith('-')) throw new Error(`Unknown option: ${arg}`);
    else if (!target) target = arg;
    else throw new Error(`Unexpected argument: ${arg}`);
  }
  return { target, options, sitemapOnly, help: false };
}

async function main() {
  const parsed = parseCliArgs(process.argv.slice(2));
  if (parsed.help) {
    printUsage();
    return;
  }
  if (!parsed.target) {
    printUsage();
    throw new Error('An API domain is required.');
  }
  const controller = new AbortController();
  const onInterrupt = () => {
    if (controller.signal.aborted) return;
    console.error('\nStopping after in-flight requests...');
    controller.abort();
  };
  process.once('SIGINT', onInterrupt);
  process.once('SIGTERM', onInterrupt);

  console.log('Authorized testing only. This tool sends rate-limited GET requests.');
  console.log(`Target: ${parsed.target}`);
  try {
    const result = parsed.sitemapOnly
      ? await findSitemaps(parsed.target, { ...parsed.options, signal: controller.signal })
      : await findApiRoutes(parsed.target, { ...parsed.options, signal: controller.signal });
    const report = result.report || result;
    console.log(`Requests: ${report.requests}`);
    console.log(`Sitemaps: ${report.sitemaps.length}`);
    if (!parsed.sitemapOnly) {
      console.log(`Active: ${report.counts.active || 0}`);
      console.log(`Protected: ${report.counts.protected || 0}`);
      console.log(`Confirmed: ${report.counts.confirmed || 0}`);
      console.log(`Nested added: ${report.candidates.nestedAdded}`);
    }
    if (report.stoppedReason) console.log(`Stopped: ${report.stoppedReason}`);
    console.log(`Output: ${report.outputs.report}`);
  } finally {
    process.removeListener('SIGINT', onInterrupt);
    process.removeListener('SIGTERM', onInterrupt);
  }
}

export {
  findApiRoutes,
  findApiRoutes as findRoutes,
  findSitemaps,
  parseSitemapXml,
  DEFAULT_ROUTES,
};

export default findApiRoutes;

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`Error: ${error.message || error}`);
    process.exitCode = 1;
  });
}





