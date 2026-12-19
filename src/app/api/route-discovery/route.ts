import dns from 'node:dns/promises';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { findApiRoutes } from '@/lib/routeDiscovery/engine.js';
import { requireAdminApiAuth } from '@/lib/auth/adminAuth';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 120;

function isPublicAddress(address: string): boolean {
  if (net.isIPv4(address)) {
    const [a, b] = address.split('.').map(Number);
    return !(
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 0) || (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19 || b === 51)) ||
      (a === 203 && b === 0)
    );
  }

  if (net.isIPv6(address)) {
    const first = parseInt(address.split(':')[0] || '0', 16);
    return first >= 0x2000 && first <= 0x3fff && !address.toLowerCase().startsWith('2001:db8:');
  }
  return false;
}

async function assertPublicTarget(raw: unknown): Promise<string> {
  if (typeof raw !== 'string' || raw.length > 2048) throw new Error('Enter a valid public domain or URL.');
  const value = raw.trim();
  const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : `https://${value}`);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Only public HTTP or HTTPS URLs without credentials are supported.');
  }
  if (url.port && !['80', '443'].includes(url.port)) throw new Error('Only standard HTTP and HTTPS ports are supported.');
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) {
    throw new Error('Private and local network targets are blocked.');
  }
  const addresses = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
    throw new Error('The target must resolve only to public IP addresses.');
  }
  url.hash = '';
  url.search = '';
  return url.href;
}

export async function POST(request: Request) {
  const auth = await requireAdminApiAuth();
  if (!auth.ok) return auth.response;

  let body: { target?: unknown; authorized?: unknown; sitemapOnly?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }
  if (body.authorized !== true) {
    return NextResponse.json({ error: 'Confirm that you own the target or have written permission to test it.' }, { status: 400 });
  }

  let target: string;
  try {
    target = await assertPublicTarget(body.target);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Invalid target.' }, { status: 400 });
  }

  const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hackite-route-discovery-'));
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 110_000);
  try {
    const report = await findApiRoutes(target, {
      outputDir,
      signal: controller.signal,
      timeoutMs: 6000,
      maxBodyBytes: 16 * 1024,
      maxSitemapBytes: 2 * 1024 * 1024,
      maxSitemaps: 10,
      maxSitemapUrls: 300,
      maxSitemapProbes: 100,
      maxWordlistRoutes: 100,
      nestedDepth: 1,
      maxNestedRoutes: 50,
      maxCandidates: 500,
      requestsPerSecond: 2,
      concurrency: 1,
      ...(body.sitemapOnly === true ? { skipRouteScan: true } : {}),
    });
    return NextResponse.json({
      report: {
        target: report.target,
        durationMs: report.durationMs,
        stoppedReason: report.stoppedReason,
        requests: report.requests,
        counts: report.counts,
        sitemaps: report.sitemaps,
        sitemapRoutes: report.sitemapRoutes,
        routes: report.routes,
      },
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Discovery failed.' }, { status: 502 });
  } finally {
    clearTimeout(timeout);
    await fs.rm(outputDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
