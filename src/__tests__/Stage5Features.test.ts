import { beforeEach, describe, expect, it } from 'vitest';

const backingStore = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (k: string) => backingStore.get(k) ?? null,
  setItem: (k: string, v: string) => void backingStore.set(k, v),
  removeItem: (k: string) => void backingStore.delete(k),
  clear: () => backingStore.clear(),
};

const { enqueueSimulatedReply } = await import('../core/adapters/PlatformAdapters.ts');
const { computeAnalytics } = await import('../core/scheduler/AnalyticsEngine.ts');
const { STOP_ON_REPLY_DETAIL, scheduler } = await import('../core/scheduler/SchedulerEngine.ts');
const { BackupManager } = await import('../core/security/BackupManager.ts');
const { VaultStorage, emptyVault } = await import('../core/security/VaultStorage.ts');

describe('Stage 5: Stop-on-Reply, Analytics & Encrypted .automsg Backup', () => {
  beforeEach(async () => {
    backingStore.clear();
    await VaultStorage.setPassphrase(null);
    await VaultStorage.save(emptyVault());
    scheduler.replaceAll([]);
  });

  it('auto-stops remaining scheduled jobs for a recipient when an inbound reply arrives', async () => {
    const now = Date.now();
    const targetJob = scheduler.add({
      platform: 'instagram',
      recipient: '@Studio.Client',
      message: 'Follow-up step 1',
      mode: 'INTERVAL',
      targetTimestamp: now + 120_000,
      intervalMinutes: 60,
      maxRepeats: 4,
      stopOnReply: true,
    });

    const otherJob = scheduler.add({
      platform: 'instagram',
      recipient: '@other_recipient',
      message: 'Independent sequence',
      mode: 'SPECIFIC_TIME',
      targetTimestamp: now + 180_000,
      intervalMinutes: 0,
      maxRepeats: 1,
      stopOnReply: true,
    });

    enqueueSimulatedReply({
      platform: 'instagram',
      sender: 'studio.client', // case & @-prefix insensitive match
      text: 'Got it, thanks!',
      timestamp: now + 500,
    });

    const stoppedCount = await scheduler.pollInboundReplies();
    expect(stoppedCount).toBe(1);

    const updatedTarget = scheduler.getJobs().find((j) => j.id === targetJob.id)!;
    const updatedOther = scheduler.getJobs().find((j) => j.id === otherJob.id)!;

    expect(updatedTarget.status).toBe('COMPLETED');
    expect(updatedTarget.repliedAt).toBe(now + 500);
    expect(updatedTarget.logs.at(-1)?.detail).toBe(STOP_ON_REPLY_DETAIL);
    expect(updatedOther.status).toBe('SCHEDULED');
  });

  it('computes KPIs, response rate, 24h histogram, and health gauge tiers accurately', async () => {
    const now = Date.now();
    await VaultStorage.addAccount('whatsapp', 'WA #2');

    const j1 = scheduler.add({
      platform: 'whatsapp',
      recipient: '+14155550101',
      message: 'Hello',
      mode: 'SPECIFIC_TIME',
      targetTimestamp: now + 60_000,
      intervalMinutes: 0,
      maxRepeats: 1,
      stopOnReply: true,
    });

    // Simulate one delivered log + reply
    scheduler.replaceAll([
      {
        ...j1,
        currentCount: 1,
        status: 'COMPLETED',
        repliedAt: now,
        logs: [
          {
            id: 'log-1',
            timestamp: now,
            attemptNumber: 1,
            status: 'DELIVERED',
            platform: 'whatsapp',
            recipient: '+14155550101',
            detail: 'Delivered 1/1',
          },
        ],
      },
    ]);

    const snap = computeAnalytics(scheduler.getJobs(), VaultStorage.getAll(), now);
    expect(snap.totalDispatches).toBe(1);
    expect(snap.deliverySuccessRate).toBe(100);
    expect(snap.responseRate).toBe(100);
    expect(snap.activeAccounts).toBe(8); // 7 defaults + 1 added WA profile
    expect(snap.hourlyHistogram).toHaveLength(24);
    expect(snap.healthTier).toBe('Safe');
  });

  it('exports and restores AES-256-GCM encrypted .automsg archives in merge and overwrite modes', async () => {
    await VaultStorage.addAccount('x', 'Backup Bot', { bearerToken: 'X_BACKUP_SECRET_777' });
    const exportedJob = scheduler.add({
      platform: 'x',
      recipient: '@founder',
      message: 'Encrypted backup test',
      mode: 'SPECIFIC_TIME',
      targetTimestamp: Date.now() + 300_000,
      intervalMinutes: 0,
      maxRepeats: 1,
    });

    const archive = await BackupManager.createEncryptedBackup('vault-transfer-key');
    expect(archive).toContain('"magic": "AUTOMSG_BACKUP_V1"');
    expect(archive).not.toContain('X_BACKUP_SECRET_777');
    expect(archive).not.toContain('Encrypted backup test');

    await expect(
      BackupManager.restoreEncryptedBackup(archive, 'wrong-key', 'overwrite'),
    ).rejects.toThrow(/Invalid passphrase/);

    // Wipe local state and restore via overwrite
    await VaultStorage.save(emptyVault());
    scheduler.replaceAll([]);
    expect(scheduler.getJobs()).toHaveLength(0);

    const overwriteRes = await BackupManager.restoreEncryptedBackup(
      archive,
      'vault-transfer-key',
      'overwrite',
    );
    expect(overwriteRes.jobsCount).toBe(1);
    expect(VaultStorage.getAccounts('x').some((a) => a.credentials.bearerToken === 'X_BACKUP_SECRET_777')).toBe(
      true,
    );

    // Add a local job and restore via merge (keeps both without duplicating exportedJob)
    scheduler.add({
      platform: 'whatsapp',
      recipient: '+14155550155',
      message: 'Local job kept during merge',
      mode: 'SPECIFIC_TIME',
      targetTimestamp: Date.now() + 500_000,
      intervalMinutes: 0,
      maxRepeats: 1,
    });

    const mergeRes = await BackupManager.restoreEncryptedBackup(archive, 'vault-transfer-key', 'merge');
    expect(mergeRes.jobsCount).toBe(2);
    expect(scheduler.getJobs().some((j) => j.id === exportedJob.id)).toBe(true);
  });
});
