import { X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AdapterRegistry } from '../../core/adapters/PlatformAdapters';
import { useGSAPAnimation } from '../../core/hooks/useGSAPAnimation';
import { computeAnalytics } from '../../core/scheduler/AnalyticsEngine';
import { VaultStorage } from '../../core/security/VaultStorage';
import type { ScheduledJob } from '../../types';

interface AnalyticsDashboardProps {
  jobs: ScheduledJob[];
  now?: number;
  onClose: () => void;
}

const iconProps = { size: 16, strokeWidth: 1.5 };
const GAUGE_ARC_LEN = Math.PI * 52; // Semicircle radius 52

export function AnalyticsDashboard({ jobs, now: nowProp, onClose }: AnalyticsDashboardProps) {
  const vault = useSyncExternalStore(VaultStorage.subscribe, VaultStorage.getAll);
  const [openedAt] = useState(Date.now);
  const now = nowProp ?? openedAt;
  const gaugeArcRef = useRef<SVGPathElement | null>(null);

  const snapshot = useMemo(() => computeAnalytics(jobs, vault, now), [jobs, vault, now]);

  const { scopeRef, createTimeline, bouncePress } = useGSAPAnimation<HTMLDivElement>((tl, scope) => {
    const dialog = scope.querySelector('.js-analytics-panel');
    const bars = scope.querySelectorAll('.js-hist-bar');
    if (dialog) {
      tl.fromTo(dialog, { autoAlpha: 0, y: 16 }, { autoAlpha: 1, y: 0, duration: 0.28, ease: 'power2.out' });
    }
    if (bars.length) {
      tl.fromTo(
        bars,
        { scaleY: 0, transformOrigin: '50% 100%' },
        { scaleY: 1, duration: 0.42, stagger: 0.015, ease: 'power2.out' },
        '-=0.14',
      );
    }
  });

  useEffect(() => {
    if (!gaugeArcRef.current) return;
    const ratio = Math.min(1, Math.max(0, snapshot.peakVelocityPercent / 100));
    createTimeline().to(gaugeArcRef.current, {
      strokeDashoffset: GAUGE_ARC_LEN * (1 - ratio),
      duration: 0.45,
      ease: 'power2.out',
      overwrite: 'auto',
    });
  }, [snapshot.peakVelocityPercent, createTimeline]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const maxBucket = Math.max(
    1,
    ...snapshot.hourlyHistogram.map((b) => b.delivered + b.scheduled),
  );

  const gaugeColor =
    snapshot.healthTier === 'Warning'
      ? 'var(--tiktok-2)'
      : snapshot.healthTier === 'Moderate'
        ? 'var(--instagram-2)'
        : 'var(--whatsapp)';

  const kpis: [label: string, figure: string, meta: string][] = [
    [
      'Total dispatches',
      snapshot.totalDispatches.toLocaleString(),
      snapshot.failedAttempts > 0
        ? `${snapshot.failedAttempts} failed attempts`
        : '0 failed attempts',
    ],
    [
      'Delivery success rate',
      `${snapshot.deliverySuccessRate.toFixed(1)}%`,
      `${snapshot.totalDispatches} delivered of ${snapshot.totalDispatches + snapshot.failedAttempts}`,
    ],
    [
      'Response rate',
      `${snapshot.responseRate.toFixed(1)}%`,
      `${snapshot.repliedCount} replies across ${snapshot.contactedCount} contacts`,
    ],
    [
      'Active accounts',
      snapshot.activeAccounts.toLocaleString(),
      'Configured across 7 platforms',
    ],
  ];

  return (
    <div
      ref={scopeRef}
      role="dialog"
      aria-modal="true"
      aria-label="Analytics and account health"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="js-analytics-panel glass-neu-panel bg-glass shadow-neu flex max-h-[92dvh] w-full max-w-5xl flex-col justify-between overflow-y-auto p-6">
        <div className="flex items-start justify-between gap-4 border-b border-hairline pb-4">
          <div className="space-y-0.5">
            <h2 className="text-base font-medium text-fg">Analytics and account health</h2>
            <p className="text-xs text-fg-2">
              Real-time delivery telemetry, two-way reply conversion, and hourly anti-ban velocity
            </p>
          </div>
          <button
            type="button"
            aria-label="Close analytics"
            onClick={(e) => {
              bouncePress(e.currentTarget);
              onClose();
            }}
            className="neu-btn h-8 w-8 shrink-0 px-0"
          >
            <X {...iconProps} />
          </button>
        </div>

        <div className="mt-5 space-y-5">
          {/* 4 KPI Stat Cards (Unslop: pure numbers + comparison context, no filler icons) */}
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {kpis.map(([label, figure, meta]) => (
              <div key={label} className="neu-inset shadow-neu-inset space-y-1 p-4">
                <span className="block text-xs text-fg-2">{label}</span>
                <div className="font-mono text-2xl font-medium tabular-nums text-fg">{figure}</div>
                <p className="font-mono text-[11px] tabular-nums text-fg-3">{meta}</p>
              </div>
            ))}
          </div>

          {/* Asymmetric Primary Chart + Side Health & Breakdown */}
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
            {/* Primary Chart: 24-Hour Activity Histogram */}
            <div className="neu-inset shadow-neu-inset flex flex-col justify-between p-5">
              <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <h3 className="text-sm font-medium text-fg">24-hour activity timeline</h3>
                  <p className="text-xs text-fg-3">Rolling 18h history and next 5h scheduled dispatches</p>
                </div>
                <div className="flex items-center gap-4 font-mono text-[11px] text-fg-3">
                  <span className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-xs bg-accent-whatsapp" />
                    Current hour
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-xs bg-fg-2" />
                    Delivered
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-xs bg-fg-3/50" />
                    Queued
                  </span>
                </div>
              </div>

              <svg viewBox="0 0 560 190" className="w-full overflow-visible" role="img" aria-label="24-hour delivery histogram">
                {/* Muted Horizontal Gridlines */}
                {[0, 0.5, 1].map((step) => {
                  const y = 152 - step * 130;
                  return (
                    <g key={step}>
                      <line
                        x1="28"
                        y1={y}
                        x2="552"
                        y2={y}
                        stroke="rgba(255, 255, 255, 0.06)"
                        strokeWidth="1"
                      />
                      <text
                        x="20"
                        y={y + 3}
                        textAnchor="end"
                        fill="var(--fg-3)"
                        fontSize="9"
                        fontFamily="var(--mono)"
                      >
                        {Math.round(step * maxBucket)}
                      </text>
                    </g>
                  );
                })}

                {/* 24 Bars */}
                {snapshot.hourlyHistogram.map((bucket, idx) => {
                  const slotW = (552 - 32) / 24;
                  const barW = Math.max(8, slotW - 6);
                  const x = 32 + idx * slotW + 3;
                  const delivH = (bucket.delivered / maxBucket) * 130;
                  const schedH = (bucket.scheduled / maxBucket) * 130;
                  const totalH = Math.max(bucket.delivered + bucket.scheduled > 0 ? 3 : 1, delivH + schedH);

                  const fill = bucket.isCurrent
                    ? 'var(--whatsapp)'
                    : bucket.delivered > 0
                      ? 'var(--fg-2)'
                      : 'rgba(154, 163, 178, 0.28)';

                  return (
                    <g key={`${bucket.hourLabel}-${idx}`}>
                      <rect
                        className="js-hist-bar"
                        x={x}
                        y={152 - totalH}
                        width={barW}
                        height={totalH}
                        rx="2"
                        fill={fill}
                      />
                      {(idx % 6 === 0 || bucket.isCurrent || idx === 23) && (
                        <text
                          x={x + barW / 2}
                          y="172"
                          textAnchor="middle"
                          fill={bucket.isCurrent ? 'var(--fg)' : 'var(--fg-3)'}
                          fontSize="9"
                          fontFamily="var(--mono)"
                        >
                          {bucket.isCurrent ? 'Now' : bucket.hourLabel}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>
            </div>

            {/* Side Column: Account Health Gauge + Ranked Platform Breakdown */}
            <div className="space-y-4">
              <div className="neu-inset shadow-neu-inset flex flex-col items-center p-4 text-center">
                <div className="flex w-full items-center justify-between text-xs">
                  <span className="font-medium text-fg-2">Account health</span>
                  <span className="font-mono text-fg" style={{ color: gaugeColor }}>
                    {snapshot.healthTier}
                  </span>
                </div>

                <svg viewBox="0 0 140 82" className="mt-2 h-24 w-40">
                  <path
                    d="M 18 70 A 52 52 0 0 1 122 70"
                    fill="none"
                    stroke="rgba(255, 255, 255, 0.08)"
                    strokeWidth="8"
                    strokeLinecap="round"
                  />
                  <path
                    ref={gaugeArcRef}
                    d="M 18 70 A 52 52 0 0 1 122 70"
                    fill="none"
                    stroke={gaugeColor}
                    strokeWidth="8"
                    strokeLinecap="round"
                    strokeDasharray={GAUGE_ARC_LEN}
                    strokeDashoffset={GAUGE_ARC_LEN}
                  />
                  <text
                    x="70"
                    y="62"
                    textAnchor="middle"
                    fill="var(--fg)"
                    fontSize="18"
                    fontWeight="500"
                    fontFamily="var(--mono)"
                  >
                    {snapshot.peakVelocityPercent}%
                  </text>
                </svg>

                <p className="font-mono text-[11px] text-fg-3">
                  Peak hourly velocity vs. safe platform ceiling
                </p>
              </div>

              {/* Ranked Platform Breakdown (Thin horizontal bars, smaller in kind) */}
              <div className="neu-inset shadow-neu-inset space-y-3 p-4">
                <span className="block text-xs font-medium text-fg-2">Platform breakdown</span>
                <ul className="space-y-2.5">
                  {snapshot.platformBreakdown.map((row) => (
                    <li key={row.platform} className={`platform-${row.platform} space-y-1`}>
                      <div className="flex items-center justify-between text-xs">
                        <span className="flex items-center gap-2 text-fg">
                          <span className="platform-dot" />
                          <span>{AdapterRegistry[row.platform].displayName}</span>
                        </span>
                        <span className="font-mono text-[11px] tabular-nums text-fg-3">
                          {row.delivered} sent · {row.pending} queued
                        </span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-xs bg-white/5">
                        <div
                          className="platform-fill h-full origin-left rounded-xs transition-transform duration-300 ease-out"
                          style={{ transform: `scaleX(${Math.max(0.02, row.sharePercent / 100)})` }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
