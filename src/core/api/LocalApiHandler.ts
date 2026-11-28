import { PLATFORMS } from '../adapters/PlatformAdapters.ts';
import type { InboundReply, JobDraft, PlatformType, ScheduleMode, ScheduledJob } from '../../types';

export interface LocalApiRequest {
  method: string;
  pathname: string;
  headers: Record<string, string | undefined>;
  body?: unknown;
}

export interface LocalApiResponse {
  status: number;
  body: Record<string, unknown>;
}

export interface LocalApiContext {
  expectedToken: string;
  getJobs: () => ScheduledJob[];
  scheduleJob: (draft: JobDraft) => ScheduledJob;
  ingestReply?: (reply: InboundReply) => number;
}

function extractBearer(headers: Record<string, string | undefined>): string {
  const auth = headers.authorization ?? headers.Authorization ?? '';
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  return (headers['x-api-token'] ?? headers['X-API-Token'] ?? '').trim();
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function parseRunAt(raw: unknown): number {
  if (raw === undefined || raw === null || raw === '') return Date.now();
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string') {
    const asNum = Number(raw);
    if (Number.isFinite(asNum) && asNum > 1_000_000_000_000) return asNum;
    const parsed = new Date(raw).getTime();
    if (Number.isFinite(parsed)) return parsed;
  }
  return Number.NaN;
}

/**
 * Pure REST request router for `/api/v1/jobs/status`, `/api/v1/jobs/schedule`,
 * and `/api/v1/webhooks/reply` secured via Bearer token.
 */
export function handleLocalApiRequest(req: LocalApiRequest, ctx: LocalApiContext): LocalApiResponse {
  const method = req.method.toUpperCase();
  if (method === 'OPTIONS') {
    return { status: 204, body: {} };
  }

  const supplied = extractBearer(req.headers);
  if (!constantTimeEqual(supplied, ctx.expectedToken)) {
    return {
      status: 401,
      body: { ok: false, error: 'Unauthorized: missing or invalid Bearer token' },
    };
  }

  if (method === 'GET' && req.pathname === '/api/v1/jobs/status') {
    const jobs = ctx.getJobs();
    const counts = {
      SCHEDULED: 0,
      RUNNING: 0,
      RETRYING: 0,
      PAUSED: 0,
      COMPLETED: 0,
      FAILED: 0,
    };
    let delivered = 0;
    for (const j of jobs) {
      counts[j.status]++;
      delivered += j.currentCount;
    }
    return {
      status: 200,
      body: {
        ok: true,
        total: jobs.length,
        scheduled: counts.SCHEDULED,
        running: counts.RUNNING,
        retrying: counts.RETRYING,
        paused: counts.PAUSED,
        completed: counts.COMPLETED,
        failed: counts.FAILED,
        delivered,
        timestamp: Date.now(),
      },
    };
  }

  if (method === 'POST' && req.pathname === '/api/v1/jobs/schedule') {
    const payload = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const platform = String(payload.platform ?? '').toLowerCase() as PlatformType;
    if (!PLATFORMS.includes(platform)) {
      return {
        status: 400,
        body: { ok: false, error: `Invalid platform. Expected one of: ${PLATFORMS.join(', ')}` },
      };
    }

    const recipient = String(payload.recipient ?? '').trim();
    const message = String(payload.message ?? '').trim();
    const targetTimestamp = parseRunAt(payload.runAt);
    if (!Number.isFinite(targetTimestamp)) {
      return { status: 400, body: { ok: false, error: 'Invalid runAt timestamp' } };
    }

    const mode: ScheduleMode =
      payload.mode === 'INTERVAL' || payload.mode === 'BURST_N' ? payload.mode : 'SPECIFIC_TIME';
    const intervalMinutes = typeof payload.intervalMinutes === 'number' ? payload.intervalMinutes : 0;
    const maxRepeats = typeof payload.maxRepeats === 'number' ? payload.maxRepeats : 1;

    try {
      const created = ctx.scheduleJob({
        platform,
        recipient,
        subject: typeof payload.subject === 'string' && payload.subject.trim() ? payload.subject.trim() : undefined,
        message,
        mode,
        targetTimestamp,
        intervalMinutes,
        maxRepeats,
        stopOnReply: payload.stopOnReply !== false,
        accountId: typeof payload.accountId === 'string' ? payload.accountId : undefined,
      });
      return {
        status: 201,
        body: {
          ok: true,
          jobId: created.id,
          platform: created.platform,
          recipient: created.recipient,
          status: created.status,
          nextRunTimestamp: created.nextRunTimestamp,
        },
      };
    } catch (err) {
      return {
        status: 400,
        body: { ok: false, error: err instanceof Error ? err.message : String(err) },
      };
    }
  }

  if (method === 'POST' && req.pathname === '/api/v1/webhooks/reply' && ctx.ingestReply) {
    const payload = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const platform = String(payload.platform ?? '').toLowerCase() as PlatformType;
    const sender = String(payload.sender ?? '').trim();
    if (!PLATFORMS.includes(platform) || !sender) {
      return { status: 400, body: { ok: false, error: 'platform and sender are required' } };
    }
    const stopped = ctx.ingestReply({
      platform,
      sender,
      text: typeof payload.text === 'string' ? payload.text : undefined,
      timestamp: Date.now(),
    });
    return { status: 200, body: { ok: true, sequencesStopped: stopped } };
  }

  return { status: 404, body: { ok: false, error: 'Route not found' } };
}
