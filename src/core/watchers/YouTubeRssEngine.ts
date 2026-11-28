import type { ChannelWatcher, ScheduledJob } from '../../types';
import { getTauriBridge } from '../adapters/web/BrowserBridge.ts';
import { scheduler } from '../scheduler/SchedulerEngine.ts';
import { resolveTemplate } from '../templates/SpintaxEngine.ts';

export const CHANNEL_WATCHERS_KEY = 'auto_messenger_channel_watchers_v1';

const CHANNEL_ID_RE = /^UC[\w-]{20,30}$/;

export interface YouTubeVideoEntry {
  videoId: string;
  title: string;
  published: string;
  publishedTimestamp: number;
  link: string;
  thumbnailUrl: string;
  authorName?: string;
}

export interface ParsedYouTubeFeed {
  channelId: string;
  channelTitle: string;
  avatarUrl?: string;
  entries: YouTubeVideoEntry[];
}

export interface ResolvedChannelMeta {
  channelId: string;
  channelTitle?: string;
  avatarUrl?: string;
}

export interface WatcherTriggerResult {
  watcherId: string;
  triggered: boolean;
  video?: YouTubeVideoEntry;
  scheduledJob?: ScheduledJob;
  comment?: string;
  error?: string;
}

export type TextFetcher = (url: string) => Promise<string>;

function decodeXmlEntities(raw: string): string {
  const withoutCdata = raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  return withoutCdata
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function extractTagText(block: string, tagName: string): string {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'i');
  const m = re.exec(block);
  return m?.[1] ? decodeXmlEntities(m[1]).trim() : '';
}

/**
 * Parses a public YouTube Atom/RSS XML `<feed>` (`https://www.youtube.com/feeds/videos.xml?channel_id=...`)
 * into channel metadata and `<entry>` video items. Works in both Node/Vitest and browser runtimes.
 */
export function parseYouTubeRssXml(xml: string): ParsedYouTubeFeed {
  const firstEntryIdx = xml.search(/<entry[\s>]/i);
  const feedHeader = firstEntryIdx >= 0 ? xml.slice(0, firstEntryIdx) : xml;

  const headerChannelId =
    extractTagText(feedHeader, 'yt:channelId') ||
    (/channel_id=(UC[\w-]+)/i.exec(feedHeader)?.[1] ?? '');
  const headerAuthorName = extractTagText(feedHeader, 'name');
  const headerTitle = extractTagText(feedHeader, 'title') || headerAuthorName || 'YouTube Channel';

  const entries: YouTubeVideoEntry[] = [];
  const entryRegex = /<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi;
  let match: RegExpExecArray | null;

  while ((match = entryRegex.exec(xml)) !== null) {
    const body = match[1] ?? '';
    const videoId =
      extractTagText(body, 'yt:videoId') ||
      (/yt:video:([A-Za-z0-9_-]{11})/.exec(extractTagText(body, 'id'))?.[1] ?? '');
    if (!videoId) continue;

    const title = extractTagText(body, 'title') || `Video ${videoId}`;
    const published = extractTagText(body, 'published') || extractTagText(body, 'updated');
    const parsedTs = published ? Date.parse(published) : Number.NaN;
    const publishedTimestamp = Number.isFinite(parsedTs) ? parsedTs : 0;

    const linkMatch =
      /<link[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["']/i.exec(body) ||
      /<link[^>]*href=["']([^"']+)["']/i.exec(body);
    const link = linkMatch?.[1]
      ? decodeXmlEntities(linkMatch[1])
      : `https://www.youtube.com/watch?v=${videoId}`;

    const thumbMatch = /<media:thumbnail[^>]*url=["']([^"']+)["']/i.exec(body);
    const thumbnailUrl = thumbMatch?.[1]
      ? decodeXmlEntities(thumbMatch[1])
      : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

    const authorName = extractTagText(body, 'name') || headerTitle;

    entries.push({
      videoId,
      title,
      published,
      publishedTimestamp,
      link,
      thumbnailUrl,
      authorName,
    });
  }

  return {
    channelId: headerChannelId,
    channelTitle: headerTitle,
    entries,
  };
}

/** Builds the zero-API public YouTube RSS XML feed URL for a `UC...` channel ID. */
export function buildYouTubeRssUrl(channelId: string): string {
  return `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId.trim())}`;
}

/** Default multi-environment text fetcher (Tauri native curl -> direct fetch -> CORS relay fallback). */
export const defaultYouTubeFetcher: TextFetcher = async (url: string): Promise<string> => {
  const tauri = getTauriBridge();
  if (tauri) {
    try {
      const text = await tauri.invoke<string>('fetch_youtube_feed', { url });
      if (typeof text === 'string' && text.trim().length > 0) return text;
    } catch {
      /* fall through to standard fetch */
    }
  }

  try {
    const res = await fetch(url, { headers: { Accept: 'application/atom+xml,text/xml,text/html,*/*' } });
    if (res.ok) return await res.text();
  } catch {
    /* CORS blocked in browser mode; try read-only CORS proxy */
  }

  const proxyUrl = `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`;
  const fallbackRes = await fetch(proxyUrl);
  if (!fallbackRes.ok) {
    throw new Error(`Unable to fetch YouTube feed (${fallbackRes.status})`);
  }
  return await fallbackRes.text();
};

/**
 * Resolves a YouTube `@handle`, channel URL, or `UC...` channel ID into a canonical `UC...` channel ID
 * (plus optional avatar and title scraped from public OpenGraph metadata when resolving a handle).
 */
export async function resolveYouTubeChannel(
  handleOrUrlOrId: string,
  fetcher: TextFetcher = defaultYouTubeFetcher,
): Promise<ResolvedChannelMeta> {
  const raw = handleOrUrlOrId.trim();
  if (!raw) throw new Error('Enter a YouTube @handle, channel URL, or UC channel ID');

  // 1. Direct UC... channel ID
  if (CHANNEL_ID_RE.test(raw)) {
    return { channelId: raw };
  }

  // 2. Full URL containing /channel/UC... or ?channel_id=UC...
  const directUrlId =
    /youtube\.com\/channel\/(UC[\w-]{20,30})/i.exec(raw)?.[1] ??
    /[?&]channel_id=(UC[\w-]{20,30})/i.exec(raw)?.[1];
  if (directUrlId) {
    return { channelId: directUrlId };
  }

  // 3. Construct public channel URL for @handle or custom URL and extract UC... ID from HTML
  let pageUrl: string;
  if (/^https?:\/\//i.test(raw)) {
    pageUrl = raw;
  } else if (raw.startsWith('@')) {
    pageUrl = `https://www.youtube.com/${encodeURIComponent(raw).replace(/^%40/, '@')}`;
  } else {
    pageUrl = `https://www.youtube.com/@${encodeURIComponent(raw)}`;
  }

  const html = await fetcher(pageUrl);
  const idMatch =
    /<link[^>]+rel=["']canonical["'][^>]+href=["']https?:\/\/www\.youtube\.com\/channel\/(UC[\w-]{20,30})["']/i.exec(
      html,
    ) ||
    /<meta[^>]+itemprop=["']channelId["'][^>]+content=["'](UC[\w-]{20,30})["']/i.exec(html) ||
    /"externalId"\s*:\s*"(UC[\w-]{20,30})"/.exec(html) ||
    /"browseId"\s*:\s*"(UC[\w-]{20,30})"/.exec(html) ||
    /"channelId"\s*:\s*"(UC[\w-]{20,30})"/.exec(html);

  if (!idMatch?.[1]) {
    throw new Error(`Could not resolve YouTube channel ID for "${raw}"`);
  }

  const ogTitle =
    /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i.exec(html)?.[1];
  const ogImage =
    /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i.exec(html)?.[1];

  return {
    channelId: idMatch[1],
    channelTitle: ogTitle ? decodeXmlEntities(ogTitle).replace(/\s*-\s*YouTube$/i, '').trim() : undefined,
    avatarUrl: ogImage ? decodeXmlEntities(ogImage) : undefined,
  };
}

/** Fetches and parses a channel's public RSS feed from `@handle`, URL, or `UC...` channel ID. */
export async function fetchYouTubeChannelFeed(
  handleOrUrlOrId: string,
  knownChannelId?: string,
  fetcher: TextFetcher = defaultYouTubeFetcher,
): Promise<ParsedYouTubeFeed> {
  const resolved = knownChannelId && CHANNEL_ID_RE.test(knownChannelId)
    ? { channelId: knownChannelId }
    : await resolveYouTubeChannel(handleOrUrlOrId, fetcher);

  const xml = await fetcher(buildYouTubeRssUrl(resolved.channelId));
  const parsed = parseYouTubeRssXml(xml);
  return {
    channelId: parsed.channelId || resolved.channelId,
    channelTitle:
      parsed.channelTitle && parsed.channelTitle !== 'YouTube Channel'
        ? parsed.channelTitle
        : resolved.channelTitle || parsed.channelTitle,
    avatarUrl: resolved.avatarUrl ?? parsed.entries[0]?.thumbnailUrl,
    entries: parsed.entries,
  };
}

/**
 * Crafts a humanized comment from `commentTemplate`, resolving Spintax `{a|b}`,
 * `{title}`, `{channel}`, `{url}`, `{video_id}`, and standard date/time/random tokens.
 */
export function craftVideoComment(
  commentTemplate: string,
  ctx: {
    title: string;
    channel: string;
    videoId: string;
    url?: string;
    now?: number;
    rng?: () => number;
  },
): string {
  const TITLE_SENTINEL = '\uE010YT_TITLE\uE011';
  const CHANNEL_SENTINEL = '\uE010YT_CHANNEL\uE011';
  const URL_SENTINEL = '\uE010YT_URL\uE011';
  const VID_SENTINEL = '\uE010YT_VID\uE011';

  const prepped = commentTemplate
    .replace(/\{title\}/gi, TITLE_SENTINEL)
    .replace(/\{channel\}/gi, CHANNEL_SENTINEL)
    .replace(/\{(url|link)\}/gi, URL_SENTINEL)
    .replace(/\{video_id\}/gi, VID_SENTINEL);

  const spun = resolveTemplate(prepped, {
    recipient: ctx.channel,
    currentCount: 0,
    now: ctx.now,
    rng: ctx.rng,
  });

  const videoUrl = ctx.url || `https://www.youtube.com/watch?v=${ctx.videoId}`;
  return spun
    .split(TITLE_SENTINEL)
    .join(ctx.title)
    .split(CHANNEL_SENTINEL)
    .join(ctx.channel)
    .split(URL_SENTINEL)
    .join(videoUrl)
    .split(VID_SENTINEL)
    .join(ctx.videoId)
    .trim();
}

function notifyVideoDrop(title: string, body: string): void {
  const tauri = getTauriBridge();
  if (tauri) {
    void tauri.invoke('notify_os', { title, body }).catch(() => {});
    return;
  }
  if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
    try {
      new Notification(title, { body });
    } catch {
      /* ignore browser notification errors */
    }
  }
}

/**
 * Pure feed-evaluation step: checks `feed.entries[0]` against `watcher.commentedVideoIds`.
 * When a new video is found on an enabled watcher, crafts the Spintax comment and schedules
 * a `youtube` job at `now + watcher.delaySeconds * 1000`.
 */
export function processWatcherFeedUpdate(
  watcher: ChannelWatcher,
  feed: ParsedYouTubeFeed,
  opts?: {
    now?: number;
    rng?: () => number;
    scheduleFn?: (jobWatcher: ChannelWatcher, video: YouTubeVideoEntry, comment: string, targetTs: number) => ScheduledJob;
    notify?: boolean;
  },
): { updatedWatcher: ChannelWatcher; result: WatcherTriggerResult } {
  const now = opts?.now ?? Date.now();
  const latest = feed.entries[0];
  const resolvedTitle = feed.channelTitle || watcher.channelTitle || watcher.channelHandleOrId;

  const baseUpdated: ChannelWatcher = {
    ...watcher,
    channelId: feed.channelId || watcher.channelId,
    channelTitle: resolvedTitle,
    avatarUrl: watcher.avatarUrl || feed.avatarUrl || latest?.thumbnailUrl,
    lastCheckedAt: now,
    ...(latest && {
      lastSeenVideoId: latest.videoId,
      lastSeenVideoTitle: latest.title,
    }),
  };

  if (!watcher.enabled || !latest) {
    return {
      updatedWatcher: baseUpdated,
      result: { watcherId: watcher.id, triggered: false },
    };
  }

  // Deduplication: skip if already commented on this video ID
  if (watcher.commentedVideoIds.includes(latest.videoId)) {
    return {
      updatedWatcher: baseUpdated,
      result: { watcherId: watcher.id, triggered: false, video: latest },
    };
  }

  const comment = craftVideoComment(watcher.commentTemplate, {
    title: latest.title,
    channel: resolvedTitle,
    videoId: latest.videoId,
    url: latest.link,
    now,
    rng: opts?.rng,
  });

  const delaySec = Math.max(0, Number.isFinite(watcher.delaySeconds) ? watcher.delaySeconds : 20);
  const targetTimestamp = now + delaySec * 1000;

  const scheduleJobFn =
    opts?.scheduleFn ??
    ((w, vid, msg, ts) =>
      scheduler.add({
        platform: 'youtube',
        recipient: vid.videoId,
        subject: vid.title,
        watcherId: w.id,
        videoTitle: vid.title,
        message: msg,
        mode: 'SPECIFIC_TIME',
        targetTimestamp: ts,
        intervalMinutes: 0,
        maxRepeats: 1,
        stopOnReply: false,
      }));

  const scheduledJob = scheduleJobFn(baseUpdated, latest, comment, targetTimestamp);

  if (opts?.notify !== false) {
    notifyVideoDrop(
      `New video from ${resolvedTitle}`,
      `"${latest.title}" — auto-comment scheduled in ${delaySec}s`,
    );
  }

  const updatedWithHistory: ChannelWatcher = {
    ...baseUpdated,
    commentedVideoIds: [...watcher.commentedVideoIds, latest.videoId].slice(-200),
  };

  return {
    updatedWatcher: updatedWithHistory,
    result: {
      watcherId: watcher.id,
      triggered: true,
      video: latest,
      scheduledJob,
      comment,
    },
  };
}

let cachedRaw: string | null = '__uninitialized__';
let cachedWatchers: ChannelWatcher[] = [];
const listeners = new Set<() => void>();
let pollTimer: ReturnType<typeof setInterval> | null = null;
let pollHolders = 0;
let pollInFlight = false;

function loadWatchersFromStorage(): ChannelWatcher[] {
  if (typeof localStorage === 'undefined') {
    if (cachedRaw === '__uninitialized__') {
      cachedRaw = null;
      cachedWatchers = [];
    }
    return cachedWatchers;
  }

  const raw = localStorage.getItem(CHANNEL_WATCHERS_KEY);
  if (raw === cachedRaw) return cachedWatchers;
  cachedRaw = raw;

  if (!raw) {
    cachedWatchers = [];
    return cachedWatchers;
  }

  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      cachedWatchers = parsed
        .filter(
          (item): item is ChannelWatcher =>
            Boolean(item && typeof item.id === 'string' && typeof item.channelHandleOrId === 'string'),
        )
        .map((w) => ({
          ...w,
          commentedVideoIds: Array.isArray(w.commentedVideoIds) ? w.commentedVideoIds : [],
          pollIntervalMinutes:
            typeof w.pollIntervalMinutes === 'number' && w.pollIntervalMinutes > 0
              ? w.pollIntervalMinutes
              : 1,
          delaySeconds: typeof w.delaySeconds === 'number' && w.delaySeconds >= 0 ? w.delaySeconds : 25,
          enabled: Boolean(w.enabled),
        }));
      return cachedWatchers;
    }
  } catch {
    /* ignore malformed watcher JSON */
  }

  cachedWatchers = [];
  return cachedWatchers;
}

function persistWatchers(next: ChannelWatcher[]): void {
  cachedWatchers = next;
  const serialized = JSON.stringify(next);
  cachedRaw = serialized;
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(CHANNEL_WATCHERS_KEY, serialized);
  }
  listeners.forEach((fn) => fn());
}

export const ChannelWatcherStore = {
  getAll(): ChannelWatcher[] {
    return loadWatchersFromStorage();
  },

  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },

  addWatcher(
    draft: Omit<ChannelWatcher, 'id' | 'commentedVideoIds'> & { commentedVideoIds?: string[] },
  ): ChannelWatcher {
    const current = loadWatchersFromStorage();
    const created: ChannelWatcher = {
      ...draft,
      id: crypto.randomUUID(),
      channelHandleOrId: draft.channelHandleOrId.trim(),
      channelTitle: draft.channelTitle.trim() || draft.channelHandleOrId.trim(),
      commentedVideoIds: draft.commentedVideoIds ?? [],
    };
    persistWatchers([created, ...current]);
    return created;
  },

  updateWatcher(id: string, patch: Partial<Omit<ChannelWatcher, 'id'>>): void {
    const current = loadWatchersFromStorage();
    persistWatchers(current.map((w) => (w.id === id ? { ...w, ...patch } : w)));
  },

  toggleWatcher(id: string): void {
    const current = loadWatchersFromStorage();
    persistWatchers(current.map((w) => (w.id === id ? { ...w, enabled: !w.enabled } : w)));
  },

  deleteWatcher(id: string): void {
    const current = loadWatchersFromStorage();
    persistWatchers(current.filter((w) => w.id !== id));
  },

  reset(): void {
    persistWatchers([]);
  },

  async pollSingleWatcher(
    id: string,
    fetcher: TextFetcher = defaultYouTubeFetcher,
    now = Date.now(),
  ): Promise<WatcherTriggerResult> {
    const current = loadWatchersFromStorage();
    const target = current.find((w) => w.id === id);
    if (!target) return { watcherId: id, triggered: false, error: 'Watcher not found' };

    try {
      const feed = await fetchYouTubeChannelFeed(target.channelHandleOrId, target.channelId, fetcher);
      const { updatedWatcher, result } = processWatcherFeedUpdate(target, feed, { now });
      const latestList = loadWatchersFromStorage();
      persistWatchers(latestList.map((w) => (w.id === id ? updatedWatcher : w)));
      return result;
    } catch (err) {
      return {
        watcherId: id,
        triggered: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  },

  async pollAllDueWatchers(
    fetcher: TextFetcher = defaultYouTubeFetcher,
    now = Date.now(),
    forceAll = false,
  ): Promise<WatcherTriggerResult[]> {
    if (pollInFlight) return [];
    pollInFlight = true;
    const results: WatcherTriggerResult[] = [];
    try {
      const snapshot = loadWatchersFromStorage();
      for (const watcher of snapshot) {
        if (!watcher.enabled) continue;
        const intervalMs = Math.max(1, watcher.pollIntervalMinutes) * 60_000;
        const due = forceAll || !watcher.lastCheckedAt || now - watcher.lastCheckedAt >= intervalMs - 5_000;
        if (!due) continue;
        const res = await ChannelWatcherStore.pollSingleWatcher(watcher.id, fetcher, now);
        results.push(res);
      }
    } finally {
      pollInFlight = false;
    }
    return results;
  },

  startPolling(pollTickMs = 60_000): () => void {
    if (pollHolders++ === 0 && !pollTimer) {
      void ChannelWatcherStore.pollAllDueWatchers();
      pollTimer = setInterval(() => {
        void ChannelWatcherStore.pollAllDueWatchers();
      }, pollTickMs);
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (--pollHolders <= 0) {
        pollHolders = 0;
        if (pollTimer) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
      }
    };
  },
};
