import { beforeEach, describe, expect, it } from 'vitest';

const backingStore = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (k: string) => backingStore.get(k) ?? null,
  setItem: (k: string, v: string) => void backingStore.set(k, v),
  removeItem: (k: string) => void backingStore.delete(k),
  clear: () => backingStore.clear(),
};

const {
  RecipientDirectory,
  SAVED_RECIPIENTS_KEY,
} = await import('../core/recipients/RecipientDirectory.ts');
const { SchedulerEngine } = await import('../core/scheduler/SchedulerEngine.ts');

describe('Persistent Multi-App RecipientDirectory & Auto-Capture', () => {
  beforeEach(() => {
    backingStore.clear();
    RecipientDirectory.reset();
  });

  it('saves, updates, persists, and deletes multi-app contacts with stable useSyncExternalStore snapshots', () => {
    const c1 = RecipientDirectory.saveRecipient({
      name: 'A1',
      notes: 'Phone giveaway challenge',
      platforms: {
        whatsapp: '+14155550101',
        instagram: '@a1_handle',
      },
    });

    expect(c1.id).toBeTruthy();
    expect(c1.platforms).toEqual({
      whatsapp: '+14155550101',
      instagram: '@a1_handle',
    });

    const snapA = RecipientDirectory.getAll();
    const snapB = RecipientDirectory.getAll();
    expect(snapA).toBe(snapB); // Referential stability for React 19 useSyncExternalStore
    expect(backingStore.get(SAVED_RECIPIENTS_KEY)).toContain('@a1_handle');

    // Update existing contact to link X handle as well
    const updated = RecipientDirectory.saveRecipient(
      {
        name: 'A1',
        notes: 'Updated notes',
        platforms: {
          ...c1.platforms,
          x: '@a1_x',
        },
      },
      c1.id,
    );
    expect(updated.id).toBe(c1.id);
    expect(RecipientDirectory.getAll()).toHaveLength(1);
    expect(RecipientDirectory.getAll()[0]?.platforms.x).toBe('@a1_x');

    RecipientDirectory.deleteRecipient(c1.id);
    expect(RecipientDirectory.getAll()).toHaveLength(0);
  });

  it('auto-captures scheduled recipients via SchedulerEngine.add and links matching contact names across apps', () => {
    // Manually create contact "A2" on WhatsApp first
    const a2 = RecipientDirectory.saveRecipient({
      name: 'A2',
      platforms: { whatsapp: '+14155550202' },
    });

    const engine = new SchedulerEngine();
    for (const j of [...engine.getJobs()]) engine.remove(j.id);

    // Scheduling to @A2 on Instagram automatically links Instagram handle onto existing contact "A2"
    engine.add({
      platform: 'instagram',
      recipient: '@A2',
      message: 'Day {count} of asking {recipient}',
      mode: 'SPECIFIC_TIME',
      targetTimestamp: Date.now() + 300_000,
      intervalMinutes: 0,
      maxRepeats: 1,
    });

    // Scheduling to a brand-new recipient (@brand_new) auto-creates a permanent directory entry
    engine.add({
      platform: 'x',
      recipient: '@brand_new',
      message: 'Hello there',
      mode: 'SPECIFIC_TIME',
      targetTimestamp: Date.now() + 360_000,
      intervalMinutes: 0,
      maxRepeats: 1,
    });

    const all = RecipientDirectory.getAll();
    expect(all).toHaveLength(2);

    const savedA2 = all.find((c) => c.id === a2.id)!;
    expect(savedA2.platforms.whatsapp).toBe('+14155550202');
    expect(savedA2.platforms.instagram).toBe('@A2');

    const savedNew = all.find((c) => c.name === 'brand_new')!;
    expect(savedNew.platforms.x).toBe('@brand_new');
  });
});
