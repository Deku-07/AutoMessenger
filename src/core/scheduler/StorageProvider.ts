import type { JobDraft, ScheduledJob } from '../../types';

const KEY = 'auto_messenger_jobs_v1';

export const createJob = (draft: JobDraft, now = Date.now()): ScheduledJob => ({
  ...draft,
  id: crypto.randomUUID(),
  currentCount: 0,
  nextRunTimestamp: draft.targetTimestamp,
  status: 'SCHEDULED',
  logs: [],
  createdAt: now,
});

/** The three reference requirements: exact time, hourly, and "n" times. */
export function demoJobs(now = Date.now()): ScheduledJob[] {
  const nextHour = new Date(now);
  nextHour.setMinutes(60, 0, 0);
  const drafts: JobDraft[] = [
    {
      platform: 'whatsapp', recipient: '+14155550123', message: 'abcd message', mode: 'SPECIFIC_TIME',
      targetTimestamp: new Date(2026, 11, 26, 0, 0, 0).getTime(), // 12:00 AM, 26 Dec 2026 (local)
      intervalMinutes: 0, maxRepeats: 1,
    },
    {
      platform: 'instagram', recipient: '@abcd.studio', message: 'abcd message', mode: 'INTERVAL',
      targetTimestamp: nextHour.getTime(), // first send on the next full hour
      intervalMinutes: 60, maxRepeats: 24,
    },
    {
      platform: 'x', recipient: '@abcd', message: 'abcd message', mode: 'BURST_N',
      targetTimestamp: now + 90_000, // fires 90 s after first load so the burst is observable
      intervalMinutes: 0, maxRepeats: 3,
    },
  ];
  return drafts.map((d) => createJob(d, now));
}

export const StorageProvider = {
  /** Seeds demo jobs only on first run (key absent) or unreadable data; an empty list stays empty. */
  load(): ScheduledJob[] {
    const raw = localStorage.getItem(KEY);
    if (raw !== null) {
      try {
        const jobs: unknown = JSON.parse(raw);
        // A send interrupted by closing the tab is retried rather than left stuck in RUNNING.
        if (Array.isArray(jobs))
          return jobs.map((j: ScheduledJob) => (j.status === 'RUNNING' ? { ...j, status: 'SCHEDULED' } : j));
      } catch {
        /* corrupt payload, fall through to reseed */
      }
    }
    const seeded = demoJobs();
    StorageProvider.save(seeded);
    return seeded;
  },

  save(jobs: ScheduledJob[]) {
    localStorage.setItem(KEY, JSON.stringify(jobs));
  },
};
