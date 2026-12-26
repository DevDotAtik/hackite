import { NextRequest, NextResponse } from 'next/server';
import { requireAdminApiAuth } from '@/lib/auth/adminAuth';
import {
  canonicalYouTubeWatchUrl,
  ensureFfmpegBinary,
  extractYouTubeVideoId,
  formatFriendlyYtDlpError,
  getCachedInspect,
  inspectAndCacheMedia,
  resolveYtDlpCookieArgs,
  signStreamBundle,
  validateMediaUrl,
  type InspectedMediaInfo,
} from '@/lib/mediaDownloader';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

export type MomentMoodPreset =
  | 'funny'
  | 'sad'
  | 'energetic'
  | 'shocking'
  | 'educational'
  | 'motivational'
  | 'gaming'
  | 'custom';

export interface AnalyzedShortClip {
  index: number;
  title: string;
  hook: string;
  startSec: number;
  endSec: number;
  startTime: string;
  endTime: string;
  durationSec: number;
  score: number;
  momentType: string;
  reason: string;
}

const MOMENT_DESCRIPTIONS: Record<MomentMoodPreset, string> = {
  funny:
    'genuinely funny moments, comedic timing, punchlines, laughs, banter, ironic fails, or humorous reactions',
  sad: 'deeply emotional, sad, heartfelt, tear-jerking, vulnerable confessions, or poignant storytelling moments',
  energetic:
    'high-energy hype bursts, fast-paced excitement, cheers, enthusiastic delivery, celebration, or adrenaline peaks',
  shocking:
    'jaw-dropping reveals, unexpected plot twists, dramatic turns, unbelievable surprises, or intense cliffhangers',
  educational:
    'clear mind-blowing insights, concise tutorials, key explanations, surprising facts, or sharp "aha" explanations',
  motivational:
    'powerful inspiring speeches, mindset shifts, emotional breakthroughs, quotable advice, or determined comebacks',
  gaming:
    'clutch plays, insane reactions, boss/round turning points, rage/celebration moments, or highlights',
  custom: 'moments matching the custom focus criteria provided by the user',
};

const GEMINI_INTERACTIONS_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/interactions';

const GEMINI_PROFILES: { model: string; agentic: boolean }[] = [
  { model: 'gemini-3.5-flash-lite', agentic: true },
  { model: 'gemini-helium', agentic: false },
  { model: 'gemini-4-hydrogen', agentic: true },
];

function formatClock(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

interface RawGeminiInteractionResponse {
  id?: string;
  status?: 'in_progress' | 'completed' | 'failed' | 'cancelled' | string;
  error?: { message?: string; code?: number };
  steps?: {
    type?: string;
    content?: { type?: string; text?: string }[];
  }[];
}

interface RawGeminiClipOutput {
  videoSummary?: string;
  clips?: {
    title?: string;
    hook?: string;
    startSec?: number;
    endSec?: number;
    score?: number;
    reason?: string;
  }[];
}

function parseInteractionOutput(data: RawGeminiInteractionResponse): RawGeminiClipOutput {
  const outputTexts: string[] = [];
  for (const step of data.steps || []) {
    if (step.type === 'model_output') {
      for (const block of step.content || []) {
        if (block.type === 'text' && typeof block.text === 'string') {
          outputTexts.push(block.text);
        }
      }
    }
  }

  const joined = outputTexts
    .join('\n')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (!joined) {
    throw new Error('Gemini returned an empty response.');
  }
  return JSON.parse(joined) as RawGeminiClipOutput;
}

function normalizeClips(
  parsed: RawGeminiClipOutput,
  opts: {
    durationSec: number | null;
    count: number;
    minClipSec: number;
    moment: MomentMoodPreset;
  }
): AnalyzedShortClip[] {
  const maxDurationBound =
    opts.durationSec && opts.durationSec > 0 ? Math.floor(opts.durationSec) : null;
  const rawClips = Array.isArray(parsed.clips) ? parsed.clips : [];
  const normalizedClips: AnalyzedShortClip[] = [];

  for (const rawClip of rawClips) {
    let start = Math.max(0, Math.round(Number(rawClip.startSec) || 0));
    let end = Math.max(start + 5, Math.round(Number(rawClip.endSec) || start + opts.minClipSec));

    if (maxDurationBound !== null) {
      if (start >= maxDurationBound - 2) continue;
      end = Math.min(maxDurationBound, end);
      if (end - start < 4) {
        start = Math.max(0, end - Math.min(opts.minClipSec, end));
      }
    }

    if (end <= start) continue;

    normalizedClips.push({
      index: normalizedClips.length + 1,
      title: String(rawClip.title || `Moment #${normalizedClips.length + 1}`).trim(),
      hook: String(rawClip.hook || '').trim(),
      startSec: start,
      endSec: end,
      startTime: formatClock(start),
      endTime: formatClock(end),
      durationSec: end - start,
      score: Math.max(1, Math.min(100, Math.round(Number(rawClip.score) || 85))),
      momentType: opts.moment,
      reason: String(rawClip.reason || '').trim(),
    });
    if (normalizedClips.length >= opts.count) break;
  }
  return normalizedClips;
}

async function startBackgroundGeminiAnalysis(params: {
  apiKey: string;
  youtubeUrl: string;
  moment: MomentMoodPreset;
  customFocus: string;
  count: number;
  minClipSec: number;
  maxClipSec: number;
  pushLog: (msg: string) => void;
}): Promise<{ interaction: RawGeminiInteractionResponse; modelUsed: string }> {
  const moodDesc = MOMENT_DESCRIPTIONS[params.moment] || MOMENT_DESCRIPTIONS.funny;
  const focusLine = params.customFocus.trim()
    ? `Additional user focus: "${params.customFocus.trim()}".`
    : '';

  const prompt = [
    `Analyze this YouTube video and find the top ${params.count} self-contained moments ideal for YouTube Shorts matching: "${params.moment.toUpperCase()}" (${moodDesc}).`,
    focusLine,
    `Rules:`,
    `1. Return UP TO ${params.count} non-overlapping segments ranked by best match.`,
    `2. Each clip duration (endSec - startSec) MUST be ${params.minClipSec} to ${params.maxClipSec} seconds (unless the video is shorter).`,
    `3. startSec and endSec MUST be integer seconds inside the video timeline.`,
    `4. Give each clip a punchy title, 1-sentence hook, score (1-100), and concise reason.`,
  ]
    .filter(Boolean)
    .join('\n');

  let lastErrMsg = 'Gemini API request failed.';

  for (const profile of GEMINI_PROFILES) {
    params.pushLog(
      `Starting Gemini background interaction (model=${profile.model}, agentic=${profile.agentic})`
    );
    try {
      const videoPart: Record<string, unknown> = {
        type: 'video',
        uri: params.youtubeUrl,
        resolution: 'low',
      };
      if (profile.agentic) {
        videoPart.processing = 'agentic';
      }

      const res = await fetch(GEMINI_INTERACTIONS_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': params.apiKey,
        },
        body: JSON.stringify({
          model: profile.model,
          background: true,
          input: [videoPart, { type: 'text', text: prompt }],
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                videoSummary: { type: 'string' },
                clips: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      title: { type: 'string' },
                      hook: { type: 'string' },
                      startSec: { type: 'integer' },
                      endSec: { type: 'integer' },
                      score: { type: 'integer' },
                      reason: { type: 'string' },
                    },
                    required: ['title', 'hook', 'startSec', 'endSec', 'score', 'reason'],
                  },
                },
              },
              required: ['videoSummary', 'clips'],
            },
          },
        }),
        signal: AbortSignal.timeout(20_000),
      });

      const rawText = await res.text();
      if (!res.ok) {
        let errDetail = `HTTP ${res.status}`;
        try {
          const errJson = JSON.parse(rawText) as { error?: { message?: string } };
          if (errJson?.error?.message) errDetail = errJson.error.message;
        } catch {
          if (rawText.trim()) errDetail = rawText.slice(0, 240);
        }
        lastErrMsg = `Gemini (${profile.model}): ${errDetail}`;
        params.pushLog(`Model ${profile.model} error: ${errDetail}`);
        if (/api key|unauthenticated|permission denied/i.test(errDetail)) {
          throw new Error(lastErrMsg);
        }
        continue;
      }

      const data = JSON.parse(rawText) as RawGeminiInteractionResponse;
      if (data.error?.message) {
        lastErrMsg = `Gemini (${profile.model}): ${data.error.message}`;
        params.pushLog(`Model ${profile.model} interaction error: ${data.error.message}`);
        continue;
      }
      if (!data.id) {
        lastErrMsg = `Gemini (${profile.model}) did not return an interaction id.`;
        continue;
      }
      return { interaction: data, modelUsed: profile.model };
    } catch (err) {
      lastErrMsg = err instanceof Error ? err.message : String(err);
      params.pushLog(`Model ${profile.model} exception: ${lastErrMsg}`);
      if (/api key|unauthenticated|permission denied/i.test(lastErrMsg)) {
        throw new Error(lastErrMsg);
      }
    }
  }

  throw new Error(lastErrMsg);
}

async function pollInteractionOnce(
  apiKey: string,
  interactionId: string
): Promise<RawGeminiInteractionResponse> {
  const res = await fetch(`${GEMINI_INTERACTIONS_ENDPOINT}/${encodeURIComponent(interactionId)}`, {
    headers: { 'x-goog-api-key': apiKey },
    signal: AbortSignal.timeout(15_000),
  });
  const rawText = await res.text();
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const errJson = JSON.parse(rawText) as { error?: { message?: string } };
      if (errJson?.error?.message) detail = errJson.error.message;
    } catch {
      // ignore
    }
    throw new Error(`Gemini poll failed: ${detail}`);
  }
  return JSON.parse(rawText) as RawGeminiInteractionResponse;
}

export async function GET(req: NextRequest) {
  const auth = await requireAdminApiAuth();
  if (!auth.ok) return auth.response;

  const interactionId = req.nextUrl.searchParams.get('interactionId')?.trim() || '';
  if (!interactionId) {
    const serverHasKey = Boolean(
      process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim()
    );
    const { source: cookieSource } = resolveYtDlpCookieArgs();
    return NextResponse.json({
      ok: true,
      serverHasKey,
      serverHasCookies: cookieSource !== 'none',
    });
  }

  const headerKey = req.headers.get('x-gemini-api-key')?.trim() || '';
  const envKey =
    process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim() || '';
  const apiKey = headerKey || envKey;
  if (!apiKey) {
    return NextResponse.json({ error: 'Missing Gemini API key.' }, { status: 400 });
  }

  const canonicalUrl = req.nextUrl.searchParams.get('canonicalUrl')?.trim() || '';
  const moment = (req.nextUrl.searchParams.get('moment') || 'funny') as MomentMoodPreset;
  const count = Math.max(1, Math.min(15, Math.round(Number(req.nextUrl.searchParams.get('count')) || 5)));
  const minClipSec = Math.max(
    5,
    Math.min(60, Math.round(Number(req.nextUrl.searchParams.get('minClipSec')) || 15))
  );

  try {
    const interaction = await pollInteractionOnce(apiKey, interactionId);
    if (interaction.status === 'in_progress') {
      return NextResponse.json({ ok: true, status: 'in_progress', interactionId });
    }
    if (interaction.status === 'failed' || interaction.status === 'cancelled') {
      throw new Error(interaction.error?.message || `Gemini job ${interaction.status}`);
    }

    const parsed = parseInteractionOutput(interaction);
    const cached = canonicalUrl ? getCachedInspect(canonicalUrl) : null;
    const clips = normalizeClips(parsed, {
      durationSec: cached?.info.durationSec ?? null,
      count,
      minClipSec,
      moment,
    });

    return NextResponse.json({
      ok: true,
      status: 'completed',
      videoSummary: String(parsed.videoSummary || '').trim(),
      clips,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Poll failed';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdminApiAuth();
  if (!auth.ok) return auth.response;

  let body: {
    url?: string;
    moment?: MomentMoodPreset;
    customFocus?: string;
    count?: number;
    minClipSec?: number;
    maxClipSec?: number;
    apiKey?: string;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  let canonicalUrl: string;
  let videoId: string;
  try {
    const validated = validateMediaUrl(String(body.url || ''));
    const vid = extractYouTubeVideoId(validated);
    const canon = canonicalYouTubeWatchUrl(validated);
    if (!vid || !canon) {
      throw new Error('Please enter a valid public YouTube watch, Shorts, or youtu.be URL.');
    }
    videoId = vid;
    canonicalUrl = canon;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Invalid YouTube URL.' },
      { status: 400 }
    );
  }

  const headerKey = req.headers.get('x-gemini-api-key')?.trim() || '';
  const bodyKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
  const envKey =
    process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim() || '';
  const apiKey = bodyKey || headerKey || envKey;

  if (!apiKey) {
    return NextResponse.json(
      {
        error:
          'Missing Gemini API key. Paste your free Google AI Studio key in the API Key field or set GEMINI_API_KEY on the server.',
        needsApiKey: true,
      },
      { status: 400 }
    );
  }

  const moment: MomentMoodPreset = body.moment || 'funny';
  const customFocus = typeof body.customFocus === 'string' ? body.customFocus.slice(0, 240) : '';
  const count = Math.max(1, Math.min(15, Math.round(Number(body.count) || 5)));
  const minClipSec = Math.max(5, Math.min(60, Math.round(Number(body.minClipSec) || 15)));
  const maxClipSec = Math.max(minClipSec + 5, Math.min(120, Math.round(Number(body.maxClipSec) || 55)));

  const startedAt = Date.now();
  const logs: string[] = [];
  const pushLog = (msg: string) => {
    const line = `[YTShortsAutomation][analyze] ${msg}`;
    logs.push(line);
    console.log(line);
  };

  const cookieOverrideB64 = req.headers.get('x-ytdlp-cookies-b64')?.trim() || null;

  try {
    const [geminiStartOutcome, inspectOutcome] = await Promise.allSettled([
      startBackgroundGeminiAnalysis({
        apiKey,
        youtubeUrl: canonicalUrl,
        moment,
        customFocus,
        count,
        minClipSec,
        maxClipSec,
        pushLog,
      }),
      inspectAndCacheMedia(canonicalUrl, (m) => pushLog(`inspect: ${m}`), cookieOverrideB64),
      ensureFfmpegBinary(),
    ]);

    if (geminiStartOutcome.status === 'rejected') {
      const reason =
        geminiStartOutcome.reason instanceof Error
          ? geminiStartOutcome.reason.message
          : String(geminiStartOutcome.reason);
      throw new Error(reason);
    }

    let { interaction } = geminiStartOutcome.value;
    const { modelUsed } = geminiStartOutcome.value;

    let videoInfo: InspectedMediaInfo | null = null;
    let cacheWarmed = false;
    let streamBundleToken: string | null = null;
    let inspectWarning: string | null = null;
    if (inspectOutcome.status === 'fulfilled') {
      videoInfo = inspectOutcome.value.entry.info;
      streamBundleToken = signStreamBundle(inspectOutcome.value.entry);
      cacheWarmed = true;
    } else {
      const rawWarn =
        inspectOutcome.reason instanceof Error
          ? inspectOutcome.reason.message
          : String(inspectOutcome.reason);
      inspectWarning = formatFriendlyYtDlpError(rawWarn);
      pushLog(`Stream cache pre-warm warning: ${inspectWarning}`);
    }

    const fallbackInfo: InspectedMediaInfo = videoInfo || {
      id: videoId,
      title: `YouTube Video (${videoId})`,
      uploader: 'YouTube',
      platform: 'Youtube',
      webpageUrl: canonicalUrl,
      thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      durationSec: null,
      viewCount: null,
      uploadDate: null,
      isLive: false,
      maxHeight: null,
      formats: [],
      estimatedSizes: {},
      diskFreeBytes: null,
    };

    // Poll inside POST up to ~35s so short/medium videos return in 1 roundtrip,
    // while long videos return status='in_progress' for zero-timeout client polling.
    const pollDeadline = startedAt + 35_000;
    while (interaction.status === 'in_progress' && Date.now() < pollDeadline) {
      await new Promise((r) => setTimeout(r, 1500));
      interaction = await pollInteractionOnce(apiKey, interaction.id!);
    }

    if (interaction.status === 'in_progress') {
      pushLog(`Still processing at ${Date.now() - startedAt}ms; handing interactionId=${interaction.id} to client poll`);
      return NextResponse.json({
        ok: true,
        status: 'in_progress',
        interactionId: interaction.id,
        canonicalUrl,
        videoId,
        modelUsed,
        videoInfo: fallbackInfo,
        streamBundleToken,
        cacheWarmed,
        inspectWarning,
        meta: { elapsedMs: Date.now() - startedAt, logs },
      });
    }

    if (interaction.status === 'failed' || interaction.status === 'cancelled') {
      throw new Error(interaction.error?.message || `Gemini job ${interaction.status}`);
    }

    const parsed = parseInteractionOutput(interaction);
    const clips = normalizeClips(parsed, {
      durationSec: videoInfo?.durationSec ?? null,
      count,
      minClipSec,
      moment,
    });

    const elapsedMs = Date.now() - startedAt;
    pushLog(
      `Done in ${elapsedMs}ms: clips=${clips.length} cacheWarmed=${cacheWarmed} model=${modelUsed}`
    );

    return NextResponse.json({
      ok: true,
      status: 'completed',
      canonicalUrl,
      videoId,
      modelUsed,
      videoSummary: String(parsed.videoSummary || '').trim(),
      videoInfo: fallbackInfo,
      streamBundleToken,
      clips,
      cacheWarmed,
      inspectWarning,
      meta: { elapsedMs, logs },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to analyze YouTube video';
    console.error(`[YTShortsAutomation][analyze] FAILED: ${msg}`);
    return NextResponse.json({ error: msg, logs }, { status: 500 });
  }
}
