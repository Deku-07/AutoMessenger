import { ROTATE_ALL_ACCOUNTS, type PlatformType, type ScheduledJob, type ScheduleMode } from '../../types';
import { VaultStorage } from '../security/VaultStorage.ts';

/** Conservative per-account hourly dispatch ceilings to prevent automated rate/account flags. */
export const HOURLY_SAFETY_LIMITS: Record<PlatformType, number> = {
  whatsapp: 45,
  instagram: 30,
  facebook: 60,
  tiktok: 25,
  x: 40,
  gmail: 50,
  youtube: 30,
};

export interface ThrottleDraft {
  mode: ScheduleMode;
  targetTimestamp: number;
  intervalMinutes: number;
  maxRepeats: number;
}

export interface ThrottleAssessment {
  limitPerHour: number;
  projectedPerHour: number;
  exceeded: boolean;
  warning: string | null;
}

function estimateSendsInHour(
  mode: ScheduleMode,
  nextTs: number,
  intervalMinutes: number,
  remainingRepeats: number,
  windowStart: number,
): number {
  const windowEnd = windowStart + 3_600_000;
  if (remainingRepeats <= 0 || nextTs > windowEnd) return 0;
  const effectiveStart = Math.max(windowStart, nextTs);
  if (mode === 'SPECIFIC_TIME') return 1;
  if (mode === 'BURST_N' || intervalMinutes <= 0) {
    const maxFit = Math.floor((windowEnd - effectiveStart) / 1500) + 1;
    return Math.min(remainingRepeats, Math.max(1, maxFit));
  }
  const stepMs = intervalMinutes * 60_000;
  const maxFit = Math.floor((windowEnd - effectiveStart) / stepMs) + 1;
  return Math.min(remainingRepeats, Math.max(1, maxFit));
}

export function evaluateThrottleRisk(
  platform: PlatformType,
  draft: ThrottleDraft | null,
  existingJobs: ScheduledJob[],
  now = Date.now(),
  extraBatchInHour = 0,
  accountId?: string,
): ThrottleAssessment {
  const poolSize =
    accountId === ROTATE_ALL_ACCOUNTS ? Math.max(1, VaultStorage.getAccounts(platform).length) : 1;
  const limitPerHour = HOURLY_SAFETY_LIMITS[platform] * poolSize;
  let projected = extraBatchInHour;

  for (const j of existingJobs) {
    if (j.platform !== platform) continue;
    if (j.status !== 'SCHEDULED' && j.status !== 'RETRYING' && j.status !== 'RUNNING') continue;
    projected += estimateSendsInHour(
      j.mode,
      j.nextRunTimestamp,
      j.intervalMinutes,
      j.maxRepeats - j.currentCount,
      now,
    );
  }

  if (draft) {
    projected += estimateSendsInHour(
      draft.mode,
      draft.targetTimestamp,
      draft.intervalMinutes,
      draft.maxRepeats,
      now,
    );
  }

  const exceeded = projected > limitPerHour;
  return {
    limitPerHour,
    projectedPerHour: projected,
    exceeded,
    warning: exceeded
      ? `Projected ${projected}/hr exceeds safe threshold (${limitPerHour}/hr across ${poolSize} ${poolSize === 1 ? 'account' : 'accounts'}) — rotate more accounts, add jitter, or widen stagger`
      : null,
  };
}
