import { Clock3, MessageSquareOff, MessageSquareReply, Pause, Play, Trash2, Zap } from 'lucide-react';
import { memo } from 'react';
import { AdapterRegistry } from '../../core/adapters/PlatformAdapters';
import { quickBounce } from '../../core/hooks/useGSAPAnimation';
import { useNow } from '../../core/hooks/useScheduler';
import { BURST_GAP_MS, computeBackoffMs } from '../../core/scheduler/SchedulerEngine';
import { hasTemplateTokens, resolveTemplate } from '../../core/templates/TemplateEngine';
import type { ScheduledJob, ScheduleMode } from '../../types';

interface JobCardProps {
  job: ScheduledJob;
  onTogglePause: (id: string) => void;
  onToggleStopOnReply?: (id: string) => void;
  onMarkReplied?: (id: string) => void;
  onDelete: (id: string) => void;
  onRunNow: (id: string) => void;
  onSimulateReply?: (id: string) => void;
}

const iconProps = { size: 16, strokeWidth: 1.5 };
const RING_R = 18;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_R;
const pad = (n: number) => String(n).padStart(2, '0');
const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function formatCountdown(ms: number): string {
  if (ms <= 0) return 'Due now';
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86_400);
  const hms = `${pad(Math.floor((s % 86_400) / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
  return d ? `${d}d ${hms}` : hms;
}

function getRingProgress(job: ScheduledJob, now: number): number {
  if (job.status === 'COMPLETED' || job.status === 'RUNNING') return 1;
  if (job.status === 'RETRYING') {
    const attempt = job.logs.at(-1)?.attemptNumber ?? 1;
    const backoffMs = computeBackoffMs(attempt);
    const remaining = Math.max(0, job.nextRunTimestamp - now);
    return Math.min(1, Math.max(0, 1 - remaining / backoffMs));
  }
  const cycleMs =
    job.currentCount > 0
      ? job.intervalMinutes > 0
        ? job.intervalMinutes * 60_000
        : BURST_GAP_MS
      : Math.max(1000, job.nextRunTimestamp - job.createdAt);
  const remaining = Math.max(0, job.nextRunTimestamp - now);
  return Math.min(1, Math.max(0, 1 - remaining / cycleMs));
}

const formatIntervalBadge = (mins: number): string => {
  if (mins >= 1440 && mins % 1440 === 0) return `Every ${mins / 1440}d`;
  if (mins >= 60 && mins % 60 === 0) return `Every ${mins / 60}h`;
  return `Every ${mins}m`;
};

const modeText = (j: ScheduledJob): Record<ScheduleMode, string> => ({
  SPECIFIC_TIME: 'Single time',
  INTERVAL: formatIntervalBadge(j.intervalMinutes),
  BURST_N: `Burst ${j.maxRepeats}× (1s gap)`,
});

export const JobCard = memo(function JobCard({
  job,
  onTogglePause,
  onToggleStopOnReply,
  onMarkReplied,
  onDelete,
  onRunNow,
  onSimulateReply,
}: JobCardProps) {
  const liveTick = job.status === 'SCHEDULED' || job.status === 'RETRYING';
  const now = useNow(liveTick, 1000);
  const progress = getRingProgress(job, now);
  const done = job.status === 'COMPLETED';
  const running = job.status === 'RUNNING';
  const pausedOrFailed = job.status === 'PAUSED' || job.status === 'FAILED';
  const lastLog = job.logs.at(-1);

  const statusReadout = {
    SCHEDULED: formatCountdown(job.nextRunTimestamp - now),
    RUNNING: 'Sending',
    RETRYING: `Retry ${formatCountdown(job.nextRunTimestamp - now)}`,
    PAUSED: 'Paused',
    COMPLETED: 'Completed',
    FAILED: 'Failed',
  }[job.status];

  const dashOffset = RING_CIRCUMFERENCE * (1 - progress);
  const ringGradId = `ring-grad-${job.id}`;

  return (
    <article
      data-job-id={job.id}
      className={`job-card-item glass-neu-panel bg-glass shadow-neu platform-${job.platform} p-5 ${
        running ? 'theme-secondary-glow border-accent/50' : ''
      }`}
    >
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
        <div className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="platform-dot" />
            <span className="font-medium text-fg">{AdapterRegistry[job.platform].displayName}</span>
            <span className="truncate font-mono text-xs text-fg-2">{job.recipient}</span>
            {job.accountLabel && (
              <span className="neu-keycap font-mono text-[10px]">
                {job.accountLabel}
              </span>
            )}
            {job.stepIndex && job.totalSteps && (
              <span className="neu-keycap theme-secondary-glow font-mono text-[10px] text-fg">
                Step {job.stepIndex}/{job.totalSteps}
              </span>
            )}
            {job.repliedAt ? (
              <span className="neu-keycap theme-secondary-glow border-accent-whatsapp/40 font-mono text-[10px] text-accent-whatsapp">
                Replied · stopped
              </span>
            ) : !done && onToggleStopOnReply ? (
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(job.stopOnReply)}
                onClick={(e) => {
                  quickBounce(e.currentTarget);
                  onToggleStopOnReply(job.id);
                }}
                title="Toggle auto-stop when recipient replies in chat"
                className={`neu-keycap cursor-pointer gap-1 px-2 font-mono text-[10px] transition-colors ${
                  job.stopOnReply
                    ? 'border-accent-whatsapp/40 text-accent-whatsapp'
                    : 'text-fg-3 hover:text-fg-2'
                }`}
              >
                <MessageSquareOff size={10} strokeWidth={1.5} />
                <span>Stop on reply: {job.stopOnReply ? 'ON' : 'OFF'}</span>
              </button>
            ) : (
              job.stopOnReply && (
                <span className="neu-keycap font-mono text-[10px] text-fg-3">
                  Stop on reply
                </span>
              )
            )}
            <span className="text-xs text-fg-3">
              · {modeText(job)[job.mode]}
              {job.jitterPercent ? ` (±${job.jitterPercent}%)` : ''}
            </span>
            {job.timeWindow?.enabled && (
              <span className="neu-keycap inline-flex items-center gap-1 font-mono text-[10px] text-accent-whatsapp">
                <Clock3 size={10} strokeWidth={1.5} />
                {pad(job.timeWindow.startHour)}:00–{pad(job.timeWindow.endHour)}:00
              </span>
            )}
          </div>

          <div className="neu-inset shadow-neu-inset space-y-1 px-3.5 py-2.5">
            {job.subject && (
              <p className="break-words font-mono text-xs text-fg-2">
                Subject: <span className="text-fg">{job.subject}</span>
              </p>
            )}
            <p className="break-words text-sm text-fg">{job.message}</p>
            {!done &&
              (hasTemplateTokens(job.message, job.sequenceVariables) ||
                (job.subject ? hasTemplateTokens(job.subject, job.sequenceVariables) : false)) && (
                <p className="break-words font-mono text-xs text-fg-2">
                  Next #{job.currentCount + 1}:{' '}
                  {job.subject
                    ? `[${resolveTemplate(job.subject, {
                        recipient: job.recipient,
                        currentCount: job.currentCount,
                        sequenceVariables: job.sequenceVariables,
                        now: job.nextRunTimestamp,
                      })}] `
                    : ''}
                  {resolveTemplate(job.message, {
                    recipient: job.recipient,
                    currentCount: job.currentCount,
                    sequenceVariables: job.sequenceVariables,
                    now: job.nextRunTimestamp,
                  })}
                </p>
              )}
          </div>

          <p
            className={`truncate font-mono text-xs ${
              lastLog?.status === 'FAILED' ? 'text-accent-tiktok-2' : 'text-fg-3'
            }`}
          >
            {lastLog
              ? `${lastLog.status} · attempt ${lastLog.attemptNumber} · ${lastLog.detail}`
              : `Scheduled for ${dateFmt.format(job.targetTimestamp)}`}
          </p>
        </div>

        <div className="flex items-center justify-between gap-4 sm:flex-col sm:items-end">
          <div className="flex items-center gap-3">
            <div className="text-right">
              <div className="font-mono text-sm font-medium tabular-nums text-fg">{statusReadout}</div>
              <div className="font-mono text-xs tabular-nums text-fg-3">
                {job.currentCount}/{job.maxRepeats} sent
              </div>
            </div>

            <div className="relative h-11 w-11 shrink-0" aria-hidden="true">
              <svg viewBox="0 0 44 44" className="h-11 w-11 -rotate-90">
                <defs>
                  <linearGradient id={ringGradId} x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="var(--theme-accent)" />
                    <stop offset="100%" stopColor="var(--theme-accent-2)" />
                  </linearGradient>
                </defs>
                <circle
                  cx="22"
                  cy="22"
                  r={RING_R}
                  fill="none"
                  stroke="rgba(255, 255, 255, 0.08)"
                  strokeWidth="3"
                />
                <circle
                  cx="22"
                  cy="22"
                  r={RING_R}
                  fill="none"
                  stroke={`url(#${ringGradId})`}
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeDasharray={RING_CIRCUMFERENCE}
                  style={{
                    strokeDashoffset: dashOffset,
                    transition: liveTick
                      ? 'stroke-dashoffset 0.95s linear'
                      : 'stroke-dashoffset 0.35s ease-out',
                  }}
                />
              </svg>
              <span className="absolute inset-0 flex items-center justify-center font-mono text-[11px] tabular-nums text-fg-2">
                {Math.round(progress * 100)}%
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!done && (onMarkReplied ?? onSimulateReply) && (
              <button
                type="button"
                className="neu-btn h-9 gap-1.5 px-2.5 text-xs text-fg-2 hover:text-accent-whatsapp"
                aria-label="Mark as replied and halt sequence"
                title="Mark as Replied (Halt Sequence)"
                onClick={(e) => {
                  quickBounce(e.currentTarget);
                  (onMarkReplied ?? onSimulateReply)?.(job.id);
                }}
              >
                <MessageSquareReply size={14} strokeWidth={1.5} />
                <span>Mark replied</span>
              </button>
            )}
            <button
              type="button"
              className="neu-btn h-9 w-9 px-0"
              aria-label="Run immediately"
              title="Run immediately"
              disabled={done || running}
              onClick={(e) => {
                quickBounce(e.currentTarget);
                onRunNow(job.id);
              }}
            >
              <Zap {...iconProps} />
            </button>
            <button
              type="button"
              className="neu-btn h-9 w-9 px-0"
              aria-label={pausedOrFailed ? 'Resume job' : 'Pause job'}
              title={pausedOrFailed ? 'Resume job' : 'Pause job'}
              disabled={done}
              onClick={(e) => {
                quickBounce(e.currentTarget);
                onTogglePause(job.id);
              }}
            >
              {pausedOrFailed ? <Play {...iconProps} /> : <Pause {...iconProps} />}
            </button>
            <button
              type="button"
              className="neu-btn h-9 w-9 px-0"
              aria-label="Delete job"
              title="Delete job"
              onClick={(e) => {
                quickBounce(e.currentTarget);
                onDelete(job.id);
              }}
            >
              <Trash2 {...iconProps} />
            </button>
          </div>
        </div>
      </div>
    </article>
  );
});
