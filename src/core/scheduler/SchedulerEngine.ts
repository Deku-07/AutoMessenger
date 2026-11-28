import {
  ROTATE_ALL_ACCOUNTS,
  type ExecutionLog,
  type InboundReply,
  type JobDraft,
  type PlatformType,
  type ScheduledJob,
  type SendResult,
  type TimeWindowConfig,
} from '../../types';
import { AdapterRegistry, PLATFORMS, pickSenderAccount } from '../adapters/PlatformAdapters.ts';
import { playDeliveryChime } from '../audio/SoundEffects.ts';
import { RecipientDirectory } from '../recipients/RecipientDirectory.ts';
import { VaultStorage } from '../security/VaultStorage.ts';
import { resolveTemplate } from '../templates/SpintaxEngine.ts';
import { StorageProvider, createJob, demoJobs } from './StorageProvider.ts';

export const TICK_MS = 1000;
export const BURST_GAP_MS = 1000;
export const PLATFORM_DISPATCH_SPACING_MS = 3000;
export const PLATFORM_COLLISION_STAGGER_MS = 4000;
export const MAX_RETRIES = 3;
export const STOP_ON_REPLY_DETAIL = 'Sequence auto-stopped: recipient replied';
export const STOP_ON_CHAT_REPLY_DETAIL = 'Sequence auto-stopped: recipient replied in chat';
const LOG_CAP = 100;
const REPLY_POLL_EVERY_TICKS = 15;

export const canonicalRecipient = (raw: string): string => {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.includes('@') && !trimmed.startsWith('@')) {
    return trimmed.replace(/\s+/g, '');
  }
  return trimmed.replace(/^@/, '').replace(/[\s().-]/g, '');
};

/**
 * Clamps a candidate epoch timestamp so it falls inside `[startHour:00, endHour:00]` local time.
 * - If earlier than `startHour` today -> advances to `startHour:00:00` today.
 * - If past `endHour` today -> advances to `startHour:00:00` tomorrow.
 * - Supports overnight windows (`startHour > endHour`, e.g. 22:00–06:00).
 */
export function clampToTimeWindow(timestamp: number, timeWindow?: TimeWindowConfig): number {
  if (!timeWindow || !timeWindow.enabled) return timestamp;
  const startH = Math.max(0, Math.min(23, Math.floor(timeWindow.startHour)));
  const endH = Math.max(0, Math.min(23, Math.floor(timeWindow.endHour)));

  const d = new Date(timestamp);
  const minsOfDay =
    d.getHours() * 60 + d.getMinutes() + (d.getSeconds() > 0 || d.getMilliseconds() > 0 ? 0.001 : 0);
  const startMins = startH * 60;
  const endMins = endH === startH ? startH * 60 + 59.999 : endH * 60;

  if (startH <= endH) {
    if (minsOfDay >= startMins && minsOfDay <= endMins) return timestamp;
    const next = new Date(timestamp);
    if (minsOfDay < startMins) {
      next.setHours(startH, 0, 0, 0);
    } else {
      next.setDate(next.getDate() + 1);
      next.setHours(startH, 0, 0, 0);
    }
    return next.getTime();
  }

  // Overnight window (e.g. 22:00 to 06:00)
  if (minsOfDay >= startMins || minsOfDay <= endMins) return timestamp;
  const next = new Date(timestamp);
  next.setHours(startH, 0, 0, 0);
  return next.getTime();
}

export function applyJitterMs(baseMs: number, jitterPercent = 0, rng = Math.random): number {
  if (jitterPercent <= 0) return baseMs;
  const pct = Math.min(50, Math.max(0, jitterPercent));
  const variance = ((rng() * 2 - 1) * pct) / 100;
  return Math.max(500, Math.round(baseMs * (1 + variance)));
}

interface TauriInternals {
  invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
}

const getTauri = (): TauriInternals | null =>
  typeof window !== 'undefined'
    ? ((window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__ ?? null)
    : null;

export const computeBackoffMs = (retryAttempt: number): number =>
  Math.min(Math.pow(2, retryAttempt) * 2000, 60_000);

function failStreak(logs: ExecutionLog[]): number {
  let n = 0;
  for (let i = logs.length - 1; i >= 0 && logs[i].status === 'FAILED'; i--) n++;
  return n;
}

function notifySystem(title: string, body: string): void {
  const tauri = getTauri();
  if (tauri) {
    void tauri.invoke('notify_os', { title, body }).catch(() => {});
    return;
  }
  if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
    try {
      new Notification(title, { body });
    } catch {
      /* ignore notification errors */
    }
  }
}

function syncSystemTray(jobs: ScheduledJob[]): void {
  const tauri = getTauri();
  if (!tauri) return;
  const pending = jobs.filter(
    (j) => j.status === 'SCHEDULED' || j.status === 'RETRYING' || j.status === 'RUNNING',
  ).length;
  void tauri.invoke('update_tray_status', { statusText: `Active Jobs: ${pending} pending` }).catch(() => {});

  const assistant = VaultStorage.getAssistantSettings();
  const summary = JSON.stringify({
    ok: true,
    total: jobs.length,
    scheduled: jobs.filter((j) => j.status === 'SCHEDULED').length,
    running: jobs.filter((j) => j.status === 'RUNNING').length,
    completed: jobs.filter((j) => j.status === 'COMPLETED').length,
    failed: jobs.filter((j) => j.status === 'FAILED').length,
    delivered: jobs.reduce((s, j) => s + j.currentCount, 0),
    timestamp: Date.now(),
  });
  void tauri
    .invoke('sync_local_api_state', {
      apiToken: assistant.localApiToken,
      summaryJson: summary,
    })
    .catch(() => {});
}

function csvCell(val: string | number): string {
  const str = String(val);
  return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

function resolveDraftAccountMeta(d: JobDraft): { accountId?: string; accountLabel: string } {
  if (d.accountId === ROTATE_ALL_ACCOUNTS) {
    return { accountId: ROTATE_ALL_ACCOUNTS, accountLabel: 'Rotate all' };
  }
  const acc = VaultStorage.resolveAccount(d.platform, d.accountId);
  return { accountId: acc.id, accountLabel: d.accountLabel ?? acc.label };
}

function validate(d: JobDraft): string | null {
  const adapter = AdapterRegistry[d.platform];
  if (!adapter) return 'Unknown platform';
  const r = adapter.validateRecipient(d.recipient);
  if (!r.valid) return r.hint ?? 'Invalid recipient';
  if (!d.message.trim()) return 'Message is empty';
  if (!Number.isInteger(d.maxRepeats) || d.maxRepeats < 1) return 'Repeat count must be a whole number of at least 1';
  if (!Number.isFinite(d.intervalMinutes) || d.intervalMinutes < 0) return 'Interval cannot be negative';
  if (d.mode === 'INTERVAL' && d.intervalMinutes <= 0) return 'Interval must be greater than 0 minutes';
  if (!Number.isFinite(d.targetTimestamp)) return 'Pick a valid date and time';
  return null;
}

export class SchedulerEngine {
  private jobs: ScheduledJob[] = StorageProvider.load();
  private inFlight = new Set<string>();
  private activePlatformDispatches = new Set<PlatformType>();
  private platformCooldownUntil = new Map<PlatformType, number>();
  private listeners = new Set<() => void>();
  private timer?: ReturnType<typeof setInterval>;
  private worker?: Worker;
  private holders = 0;
  private tickCount = 0;
  private pollingReplies = false;

  constructor() {
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('tray://pause-all', () => this.pauseAll());
      window.addEventListener('api://schedule-job', ((ev: CustomEvent<JobDraft>) => {
        if (ev.detail) {
          try {
            this.add(ev.detail);
          } catch {
            /* invalid external payload ignored */
          }
        }
      }) as EventListener);
    }
    syncSystemTray(this.jobs);
  }

  getJobs = () => this.jobs;

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };

  start = () => {
    if (this.holders++ === 0) {
      this.startClock();
      this.tick();
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (--this.holders === 0) this.stopClock();
    };
  };

  private startClock() {
    if (typeof window !== 'undefined' && typeof Worker !== 'undefined') {
      try {
        this.worker = new Worker(new URL('./ticker.worker.ts', import.meta.url), { type: 'module' });
        this.worker.onmessage = () => this.tick();
        this.worker.postMessage('START');
        return;
      } catch {
        this.worker = undefined;
      }
    }
    this.timer = setInterval(this.tick, TICK_MS);
  }

  private stopClock() {
    if (this.worker) {
      this.worker.postMessage('STOP');
      this.worker.terminate();
      this.worker = undefined;
    }
    if (this.timer !== undefined) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  /**
   * Ensures jobs scheduled on the same platform never collide at the exact same timestamp:
   * simultaneous or sub-4s overlapping jobs are automatically staggered (T, T + 4s, T + 8s, ...).
   */
  private staggerPlatformCollisions(jobs: ScheduledJob[]): ScheduledJob[] {
    const lastSlotByPlatform = new Map<PlatformType, number>();
    let mutated = false;

    const indices = jobs
      .map((j, idx) => ({ j, idx }))
      .filter(({ j }) => j.status === 'SCHEDULED' || j.status === 'RETRYING')
      .sort((a, b) => a.j.nextRunTimestamp - b.j.nextRunTimestamp);

    const updated = [...jobs];
    for (const { j, idx } of indices) {
      const prevSlot = lastSlotByPlatform.get(j.platform);
      if (prevSlot !== undefined && j.nextRunTimestamp < prevSlot + PLATFORM_COLLISION_STAGGER_MS) {
        const staggeredTs = prevSlot + PLATFORM_COLLISION_STAGGER_MS;
        updated[idx] = { ...j, nextRunTimestamp: staggeredTs };
        lastSlotByPlatform.set(j.platform, staggeredTs);
        mutated = true;
      } else {
        lastSlotByPlatform.set(j.platform, j.nextRunTimestamp);
      }
    }

    return mutated ? updated : jobs;
  }

  tick = (now = Date.now()) => {
    this.tickCount++;

    const dueJobs = this.jobs
      .filter(
        (job) =>
          (job.status === 'SCHEDULED' || job.status === 'RETRYING') &&
          now >= job.nextRunTimestamp &&
          !this.inFlight.has(job.id),
      )
      .sort((a, b) => a.nextRunTimestamp - b.nextRunTimestamp);

    const deferredUpdates = new Map<string, number>();
    const nextSlotByPlatform = new Map<PlatformType, number>();

    for (const job of dueJobs) {
      // Enforce daily Allowed Sending Hours window before dispatching
      if (job.timeWindow?.enabled) {
        const clampedNow = clampToTimeWindow(now, job.timeWindow);
        if (clampedNow > now) {
          deferredUpdates.set(job.id, clampedNow);
          continue;
        }
      }

      const cooldownUntil = this.platformCooldownUntil.get(job.platform) ?? 0;
      const platformBusy =
        this.activePlatformDispatches.has(job.platform) || now < cooldownUntil;

      if (platformBusy) {
        const anchor = Math.max(
          now,
          cooldownUntil,
          nextSlotByPlatform.get(job.platform) ?? 0,
        );
        const staggeredTs =
          nextSlotByPlatform.has(job.platform)
            ? anchor + PLATFORM_COLLISION_STAGGER_MS
            : Math.max(now + PLATFORM_COLLISION_STAGGER_MS, cooldownUntil);
        nextSlotByPlatform.set(job.platform, staggeredTs);
        if (job.nextRunTimestamp < staggeredTs) {
          deferredUpdates.set(job.id, staggeredTs);
        }
        continue;
      }

      // Acquire platform mutex immediately before async fire so no second job on this platform starts
      this.activePlatformDispatches.add(job.platform);
      nextSlotByPlatform.set(job.platform, now);
      void this.fire(job.id);
    }

    if (deferredUpdates.size > 0) {
      this.commit(
        this.jobs.map((j) => {
          const nextTs = deferredUpdates.get(j.id);
          return nextTs !== undefined ? { ...j, nextRunTimestamp: nextTs } : j;
        }),
      );
    }

    if (this.tickCount % REPLY_POLL_EVERY_TICKS === 0) {
      void this.pollInboundReplies();
    }
  };

  /** Checks adapter inbound reply endpoints and auto-stops active sequences for replying contacts. */
  pollInboundReplies = async (): Promise<number> => {
    if (this.pollingReplies) return 0;
    this.pollingReplies = true;
    let totalStopped = 0;
    try {
      for (const p of PLATFORMS) {
        const watched = this.jobs.filter(
          (j) =>
            j.platform === p &&
            j.stopOnReply &&
            (j.status === 'SCHEDULED' || j.status === 'RETRYING'),
        );
        if (!watched.length) continue;
        const checker = AdapterRegistry[p].checkInboundReplies;
        if (!checker) continue;

        const recipients = Array.from(new Set(watched.map((j) => j.recipient)));
        const earliest = Math.min(...watched.map((j) => j.createdAt));
        const replies = await checker.call(AdapterRegistry[p], recipients, earliest);
        for (const rep of replies) {
          totalStopped += this.ingestInboundReply(rep);
        }
      }
    } finally {
      this.pollingReplies = false;
    }
    return totalStopped;
  };

  /** Processes an inbound reply and halts remaining Stop-on-Reply jobs for that recipient. */
  ingestInboundReply = (reply: InboundReply): number => {
    const senderKey = canonicalRecipient(reply.sender);
    if (!senderKey) return 0;

    let stoppedCount = 0;
    let changed = false;

    const matchingSequenceIds = new Set(
      this.jobs
        .filter((j) => j.platform === reply.platform && canonicalRecipient(j.recipient) === senderKey && j.sequenceId)
        .map((j) => j.sequenceId!),
    );

    const nextJobs = this.jobs.map((job): ScheduledJob => {
      const sameRecipient =
        job.platform === reply.platform && canonicalRecipient(job.recipient) === senderKey;
      const sameSequence = Boolean(job.sequenceId && matchingSequenceIds.has(job.sequenceId));
      if (!sameRecipient && !sameSequence) return job;

      const active =
        job.status === 'SCHEDULED' || job.status === 'RETRYING' || job.status === 'PAUSED';

      if (job.stopOnReply && active) {
        stoppedCount++;
        changed = true;
        const stopLog: ExecutionLog = {
          id: crypto.randomUUID(),
          timestamp: reply.timestamp,
          attemptNumber: 1,
          status: 'DELIVERED',
          platform: job.platform,
          recipient: job.recipient,
          detail: STOP_ON_REPLY_DETAIL,
        };
        return {
          ...job,
          status: 'COMPLETED',
          repliedAt: reply.timestamp,
          logs: [...job.logs, stopLog].slice(-LOG_CAP),
        };
      }

      if (!job.repliedAt) {
        changed = true;
        return { ...job, repliedAt: reply.timestamp };
      }

      return job;
    });

    if (changed) {
      this.commit(nextJobs);
    }
    if (stoppedCount > 0) {
      notifySystem(
        `Reply received from ${reply.sender} on ${AdapterRegistry[reply.platform].displayName}`,
        STOP_ON_REPLY_DETAIL,
      );
    }
    return stoppedCount;
  };

  replaceAll = (nextJobs: ScheduledJob[]) => {
    this.commit(nextJobs);
  };

  add = (draft: JobDraft) => {
    const error = validate(draft);
    if (error) throw new Error(error);
    if (!draft.watcherId) {
      RecipientDirectory.autoCapture(draft.platform, draft.recipient);
    }
    const accMeta = resolveDraftAccountMeta(draft);
    const baseJob = createJob({
      ...draft,
      ...accMeta,
      recipient: draft.recipient.trim(),
      intervalMinutes: draft.mode === 'BURST_N' ? 0 : draft.intervalMinutes,
      jitterPercent: draft.jitterPercent ?? 0,
    });
    const job: ScheduledJob = baseJob.timeWindow?.enabled
      ? { ...baseJob, nextRunTimestamp: clampToTimeWindow(baseJob.nextRunTimestamp, baseJob.timeWindow) }
      : baseJob;
    const nextList = this.staggerPlatformCollisions([...this.jobs, job]);
    this.commit(nextList);
    this.tick();
    return nextList.find((j) => j.id === job.id) ?? job;
  };

  addBatch = (drafts: JobDraft[]): ScheduledJob[] => {
    if (!drafts.length) return [];
    const now = Date.now();
    const created: ScheduledJob[] = [];
    for (const draft of drafts) {
      const error = validate(draft);
      if (error) throw new Error(error);
      if (!draft.watcherId) {
      RecipientDirectory.autoCapture(draft.platform, draft.recipient);
    }
      const accMeta = resolveDraftAccountMeta(draft);
      const baseJob = createJob(
        {
          ...draft,
          ...accMeta,
          recipient: draft.recipient.trim(),
          intervalMinutes: draft.mode === 'BURST_N' ? 0 : draft.intervalMinutes,
          jitterPercent: draft.jitterPercent ?? 0,
        },
        now,
      );
      created.push(
        baseJob.timeWindow?.enabled
          ? { ...baseJob, nextRunTimestamp: clampToTimeWindow(baseJob.nextRunTimestamp, baseJob.timeWindow) }
          : baseJob,
      );
    }
    const nextList = this.staggerPlatformCollisions([...this.jobs, ...created]);
    this.commit(nextList);
    this.tick();
    const createdIds = new Set(created.map((c) => c.id));
    return nextList.filter((j) => createdIds.has(j.id));
  };

  togglePause = (id: string) =>
    this.patch(id, (j) =>
      j.status === 'COMPLETED'
        ? {}
        : j.status === 'PAUSED' || j.status === 'FAILED'
          ? { status: 'SCHEDULED' }
          : { status: 'PAUSED' },
    );

  toggleStopOnReply = (id: string) =>
    this.patch(id, (j) =>
      j.status === 'COMPLETED' ? {} : { stopOnReply: !(j.stopOnReply ?? false) },
    );

  /**
   * Immediately halts the target job and all active linked sequence/recipient runs,
   * transitioning them to `COMPLETED` with a replied timestamp and audit log entry.
   */
  markAsReplied = (id: string, detail = STOP_ON_REPLY_DETAIL): number => {
    const target = this.jobs.find((j) => j.id === id);
    if (!target) return 0;

    const senderKey = canonicalRecipient(target.recipient);
    const now = Date.now();
    let stoppedCount = 0;
    let changed = false;

    const nextJobs = this.jobs.map((job): ScheduledJob => {
      const isTarget = job.id === id;
      const sameSequence = Boolean(target.sequenceId && job.sequenceId === target.sequenceId);
      const sameRecipient =
        job.platform === target.platform &&
        Boolean(senderKey) &&
        canonicalRecipient(job.recipient) === senderKey;

      if (!isTarget && !sameSequence && !sameRecipient) return job;

      const active =
        job.status === 'SCHEDULED' ||
        job.status === 'RETRYING' ||
        job.status === 'PAUSED' ||
        job.status === 'RUNNING';

      if (active && (isTarget || sameSequence || job.stopOnReply)) {
        stoppedCount++;
        changed = true;
        const stopLog: ExecutionLog = {
          id: crypto.randomUUID(),
          timestamp: now,
          attemptNumber: 1,
          status: 'DELIVERED',
          platform: job.platform,
          recipient: job.recipient,
          detail,
        };
        return {
          ...job,
          status: 'COMPLETED',
          repliedAt: now,
          logs: [...job.logs, stopLog].slice(-LOG_CAP),
        };
      }

      if (!job.repliedAt) {
        changed = true;
        return { ...job, repliedAt: now };
      }

      return job;
    });

    if (changed) {
      this.commit(nextJobs);
    }
    return stoppedCount;
  };

  pauseAll = () =>
    this.commit(
      this.jobs.map((j) =>
        j.status === 'SCHEDULED' || j.status === 'RETRYING' ? { ...j, status: 'PAUSED' } : j,
      ),
    );

  resumeAll = () => {
    const now = Date.now();
    let overdueIdx = 0;
    this.commit(
      this.jobs.map((j) => {
        if (j.status !== 'PAUSED' && j.status !== 'FAILED') return j;
        const nextRunTimestamp =
          j.nextRunTimestamp < now ? now + overdueIdx++ * 300 : j.nextRunTimestamp;
        return { ...j, status: 'SCHEDULED', nextRunTimestamp };
      }),
    );
    this.tick();
  };

  clearCompleted = () => this.commit(this.jobs.filter((j) => j.status !== 'COMPLETED'));

  remove = (id: string) => this.commit(this.jobs.filter((j) => j.id !== id));

  runNow = (id: string) => {
    this.patch(id, (j) =>
      j.status === 'COMPLETED' || j.status === 'RUNNING'
        ? {}
        : { status: 'SCHEDULED', nextRunTimestamp: Date.now() },
    );
    this.tick();
  };

  reset = () => this.commit(demoJobs());

  formatAuditExport = (format: 'json' | 'csv'): string => {
    const rows = this.jobs
      .flatMap((job) =>
        job.logs.map((log) => ({
          timestamp: new Date(log.timestamp).toISOString(),
          platform: log.platform,
          account: log.accountLabel ?? job.accountLabel ?? 'Primary account',
          recipient: log.recipient,
          messageSnippet: job.message.slice(0, 80),
          status: log.status,
          attempt: log.attemptNumber,
          receiptId: log.receiptId ?? '',
          detail: log.detail,
        })),
      )
      .sort((a, b) => a.timestamp.localeCompare(b.timestamp));

    if (format === 'json') return JSON.stringify(rows, null, 2);

    const header = [
      'timestamp',
      'platform',
      'account',
      'recipient',
      'messageSnippet',
      'status',
      'attempt',
      'receiptId',
      'detail',
    ];
    const lines = rows.map((r) =>
      [
        r.timestamp,
        r.platform,
        r.account,
        r.recipient,
        r.messageSnippet,
        r.status,
        r.attempt,
        r.receiptId,
        r.detail,
      ]
        .map(csvCell)
        .join(','),
    );
    return [header.join(','), ...lines].join('\n');
  };

  private async fire(id: string) {
    const job = this.jobs.find((j) => j.id === id);
    if (!job) return;
    const platform = job.platform;
    this.activePlatformDispatches.add(platform);

    // Pre-flight drip sequence guard: skip downstream step if recipient already replied in an earlier step
    if (job.stopOnReply) {
      const recKey = canonicalRecipient(job.recipient);
      const priorReply = this.jobs.find(
        (other) =>
          other.repliedAt &&
          ((job.sequenceId && other.sequenceId === job.sequenceId) ||
            (other.platform === job.platform && canonicalRecipient(other.recipient) === recKey)),
      );
      if (priorReply?.repliedAt) {
        this.activePlatformDispatches.delete(platform);
        const skipLog: ExecutionLog = {
          id: crypto.randomUUID(),
          timestamp: Date.now(),
          attemptNumber: 1,
          status: 'DELIVERED',
          platform: job.platform,
          recipient: job.recipient,
          detail: STOP_ON_REPLY_DETAIL,
        };
        this.patch(id, (cur) => ({
          status: 'COMPLETED',
          repliedAt: priorReply.repliedAt,
          logs: [...cur.logs, skipLog].slice(-LOG_CAP),
        }));
        return;
      }
    }

    this.inFlight.add(id);
    this.patch(id, () => ({ status: 'RUNNING' }));

    const sender = pickSenderAccount(job.platform, job.accountId);
    const nowTs = Date.now();
    const resolvedBody = resolveTemplate(job.message, {
      recipient: job.recipient,
      currentCount: job.currentCount,
      sequenceVariables: job.sequenceVariables,
      now: nowTs,
    });
    const resolvedSubject = job.subject?.trim()
      ? resolveTemplate(job.subject, {
          recipient: job.recipient,
          currentCount: job.currentCount,
          sequenceVariables: job.sequenceVariables,
          now: nowTs,
        })
      : undefined;

    let res: SendResult;
    try {
      res = await AdapterRegistry[job.platform].sendMessage(job.recipient, resolvedBody, sender.id, {
        subject: resolvedSubject,
        checkReplyBeforeSend: Boolean(job.stopOnReply),
        jobCreatedAt: job.createdAt,
        hasSentPriorRun: job.currentCount > 0 || (job.stepIndex ?? 1) > 1,
      });
    } catch (e) {
      res = { success: false, error: e instanceof Error ? e.message : String(e), timestamp: Date.now() };
    } finally {
      this.inFlight.delete(id);
      this.activePlatformDispatches.delete(platform);
    }

    const cur = this.jobs.find((j) => j.id === id);
    if (!cur) return;

    // If pre-send DOM inspection detected an incoming reply in the chat thread, halt sequence immediately
    if (res.replied) {
      this.platformCooldownUntil.set(platform, Date.now() + 1000);
      this.markAsReplied(id, STOP_ON_CHAT_REPLY_DETAIL);
      notifySystem(
        `Reply detected from ${cur.recipient} on ${AdapterRegistry[cur.platform].displayName}`,
        STOP_ON_CHAT_REPLY_DETAIL,
      );
      return;
    }

    const now = Date.now();
    const priorFails = failStreak(cur.logs) % (MAX_RETRIES + 1);
    const attemptNumber = priorFails + 1;
    const currentCount = cur.currentCount + (res.success ? 1 : 0);
    const done = currentCount >= cur.maxRepeats;
    const exhausted = !res.success && priorFails >= MAX_RETRIES;

    // 1s Rapid Burst uses exact 1,000ms gap between same-recipient bursts; cross-job spacing uses 3,000ms
    const isOngoingBurst = cur.mode === 'BURST_N' && !done && !exhausted && res.success;
    this.platformCooldownUntil.set(
      platform,
      now + (isOngoingBurst ? BURST_GAP_MS : PLATFORM_DISPATCH_SPACING_MS),
    );

    const baseGap = cur.mode === 'BURST_N' ? BURST_GAP_MS : cur.intervalMinutes > 0 ? cur.intervalMinutes * 60_000 : BURST_GAP_MS;
    const gap = res.success
      ? cur.mode === 'BURST_N'
        ? BURST_GAP_MS
        : applyJitterMs(baseGap, cur.jitterPercent ?? 0)
      : computeBackoffMs(attemptNumber);

    const rawNextRun = now + gap;
    const nextRunTimestamp =
      done || exhausted
        ? cur.nextRunTimestamp
        : cur.mode === 'BURST_N'
          ? rawNextRun
          : clampToTimeWindow(rawNextRun, cur.timeWindow);

    const status = done
      ? 'COMPLETED'
      : exhausted
        ? 'FAILED'
        : cur.status === 'PAUSED'
          ? 'PAUSED'
          : res.success
            ? 'SCHEDULED'
            : 'RETRYING';

    const tagSuffix = res.tag ? ` ${res.tag}` : '';
    const log: ExecutionLog = {
      id: crypto.randomUUID(),
      timestamp: res.timestamp,
      attemptNumber,
      status: res.success ? 'DELIVERED' : 'FAILED',
      platform: cur.platform,
      recipient: cur.recipient,
      receiptId: res.messageId,
      accountId: sender.id,
      accountLabel: sender.label,
      detail: res.success
        ? `Delivered ${currentCount}/${cur.maxRepeats} via ${sender.label} · ${res.messageId}${tagSuffix}`
        : `${res.error ?? 'Unknown error'} (${sender.label})${
            exhausted
              ? ` · failed after ${MAX_RETRIES} retries`
              : ` · retry ${attemptNumber}/${MAX_RETRIES} in ${gap / 1000}s`
          }`,
    };

    this.patch(id, () => ({
      status,
      currentCount,
      logs: [...cur.logs, log].slice(-LOG_CAP),
      nextRunTimestamp,
    }));

    if (res.success) playDeliveryChime();
    if (status === 'COMPLETED') {
      if (cur.watcherId) {
        notifySystem(
          'YouTube auto-comment posted',
          `Commented on "${cur.videoTitle ?? cur.recipient}" via ${sender.label}`,
        );
      } else {
        notifySystem(
          'Job completed',
          `${AdapterRegistry[cur.platform].displayName} (${sender.label}) delivered ${currentCount}× to ${cur.recipient}`,
        );
      }
    } else if (status === 'FAILED') {
      notifySystem(
        'Delivery failed',
        `${AdapterRegistry[cur.platform].displayName} to ${cur.recipient}: ${res.error ?? 'Error'}`,
      );
    }

    if ((status === 'SCHEDULED' || status === 'RETRYING') && gap < TICK_MS * 2) {
      setTimeout(this.tick, gap);
    } else if (
      this.jobs.some(
        (j) =>
          j.platform === platform &&
          (j.status === 'SCHEDULED' || j.status === 'RETRYING') &&
          j.nextRunTimestamp <= Date.now() + PLATFORM_COLLISION_STAGGER_MS + 1000,
      )
    ) {
      setTimeout(() => this.tick(), PLATFORM_DISPATCH_SPACING_MS + 50);
    }
  }

  private patch(id: string, fn: (j: ScheduledJob) => Partial<ScheduledJob>) {
    this.commit(this.jobs.map((j) => (j.id === id ? { ...j, ...fn(j) } : j)));
  }

  private commit(jobs: ScheduledJob[]) {
    this.jobs = jobs;
    StorageProvider.save(jobs);
    syncSystemTray(jobs);
    this.listeners.forEach((l) => l());
  }
}

export const scheduler = new SchedulerEngine();
