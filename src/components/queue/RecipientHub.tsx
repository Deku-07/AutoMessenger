import { Clock3, History, Pause, Play, Plus, Trash2, UserRound, Zap } from 'lucide-react';
import { useMemo, useState } from 'react';
import { AdapterRegistry } from '../../core/adapters/PlatformAdapters';
import { useGSAPAnimation } from '../../core/hooks/useGSAPAnimation';
import { canonicalRecipient } from '../../core/scheduler/SchedulerEngine';
import { resolveTemplate } from '../../core/templates/TemplateEngine';
import type { ExecutionLog, PlatformType, ScheduledJob } from '../../types';

interface RecipientHubProps {
  jobs: ScheduledJob[];
  onComposeForRecipient: (platform: PlatformType, recipient: string) => void;
  onTogglePause: (id: string) => void;
  onDelete: (id: string) => void;
  onRunNow: (id: string) => void;
}

interface RecipientGroup {
  key: string;
  canonical: string;
  displayRecipient: string;
  primaryPlatform: PlatformType;
  platforms: PlatformType[];
  upcomingJobs: ScheduledJob[];
  completedJobs: ScheduledJob[];
  historyLogs: ExecutionLog[];
  totalDelivered: number;
  nextDueTimestamp: number | null;
}

const iconProps = { size: 15, strokeWidth: 1.5 };
const pad = (n: number) => String(n).padStart(2, '0');
const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function formatCadence(job: ScheduledJob): string {
  if (job.mode === 'BURST_N') return `Burst ${job.maxRepeats}× (1s gap)`;
  if (job.mode === 'SPECIFIC_TIME') return 'Single send';
  const mins = job.intervalMinutes;
  if (mins >= 1440 && mins % 1440 === 0) return `Every ${mins / 1440}d (${job.currentCount}/${job.maxRepeats})`;
  if (mins >= 60 && mins % 60 === 0) return `Every ${mins / 60}h (${job.currentCount}/${job.maxRepeats})`;
  return `Every ${mins}m (${job.currentCount}/${job.maxRepeats})`;
}

export function RecipientHub({
  jobs,
  onComposeForRecipient,
  onTogglePause,
  onDelete,
  onRunNow,
}: RecipientHubProps) {
  const { scopeRef, bouncePress } = useGSAPAnimation<HTMLDivElement>();
  const [expandedHistory, setExpandedHistory] = useState<Record<string, boolean>>({});

  const groups = useMemo<RecipientGroup[]>(() => {
    const map = new Map<string, RecipientGroup>();

    for (const job of jobs) {
      const canon = canonicalRecipient(job.recipient) || job.recipient.trim().toLowerCase();
      const key = `${job.platform}:${canon}`;
      let entry = map.get(key);
      if (!entry) {
        entry = {
          key,
          canonical: canon,
          displayRecipient: job.recipient.trim(),
          primaryPlatform: job.platform,
          platforms: [job.platform],
          upcomingJobs: [],
          completedJobs: [],
          historyLogs: [],
          totalDelivered: 0,
          nextDueTimestamp: null,
        };
        map.set(key, entry);
      }

      entry.totalDelivered += job.currentCount;
      if (!entry.platforms.includes(job.platform)) entry.platforms.push(job.platform);

      if (job.status === 'COMPLETED') {
        entry.completedJobs.push(job);
      } else {
        entry.upcomingJobs.push(job);
        if (entry.nextDueTimestamp === null || job.nextRunTimestamp < entry.nextDueTimestamp) {
          entry.nextDueTimestamp = job.nextRunTimestamp;
        }
      }

      for (const log of job.logs) {
        entry.historyLogs.push(log);
      }
    }

    const list = Array.from(map.values());
    for (const g of list) {
      g.upcomingJobs.sort((a, b) => a.nextRunTimestamp - b.nextRunTimestamp);
      g.historyLogs.sort((a, b) => b.timestamp - a.timestamp);
    }

    return list.sort((a, b) => {
      if (a.nextDueTimestamp !== null && b.nextDueTimestamp !== null) {
        return a.nextDueTimestamp - b.nextDueTimestamp;
      }
      if (a.nextDueTimestamp !== null) return -1;
      if (b.nextDueTimestamp !== null) return 1;
      return a.displayRecipient.localeCompare(b.displayRecipient);
    });
  }, [jobs]);

  if (groups.length === 0) {
    return (
      <div className="glass-neu-panel bg-glass shadow-neu p-8 text-center">
        <p className="text-sm text-fg-2">No recipients in directory yet</p>
        <p className="mt-1 text-xs text-fg-3">
          Schedule a message on the left to manage per-recipient queues and delivery history
        </p>
      </div>
    );
  }

  return (
    <div ref={scopeRef} className="space-y-3">
      {groups.map((group) => {
        const showHistory = Boolean(expandedHistory[group.key]);

        return (
          <article
            key={group.key}
            className={`glass-neu-panel bg-glass shadow-neu platform-${group.primaryPlatform} space-y-4 p-5`}
          >
            {/* Recipient Header Row */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline pb-3.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="neu-inset flex h-9 w-9 items-center justify-center">
                  <UserRound size={16} strokeWidth={1.5} className="text-fg-2" />
                </span>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="platform-dot" />
                    <span className="font-mono text-sm font-medium text-fg">
                      {group.displayRecipient}
                    </span>
                    <span className="text-xs text-fg-3">
                      · {AdapterRegistry[group.primaryPlatform].displayName}
                    </span>
                  </div>
                  <p className="font-mono text-[11px] tabular-nums text-fg-3">
                    {group.upcomingJobs.length} upcoming · {group.totalDelivered} delivered ·{' '}
                    {group.historyLogs.length} log entries
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {group.historyLogs.length > 0 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      bouncePress(e.currentTarget);
                      setExpandedHistory((prev) => ({ ...prev, [group.key]: !prev[group.key] }));
                    }}
                    className={`neu-btn h-8 px-3 text-xs ${showHistory ? 'neu-btn--active' : 'text-fg-2'}`}
                  >
                    <History {...iconProps} />
                    <span>History ({group.historyLogs.length})</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={(e) => {
                    bouncePress(e.currentTarget);
                    onComposeForRecipient(group.primaryPlatform, group.displayRecipient);
                  }}
                  className="neu-btn neu-btn--primary h-8 px-3 text-xs"
                >
                  <Plus {...iconProps} />
                  <span>New message</span>
                </button>
              </div>
            </div>

            {/* Upcoming Due Jobs for this Recipient */}
            {group.upcomingJobs.length > 0 ? (
              <div className="space-y-2">
                <span className="block text-xs font-medium text-fg-2">
                  Upcoming scheduled dispatches ({group.upcomingJobs.length})
                </span>
                <div className="space-y-2">
                  {group.upcomingJobs.map((job) => {
                    const nextResolved = resolveTemplate(job.message, {
                      recipient: job.recipient,
                      currentCount: job.currentCount,
                      now: job.nextRunTimestamp,
                    });
                    const pausedOrFailed = job.status === 'PAUSED' || job.status === 'FAILED';

                    return (
                      <div
                        key={job.id}
                        className="neu-inset shadow-neu-inset flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums text-fg-3">
                            <span className="text-fg-2">{dateFmt.format(job.nextRunTimestamp)}</span>
                            <span>· {formatCadence(job)}</span>
                            {job.timeWindow?.enabled && (
                              <span className="inline-flex items-center gap-1 text-accent-whatsapp">
                                <Clock3 size={11} strokeWidth={1.5} />
                                {pad(job.timeWindow.startHour)}:00–{pad(job.timeWindow.endHour)}:00
                              </span>
                            )}
                            {pausedOrFailed && (
                              <span className="text-accent-tiktok-2">· {job.status}</span>
                            )}
                          </div>
                          <p className="break-words text-xs text-fg">{nextResolved}</p>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={job.status === 'RUNNING'}
                            onClick={(e) => {
                              bouncePress(e.currentTarget);
                              onRunNow(job.id);
                            }}
                            className="neu-btn h-8 w-8 px-0"
                            title="Send next run immediately"
                            aria-label="Send next run immediately"
                          >
                            <Zap size={14} strokeWidth={1.5} />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              bouncePress(e.currentTarget);
                              onTogglePause(job.id);
                            }}
                            className="neu-btn h-8 w-8 px-0"
                            title={pausedOrFailed ? 'Resume schedule' : 'Pause schedule'}
                            aria-label={pausedOrFailed ? 'Resume schedule' : 'Pause schedule'}
                          >
                            {pausedOrFailed ? (
                              <Play size={14} strokeWidth={1.5} />
                            ) : (
                              <Pause size={14} strokeWidth={1.5} />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              bouncePress(e.currentTarget);
                              onDelete(job.id);
                            }}
                            className="neu-btn h-8 w-8 px-0"
                            title="Delete schedule"
                            aria-label="Delete schedule"
                          >
                            <Trash2 size={14} strokeWidth={1.5} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <p className="text-xs text-fg-3">
                All scheduled runs completed for {group.displayRecipient}. Click{' '}
                <strong className="font-medium text-fg-2">+ New message</strong> to queue another follow-up.
              </p>
            )}

            {/* Collapsible Delivered / Execution History */}
            {showHistory && group.historyLogs.length > 0 && (
              <div className="space-y-1.5 border-t border-hairline pt-3">
                <span className="block text-xs font-medium text-fg-2">Delivery history</span>
                <ul className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                  {group.historyLogs.slice(0, 25).map((log) => (
                    <li
                      key={log.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-obsidian/45 px-3 py-1.5 font-mono text-[11px]"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                            log.status === 'DELIVERED' ? 'bg-accent-whatsapp' : 'bg-accent-tiktok-2'
                          }`}
                        />
                        <span className="truncate text-fg-2">{log.detail}</span>
                      </span>
                      <span className="shrink-0 tabular-nums text-fg-3">
                        {dateFmt.format(log.timestamp)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}
