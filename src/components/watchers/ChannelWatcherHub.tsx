import {
  Check,
  Clock3,
  ExternalLink,
  LogIn,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Send,
  Trash2,
  Video,
  X,
  Zap,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { BrowserBridge, WebSessionStore } from '../../core/adapters/web/BrowserBridge';
import { useGSAPAnimation } from '../../core/hooks/useGSAPAnimation';
import { useChannelWatchers, useNow } from '../../core/hooks/useScheduler';
import { createSeededRng } from '../../core/templates/BatchParser';
import {
  craftVideoComment,
  fetchYouTubeChannelFeed,
  type ParsedYouTubeFeed,
} from '../../core/watchers/YouTubeRssEngine';
import type { ScheduledJob } from '../../types';

interface ChannelWatcherHubProps {
  jobs: ScheduledJob[];
  onRunNow: (jobId: string) => void;
  onDeleteJob: (jobId: string) => void;
  onClose: () => void;
}

const iconProps = { size: 15, strokeWidth: 1.5 };
const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

const WATCHER_TOKENS: [label: string, snippet: string][] = [
  ['{a|b}', '{Great video!|Loved this breakdown!|Awesome upload!}'],
  ['{title}', '{title}'],
  ['{channel}', '{channel}'],
  ['{date}', '{date}'],
  ['{random_id}', '{random_id}'],
];

const POLL_INTERVAL_OPTIONS = [1, 2, 5] as const;

const DEFAULT_COMMENT_TEMPLATE =
  '{Great breakdown|Loved this upload|Awesome insights} on "{title}", {channel}! {Thanks for sharing|Keep them coming}.';

function formatRelativeCountdown(ms: number): string {
  if (ms <= 0) return 'Posting now';
  const s = Math.ceil(ms / 1000);
  if (s < 60) return `In ${s}s`;
  const m = Math.floor(s / 60);
  return `In ${m}m ${s % 60}s`;
}

export function ChannelWatcherHub({
  jobs,
  onRunNow,
  onDeleteJob,
  onClose,
}: ChannelWatcherHubProps) {
  const {
    watchers,
    addWatcher,
    updateWatcher,
    toggleWatcher,
    deleteWatcher,
    pollWatcherNow,
    pollAllWatchersNow,
  } = useChannelWatchers();
  const webSessions = useSyncExternalStore(WebSessionStore.subscribe, WebSessionStore.getAll);
  const ytSession = webSessions.youtube;
  const now = useNow(true, 1000);

  const [channelInput, setChannelInput] = useState('');
  const [commentTemplate, setCommentTemplate] = useState(DEFAULT_COMMENT_TEMPLATE);
  const [delaySeconds, setDelaySeconds] = useState(25);
  const [pollIntervalMinutes, setPollIntervalMinutes] = useState<number>(1);
  const [seedLatestAsSeen, setSeedLatestAsSeen] = useState(true);

  const [previewFeed, setPreviewFeed] = useState<ParsedYouTubeFeed | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [pollingId, setPollingId] = useState<string | null>(null);
  const [pollNotice, setPollNotice] = useState<string | null>(null);
  const [spinSeed, setSpinSeed] = useState(1);

  const templateRef = useRef<HTMLTextAreaElement | null>(null);

  const { scopeRef, bouncePress } = useGSAPAnimation<HTMLDivElement>((tl, scope) => {
    const dialog = scope.querySelector('.js-watcher-modal');
    if (dialog) {
      tl.fromTo(dialog, { autoAlpha: 0, y: 16, scale: 0.98 }, { autoAlpha: 1, y: 0, scale: 1, duration: 0.24 });
    }
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const previewTitle =
    previewFeed?.entries[0]?.title ?? 'M4 Max MacBook Pro Review: Worth the Upgrade?';
  const previewChannel =
    previewFeed?.channelTitle ?? (channelInput.trim() || '@mkbhd');

  const sampleCommentPreview = useMemo(
    () =>
      craftVideoComment(commentTemplate, {
        title: previewTitle,
        channel: previewChannel,
        videoId: previewFeed?.entries[0]?.videoId ?? 'dQw4w9WgXcQ',
        now,
        rng: createSeededRng(spinSeed),
      }),
    [commentTemplate, previewTitle, previewChannel, previewFeed, now, spinSeed],
  );

  const youtubeJobs = useMemo(
    () =>
      jobs
        .filter((j) => j.platform === 'youtube')
        .sort((a, b) => b.createdAt - a.createdAt),
    [jobs],
  );

  const insertToken = (snippet: string) => {
    const el = templateRef.current;
    if (!el) {
      setCommentTemplate((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}${snippet}`);
      return;
    }
    const start = el.selectionStart ?? commentTemplate.length;
    const end = el.selectionEnd ?? commentTemplate.length;
    const next = commentTemplate.slice(0, start) + snippet + commentTemplate.slice(end);
    setCommentTemplate(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + snippet.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const handlePreviewFeed = async () => {
    const clean = channelInput.trim();
    if (!clean) {
      setFormError('Enter a YouTube @handle, channel URL, or UC channel ID');
      return;
    }
    setPreviewLoading(true);
    setFormError(null);
    try {
      const feed = await fetchYouTubeChannelFeed(clean);
      setPreviewFeed(feed);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleAddWatcher = async () => {
    const clean = channelInput.trim();
    if (!clean) {
      setFormError('Enter a YouTube @handle, channel URL, or UC channel ID');
      return;
    }
    if (!commentTemplate.trim()) {
      setFormError('Enter a comment template');
      return;
    }

    setPreviewLoading(true);
    setFormError(null);
    try {
      let feed = previewFeed;
      if (!feed) {
        try {
          feed = await fetchYouTubeChannelFeed(clean);
        } catch {
          feed = null;
        }
      }

      const latestVideo = feed?.entries[0];
      const seededIds =
        seedLatestAsSeen && latestVideo ? [latestVideo.videoId] : [];

      const created = addWatcher({
        channelHandleOrId: clean,
        channelId: feed?.channelId || (/^UC[\w-]{20,30}$/.test(clean) ? clean : undefined),
        channelTitle: feed?.channelTitle || clean,
        avatarUrl: feed?.avatarUrl,
        commentTemplate: commentTemplate.trim(),
        enabled: true,
        delaySeconds,
        lastSeenVideoId: latestVideo?.videoId,
        lastSeenVideoTitle: latestVideo?.title,
        lastCheckedAt: feed ? Date.now() : undefined,
        commentedVideoIds: seededIds,
        pollIntervalMinutes,
      });

      if (!seedLatestAsSeen) {
        const res = await pollWatcherNow(created.id);
        if (res.triggered && res.video) {
          setPollNotice(
            `Scheduled auto-comment for "${res.video.title}" in ${delaySeconds}s`,
          );
        }
      } else {
        setPollNotice(
          `Watching ${created.channelTitle} · armed for the next new video upload`,
        );
      }

      setChannelInput('');
      setPreviewFeed(null);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setPreviewLoading(false);
    }
  };

  const handlePollSingle = async (watcherId: string, label: string) => {
    setPollingId(watcherId);
    setPollNotice(null);
    try {
      const res = await pollWatcherNow(watcherId);
      if (res.error) {
        setPollNotice(`${label}: ${res.error}`);
      } else if (res.triggered && res.video) {
        setPollNotice(`New drop detected on ${label}: "${res.video.title}" — comment queued!`);
      } else {
        setPollNotice(
          `${label}: Up to date${res.video ? ` (latest: "${res.video.title}")` : ''}`,
        );
      }
    } finally {
      setPollingId(null);
    }
  };

  const handlePollAll = async () => {
    setPollingId('__all__');
    setPollNotice(null);
    try {
      const results = await pollAllWatchersNow();
      const triggeredCount = results.filter((r) => r.triggered).length;
      setPollNotice(
        triggeredCount > 0
          ? `Triggered ${triggeredCount} new video auto-comment${triggeredCount === 1 ? '' : 's'}!`
          : `Checked ${results.length} active channel${results.length === 1 ? '' : 's'} · no unseen uploads`,
      );
    } finally {
      setPollingId(null);
    }
  };

  const enabledCount = watchers.filter((w) => w.enabled).length;

  return (
    <div
      ref={scopeRef}
      role="dialog"
      aria-modal="true"
      aria-label="YouTube channel video-drop auto-commenter"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="js-watcher-modal glass-neu-panel bg-glass shadow-neu platform-youtube max-h-[92dvh] w-full max-w-4xl space-y-5 overflow-y-auto p-5 sm:p-6">
        {/* Top Modal Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-hairline pb-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="platform-dot" />
              <Radio size={16} strokeWidth={1.5} className="platform-ink" />
              <h2 className="text-base font-medium text-fg">
                YouTube channel video-drop auto-commenter
              </h2>
              <span className="neu-keycap font-mono text-[11px] tabular-nums">
                {enabledCount}/{watchers.length} active
              </span>
            </div>
            <p className="text-xs text-fg-2">
              Zero-API public RSS watcher · detects new uploads and posts a humanized Spintax comment after a natural delay
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={(e) => {
                bouncePress(e.currentTarget);
                void WebSessionStore.openLoginWindow('youtube');
              }}
              className={`neu-btn h-8 gap-1.5 px-3 text-xs ${ytSession.connected ? '' : 'neu-btn--primary'}`}
            >
              <LogIn size={13} strokeWidth={1.5} />
              <span>{ytSession.connected ? 'YouTube signed in' : 'Sign in to YouTube'}</span>
            </button>

            {watchers.length > 0 && (
              <button
                type="button"
                disabled={pollingId !== null}
                onClick={(e) => {
                  bouncePress(e.currentTarget);
                  void handlePollAll();
                }}
                className="neu-btn h-8 gap-1.5 px-3 text-xs"
              >
                <RefreshCw
                  size={13}
                  strokeWidth={1.5}
                  className={pollingId === '__all__' ? 'animate-spin' : ''}
                />
                <span>Check all feeds</span>
              </button>
            )}

            <button
              type="button"
              aria-label="Close channel watcher hub"
              onClick={(e) => {
                bouncePress(e.currentTarget);
                onClose();
              }}
              className="neu-btn h-8 w-8 px-0"
            >
              <X {...iconProps} />
            </button>
          </div>
        </div>

        {pollNotice && (
          <div className="neu-inset shadow-neu-inset flex items-center justify-between gap-2 px-3.5 py-2 text-xs text-fg">
            <span className="font-mono text-[11px]">{pollNotice}</span>
            <button
              type="button"
              onClick={() => setPollNotice(null)}
              className="text-fg-3 hover:text-fg"
              aria-label="Dismiss notice"
            >
              <X size={13} strokeWidth={1.5} />
            </button>
          </div>
        )}

        {/* Add New Channel Watcher Card */}
        <div className="neu-inset shadow-neu-inset space-y-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-fg">Add YouTube channel to monitor</span>
            <span className="font-mono text-[11px] text-fg-3">
              Supports @handle, channel URL, or UC... ID
            </span>
          </div>

          <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
            <div className="neu-inset flex h-10 items-center gap-2.5 px-3.5">
              <Search size={15} strokeWidth={1.5} className="shrink-0 text-fg-3" />
              <input
                type="text"
                value={channelInput}
                onChange={(e) => {
                  setChannelInput(e.target.value);
                  if (formError) setFormError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handlePreviewFeed();
                  }
                }}
                placeholder="e.g. @mkbhd, https://www.youtube.com/@mkbhd, or UCBJycsmduP0T55RkBJJ43DQ"
                spellCheck={false}
                className="w-full bg-transparent font-mono text-xs text-fg outline-none placeholder:text-fg-3"
              />
            </div>

            <button
              type="button"
              disabled={previewLoading}
              onClick={(e) => {
                bouncePress(e.currentTarget);
                void handlePreviewFeed();
              }}
              className="neu-btn h-10 gap-1.5 px-3.5 text-xs"
            >
              <Video {...iconProps} />
              <span>{previewLoading ? 'Loading feed...' : 'Preview feed'}</span>
            </button>
          </div>

          {/* Live RSS Feed Preview Card */}
          {previewFeed && (
            <div className="glass-neu-panel bg-glass space-y-3 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  {previewFeed.avatarUrl ? (
                    <img
                      src={previewFeed.avatarUrl}
                      alt={previewFeed.channelTitle}
                      className="h-10 w-10 rounded-full border border-hairline object-cover"
                    />
                  ) : (
                    <span className="neu-inset flex h-10 w-10 items-center justify-center rounded-full font-mono text-xs font-medium text-fg">
                      {previewFeed.channelTitle.slice(0, 2).toUpperCase()}
                    </span>
                  )}
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-fg">{previewFeed.channelTitle}</span>
                      <span className="neu-keycap font-mono text-[10px]">
                        {previewFeed.channelId}
                      </span>
                    </div>
                    <p className="font-mono text-[11px] text-fg-3">
                      {previewFeed.entries.length} recent uploads in public RSS feed
                    </p>
                  </div>
                </div>
              </div>

              {previewFeed.entries.length > 0 && (
                <div className="grid gap-2 sm:grid-cols-3">
                  {previewFeed.entries.slice(0, 3).map((vid, idx) => (
                    <a
                      key={vid.videoId}
                      href={vid.link}
                      target="_blank"
                      rel="noreferrer"
                      className="neu-inset flex items-start gap-2.5 p-2.5 text-left transition-colors hover:border-white/18"
                    >
                      <img
                        src={vid.thumbnailUrl}
                        alt={vid.title}
                        className="h-12 w-20 shrink-0 rounded-md object-cover"
                      />
                      <div className="min-w-0 space-y-0.5">
                        <span className="line-clamp-2 text-[11px] font-medium text-fg">
                          {idx === 0 ? `[Latest] ${vid.title}` : vid.title}
                        </span>
                        {vid.publishedTimestamp > 0 && (
                          <span className="block font-mono text-[10px] text-fg-3">
                            {dateFmt.format(vid.publishedTimestamp)}
                          </span>
                        )}
                      </div>
                    </a>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Spintax Comment Template */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="watcher-comment-template" className="text-xs font-medium text-fg-2">
                Auto-comment template (Spintax + video tokens)
              </label>
              <div className="flex flex-wrap items-center gap-1">
                {WATCHER_TOKENS.map(([label, snippet]) => (
                  <button
                    key={label}
                    type="button"
                    onClick={(e) => {
                      bouncePress(e.currentTarget);
                      insertToken(snippet);
                    }}
                    className="neu-keycap cursor-pointer hover:text-fg"
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <textarea
              ref={templateRef}
              id="watcher-comment-template"
              rows={2}
              value={commentTemplate}
              onChange={(e) => setCommentTemplate(e.target.value)}
              placeholder="{Great video!|Loved this breakdown!} {title}"
              className="neu-inset block w-full resize-none px-3.5 py-2.5 text-xs leading-relaxed text-fg outline-none"
            />

            <div className="flex items-center justify-between gap-2 rounded-lg bg-obsidian/45 px-3 py-2 text-xs">
              <span className="min-w-0 flex-1 truncate text-fg-2">
                <span className="font-mono text-[11px] text-fg-3">Preview: </span>
                <span className="text-fg">{sampleCommentPreview}</span>
              </span>
              <button
                type="button"
                onClick={(e) => {
                  bouncePress(e.currentTarget);
                  setSpinSeed((s) => s + 1);
                }}
                className="flex shrink-0 items-center gap-1 font-mono text-[11px] text-fg-2 hover:text-fg"
              >
                <RefreshCw size={11} strokeWidth={1.5} />
                <span>Spin</span>
              </button>
            </div>
          </div>

          {/* Jitter Delay Slider (5s to 120s) + Poll Cadence */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="watcher-delay-slider" className="text-fg-2">
                  Post-upload humanized delay
                </label>
                <span className="font-mono tabular-nums text-fg">{delaySeconds}s after drop</span>
              </div>
              <input
                id="watcher-delay-slider"
                type="range"
                min={5}
                max={120}
                step={5}
                value={delaySeconds}
                onChange={(e) => setDelaySeconds(Number(e.target.value))}
                className="neu-slider w-full"
              />
              <div className="flex justify-between font-mono text-[10px] text-fg-3">
                <span>5s</span>
                <span>30s</span>
                <span>60s</span>
                <span>120s</span>
              </div>
            </div>

            <div className="space-y-2">
              <span className="block text-xs text-fg-2">RSS poll interval</span>
              <div className="grid grid-cols-3 gap-2">
                {POLL_INTERVAL_OPTIONS.map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    onClick={(e) => {
                      bouncePress(e.currentTarget);
                      setPollIntervalMinutes(mins);
                    }}
                    className={`neu-btn h-9 text-xs font-mono ${
                      pollIntervalMinutes === mins ? 'neu-btn--active' : 'text-fg-2'
                    }`}
                  >
                    Every {mins}m
                  </button>
                ))}
              </div>
            </div>
          </div>

          {formError && <p className="text-xs text-accent-tiktok-2">{formError}</p>}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-3">
            <button
              type="button"
              role="switch"
              aria-checked={seedLatestAsSeen}
              onClick={(e) => {
                bouncePress(e.currentTarget);
                setSeedLatestAsSeen((v) => !v);
              }}
              className={`neu-keycap cursor-pointer gap-1.5 px-2.5 py-1 ${
                seedLatestAsSeen ? 'border-accent-whatsapp/40 text-fg' : 'text-fg-3'
              }`}
            >
              <Check size={11} strokeWidth={1.5} />
              <span>
                {seedLatestAsSeen
                  ? 'Only comment on future new uploads'
                  : 'Also comment immediately on current latest video'}
              </span>
            </button>

            <button
              type="button"
              disabled={previewLoading}
              onClick={(e) => {
                bouncePress(e.currentTarget);
                void handleAddWatcher();
              }}
              className="neu-btn neu-btn--primary h-9 gap-1.5 px-4 text-xs"
            >
              <Plus {...iconProps} />
              <span>Start watching channel</span>
            </button>
          </div>
        </div>

        {/* Active / Configured Channel Watchers */}
        <div className="space-y-2.5">
          <h3 className="text-xs font-medium text-fg-2">
            Monitored YouTube channels ({watchers.length})
          </h3>

          {watchers.length === 0 ? (
            <div className="neu-inset shadow-neu-inset p-6 text-center">
              <p className="text-xs text-fg-2">No YouTube channels being watched yet</p>
              <p className="mt-1 text-[11px] text-fg-3">
                Add a channel above (e.g. <span className="font-mono">@mkbhd</span>) to automatically post a comment whenever a new video drops.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {watchers.map((w) => {
                const isPolling = pollingId === w.id;
                return (
                  <article
                    key={w.id}
                    className="neu-inset shadow-neu-inset space-y-3 p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        {w.avatarUrl ? (
                          <img
                            src={w.avatarUrl}
                            alt={w.channelTitle}
                            className="h-10 w-10 shrink-0 rounded-full border border-hairline object-cover"
                          />
                        ) : (
                          <span className="glass-neu-panel flex h-10 w-10 shrink-0 items-center justify-center rounded-full font-mono text-xs font-medium text-fg">
                            {w.channelTitle.slice(0, 2).toUpperCase()}
                          </span>
                        )}

                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-medium text-fg">{w.channelTitle}</span>
                            <span className="font-mono text-xs text-fg-3">{w.channelHandleOrId}</span>
                            <span className="neu-keycap font-mono text-[10px]">
                              Every {w.pollIntervalMinutes}m · +{w.delaySeconds}s delay
                            </span>
                            <span className="neu-keycap font-mono text-[10px] tabular-nums">
                              {w.commentedVideoIds.length} commented
                            </span>
                          </div>
                          <p className="truncate font-mono text-[11px] text-fg-3">
                            {w.lastSeenVideoTitle
                              ? `Latest seen: "${w.lastSeenVideoTitle}"`
                              : 'Waiting for first RSS sync'}
                            {w.lastCheckedAt ? ` · checked ${dateFmt.format(w.lastCheckedAt)}` : ''}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={w.enabled}
                          onClick={(e) => {
                            bouncePress(e.currentTarget);
                            toggleWatcher(w.id);
                          }}
                          className={`neu-btn h-8 px-3 text-xs ${
                            w.enabled ? 'neu-btn--active' : 'text-fg-3'
                          }`}
                        >
                          <span
                            className={`h-2 w-2 rounded-full ${
                              w.enabled ? 'bg-accent-whatsapp' : 'bg-fg-3'
                            }`}
                          />
                          <span>{w.enabled ? 'Watching' : 'Paused'}</span>
                        </button>

                        <button
                          type="button"
                          disabled={isPolling}
                          onClick={(e) => {
                            bouncePress(e.currentTarget);
                            void handlePollSingle(w.id, w.channelTitle);
                          }}
                          className="neu-btn h-8 gap-1.5 px-2.5 text-xs"
                          title="Poll RSS feed immediately"
                        >
                          <RefreshCw
                            size={13}
                            strokeWidth={1.5}
                            className={isPolling ? 'animate-spin' : ''}
                          />
                          <span>Poll</span>
                        </button>

                        <button
                          type="button"
                          aria-label={`Delete watcher for ${w.channelTitle}`}
                          onClick={(e) => {
                            bouncePress(e.currentTarget);
                            deleteWatcher(w.id);
                          }}
                          className="neu-btn h-8 w-8 px-0 text-fg-3 hover:text-accent-tiktok-2"
                        >
                          <Trash2 size={14} strokeWidth={1.5} />
                        </button>
                      </div>
                    </div>

                    <div className="grid gap-2 sm:grid-cols-[1fr_180px] sm:items-center">
                      <input
                        type="text"
                        value={w.commentTemplate}
                        onChange={(e) => updateWatcher(w.id, { commentTemplate: e.target.value })}
                        aria-label={`Comment template for ${w.channelTitle}`}
                        className="h-8 rounded-lg border border-hairline bg-obsidian/55 px-3 font-mono text-xs text-fg outline-none"
                      />
                      <div className="flex items-center gap-2 px-1">
                        <Clock3 size={13} strokeWidth={1.5} className="shrink-0 text-fg-3" />
                        <input
                          type="range"
                          min={5}
                          max={120}
                          step={5}
                          aria-label={`Delay seconds for ${w.channelTitle}`}
                          value={w.delaySeconds}
                          onChange={(e) =>
                            updateWatcher(w.id, { delaySeconds: Number(e.target.value) })
                          }
                          className="neu-slider flex-1"
                        />
                        <span className="w-9 text-right font-mono text-[11px] tabular-nums text-fg-2">
                          {w.delaySeconds}s
                        </span>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>

        {/* Triggered Comments & Delivery History Logs */}
        <div className="space-y-2.5 border-t border-hairline pt-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-medium text-fg-2">
              Triggered YouTube comments & delivery history ({youtubeJobs.length})
            </h3>
          </div>

          {youtubeJobs.length === 0 ? (
            <p className="flex items-center gap-2 text-xs text-fg-3">
              <Send size={12} strokeWidth={1.5} />
              <span>Triggered video comments and delivery receipts will appear here automatically.</span>
            </p>
          ) : (
            <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
              {youtubeJobs.slice(0, 25).map((job) => {
                const videoUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(job.recipient)}`;
                const lastLog = job.logs.at(-1);
                const pending = job.status === 'SCHEDULED' || job.status === 'RETRYING';

                return (
                  <div
                    key={job.id}
                    className="neu-inset shadow-neu-inset flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            job.status === 'COMPLETED'
                              ? 'bg-accent-whatsapp'
                              : job.status === 'FAILED'
                                ? 'bg-accent-tiktok-2'
                                : 'bg-accent'
                          }`}
                        />
                        <span className="font-medium text-fg">
                          {job.videoTitle ?? job.subject ?? `Video ${job.recipient}`}
                        </span>
                        <button
                          type="button"
                          onClick={() => void BrowserBridge.openExternalUrl(videoUrl)}
                          className="inline-flex items-center gap-1 text-fg-3 hover:text-fg"
                        >
                          <span>({job.recipient})</span>
                          <ExternalLink size={11} strokeWidth={1.5} />
                        </button>
                        <span className="text-fg-3">
                          ·{' '}
                          {pending
                            ? formatRelativeCountdown(job.nextRunTimestamp - now)
                            : job.status}
                        </span>
                      </div>

                      <p className="break-words text-xs text-fg">{job.message}</p>

                      {lastLog && (
                        <p
                          className={`truncate font-mono text-[11px] ${
                            lastLog.status === 'FAILED' ? 'text-accent-tiktok-2' : 'text-fg-3'
                          }`}
                        >
                          {lastLog.status} · {lastLog.detail} · {dateFmt.format(lastLog.timestamp)}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      {job.status !== 'COMPLETED' && job.status !== 'RUNNING' && (
                        <button
                          type="button"
                          onClick={(e) => {
                            bouncePress(e.currentTarget);
                            onRunNow(job.id);
                          }}
                          className="neu-btn h-8 gap-1 px-2.5 text-xs"
                          title="Post comment immediately"
                        >
                          <Zap size={13} strokeWidth={1.5} />
                          <span>Post now</span>
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label="Delete comment job"
                        onClick={(e) => {
                          bouncePress(e.currentTarget);
                          onDeleteJob(job.id);
                        }}
                        className="neu-btn h-8 w-8 px-0 text-fg-3 hover:text-accent-tiktok-2"
                      >
                        <Trash2 size={13} strokeWidth={1.5} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
