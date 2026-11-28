import { Calendar, Clock, Layers, Minus, Plus, Repeat, Shuffle, TriangleAlert } from 'lucide-react';
import { useMemo } from 'react';
import { useGSAPAnimation } from '../../core/hooks/useGSAPAnimation';
import { evaluateThrottleRisk } from '../../core/scheduler/SafetyLimits';
import type { PlatformType, ScheduledJob, ScheduleMode } from '../../types';

export interface TimingValue {
  mode: ScheduleMode;
  targetTimestamp: number;
  intervalMinutes: number;
  maxRepeats: number;
  jitterPercent: number;
}

interface TimingControlsProps {
  platform: PlatformType;
  accountId?: string;
  now: number;
  extraBulkInHour?: number;
  existingJobs: ScheduledJob[];
  value: TimingValue;
  onChange: (next: TimingValue) => void;
}

const iconProps = { size: 16, strokeWidth: 1.5 };
const JITTER_PRESETS = [10, 15, 25] as const;
const pad = (n: number) => String(n).padStart(2, '0');
const dateSummary = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function toLocalInput(ts: number): string {
  const d = new Date(Number.isFinite(ts) ? ts : Date.now());
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatInterval(mins: number): string {
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

const MODES: { id: ScheduleMode; label: string; Icon: typeof Clock }[] = [
  { id: 'SPECIFIC_TIME', label: 'Specific time', Icon: Clock },
  { id: 'INTERVAL', label: 'Interval', Icon: Repeat },
  { id: 'BURST_N', label: 'Repeat n', Icon: Layers },
];

export function TimingControls({
  platform,
  accountId,
  now,
  extraBulkInHour = 0,
  existingJobs,
  value,
  onChange,
}: TimingControlsProps) {
  const { scopeRef, bouncePress } = useGSAPAnimation<HTMLDivElement>();

  const throttle = useMemo(
    () =>
      evaluateThrottleRisk(
        platform,
        extraBulkInHour > 0 ? null : value,
        existingJobs,
        now,
        extraBulkInHour,
        accountId,
      ),
    [platform, value, existingJobs, now, extraBulkInHour, accountId],
  );

  const selectMode = (mode: ScheduleMode) => {
    if (mode === 'SPECIFIC_TIME') {
      onChange({ ...value, mode, intervalMinutes: 0, maxRepeats: 1 });
    } else if (mode === 'INTERVAL') {
      onChange({
        ...value,
        mode,
        intervalMinutes: value.intervalMinutes > 0 ? value.intervalMinutes : 60,
        maxRepeats: Math.max(2, value.maxRepeats),
      });
    } else {
      onChange({
        ...value,
        mode: 'BURST_N',
        intervalMinutes: 0,
        maxRepeats: value.maxRepeats > 1 ? value.maxRepeats : 3,
      });
    }
  };

  const setRepeats = (raw: number) => {
    const next = Math.min(999, Math.max(1, Math.floor(raw) || 1));
    if (value.mode === 'SPECIFIC_TIME' && next > 1) {
      onChange({ ...value, mode: 'BURST_N', intervalMinutes: 0, maxRepeats: next });
    } else if (value.mode === 'BURST_N' && next === 1) {
      onChange({ ...value, mode: 'SPECIFIC_TIME', intervalMinutes: 0, maxRepeats: 1 });
    } else {
      onChange({ ...value, maxRepeats: next });
    }
  };

  const jitterNote = value.jitterPercent > 0 ? ` · ±${value.jitterPercent}% jitter` : '';
  const summary =
    value.mode === 'SPECIFIC_TIME'
      ? `Sends once on ${dateSummary.format(value.targetTimestamp)}`
      : value.mode === 'INTERVAL'
        ? `Sends every ${formatInterval(value.intervalMinutes)}, ${value.maxRepeats} times${jitterNote}`
        : `Sends ${value.maxRepeats} times in a row (1.5s gap${jitterNote}) at ${dateSummary.format(value.targetTimestamp)}`;

  return (
    <div ref={scopeRef} className="space-y-4">
      <div className="space-y-2">
        <span className="block text-xs font-medium text-fg-2">Schedule mode</span>
        <div role="radiogroup" aria-label="Schedule mode" className="grid grid-cols-3 gap-2">
          {MODES.map(({ id, label, Icon }) => {
            const active = value.mode === id;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={(e) => {
                  bouncePress(e.currentTarget);
                  selectMode(id);
                }}
                className={`neu-btn h-9 px-3 text-xs ${active ? 'neu-btn--active' : 'text-fg-2'}`}
              >
                <Icon {...iconProps} className="shrink-0" />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="target-datetime" className="text-xs font-medium text-fg-2">
            {value.mode === 'SPECIFIC_TIME' ? 'Delivery time' : 'Start time'}
          </label>
          <button
            type="button"
            onClick={(e) => {
              bouncePress(e.currentTarget);
              onChange({ ...value, targetTimestamp: Date.now() + 60_000 });
            }}
            className="font-mono text-xs text-fg-3 transition-colors hover:text-fg"
          >
            Now + 1m
          </button>
        </div>

        <div className="neu-inset shadow-neu-inset flex h-10 items-center gap-2.5 px-3.5">
          <Calendar {...iconProps} className="shrink-0 text-fg-3" />
          <input
            id="target-datetime"
            type="datetime-local"
            value={toLocalInput(value.targetTimestamp)}
            onChange={(e) => {
              const parsed = new Date(e.target.value).getTime();
              if (Number.isFinite(parsed)) onChange({ ...value, targetTimestamp: parsed });
            }}
            className="w-full bg-transparent font-mono text-sm tabular-nums text-fg outline-none"
          />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-[1fr_148px]">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="interval-slider" className="text-xs font-medium text-fg-2">
              Interval
            </label>
            <span className="font-mono text-xs tabular-nums text-fg-2">
              {value.mode === 'INTERVAL' ? `${value.intervalMinutes} min (${formatInterval(value.intervalMinutes)})` : 'Off'}
            </span>
          </div>
          <input
            id="interval-slider"
            type="range"
            min={1}
            max={240}
            step={1}
            value={value.mode === 'INTERVAL' ? value.intervalMinutes : 0}
            onChange={(e) => {
              const mins = Math.max(1, Number(e.target.value));
              onChange({
                ...value,
                mode: 'INTERVAL',
                intervalMinutes: mins,
                maxRepeats: Math.max(2, value.maxRepeats),
              });
            }}
            className="neu-slider mt-1 w-full"
          />
          <div className="flex justify-between font-mono text-[11px] tabular-nums text-fg-3">
            <span>1m</span>
            <span>60m</span>
            <span>120m</span>
            <span>240m</span>
          </div>
        </div>

        <div className="space-y-2">
          <label htmlFor="repeat-count" className="block text-xs font-medium text-fg-2">
            Repeat count
          </label>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label="Decrease repeats"
              disabled={value.maxRepeats <= 1}
              onClick={(e) => {
                bouncePress(e.currentTarget);
                setRepeats(value.maxRepeats - 1);
              }}
              className="neu-btn h-10 w-9 shrink-0 px-0"
            >
              <Minus {...iconProps} />
            </button>
            <input
              id="repeat-count"
              type="number"
              min={1}
              max={999}
              value={value.maxRepeats}
              onChange={(e) => setRepeats(Number(e.target.value))}
              className="neu-inset shadow-neu-inset h-10 w-full bg-transparent text-center font-mono text-sm tabular-nums text-fg outline-none"
            />
            <button
              type="button"
              aria-label="Increase repeats"
              onClick={(e) => {
                bouncePress(e.currentTarget);
                setRepeats(value.maxRepeats + 1);
              }}
              className="neu-btn h-10 w-9 shrink-0 px-0"
            >
              <Plus {...iconProps} />
            </button>
          </div>
        </div>
      </div>

      {/* Anti-spam Humanize Jitter */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <button
          type="button"
          role="switch"
          aria-checked={value.jitterPercent > 0}
          onClick={(e) => {
            bouncePress(e.currentTarget);
            onChange({ ...value, jitterPercent: value.jitterPercent > 0 ? 0 : 15 });
          }}
          className={`neu-btn h-8 px-3 text-xs ${value.jitterPercent > 0 ? 'neu-btn--active' : 'text-fg-2'}`}
        >
          <Shuffle {...iconProps} />
          <span>Humanize jitter</span>
          <span className="font-mono text-fg-3 tabular-nums">
            {value.jitterPercent > 0 ? `±${value.jitterPercent}%` : 'Off'}
          </span>
        </button>

        {value.jitterPercent > 0 && (
          <div className="flex items-center gap-1.5">
            {JITTER_PRESETS.map((pct) => (
              <button
                key={pct}
                type="button"
                onClick={(e) => {
                  bouncePress(e.currentTarget);
                  onChange({ ...value, jitterPercent: pct });
                }}
                className={`neu-btn h-8 px-2.5 font-mono text-xs tabular-nums ${
                  value.jitterPercent === pct ? 'neu-btn--active' : 'text-fg-3'
                }`}
              >
                ±{pct}%
              </button>
            ))}
          </div>
        )}
      </div>

      {throttle.exceeded && throttle.warning && (
        <div
          role="status"
          className="neu-inset shadow-neu-inset flex items-start gap-2.5 border-accent-instagram-2/40 px-3.5 py-2.5 text-xs text-accent-instagram-2"
        >
          <TriangleAlert {...iconProps} className="mt-0.5 shrink-0" />
          <span>{throttle.warning}</span>
        </div>
      )}

      <p className="text-xs text-fg-3">{summary}</p>
    </div>
  );
}
