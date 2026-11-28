import { PLATFORMS } from '../adapters/PlatformAdapters.ts';
import { HOURLY_SAFETY_LIMITS, evaluateThrottleRisk } from './SafetyLimits.ts';
import { ROTATE_ALL_ACCOUNTS, type PlatformType, type ScheduledJob, type VaultCredentials } from '../../types';

export type HealthTier = 'Safe' | 'Moderate' | 'Warning';

export interface HourlyBucket {
  hourLabel: string;
  delivered: number;
  scheduled: number;
  isCurrent: boolean;
}

export interface PlatformStatRow {
  platform: PlatformType;
  delivered: number;
  pending: number;
  failed: number;
  sharePercent: number;
  velocityRatio: number;
}

export interface AnalyticsSnapshot {
  totalDispatches: number;
  failedAttempts: number;
  deliverySuccessRate: number;
  repliedCount: number;
  contactedCount: number;
  responseRate: number;
  activeAccounts: number;
  healthTier: HealthTier;
  peakVelocityPercent: number;
  hourlyHistogram: HourlyBucket[];
  platformBreakdown: PlatformStatRow[];
}

const pad = (n: number) => String(n).padStart(2, '0');

export function computeAnalytics(
  jobs: ScheduledJob[],
  vault: VaultCredentials,
  now = Date.now(),
): AnalyticsSnapshot {
  let deliveredLogs = 0;
  let failedAttempts = 0;
  const contactedSet = new Set<string>();
  const repliedSet = new Set<string>();

  for (const job of jobs) {
    const key = `${job.platform}:${job.recipient.toLowerCase()}`;
    if (job.currentCount > 0 || job.repliedAt) contactedSet.add(key);
    if (job.repliedAt) repliedSet.add(key);

    for (const log of job.logs) {
      if (log.status === 'DELIVERED') deliveredLogs++;
      else failedAttempts++;
    }
  }

  const totalDispatches = Math.max(
    deliveredLogs,
    jobs.reduce((sum, j) => sum + j.currentCount, 0),
  );
  const totalAttempts = totalDispatches + failedAttempts;
  const deliverySuccessRate = totalAttempts > 0 ? (totalDispatches / totalAttempts) * 100 : 100;
  const responseRate = contactedSet.size > 0 ? (repliedSet.size / contactedSet.size) * 100 : 0;

  const activeAccounts = PLATFORMS.reduce((sum, p) => sum + (vault[p]?.length ?? 0), 0);

  // Build 24-hour timeline centered from (now - 18h) to (now + 5h) so both past deliveries & upcoming queue show
  const currentHourFloor = new Date(now);
  currentHourFloor.setMinutes(0, 0, 0);
  const anchorMs = currentHourFloor.getTime() - 18 * 3_600_000;

  const hourlyHistogram: HourlyBucket[] = Array.from({ length: 24 }, (_, idx) => {
    const bucketStart = anchorMs + idx * 3_600_000;
    const d = new Date(bucketStart);
    return {
      hourLabel: `${pad(d.getHours())}:00`,
      delivered: 0,
      scheduled: 0,
      isCurrent: bucketStart === currentHourFloor.getTime(),
    };
  });

  for (const job of jobs) {
    for (const log of job.logs) {
      if (log.status !== 'DELIVERED') continue;
      const idx = Math.floor((log.timestamp - anchorMs) / 3_600_000);
      if (idx >= 0 && idx < 24) hourlyHistogram[idx]!.delivered++;
    }
    if (job.status === 'SCHEDULED' || job.status === 'RETRYING') {
      const idx = Math.floor((job.nextRunTimestamp - anchorMs) / 3_600_000);
      if (idx >= 0 && idx < 24) hourlyHistogram[idx]!.scheduled++;
    }
  }

  // Per-platform breakdown & peak safety velocity
  let peakVelocityPercent = 0;
  const rawRows = PLATFORMS.map((p) => {
    const pJobs = jobs.filter((j) => j.platform === p);
    const delivered = pJobs.reduce((sum, j) => sum + j.currentCount, 0);
    const pending = pJobs.filter((j) => j.status === 'SCHEDULED' || j.status === 'RETRYING').length;
    const failed = pJobs.filter((j) => j.status === 'FAILED').length;

    const risk = evaluateThrottleRisk(p, null, jobs, now, 0, ROTATE_ALL_ACCOUNTS);
    const safeCap = Math.max(1, HOURLY_SAFETY_LIMITS[p] * Math.max(1, vault[p]?.length ?? 1));
    const velocityRatio = Math.min(1.5, risk.projectedPerHour / safeCap);
    peakVelocityPercent = Math.max(peakVelocityPercent, Math.round(velocityRatio * 100));

    return { platform: p, delivered, pending, failed, velocityRatio, total: delivered + pending };
  });

  const grandTotal = Math.max(
    1,
    rawRows.reduce((s, r) => s + r.total, 0),
  );

  const platformBreakdown: PlatformStatRow[] = rawRows
    .map((r) => ({
      platform: r.platform,
      delivered: r.delivered,
      pending: r.pending,
      failed: r.failed,
      sharePercent: Math.round((r.total / grandTotal) * 100),
      velocityRatio: r.velocityRatio,
    }))
    .sort((a, b) => b.delivered + b.pending - (a.delivered + a.pending));

  const healthTier: HealthTier =
    peakVelocityPercent > 85 ? 'Warning' : peakVelocityPercent >= 50 ? 'Moderate' : 'Safe';

  return {
    totalDispatches,
    failedAttempts,
    deliverySuccessRate,
    repliedCount: repliedSet.size,
    contactedCount: contactedSet.size,
    responseRate,
    activeAccounts,
    healthTier,
    peakVelocityPercent,
    hourlyHistogram,
    platformBreakdown,
  };
}
