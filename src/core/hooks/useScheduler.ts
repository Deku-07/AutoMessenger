import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import type { JobStatus } from '../../types';
import { scheduler } from '../scheduler/SchedulerEngine';
import { ChannelWatcherStore } from '../watchers/YouTubeRssEngine';

/**
 * High-efficiency centralized 1s clock store.
 * Shares a single global timer across all active JobCard and QueueClock subscribers.
 * Prevents timer thread thrashing and batches all 1-second countdown renders into a single frame.
 */
class SharedClock {
  private now: number = Date.now();
  private subscribers = new Set<() => void>();
  private timerId: ReturnType<typeof setInterval> | null = null;

  public getSnapshot = (): number => this.now;

  public subscribe = (onStoreChange: () => void): (() => void) => {
    this.subscribers.add(onStoreChange);
    if (this.subscribers.size === 1 && !this.timerId) {
      this.timerId = setInterval(() => {
        this.now = Date.now();
        this.subscribers.forEach((cb) => cb());
      }, 1000);
    }
    return () => {
      this.subscribers.delete(onStoreChange);
      if (this.subscribers.size === 0 && this.timerId) {
        clearInterval(this.timerId);
        this.timerId = null;
      }
    };
  };
}

export const sharedClock = new SharedClock();
const noopSubscribe = () => () => {};

export function useNow(enabled = true, _intervalMs = 1000): number {
  const subscribe = enabled ? sharedClock.subscribe : noopSubscribe;
  const getSnapshot = enabled ? sharedClock.getSnapshot : Date.now;
  return useSyncExternalStore(subscribe, getSnapshot);
}

export function useChannelWatchers(pollIntervalMs = 65_000) {
  const watchers = useSyncExternalStore(ChannelWatcherStore.subscribe, ChannelWatcherStore.getAll);

  useEffect(() => {
    const stopPolling = ChannelWatcherStore.startPolling(pollIntervalMs);
    return () => {
      stopPolling();
    };
  }, [pollIntervalMs]);

  return {
    watchers,
    addWatcher: ChannelWatcherStore.addWatcher,
    updateWatcher: ChannelWatcherStore.updateWatcher,
    toggleWatcher: ChannelWatcherStore.toggleWatcher,
    deleteWatcher: ChannelWatcherStore.deleteWatcher,
    pollWatcherNow: ChannelWatcherStore.pollSingleWatcher,
    pollAllWatchersNow: () => ChannelWatcherStore.pollAllDueWatchers(undefined, Date.now(), true),
  };
}

export function useScheduler() {
  const jobs = useSyncExternalStore(scheduler.subscribe, scheduler.getJobs);

  useEffect(() => {
    const release = scheduler.start();
    const releaseWatchers = ChannelWatcherStore.startPolling(65_000);
    return () => {
      releaseWatchers();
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

  const exportLogs = useCallback((format: 'json' | 'csv') => {
    const content = scheduler.formatAuditExport(format);
    const mime = format === 'json' ? 'application/json' : 'text/csv;charset=utf-8';
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `auto-messenger-audit-${new Date().toISOString().slice(0, 10)}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  }, []);

  const simulateReply = useCallback((jobId: string) => {
    scheduler.markAsReplied(jobId);
  }, []);

  return {
    jobs,
    activeStats,
    addJob: scheduler.add,
    addBatchJobs: scheduler.addBatch,
    togglePauseJob: scheduler.togglePause,
    toggleStopOnReplyJob: scheduler.toggleStopOnReply,
    markJobReplied: scheduler.markAsReplied,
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
