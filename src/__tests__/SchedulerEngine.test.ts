import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ROTATE_ALL_ACCOUNTS } from '../types/index.ts';

const backingStore = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (k: string) => backingStore.get(k) ?? null,
  setItem: (k: string, v: string) => void backingStore.set(k, v),
  removeItem: (k: string) => void backingStore.delete(k),
  clear: () => backingStore.clear(),
};

const { VaultStorage, emptyVault } = await import('../core/security/VaultStorage.ts');
const { AdapterRegistry } = await import('../core/adapters/PlatformAdapters.ts');
const { evaluateThrottleRisk } = await import('../core/scheduler/SafetyLimits.ts');
const {
  BURST_GAP_MS,
  PLATFORM_COLLISION_STAGGER_MS,
  PLATFORM_DISPATCH_SPACING_MS,
  STOP_ON_CHAT_REPLY_DETAIL,
  SchedulerEngine,
  applyJitterMs,
  clampToTimeWindow,
  computeBackoffMs,
} = await import('../core/scheduler/SchedulerEngine.ts');

describe('SchedulerEngine multi-account rotation, bulk controls & resilience', () => {
  beforeEach(async () => {
    backingStore.clear();
    await VaultStorage.save(emptyVault());
    vi.restoreAllMocks();
  });

  it('computes exponential backoff capped at 60s and bounded humanize jitter', () => {
    expect(computeBackoffMs(1)).toBe(4000);
    expect(computeBackoffMs(2)).toBe(8000);
    expect(computeBackoffMs(3)).toBe(16000);
    expect(computeBackoffMs(8)).toBe(60000);

    expect(applyJitterMs(10_000, 0, () => 0.9)).toBe(10_000);
    expect(applyJitterMs(10_000, 20, () => 0)).toBe(8000);
    expect(applyJitterMs(10_000, 20, () => 1)).toBe(12_000);
  });

  it('marks job RETRYING up to 3 retries and transitions to FAILED after retry exhaustion', async () => {
    const spy = vi.spyOn(AdapterRegistry.x, 'sendMessage').mockResolvedValue({
      success: false,
      error: 'HTTP 429: Too Many Requests',
      timestamp: Date.now(),
    });

    const engine = new SchedulerEngine();
    for (const j of [...engine.getJobs()]) engine.remove(j.id);

    const job = engine.add({
      platform: 'x',
      recipient: '@ops_team',
      message: 'Alert check',
      mode: 'SPECIFIC_TIME',
      targetTimestamp: Date.now() - 100,
      intervalMinutes: 0,
      maxRepeats: 1,
    });

    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    let state = engine.getJobs().find((j) => j.id === job.id)!;
    expect(state.status).toBe('RETRYING');

    engine.tick(state.nextRunTimestamp + 10);
    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
    state = engine.getJobs().find((j) => j.id === job.id)!;
    expect(state.status).toBe('RETRYING');

    engine.tick(state.nextRunTimestamp + 10);
    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(3));
    state = engine.getJobs().find((j) => j.id === job.id)!;
    expect(state.status).toBe('RETRYING');

    engine.tick(state.nextRunTimestamp + 10);
    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(4));
    state = engine.getJobs().find((j) => j.id === job.id)!;
    expect(state.status).toBe('FAILED');
  });

  it('rotates sender accounts round-robin across BURST_N deliveries and supports bulk toolbar actions', async () => {
    const acc2 = await VaultStorage.addAccount('whatsapp', 'WhatsApp #2');
    const acc3 = await VaultStorage.addAccount('whatsapp', 'WhatsApp #3');

    const usedAccountIds: (string | undefined)[] = [];
    vi.spyOn(AdapterRegistry.whatsapp, 'sendMessage').mockImplementation(async (_to, _body, accountId) => {
      usedAccountIds.push(accountId);
      return { success: true, messageId: `wamid.${usedAccountIds.length}`, timestamp: Date.now() };
    });

    const engine = new SchedulerEngine();
    for (const j of [...engine.getJobs()]) engine.remove(j.id);

    const job = engine.add({
      platform: 'whatsapp',
      accountId: ROTATE_ALL_ACCOUNTS,
      recipient: '+14155550199',
      message: '{Hi|Hello} {recipient}',
      mode: 'BURST_N',
      targetTimestamp: Date.now() - 50,
      intervalMinutes: 0,
      maxRepeats: 3,
    });

    await vi.waitFor(() => expect(usedAccountIds).toHaveLength(1));
    let cur = engine.getJobs().find((j) => j.id === job.id)!;

    engine.tick(cur.nextRunTimestamp + 10);
    await vi.waitFor(() => expect(usedAccountIds).toHaveLength(2));
    cur = engine.getJobs().find((j) => j.id === job.id)!;

    engine.tick(cur.nextRunTimestamp + 10);
    await vi.waitFor(() => expect(usedAccountIds).toHaveLength(3));
    cur = engine.getJobs().find((j) => j.id === job.id)!;

    expect(cur.status).toBe('COMPLETED');
    expect(new Set(usedAccountIds).size).toBe(3);
    expect(usedAccountIds).toContain(acc2.id);
    expect(usedAccountIds).toContain(acc3.id);

    // Bulk pauseAll / resumeAll / clearCompleted
    engine.add({
      platform: 'whatsapp',
      recipient: '+14155550188',
      message: 'Future message',
      mode: 'SPECIFIC_TIME',
      targetTimestamp: Date.now() + 600_000,
      intervalMinutes: 0,
      maxRepeats: 1,
    });
    engine.pauseAll();
    expect(engine.getJobs().some((j) => j.status === 'PAUSED')).toBe(true);
    engine.resumeAll();
    expect(engine.getJobs().some((j) => j.status === 'SCHEDULED')).toBe(true);
    engine.clearCompleted();
    expect(engine.getJobs().every((j) => j.status !== 'COMPLETED')).toBe(true);
  });

  it('scales hourly throttle safety limit proportionally when rotating multiple accounts', async () => {
    const now = Date.now();
    await VaultStorage.addAccount('tiktok', 'TikTok #2');
    await VaultStorage.addAccount('tiktok', 'TikTok #3');

    const singleAcc = evaluateThrottleRisk('tiktok', null, [], now, 40);
    expect(singleAcc.exceeded).toBe(true); // 40 > 25/hr single account limit

    const rotatedAcc = evaluateThrottleRisk('tiktok', null, [], now, 40, ROTATE_ALL_ACCOUNTS);
    expect(rotatedAcc.exceeded).toBe(false); // 40 <= 75/hr across 3 rotated accounts
  });

  it('serializes simultaneous same-platform jobs (p1 and p2) so they never overlap in-flight', async () => {
    let activeOnWhatsApp = 0;
    let maxConcurrentOnWhatsApp = 0;
    const deliveredLog: string[] = [];

    vi.spyOn(AdapterRegistry.whatsapp, 'sendMessage').mockImplementation(async (to, body) => {
      activeOnWhatsApp++;
      maxConcurrentOnWhatsApp = Math.max(maxConcurrentOnWhatsApp, activeOnWhatsApp);
      await new Promise((r) => setTimeout(r, 25));
      deliveredLog.push(`${to}:${body}`);
      activeOnWhatsApp--;
      return { success: true, messageId: `wamid.${deliveredLog.length}`, timestamp: Date.now() };
    });

    const engine = new SchedulerEngine();
    for (const j of [...engine.getJobs()]) engine.remove(j.id);

    const exactSameTime = Date.now() + 60_000;
    const [j1, j2] = engine.addBatch([
      {
        platform: 'whatsapp',
        recipient: '+14155550111',
        message: 'hi p1',
        mode: 'SPECIFIC_TIME',
        targetTimestamp: exactSameTime,
        intervalMinutes: 0,
        maxRepeats: 1,
      },
      {
        platform: 'whatsapp',
        recipient: '+14155550112',
        message: 'hi p2',
        mode: 'SPECIFIC_TIME',
        targetTimestamp: exactSameTime,
        intervalMinutes: 0,
        maxRepeats: 1,
      },
    ]);

    // Collision stagger assigns T and T + 4000ms immediately
    expect(j2!.nextRunTimestamp - j1!.nextRunTimestamp).toBeGreaterThanOrEqual(
      PLATFORM_COLLISION_STAGGER_MS,
    );

    // Even if both become overdue at the exact same tick, only p1 fires first
    engine.tick(exactSameTime + 10_000);
    await vi.waitFor(() => expect(deliveredLog).toEqual(['+14155550111:hi p1']));
    expect(maxConcurrentOnWhatsApp).toBe(1);

    // Advance past the 3s safety spacing + 4s stagger so p2 dispatches cleanly in isolation
    const pendingJ2 = engine.getJobs().find((j) => j.id === j2!.id)!;
    expect(pendingJ2.status).toBe('SCHEDULED');
    engine.tick(Math.max(pendingJ2.nextRunTimestamp, Date.now() + PLATFORM_DISPATCH_SPACING_MS) + 50);
    await vi.waitFor(() =>
      expect(deliveredLog).toEqual(['+14155550111:hi p1', '+14155550112:hi p2']),
    );
    expect(maxConcurrentOnWhatsApp).toBe(1);
  });

  it('restricts execution to Allowed Sending Hours (13:00–15:00) and advances outside runs to next day 13:00', async () => {
    const window13to15 = { enabled: true, startHour: 13, endHour: 15 };

    // 10:15 AM local -> clamps to 13:00:00 same day
    const morning = new Date(2026, 10, 28, 10, 15, 0, 0).getTime();
    const clampedMorning = new Date(clampToTimeWindow(morning, window13to15));
    expect(clampedMorning.getDate()).toBe(28);
    expect(clampedMorning.getHours()).toBe(13);
    expect(clampedMorning.getMinutes()).toBe(0);

    // 14:20 PM local -> already inside [13:00, 15:00], kept unchanged
    const inside = new Date(2026, 10, 28, 14, 20, 0, 0).getTime();
    expect(clampToTimeWindow(inside, window13to15)).toBe(inside);

    // 16:45 PM local -> past 15:00, advances to tomorrow (29th) at 13:00:00
    const evening = new Date(2026, 10, 28, 16, 45, 0, 0).getTime();
    const clampedEvening = new Date(clampToTimeWindow(evening, window13to15));
    expect(clampedEvening.getDate()).toBe(29);
    expect(clampedEvening.getHours()).toBe(13);
    expect(clampedEvening.getMinutes()).toBe(0);

    // Engine guard: an overdue tick at 16:45 PM does NOT fire outside [13:00, 15:00]
    const sentMessages: string[] = [];
    vi.spyOn(AdapterRegistry.instagram, 'sendMessage').mockImplementation(async (_to, body) => {
      sentMessages.push(body);
      return { success: true, messageId: `ig.${sentMessages.length}`, timestamp: Date.now() };
    });

    const engine = new SchedulerEngine();
    for (const j of [...engine.getJobs()]) engine.remove(j.id);

    const job = engine.add({
      platform: 'instagram',
      recipient: '@A1',
      message: 'Day {count} of asking {recipient} for a phone',
      mode: 'INTERVAL',
      targetTimestamp: inside,
      intervalMinutes: 1440, // 1 day
      maxRepeats: 5,
      timeWindow: window13to15,
    });

    // Tick outside window (16:45 PM) -> deferred to tomorrow 13:00, 0 messages sent
    engine.tick(evening);
    await new Promise((r) => setTimeout(r, 20));
    expect(sentMessages).toHaveLength(0);
    const deferred = engine.getJobs().find((j) => j.id === job.id)!;
    expect(new Date(deferred.nextRunTimestamp).getHours()).toBe(13);

    // Tick inside tomorrow's window (13:05 PM) -> fires Day 1!
    const nextDayInside = new Date(2026, 10, 29, 13, 5, 0, 0).getTime();
    engine.tick(nextDayInside);
    await vi.waitFor(() => expect(sentMessages).toEqual(['Day 1 of asking @A1 for a phone']));
  });

  it('paces BURST_N at exact 1,000ms (1s) intervals and increments {count} on each burst', async () => {
    expect(BURST_GAP_MS).toBe(1000);
    const burstBodies: string[] = [];
    vi.spyOn(AdapterRegistry.x, 'sendMessage').mockImplementation(async (_to, body) => {
      burstBodies.push(body);
      return { success: true, messageId: `x.${burstBodies.length}`, timestamp: Date.now() };
    });

    const engine = new SchedulerEngine();
    for (const j of [...engine.getJobs()]) engine.remove(j.id);

    const startTs = Date.now() + 60_000;
    const burstJob = engine.add({
      platform: 'x',
      recipient: '@rapid_target',
      message: 'Burst #{count}',
      mode: 'BURST_N',
      targetTimestamp: startTs,
      intervalMinutes: 0,
      maxRepeats: 2,
    });

    const beforeFire = Date.now();
    engine.tick(startTs + 10);
    await vi.waitFor(() => expect(burstBodies).toEqual(['Burst #1']));

    const afterFirst = engine.getJobs().find((j) => j.id === burstJob.id)!;
    expect(afterFirst.nextRunTimestamp - beforeFire).toBeGreaterThanOrEqual(1000);
    expect(afterFirst.nextRunTimestamp - beforeFire).toBeLessThan(1500);
  });

  it('toggles Stop on Reply on active jobs, halts linked steps via markAsReplied, and auto-stops on pre-send DOM reply', async () => {
    const engine = new SchedulerEngine();
    for (const j of [...engine.getJobs()]) engine.remove(j.id);

    const future = Date.now() + 180_000;
    const [step1, step2] = engine.addBatch([
      {
        platform: 'whatsapp',
        sequenceId: 'seq-halt-1',
        stepIndex: 1,
        totalSteps: 2,
        recipient: '+14155550188',
        message: 'Day {V1} of asking',
        sequenceVariables: [{ name: 'V1', type: 'number', start: 1, step: 1 }],
        mode: 'SPECIFIC_TIME',
        targetTimestamp: future,
        intervalMinutes: 0,
        maxRepeats: 1,
        stopOnReply: false,
      },
      {
        platform: 'whatsapp',
        sequenceId: 'seq-halt-1',
        stepIndex: 2,
        totalSteps: 2,
        recipient: '+14155550188',
        message: 'Day 2 follow-up',
        mode: 'SPECIFIC_TIME',
        targetTimestamp: future + 86_400_000,
        intervalMinutes: 0,
        maxRepeats: 1,
        stopOnReply: true,
      },
    ]);

    // 1. Toggle Stop on Reply ON for an existing scheduled job
    engine.toggleStopOnReply(step1!.id);
    expect(engine.getJobs().find((j) => j.id === step1!.id)?.stopOnReply).toBe(true);

    // 2. Manual Mark as Replied halts both linked steps immediately
    const halted = engine.markAsReplied(step1!.id);
    expect(halted).toBe(2);
    expect(engine.getJobs().find((j) => j.id === step1!.id)?.status).toBe('COMPLETED');
    expect(engine.getJobs().find((j) => j.id === step2!.id)?.status).toBe('COMPLETED');

    // 3. Pre-send WebView DOM reply detection ({ replied: true }) auto-stops the job
    vi.spyOn(AdapterRegistry.whatsapp, 'sendMessage').mockResolvedValue({
      success: true,
      replied: true,
      messageId: 'replied_in_chat',
      timestamp: Date.now(),
      tag: '[REPLIED_IN_CHAT]',
    });

    const autoJob = engine.add({
      platform: 'whatsapp',
      recipient: '+14155550177',
      message: 'Day {V1} check-in',
      sequenceVariables: [{ name: 'V1', type: 'number', start: 1, step: 1 }],
      mode: 'INTERVAL',
      targetTimestamp: Date.now() + 60_000,
      intervalMinutes: 1440,
      maxRepeats: 5,
      stopOnReply: true,
    });

    engine.tick(autoJob.nextRunTimestamp + 50);
    await vi.waitFor(() => {
      const state = engine.getJobs().find((j) => j.id === autoJob.id)!;
      expect(state.status).toBe('COMPLETED');
      expect(state.currentCount).toBe(0);
      expect(state.logs.at(-1)?.detail).toBe(STOP_ON_CHAT_REPLY_DETAIL);
    });
  });
});
