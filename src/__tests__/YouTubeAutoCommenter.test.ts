import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const backingStore = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (k: string) => backingStore.get(k) ?? null,
  setItem: (k: string, v: string) => void backingStore.set(k, v),
  removeItem: (k: string) => void backingStore.delete(k),
  clear: () => backingStore.clear(),
};

const fsMod = 'node:fs';
const { readFileSync } = (await import(/* @vite-ignore */ fsMod)) as {
  readFileSync: (p: string) => { toString(enc?: string): string };
};

const {
  AdapterRegistry,
  EmbeddedWebAdapterRegistry,
  PLATFORMS,
  setDemoMode,
  setEngineMode,
} = await import('../core/adapters/PlatformAdapters.ts');
const { YouTubeWebAdapter, extractYouTubeVideoId } = await import(
  '../core/adapters/web/YouTubeWebAdapter.ts'
);
const { executeDomDispatchOnDocument } = await import('../core/adapters/web/domScripts.ts');
const { scheduler } = await import('../core/scheduler/SchedulerEngine.ts');
const {
  ChannelWatcherStore,
  buildYouTubeRssUrl,
  craftVideoComment,
  fetchYouTubeChannelFeed,
  parseYouTubeRssXml,
  processWatcherFeedUpdate,
  resolveYouTubeChannel,
} = await import('../core/watchers/YouTubeRssEngine.ts');

const SAMPLE_FEED_XML = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
  <link rel="self" href="http://www.youtube.com/feeds/videos.xml?channel_id=UCBJycsmduP0T55RkBJJ43DQ"/>
  <id>yt:channel:UCBJycsmduP0T55RkBJJ43DQ</id>
  <yt:channelId>UCBJycsmduP0T55RkBJJ43DQ</yt:channelId>
  <title>Marques Brownlee</title>
  <author>
    <name>Marques Brownlee</name>
    <uri>https://www.youtube.com/channel/UCBJycsmduP0T55RkBJJ43DQ</uri>
  </author>
  <published>2008-03-21T15:27:05+00:00</published>
  <entry>
    <id>yt:video:vDropNew101</id>
    <yt:videoId>vDropNew101</yt:videoId>
    <yt:channelId>UCBJycsmduP0T55RkBJJ43DQ</yt:channelId>
    <title>M4 Max Review: Fast &amp; Quiet!</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vDropNew101"/>
    <author><name>Marques Brownlee</name></author>
    <published>2026-11-28T15:00:00+00:00</published>
    <media:group>
      <media:thumbnail url="https://i2.ytimg.com/vi/vDropNew101/hqdefault.jpg" width="480" height="360"/>
    </media:group>
  </entry>
  <entry>
    <id>yt:video:vOlderVideo9</id>
    <yt:videoId>vOlderVideo9</yt:videoId>
    <yt:channelId>UCBJycsmduP0T55RkBJJ43DQ</yt:channelId>
    <title>Smartphone Awards 2026</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vOlderVideo9"/>
    <author><name>Marques Brownlee</name></author>
    <published>2026-11-20T15:00:00+00:00</published>
  </entry>
</feed>`;

class MockDomNode extends EventTarget {
  textContent = '';
  focused = false;
  events: string[] = [];
  innerBtn: MockDomNode | null = null;

  constructor(innerBtn?: MockDomNode) {
    super();
    this.innerBtn = innerBtn ?? null;
    for (const ev of ['input', 'mousedown', 'mouseup', 'click', 'keydown']) {
      this.addEventListener(ev, () => this.events.push(ev));
    }
  }

  focus() {
    this.focused = true;
  }

  querySelector(sel: string): MockDomNode | null {
    if (sel.includes('button') && this.innerBtn) return this.innerBtn;
    return null;
  }
}

describe('YouTube Channel Video-Drop Auto-Commenter', () => {
  const originalWindow = (globalThis as Record<string, unknown>).window;

  beforeEach(() => {
    backingStore.clear();
    ChannelWatcherStore.reset();
    scheduler.replaceAll([]);
    setDemoMode(false);
    setEngineMode('EMBEDDED_WEB');
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = originalWindow;
    }
    vi.restoreAllMocks();
  });

  it('parses YouTube Atom RSS XML `<feed>` entries and resolves `@handle` / channel URLs to `UC...` IDs', async () => {
    const parsed = parseYouTubeRssXml(SAMPLE_FEED_XML);
    expect(parsed.channelId).toBe('UCBJycsmduP0T55RkBJJ43DQ');
    expect(parsed.channelTitle).toBe('Marques Brownlee');
    expect(parsed.entries).toHaveLength(2);
    expect(parsed.entries[0]).toMatchObject({
      videoId: 'vDropNew101',
      title: 'M4 Max Review: Fast & Quiet!',
      published: '2026-11-28T15:00:00+00:00',
      link: 'https://www.youtube.com/watch?v=vDropNew101',
      thumbnailUrl: 'https://i2.ytimg.com/vi/vDropNew101/hqdefault.jpg',
    });
    expect(buildYouTubeRssUrl('UCBJycsmduP0T55RkBJJ43DQ')).toBe(
      'https://www.youtube.com/feeds/videos.xml?channel_id=UCBJycsmduP0T55RkBJJ43DQ',
    );

    // Direct UC ID & /channel/UC... URL require zero HTML scraping
    const direct = await resolveYouTubeChannel('UCBJycsmduP0T55RkBJJ43DQ', async () => '');
    expect(direct.channelId).toBe('UCBJycsmduP0T55RkBJJ43DQ');

    const fromChannelUrl = await resolveYouTubeChannel(
      'https://www.youtube.com/channel/UCBJycsmduP0T55RkBJJ43DQ/videos',
      async () => '',
    );
    expect(fromChannelUrl.channelId).toBe('UCBJycsmduP0T55RkBJJ43DQ');

    // @handle resolution extracts canonical UC ID, og:title, and og:image avatar
    const mockHtml = `
      <html><head>
        <link rel="canonical" href="https://www.youtube.com/channel/UCBJycsmduP0T55RkBJJ43DQ">
        <meta property="og:title" content="Marques Brownlee - YouTube">
        <meta property="og:image" content="https://yt3.googleusercontent.com/mkbhd-avatar.jpg">
      </head></html>
    `;
    const fakeFetcher = vi.fn(async (url: string) => {
      if (url.includes('/feeds/videos.xml')) return SAMPLE_FEED_XML;
      return mockHtml;
    });

    const fullFeed = await fetchYouTubeChannelFeed('@mkbhd', undefined, fakeFetcher);
    expect(fullFeed.channelId).toBe('UCBJycsmduP0T55RkBJJ43DQ');
    expect(fullFeed.channelTitle).toBe('Marques Brownlee');
    expect(fullFeed.avatarUrl).toBe('https://yt3.googleusercontent.com/mkbhd-avatar.jpg');
    expect(fullFeed.entries[0]?.videoId).toBe('vDropNew101');
  });

  it('crafts humanized Spintax comments resolving `{title}`, `{channel}`, and `{url}` safely', () => {
    const commentLow = craftVideoComment(
      '{Great video!|Loved this breakdown!} Watching "{title}" from {channel} ({url})',
      {
        title: 'M4 Max {Pro|Ultra} Benchmark',
        channel: 'Marques Brownlee',
        videoId: 'vDropNew101',
        rng: () => 0.1,
      },
    );
    expect(commentLow).toBe(
      'Great video! Watching "M4 Max {Pro|Ultra} Benchmark" from Marques Brownlee (https://www.youtube.com/watch?v=vDropNew101)',
    );

    const commentHigh = craftVideoComment(
      '{Great video on {title}!|Loved this {title} breakdown, {channel}!}',
      {
        title: 'M4 Max Review',
        channel: 'MKBHD',
        videoId: 'vDropNew101',
        rng: () => 0.85,
      },
    );
    expect(commentHigh).toBe('Loved this M4 Max Review breakdown, MKBHD!');
  });

  it('schedules delayed auto-comment jobs on new video drops, deduplicates seen IDs, and notifies OS', async () => {
    const notifyCalls: Record<string, unknown>[] = [];
    (globalThis as Record<string, unknown>).window = {
      addEventListener: () => {},
      __TAURI_INTERNALS__: {
        invoke: async (cmd: string, args?: Record<string, unknown>) => {
          if (cmd === 'notify_os' && args) notifyCalls.push(args);
          return undefined;
        },
      },
    };

    const created = ChannelWatcherStore.addWatcher({
      channelHandleOrId: '@mkbhd',
      channelId: 'UCBJycsmduP0T55RkBJJ43DQ',
      channelTitle: 'Marques Brownlee',
      commentTemplate: '{First!|Awesome breakdown!} "{title}" by {channel}',
      enabled: true,
      delaySeconds: 35,
      pollIntervalMinutes: 1,
      commentedVideoIds: ['vOlderVideo9'],
    });

    const fixedNow = Date.now() + 120_000;
    const fetcher = vi.fn(async () => SAMPLE_FEED_XML);

    // 1st poll: discovers `vDropNew101` (not in commentedVideoIds) -> schedules job at fixedNow + 35,000ms
    const firstPoll = await ChannelWatcherStore.pollSingleWatcher(created.id, fetcher, fixedNow);
    expect(firstPoll.triggered).toBe(true);
    expect(firstPoll.video?.videoId).toBe('vDropNew101');
    expect(firstPoll.scheduledJob?.platform).toBe('youtube');
    expect(firstPoll.scheduledJob?.recipient).toBe('vDropNew101');
    expect(firstPoll.scheduledJob?.targetTimestamp).toBe(fixedNow + 35_000);
    expect(firstPoll.scheduledJob?.message).toContain('"M4 Max Review: Fast & Quiet!" by Marques Brownlee');
    expect(notifyCalls).toHaveLength(1);

    const updatedWatcher = ChannelWatcherStore.getAll().find((w) => w.id === created.id)!;
    expect(updatedWatcher.commentedVideoIds).toEqual(['vOlderVideo9', 'vDropNew101']);
    expect(updatedWatcher.lastSeenVideoId).toBe('vDropNew101');
    expect(scheduler.getJobs()).toHaveLength(1);

    // 2nd poll on identical feed -> deduplicated! Zero duplicate jobs scheduled
    const secondPoll = await ChannelWatcherStore.pollSingleWatcher(
      created.id,
      fetcher,
      fixedNow + 65_000,
    );
    expect(secondPoll.triggered).toBe(false);
    expect(scheduler.getJobs()).toHaveLength(1);

    // Disabled watcher does not trigger even if unseen video exists
    const feedObj = parseYouTubeRssXml(SAMPLE_FEED_XML);
    const { result: disabledRes } = processWatcherFeedUpdate(
      {
        ...updatedWatcher,
        enabled: false,
        commentedVideoIds: [],
      },
      feedObj,
      { now: fixedNow, notify: false },
    );
    expect(disabledRes.triggered).toBe(false);
  });

  it('builds YouTube watch DOM specs, clicks comment placeholder, injects text, and clicks submit button', () => {
    expect(PLATFORMS).toContain('youtube');
    expect(AdapterRegistry.youtube).toBeInstanceOf(YouTubeWebAdapter);

    expect(extractYouTubeVideoId('dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(extractYouTubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s')).toBe(
      'dQw4w9WgXcQ',
    );
    expect(extractYouTubeVideoId('https://youtu.be/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(extractYouTubeVideoId('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe(
      'dQw4w9WgXcQ',
    );
    expect(extractYouTubeVideoId('not-a-valid-video-id')).toBeNull();

    const yt = EmbeddedWebAdapterRegistry.youtube;
    const { url, spec } = yt.buildDomSpec('vDropNew101', 'Loved this breakdown!');
    expect(url).toBe('https://www.youtube.com/watch?v=vDropNew101');
    expect(spec.composeButtonSelectors).toEqual([
      '#comments #simplebox-placeholder',
      'ytd-comment-simplebox-renderer',
    ]);
    expect(spec.composerSelectors).toEqual([
      '#comments #contenteditable-root',
      'ytd-commentbox #contenteditable-root',
    ]);
    expect(spec.sendButtonSelectors).toEqual([
      '#comments #submit-button',
      'ytd-commentbox #submit-button',
    ]);

    // Simulate lazy YouTube comment box: clicking `#comments #simplebox-placeholder` mounts `#contenteditable-root`
    const placeholder = new MockDomNode();
    const editableRoot = new MockDomNode();
    const innerSubmitButton = new MockDomNode();
    const submitWrapper = new MockDomNode(innerSubmitButton);
    let boxExpanded = false;
    placeholder.addEventListener('click', () => {
      boxExpanded = true;
    });

    const ytDoc = {
      querySelector: (sel: string) => {
        if (sel === '#comments #simplebox-placeholder') return placeholder;
        if (!boxExpanded) return null;
        if (sel === '#comments #contenteditable-root') return editableRoot;
        if (sel === '#comments #submit-button') return submitWrapper;
        return null;
      },
    } as unknown as Document;

    const dispatchRes = executeDomDispatchOnDocument(ytDoc, spec);
    expect(dispatchRes).toEqual({ dispatched: true, method: 'button' });
    expect(boxExpanded).toBe(true);
    expect(editableRoot.focused).toBe(true);
    expect(editableRoot.textContent).toBe('Loved this breakdown!');
    expect(innerSubmitButton.events).toContain('click');

    const root = process.cwd();
    const sessionRs = readFileSync(`${root}/src-tauri/src/session.rs`).toString('utf8');
    expect(sessionRs).toContain('"youtube" => Ok(("YouTube", "https://www.youtube.com"))');
    expect(sessionRs).toContain('pub async fn fetch_youtube_feed');
  });
});
