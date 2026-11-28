import { Calendar, Clock, Clock3, Minus, Plus, Repeat, Shuffle, TriangleAlert, Zap } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useGSAPAnimation } from '../../core/hooks/useGSAPAnimation';
import { evaluateThrottleRisk } from '../../core/scheduler/SafetyLimits';
import type { DelayUnit, PlatformType, ScheduledJob, ScheduleMode, TimeWindowConfig } from '../../types';

export interface TimingValue {
  mode: ScheduleMode;
  targetTimestamp: number;
  intervalMinutes: number;
  maxRepeats: number;
  jitterPercent: number;
  timeWindow?: TimeWindowConfig;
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
const HOURS_24 = Array.from({ length: 24 }, (_, h) => h);
const pad = (n: number) => String(n).padStart(2, '0');
const dateSummary = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function toLocalInput(ts: number): string {
  const d = new Date(Number.isFinite(ts) ? ts : Date.now());
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatHourLabel(h: number): string {
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${pad(h)}:00 (${h12}:00 ${suffix})`;
}

function formatIntervalCompact(mins: number): string {
  if (mins <= 0) return '0m';
  if (mins % 1440 === 0) {
    const d = mins / 1440;
    return `${d} ${d === 1 ? 'day' : 'days'}`;
  }
  if (mins % 60 === 0) {
    const h = mins / 60;
    return `${h} ${h === 1 ? 'hour' : 'hours'}`;
  }
  return `${mins} min`;
}

function deriveUnitAndAmount(intervalMinutes: number): { unit: DelayUnit; amount: number } {
  if (intervalMinutes >= 1440 && intervalMinutes % 1440 === 0) {
    return { unit: 'days', amount: intervalMinutes / 1440 };
  }
  if (intervalMinutes >= 60 && intervalMinutes % 60 === 0) {
    return { unit: 'hours', amount: intervalMinutes / 60 };
  }
  return { unit: 'minutes', amount: Math.max(1, intervalMinutes || 30) };
}

function unitMultiplier(unit: DelayUnit): number {
  if (unit === 'days') return 1440;
  if (unit === 'hours') return 60;
  return 1;
}

const MODES: { id: ScheduleMode; label: string; Icon: typeof Clock }[] = [
  { id: 'SPECIFIC_TIME', label: 'Single time', Icon: Clock },
  { id: 'INTERVAL', label: 'Recurring', Icon: Repeat },
  { id: 'BURST_N', label: 'Burst (1s gap)', Icon: Zap },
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

  const derived = deriveUnitAndAmount(value.intervalMinutes);
  const [unitOverride, setUnitOverride] = useState<DelayUnit | null>(null);
  const activeUnit: DelayUnit = unitOverride ?? derived.unit;
  const activeAmount = Math.max(1, Math.round((value.intervalMinutes || 60) / unitMultiplier(activeUnit)));

  const timeWindow: TimeWindowConfig = value.timeWindow ?? {
    enabled: false,
    startHour: 13,
    endHour: 15,
  };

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

  const selectMode = (mode: ScheduleMode) => {
    if (mode === 'SPECIFIC_TIME') {
      onChange({ ...value, mode: 'SPECIFIC_TIME', intervalMinutes: 0, maxRepeats: 1 });
    } else if (mode === 'INTERVAL') {
      setUnitOverride('days');
      onChange({
        ...value,
        mode: 'INTERVAL',
        intervalMinutes: value.intervalMinutes > 0 ? value.intervalMinutes : 1440,
        maxRepeats: value.maxRepeats > 1 ? value.maxRepeats : 7,
      });
    } else {
      onChange({
        ...value,
        mode: 'BURST_N',
        intervalMinutes: 0,
        maxRepeats: value.maxRepeats > 1 ? value.maxRepeats : 5,
        jitterPercent: 0,
      });
    }
  };

  const updateIntervalAmount = (rawAmount: number, unit: DelayUnit) => {
    const clean = Math.max(1, Math.min(365, Math.floor(rawAmount) || 1));
    setUnitOverride(unit);
    onChange({
      ...value,
      mode: 'INTERVAL',
      intervalMinutes: clean * unitMultiplier(unit),
      maxRepeats: Math.max(2, value.maxRepeats),
    });
  };

  const setRepeats = (raw: number) => {
    const next = Math.min(999, Math.max(2, Math.floor(raw) || 2));
    onChange({ ...value, maxRepeats: next });
  };

  const windowNote = timeWindow.enabled
    ? ` · window ${pad(timeWindow.startHour)}:00–${pad(timeWindow.endHour)}:00`
    : '';
  const jitterNote =
    value.mode !== 'BURST_N' && value.jitterPercent > 0 ? ` · ±${value.jitterPercent}% jitter` : '';

  const summary =
    value.mode === 'SPECIFIC_TIME'
      ? `Sends once on ${dateSummary.format(value.targetTimestamp)}${windowNote}`
      : value.mode === 'INTERVAL'
        ? `Sends every ${formatIntervalCompact(value.intervalMinutes)}, up to ${value.maxRepeats} runs${windowNote}${jitterNote}`
        : `Rapid burst: sends ${value.maxRepeats} messages 1.0s apart starting ${dateSummary.format(value.targetTimestamp)}`;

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
                className={`neu-btn h-9 px-2.5 text-xs ${active ? 'neu-btn--active' : 'text-fg-2'}`}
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
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={(e) => {
                bouncePress(e.currentTarget);
                onChange({ ...value, targetTimestamp: Date.now() + 5_000 });
              }}
              className="font-mono text-xs text-fg-3 transition-colors hover:text-fg"
            >
              Now + 5s
            </button>
            <span className="text-fg-3">·</span>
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

      {/* Recurring Interval Controls (Minutes / Hours / Days + Repeat Limit) */}
      {value.mode === 'INTERVAL' && (
        <div className="grid gap-3 sm:grid-cols-[1fr_144px]">
          <div className="space-y-2">
            <label htmlFor="interval-amount" className="block text-xs font-medium text-fg-2">
              Repeat every
            </label>
            <div className="grid grid-cols-[76px_1fr] gap-2">
              <input
                id="interval-amount"
                type="number"
                min={1}
                max={365}
                value={activeAmount}
                onChange={(e) => updateIntervalAmount(Number(e.target.value), activeUnit)}
                className="neu-inset shadow-neu-inset h-10 w-full bg-transparent text-center font-mono text-sm tabular-nums text-fg outline-none"
              />
              <div className="neu-inset shadow-neu-inset grid h-10 grid-cols-3 gap-1 p-1">
                {(['minutes', 'hours', 'days'] as DelayUnit[]).map((u) => (
                  <button
                    key={u}
                    type="button"
                    onClick={(e) => {
                      bouncePress(e.currentTarget);
                      updateIntervalAmount(activeAmount, u);
                    }}
                    className={`rounded-md text-xs font-medium capitalize transition-colors ${
                      activeUnit === u ? 'bg-white/10 text-fg' : 'text-fg-3 hover:text-fg-2'
                    }`}
                  >
                    {u}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <label htmlFor="repeat-count" className="block text-xs font-medium text-fg-2">
              Total runs
            </label>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label="Decrease runs"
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
                aria-label="Increase runs"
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
      )}

      {/* 1-Second Rapid Burst Controls */}
      {value.mode === 'BURST_N' && (
        <div className="neu-inset shadow-neu-inset flex flex-wrap items-center justify-between gap-3 p-3.5">
          <div className="space-y-0.5">
            <span className="flex items-center gap-1.5 text-xs font-medium text-fg">
              <Zap size={14} strokeWidth={1.5} className="text-accent-whatsapp" />
              <span>Rapid burst · fixed 1.0s spacing</span>
            </span>
            <p className="text-[11px] text-fg-3">
              Clears composer after each send · use <span className="font-mono text-fg-2">{'{count}'}</span> to number each burst
            </p>
          </div>

          <div className="flex items-center gap-1.5">
            {([5, 10, 25] as const).map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={(e) => {
                  bouncePress(e.currentTarget);
                  setRepeats(preset);
                }}
                className={`neu-keycap cursor-pointer px-2 font-mono tabular-nums ${
                  value.maxRepeats === preset ? 'border-white/25 text-fg' : 'text-fg-3'
                }`}
              >
                {preset}×
              </button>
            ))}
            <input
              id="burst-repeat-count"
              type="number"
              min={2}
              max={999}
              aria-label="Burst message count"
              value={value.maxRepeats}
              onChange={(e) => setRepeats(Number(e.target.value))}
              className="neu-inset h-8 w-16 bg-transparent text-center font-mono text-xs tabular-nums text-fg outline-none"
            />
          </div>
        </div>
      )}

      {/* Allowed Sending Hours (Daily Time Window) */}
      {value.mode !== 'BURST_N' && (
        <div className="neu-inset shadow-neu-inset space-y-3 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-xs font-medium text-fg-2">
              <Clock3 size={14} strokeWidth={1.5} className="text-fg-3" />
              <span>Allowed sending hours</span>
            </span>

            <button
              type="button"
              role="switch"
              aria-checked={timeWindow.enabled}
              onClick={(e) => {
                bouncePress(e.currentTarget);
                onChange({
                  ...value,
                  timeWindow: { ...timeWindow, enabled: !timeWindow.enabled },
                });
              }}
              className={`neu-keycap cursor-pointer px-2.5 ${
                timeWindow.enabled ? 'border-accent-whatsapp/40 text-fg' : 'text-fg-3'
              }`}
            >
              {timeWindow.enabled
                ? `${pad(timeWindow.startHour)}:00 – ${pad(timeWindow.endHour)}:00`
                : 'Any hour'}
            </button>
          </div>

          {timeWindow.enabled && (
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label htmlFor="window-start-hour" className="block text-[11px] text-fg-3">
                  Window opens
                </label>
                <div className="neu-inset flex h-9 items-center px-2.5">
                  <select
                    id="window-start-hour"
                    value={timeWindow.startHour}
                    onChange={(e) =>
                      onChange({
                        ...value,
                        timeWindow: { ...timeWindow, startHour: Number(e.target.value) },
                      })
                    }
                    className="w-full cursor-pointer bg-obsidian/0 font-mono text-xs text-fg outline-none [&>option]:bg-obsidian"
                  >
                    {HOURS_24.map((h) => (
                      <option key={h} value={h}>
                        {formatHourLabel(h)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label htmlFor="window-end-hour" className="block text-[11px] text-fg-3">
                  Window closes
                </label>
                <div className="neu-inset flex h-9 items-center px-2.5">
                  <select
                    id="window-end-hour"
                    value={timeWindow.endHour}
                    onChange={(e) =>
                      onChange({
                        ...value,
                        timeWindow: { ...timeWindow, endHour: Number(e.target.value) },
                      })
                    }
                    className="w-full cursor-pointer bg-obsidian/0 font-mono text-xs text-fg outline-none [&>option]:bg-obsidian"
                  >
                    {HOURS_24.map((h) => (
                      <option key={h} value={h}>
                        {formatHourLabel(h)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Anti-spam Humanize Jitter */}
      {value.mode !== 'BURST_N' && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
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
      )}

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
