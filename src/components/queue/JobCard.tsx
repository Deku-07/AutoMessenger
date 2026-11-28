import { MessageSquareReply, Pause, Play, Trash2, Zap } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { AdapterRegistry } from '../../core/adapters/PlatformAdapters';
import { useGSAPAnimation } from '../../core/hooks/useGSAPAnimation';
import { BURST_GAP_MS, computeBackoffMs } from '../../core/scheduler/SchedulerEngine';
import type { ScheduledJob, ScheduleMode } from '../../types';

interface JobCardProps {
  job: ScheduledJob;
  now: number;
  onTogglePause: (id: string) => void;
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

const modeText = (j: ScheduledJob): Record<ScheduleMode, string> => ({
  SPECIFIC_TIME: 'Specific time',
  INTERVAL: `Every ${j.intervalMinutes}m`,
  BURST_N: `${j.maxRepeats} in a row`,
});

export function JobCard({ job, now, onTogglePause, onDelete, onRunNow, onSimulateReply }: JobCardProps) {
  const { scopeRef, createTimeline, bouncePress } = useGSAPAnimation<HTMLElement>();
  const ringRef = useRef<SVGCircleElement | null>(null);
  const progress = getRingProgress(job, now);
  const done = job.status === 'COMPLETED';
  const running = job.status === 'RUNNING';
  const pausedOrFailed = job.status === 'PAUSED' || job.status === 'FAILED';
  const lastLog = job.logs.at(-1);

  useEffect(() => {
    if (!ringRef.current) return;
    const offset = RING_CIRCUMFERENCE * (1 - progress);
    const liveTick = job.status === 'SCHEDULED' || job.status === 'RETRYING';
    createTimeline().to(ringRef.current, {
      strokeDashoffset: offset,
      duration: liveTick ? 0.95 : 0.35,
      ease: liveTick ? 'none' : 'power2.out',
      overwrite: 'auto',
    });
  }, [progress, job.status, createTimeline]);

  const statusReadout = {
    SCHEDULED: formatCountdown(job.nextRunTimestamp - now),
    RUNNING: 'Sending',
    RETRYING: `Retry ${formatCountdown(job.nextRunTimestamp - now)}`,
    PAUSED: 'Paused',
    COMPLETED: 'Completed',
    FAILED: 'Failed',
  }[job.status];

  return (
    <article
      ref={scopeRef}
      data-job-id={job.id}
      className={`glass-neu-panel bg-glass shadow-neu platform-${job.platform} p-5 ${
        running ? 'border-accent/50' : ''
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
              <span className="neu-keycap font-mono text-[10px] text-fg">
                Step {job.stepIndex}/{job.totalSteps}
              </span>
            )}
            {job.repliedAt ? (
              <span className="neu-keycap border-accent-whatsapp/40 font-mono text-[10px] text-accent-whatsapp">
                Replied · stopped
              </span>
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
          </div>

          <p className="neu-inset shadow-neu-inset break-words px-3.5 py-2.5 text-sm text-fg">{job.message}</p>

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
                <circle
                  cx="22"
                  cy="22"
                  r={RING_R}
                  fill="none"
                  stroke="rgba(255, 255, 255, 0.08)"
                  strokeWidth="3"
                />
                <circle
                  ref={ringRef}
                  cx="22"
                  cy="22"
                  r={RING_R}
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeDasharray={RING_CIRCUMFERENCE}
                  strokeDashoffset={RING_CIRCUMFERENCE}
                />
              </svg>
              <span className="absolute inset-0 flex items-center justify-center font-mono text-[11px] tabular-nums text-fg-2">
                {Math.round(progress * 100)}%
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {job.stopOnReply && !done && onSimulateReply && (
              <button
                type="button"
                className="neu-btn h-9 w-9 px-0"
                aria-label="Simulate inbound reply"
                title="Simulate inbound reply (auto-stop sequence)"
                onClick={(e) => {
                  bouncePress(e.currentTarget);
                  onSimulateReply(job.id);
                }}
              >
                <MessageSquareReply {...iconProps} />
              </button>
            )}
            <button
              type="button"
              className="neu-btn h-9 w-9 px-0"
              aria-label="Run immediately"
              title="Run immediately"
              disabled={done || running}
              onClick={(e) => {
                bouncePress(e.currentTarget);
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
                bouncePress(e.currentTarget);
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
                bouncePress(e.currentTarget);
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
}
