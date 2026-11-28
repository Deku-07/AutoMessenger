import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { JobStatus } from '../../types';
import { scheduler } from '../scheduler/SchedulerEngine';

/**
 * Localized 1s clock hook used ONLY inside live countdown components (`QueueClock`, active `JobCard`)
 * so `App.tsx` and the `Composer` form never re-render on clock ticks.
 */
export function useNow(enabled = true, intervalMs = 1000): number {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!enabled) return;
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [enabled, intervalMs]);

  return now;
}

export function useScheduler() {
  const jobs = useSyncExternalStore(scheduler.subscribe, scheduler.getJobs);

  useEffect(() => {
    const release = scheduler.start();
    return () => {
      release();
    };
  }, []);

  const activeStats = useMemo(() => {
    const byStatus: Record<JobStatus, number> = {
      SCHEDULED: 0,
      RUNNING: 0,
      RETRYING: 0,
      COMPLETED: 0,
      PAUSED: 0,
      FAILED: 0,
    };
    let delivered = 0;
    for (const j of jobs) {
      byStatus[j.status]++;
      delivered += j.currentCount;
    }
    const nextJob = jobs
      .filter((j) => j.status === 'SCHEDULED' || j.status === 'RETRYING')
      .reduce<(typeof jobs)[number] | null>((a, j) => (!a || j.nextRunTimestamp < a.nextRunTimestamp ? j : a), null);
    return { total: jobs.length, ...byStatus, delivered, nextJob };
  }, [jobs]);

  const exportLogs = (format: 'json' | 'csv') => {
    const content = scheduler.formatAuditExport(format);
    const mime = format === 'json' ? 'application/json' : 'text/csv;charset=utf-8';
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `auto-messenger-audit-${new Date().toISOString().slice(0, 10)}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const simulateReply = (jobId: string) => {
    const target = jobs.find((j) => j.id === jobId);
    if (!target) return;
    scheduler.ingestInboundReply({
      platform: target.platform,
      sender: target.recipient,
      text: 'Inbound reply',
      timestamp: Date.now(),
    });
  };

  return {
    jobs,
    activeStats,
    addJob: scheduler.add,
    addBatchJobs: scheduler.addBatch,
    togglePauseJob: scheduler.togglePause,
    pauseAllJobs: scheduler.pauseAll,
    resumeAllJobs: scheduler.resumeAll,
    clearCompletedJobs: scheduler.clearCompleted,
    deleteJob: scheduler.remove,
    runJobImmediately: scheduler.runNow,
    simulateReply,
    resetDemoJobs: scheduler.reset,
    exportLogs,
  };
}
