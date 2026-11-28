import { Calendar, Clock, Minus, Plus, Repeat, Shuffle, TriangleAlert } from 'lucide-react';
import { useMemo, useState } from 'react';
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
  extraBulkInHour?: number;
  existingJobs: ScheduledJob[];
  value: TimingValue;
  onChange: (next: TimingValue) => void;
}

const iconProps = { size: 16, strokeWidth: 1.5 };
const JITTER_PRESETS = [10, 15, 25] as const;
const INTERVAL_PRESETS: { label: string; mins: number }[] = [
  { label: '15m', mins: 15 },
  { label: '30m', mins: 30 },
  { label: '1h', mins: 60 },
  { label: '6h', mins: 360 },
  { label: '24h', mins: 1440 },
];
const pad = (n: number) => String(n).padStart(2, '0');
const dateSummary = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function toLocalInput(ts: number): string {
  const d = new Date(Number.isFinite(ts) ? ts : Date.now());
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatInterval(mins: number): string {
  if (mins < 60) return `${mins}m`;
  if (mins % 1440 === 0) return `${mins / 1440}d`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

const MODES: { id: 'SPECIFIC_TIME' | 'INTERVAL'; label: string; Icon: typeof Clock }[] = [
  { id: 'SPECIFIC_TIME', label: 'Single message', Icon: Clock },
  { id: 'INTERVAL', label: 'Recurring interval', Icon: Repeat },
];

export function TimingControls({
  platform,
  accountId,
  extraBulkInHour = 0,
  existingJobs,
  value,
  onChange,
}: TimingControlsProps) {
  const { scopeRef, bouncePress } = useGSAPAnimation<HTMLDivElement>();
  const [evalAnchor] = useState(Date.now);

  const isRecurring = value.mode === 'INTERVAL';

  const throttle = useMemo(
    () =>
      evaluateThrottleRisk(
        platform,
        extraBulkInHour > 0 ? null : value,
        existingJobs,
        evalAnchor,
        extraBulkInHour,
        accountId,
      ),
    [platform, value, existingJobs, evalAnchor, extraBulkInHour, accountId],
  );

  const selectMode = (mode: 'SPECIFIC_TIME' | 'INTERVAL') => {
    if (mode === 'SPECIFIC_TIME') {
      onChange({ ...value, mode: 'SPECIFIC_TIME', intervalMinutes: 0, maxRepeats: 1 });
    } else {
      onChange({
        ...value,
        mode: 'INTERVAL',
        intervalMinutes: value.intervalMinutes > 0 ? value.intervalMinutes : 30,
        maxRepeats: value.maxRepeats > 1 ? value.maxRepeats : 5,
      });
    }
  };

  const setRepeats = (raw: number) => {
    const next = Math.min(999, Math.max(2, Math.floor(raw) || 2));
    onChange({ ...value, mode: 'INTERVAL', maxRepeats: next });
  };

  const jitterNote = value.jitterPercent > 0 ? ` · ±${value.jitterPercent}% jitter` : '';
  const summary = !isRecurring
    ? `Sends once on ${dateSummary.format(value.targetTimestamp)}${jitterNote}`
    : `Sends every ${formatInterval(value.intervalMinutes)}, up to ${value.maxRepeats} times${jitterNote}`;

  return (
    <div ref={scopeRef} className="space-y-4">
      <div className="space-y-2">
        <span className="block text-xs font-medium text-fg-2">Schedule mode</span>
        <div role="radiogroup" aria-label="Schedule mode" className="grid grid-cols-2 gap-2">
          {MODES.map(({ id, label, Icon }) => {
            const active = (isRecurring ? 'INTERVAL' : 'SPECIFIC_TIME') === id;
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
            {!isRecurring ? 'Delivery time' : 'Start time'}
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

      {isRecurring && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="text-xs font-medium text-fg-2">Interval presets</span>
            <div className="flex flex-wrap items-center gap-1">
              {INTERVAL_PRESETS.map((p) => (
                <button
                  key={p.mins}
                  type="button"
                  onClick={(e) => {
                    bouncePress(e.currentTarget);
                    onChange({
                      ...value,
                      mode: 'INTERVAL',
                      intervalMinutes: p.mins,
                      maxRepeats: Math.max(2, value.maxRepeats),
                    });
                  }}
                  className={`neu-keycap cursor-pointer px-2 ${
                    value.intervalMinutes === p.mins ? 'text-fg' : 'text-fg-3'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-[1fr_148px]">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="interval-slider" className="text-xs font-medium text-fg-2">
                  Repeat every
                </label>
                <span className="font-mono text-xs tabular-nums text-fg-2">
                  {formatInterval(value.intervalMinutes)}
                </span>
              </div>
              <input
                id="interval-slider"
                type="range"
                min={1}
                max={240}
                step={1}
                value={Math.min(240, Math.max(1, value.intervalMinutes))}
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
                Repeat limit
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-label="Decrease repeats"
                  disabled={value.maxRepeats <= 2}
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
                  min={2}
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
        </div>
      )}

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
