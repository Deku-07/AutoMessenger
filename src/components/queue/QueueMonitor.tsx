import {
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Download,
  List,
  Pause,
  Play,
  RotateCcw,
  Search,
  Upload,
  Users,
} from 'lucide-react';
import { memo, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { AdapterRegistry, PLATFORMS } from '../../core/adapters/PlatformAdapters';
import { prefersReducedMotion, useGSAPAnimation } from '../../core/hooks/useGSAPAnimation';
import { useNow, type useScheduler } from '../../core/hooks/useScheduler';
import { RecipientDirectory } from '../../core/recipients/RecipientDirectory';
import { canonicalRecipient } from '../../core/scheduler/SchedulerEngine';
import type { PlatformType, ScheduledJob } from '../../types';
import { JobCard } from './JobCard';
import { RecipientHub } from './RecipientHub';

type FilterTab = 'ALL' | 'ACTIVE' | 'DONE';
export type QueueViewMode = 'list' | 'recipients';

interface QueueMonitorProps {
  jobs: ScheduledJob[];
  stats: ReturnType<typeof useScheduler>['activeStats'];
  viewMode?: QueueViewMode;
  onViewModeChange?: (mode: QueueViewMode) => void;
  onComposeForRecipient?: (platform: PlatformType, recipient: string) => void;
  onTogglePause: (id: string) => void;
  onToggleStopOnReply?: (id: string) => void;
  onMarkReplied?: (id: string) => void;
  onPauseAll: () => void;
  onResumeAll: () => void;
  onClearCompleted: () => void;
  onDelete: (id: string) => void;
  onRunNow: (id: string) => void;
  onSimulateReply: (id: string) => void;
  onResetDemo: () => void;
  onExportLogs: (format: 'json' | 'csv') => void;
  onOpenBatchImport: () => void;
}

const iconProps = { size: 16, strokeWidth: 1.5 };
const PAGE_SIZES = [25, 50, 100] as const;

function QueueClock({ totalJobs }: { totalJobs: number }) {
  const now = useNow(true, 1000);
  return (
    <p className="font-mono text-xs tabular-nums text-fg-3">
      Clock {new Date(now).toLocaleTimeString()} · 1s tick · {totalJobs} total jobs
    </p>
  );
}

export const QueueMonitor = memo(function QueueMonitor({
  jobs,
  stats,
  viewMode: controlledViewMode,
  onViewModeChange,
  onComposeForRecipient,
  onTogglePause,
  onToggleStopOnReply,
  onMarkReplied,
  onPauseAll,
  onResumeAll,
  onClearCompleted,
  onDelete,
  onRunNow,
  onSimulateReply,
  onResetDemo,
  onExportLogs,
  onOpenBatchImport,
}: QueueMonitorProps) {
  const [filter, setFilter] = useState<FilterTab>('ALL');
  const [internalViewMode, setInternalViewMode] = useState<QueueViewMode>('list');
  const viewMode = controlledViewMode ?? internalViewMode;
  const setViewMode = (next: QueueViewMode) => {
    setInternalViewMode(next);
    onViewModeChange?.(next);
  };
  const [platformFilter, setPlatformFilter] = useState<'ALL' | PlatformType>('ALL');
  const [accountFilter, setAccountFilter] = useState<string>('ALL');
  const [query, setQuery] = useState('');
  const [pageSize, setPageSize] = useState<number>(25);
  const [page, setPage] = useState(0);

  const { scopeRef, createTimeline, bouncePress } = useGSAPAnimation<HTMLElement>();

  const senderAccounts = useMemo(() => {
    const labels = new Set<string>();
    for (const j of jobs) {
      if (j.accountLabel) labels.add(j.accountLabel);
    }
    return Array.from(labels).sort();
  }, [jobs]);

  const filteredJobs = useMemo(() => {
    const q = query.trim().toLowerCase();
    return jobs.filter((j) => {
      if (filter === 'ACTIVE' && j.status === 'COMPLETED') return false;
      if (filter === 'DONE' && j.status !== 'COMPLETED') return false;
      if (platformFilter !== 'ALL' && j.platform !== platformFilter) return false;
      if (accountFilter !== 'ALL' && (j.accountLabel ?? 'Primary account') !== accountFilter) return false;
      if (q) {
        const hay = `${j.recipient} ${j.message} ${j.accountLabel ?? ''} ${j.platform}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [jobs, filter, platformFilter, accountFilter, query]);

  const totalPages = Math.max(1, Math.ceil(filteredJobs.length / pageSize));
  const safePage = Math.min(page, totalPages - 1);
  const startIdx = safePage * pageSize;
  const pagedJobs = useMemo(
    () => filteredJobs.slice(startIdx, startIdx + pageSize),
    [filteredJobs, startIdx, pageSize],
  );

  useEffect(() => {
    const root = scopeRef.current;
    if (!root) return;
    const fresh = Array.from(root.querySelectorAll<HTMLElement>('[data-job-id]:not([data-entered="1"])'));
    if (!fresh.length) return;
    fresh.forEach((el) => {
      el.dataset.entered = '1';
    });
    if (prefersReducedMotion()) return;
    createTimeline().fromTo(
      fresh,
      { autoAlpha: 0, y: 14 },
      {
        autoAlpha: 1,
        y: 0,
        duration: 0.32,
        stagger: Math.min(0.05, 0.4 / fresh.length),
        ease: 'power2.out',
        clearProps: 'transform',
      },
    );
  }, [pagedJobs, createTimeline, scopeRef]);

  const metrics: [string, number][] = [
    ['Scheduled', stats.SCHEDULED],
    ['Running', stats.RUNNING],
    ['Retrying', stats.RETRYING],
    ['Paused', stats.PAUSED],
    ['Completed', stats.COMPLETED],
    ['Delivered', stats.delivered],
  ];

  const tabs: [FilterTab, string, number][] = [
    ['ALL', 'All', stats.total],
    ['ACTIVE', 'Active', stats.total - stats.COMPLETED],
    ['DONE', 'Completed', stats.COMPLETED],
  ];

  const savedRecipients = useSyncExternalStore(
    RecipientDirectory.subscribe,
    RecipientDirectory.getAll,
  );

  const recipientCount = useMemo(() => {
    const uniq = new Set<string>();
    for (const s of savedRecipients) uniq.add(`saved:${s.id}`);
    for (const j of jobs) {
      const matched = RecipientDirectory.findByPlatformHandle(j.platform, j.recipient);
      if (!matched) uniq.add(`${j.platform}:${canonicalRecipient(j.recipient)}`);
    }
    return uniq.size;
  }, [savedRecipients, jobs]);

  const pausableCount = stats.SCHEDULED + stats.RETRYING;
  const resumableCount = stats.PAUSED + stats.FAILED;

  return (
    <section ref={scopeRef} className="space-y-4" aria-label="Dispatch queue">
      <div className="glass-neu-panel bg-glass shadow-neu space-y-4 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-medium text-fg">Dispatch queue</h2>
            <QueueClock totalJobs={stats.total} />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="neu-inset shadow-neu-inset flex h-9 items-center gap-1 p-1">
              <button
                type="button"
                onClick={(e) => {
                  bouncePress(e.currentTarget);
                  setViewMode('list');
                }}
                className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors ${
                  viewMode === 'list' ? 'bg-white/10 text-fg' : 'text-fg-3 hover:text-fg-2'
                }`}
              >
                <List size={14} strokeWidth={1.5} />
                <span>Queue</span>
              </button>
              <button
                type="button"
                onClick={(e) => {
                  bouncePress(e.currentTarget);
                  setViewMode('recipients');
                }}
                className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors ${
                  viewMode === 'recipients' ? 'bg-white/10 text-fg' : 'text-fg-3 hover:text-fg-2'
                }`}
              >
                <Users size={14} strokeWidth={1.5} />
                <span>Group by recipient</span>
                <span className="font-mono text-[11px] tabular-nums text-fg-3">{recipientCount}</span>
              </button>
            </div>

            <button
              type="button"
              className="neu-btn text-xs"
              title="Import contacts from CSV or TXT"
              onClick={(e) => {
                bouncePress(e.currentTarget);
                onOpenBatchImport();
              }}
            >
              <Upload {...iconProps} />
              <span>Batch import</span>
            </button>
            <button
              type="button"
              className="neu-btn text-xs"
              title="Export audit logs as CSV"
              onClick={(e) => {
                bouncePress(e.currentTarget);
                onExportLogs('csv');
              }}
            >
              <Download {...iconProps} />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              className="neu-btn text-xs"
              title="Export audit logs as JSON"
              onClick={(e) => {
                bouncePress(e.currentTarget);
                onExportLogs('json');
              }}
            >
              <Download {...iconProps} />
              <span>Export JSON</span>
            </button>
            <button
              type="button"
              className="neu-btn text-xs"
              onClick={(e) => {
                bouncePress(e.currentTarget);
                onResetDemo();
              }}
            >
              <RotateCcw {...iconProps} />
              <span>Reset demo</span>
            </button>
          </div>
        </div>

        <dl className="grid grid-cols-3 gap-4 border-t border-hairline pt-4 sm:grid-cols-6">
          {metrics.map(([label, count]) => (
            <div key={label}>
              <dt className="text-xs text-fg-3">{label}</dt>
              <dd className="mt-0.5 font-mono text-xl font-medium tabular-nums text-fg">{count}</dd>
            </div>
          ))}
        </dl>

        {/* Search & Platform / Account Filters */}
        <div className="grid gap-2 border-t border-hairline pt-4 sm:grid-cols-[1fr_150px_170px]">
          <div className="neu-inset shadow-neu-inset flex h-9 items-center gap-2 px-3">
            <Search size={14} strokeWidth={1.5} className="shrink-0 text-fg-3" />
            <input
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(0);
              }}
              placeholder="Search recipient, message, or sender"
              className="w-full bg-transparent text-xs text-fg outline-none placeholder:text-fg-3"
            />
          </div>

          <div className="neu-inset shadow-neu-inset flex h-9 items-center px-3">
            <select
              aria-label="Filter by platform"
              value={platformFilter}
              onChange={(e) => {
                setPlatformFilter(e.target.value as 'ALL' | PlatformType);
                setPage(0);
              }}
              className="w-full cursor-pointer bg-obsidian/0 text-xs text-fg outline-none [&>option]:bg-obsidian [&>option]:text-fg"
            >
              <option value="ALL">All platforms</option>
              {PLATFORMS.map((p) => (
                <option key={p} value={p}>
                  {AdapterRegistry[p].displayName}
                </option>
              ))}
            </select>
          </div>

          <div className="neu-inset shadow-neu-inset flex h-9 items-center px-3">
            <select
              aria-label="Filter by sender account"
              value={accountFilter}
              onChange={(e) => {
                setAccountFilter(e.target.value);
                setPage(0);
              }}
              className="w-full cursor-pointer bg-obsidian/0 text-xs text-fg outline-none [&>option]:bg-obsidian [&>option]:text-fg"
            >
              <option value="ALL">All accounts</option>
              {senderAccounts.map((acc) => (
                <option key={acc} value={acc}>
                  {acc}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Status Tabs + Bulk Action Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            {tabs.map(([id, label, count]) => (
              <button
                key={id}
                type="button"
                onClick={(e) => {
                  bouncePress(e.currentTarget);
                  setFilter(id);
                  setPage(0);
                }}
                className={`neu-btn h-8 px-3 text-xs ${filter === id ? 'neu-btn--active' : 'text-fg-2'}`}
              >
                <span>{label}</span>
                <span className="font-mono text-fg-3 tabular-nums">{count}</span>
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={pausableCount === 0}
              onClick={(e) => {
                bouncePress(e.currentTarget);
                onPauseAll();
              }}
              className="neu-btn h-8 px-3 text-xs"
            >
              <Pause size={14} strokeWidth={1.5} />
              <span>Pause all</span>
            </button>
            <button
              type="button"
              disabled={resumableCount === 0}
              onClick={(e) => {
                bouncePress(e.currentTarget);
                onResumeAll();
              }}
              className="neu-btn h-8 px-3 text-xs"
            >
              <Play size={14} strokeWidth={1.5} />
              <span>Resume all</span>
            </button>
            <button
              type="button"
              disabled={stats.COMPLETED === 0}
              onClick={(e) => {
                bouncePress(e.currentTarget);
                onClearCompleted();
              }}
              className="neu-btn h-8 px-3 text-xs"
            >
              <CheckCheck size={14} strokeWidth={1.5} />
              <span>Clear completed</span>
            </button>
          </div>
        </div>
      </div>

      {viewMode === 'recipients' ? (
        <RecipientHub
          jobs={filteredJobs}
          onComposeForRecipient={onComposeForRecipient ?? (() => {})}
          onTogglePause={onTogglePause}
          onToggleStopOnReply={onToggleStopOnReply}
          onMarkReplied={onMarkReplied ?? onSimulateReply}
          onDelete={onDelete}
          onRunNow={onRunNow}
        />
      ) : pagedJobs.length === 0 ? (
        <div className="glass-neu-panel bg-glass shadow-neu p-8 text-center">
          <p className="text-sm text-fg-2">No matching jobs in queue</p>
          <p className="mt-1 text-xs text-fg-3">
            Adjust search/filters, schedule a campaign on the left, or reset demo jobs
          </p>
        </div>
      ) : (
        <>
          <div className="space-y-3">
            {pagedJobs.map((job) => (
              <JobCard
                key={job.id}
                job={job}
                onTogglePause={onTogglePause}
                onToggleStopOnReply={onToggleStopOnReply}
                onMarkReplied={onMarkReplied ?? onSimulateReply}
                onDelete={onDelete}
                onRunNow={onRunNow}
                onSimulateReply={onSimulateReply}
              />
            ))}
          </div>

          {filteredJobs.length > 25 && (
            <div className="glass-neu-panel bg-glass shadow-neu flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs">
              <div className="flex items-center gap-3 font-mono text-fg-3 tabular-nums">
                <span>
                  Showing {startIdx + 1}–{Math.min(filteredJobs.length, startIdx + pageSize)} of{' '}
                  {filteredJobs.length}
                </span>
                <select
                  aria-label="Jobs per page"
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setPage(0);
                  }}
                  className="neu-inset h-7 cursor-pointer bg-obsidian/0 px-2 text-xs text-fg outline-none [&>option]:bg-obsidian"
                >
                  {PAGE_SIZES.map((sz) => (
                    <option key={sz} value={sz}>
                      {sz} / page
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-2 font-mono tabular-nums">
                <span className="text-fg-3">
                  Page {safePage + 1} of {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage <= 0}
                  aria-label="Previous page"
                  onClick={(e) => {
                    bouncePress(e.currentTarget);
                    setPage((p) => Math.max(0, p - 1));
                  }}
                  className="neu-btn h-8 w-8 px-0"
                >
                  <ChevronLeft {...iconProps} />
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages - 1}
                  aria-label="Next page"
                  onClick={(e) => {
                    bouncePress(e.currentTarget);
                    setPage((p) => Math.min(totalPages - 1, p + 1));
                  }}
                  className="neu-btn h-8 w-8 px-0"
                >
                  <ChevronRight {...iconProps} />
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
});
