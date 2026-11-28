import { ROTATE_ALL_ACCOUNTS, type JobDraft, type PlatformType } from '../../types';
import { AdapterRegistry } from '../adapters/PlatformAdapters.ts';
import { VaultStorage } from '../security/VaultStorage.ts';
import { resolveBulkVariation } from './SpintaxEngine.ts';

export interface ParsedBatchRow {
  lineNumber: number;
  recipient: string;
  message: string;
  customTimeRaw: string;
  targetTimestamp: number;
  valid: boolean;
  error?: string;
}

export interface BatchParseOptions {
  platform: PlatformType;
  baseTimestamp?: number;
  minDelaySec?: number;
  maxDelaySec?: number;
  jitterPercent?: number;
  rng?: () => number;
}

export interface ParsedRecipientList {
  valid: string[];
  invalid: { raw: string; hint: string }[];
}

/** Splits a single CSV line respecting quoted fields and escaped `""` quotes. */
export function splitCsvLine(line: string): string[] {
  const cols: string[] = [];
  let cur = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cols.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cols.push(cur.trim());
  return cols;
}

function isHeaderRow(cols: string[]): boolean {
  const first = (cols[0] ?? '').toLowerCase().replace(/[^a-z_]/g, '');
  const second = (cols[1] ?? '').toLowerCase().replace(/[^a-z_]/g, '');
  return (
    (first === 'recipient' || first === 'phone' || first === 'handle' || first === 'email') &&
    second.includes('message')
  );
}

/**
 * Parses unlimited multi-recipient input (newline, comma, or semicolon separated,
 * or single-column CSV/TXT) and validates each target for the chosen platform.
 */
export function parseRecipientList(raw: string, platform: PlatformType): ParsedRecipientList {
  const adapter = AdapterRegistry[platform];
  const tokens = raw
    .split(/[\r\n,;]+/)
    .map((s) => s.trim().replace(/^["']|["']$/g, ''))
    .filter((s) => s.length > 0 && !/^(recipient|phone|handle|email)$/i.test(s));

  const valid: string[] = [];
  const invalid: { raw: string; hint: string }[] = [];
  const seen = new Set<string>();

  for (const token of tokens) {
    const key = token.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const check = adapter.validateRecipient(token);
    if (check.valid) {
      valid.push(token);
    } else {
      invalid.push({ raw: token, hint: check.hint ?? 'Invalid format' });
    }
  }

  return { valid, invalid };
}

/**
 * Builds staggered, spintax-unique, account-rotated `JobDraft`s from a recipient list.
 */
export function buildBulkRecipientDrafts(opts: {
  recipients: string[];
  subjectTemplate?: string;
  messageTemplate: string;
  platform: PlatformType;
  accountId?: string;
  baseTimestamp: number;
  minDelaySec: number;
  maxDelaySec: number;
  jitterPercent: number;
  timeWindow?: JobDraft['timeWindow'];
  sequenceVariables?: JobDraft['sequenceVariables'];
  stopOnReply?: boolean;
  rng?: () => number;
}): JobDraft[] {
  const rng = opts.rng ?? Math.random;
  const minS = Math.max(1, opts.minDelaySec);
  const maxS = Math.max(minS, opts.maxDelaySec);
  const accounts = VaultStorage.getAccounts(opts.platform);
  const rotate = opts.accountId === ROTATE_ALL_ACCOUNTS && accounts.length > 0;
  const fixedAcc = !rotate ? VaultStorage.resolveAccount(opts.platform, opts.accountId) : null;
  const cleanSub = opts.subjectTemplate?.trim();

  let cursor = opts.baseTimestamp;
  return opts.recipients.map((recipient, idx) => {
    if (idx > 0) {
      const gapMs = Math.round((minS + rng() * (maxS - minS)) * 1000);
      cursor += gapMs;
    }
    const chosenAcc = rotate ? accounts[idx % accounts.length]! : fixedAcc!;
    return {
      platform: opts.platform,
      accountId: chosenAcc.id,
      accountLabel: chosenAcc.label,
      recipient,
      subject: cleanSub ? resolveBulkVariation(cleanSub, recipient, idx, 7) : undefined,
      message: resolveBulkVariation(opts.messageTemplate, recipient, idx),
      mode: 'SPECIFIC_TIME' as const,
      targetTimestamp: cursor,
      intervalMinutes: 0,
      maxRepeats: 1,
      jitterPercent: opts.jitterPercent,
      timeWindow: opts.timeWindow,
      sequenceVariables: opts.sequenceVariables,
      stopOnReply: opts.stopOnReply ?? true,
    };
  });
}

export function parseBatchInput(raw: string, opts: BatchParseOptions): ParsedBatchRow[] {
  const adapter = AdapterRegistry[opts.platform];
  const baseTs = opts.baseTimestamp ?? Date.now() + 15_000;
  const minDelay = Math.max(1, opts.minDelaySec ?? 45);
  const maxDelay = Math.max(minDelay, opts.maxDelaySec ?? 90);
  const rng = opts.rng ?? Math.random;

  const lines = raw.split(/\r?\n/);
  const rows: ParsedBatchRow[] = [];
  let cursorTs = baseTs;

  for (let idx = 0; idx < lines.length; idx++) {
    const trimmed = lines[idx].trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const cols = splitCsvLine(trimmed);
    if (rows.length === 0 && isHeaderRow(cols)) continue;

    const recipient = (cols[0] ?? '').trim();
    const message = (cols[1] ?? '').trim();
    const customTimeRaw = (cols[2] ?? '').trim();

    let targetTimestamp = cursorTs;
    let timeError: string | undefined;

    if (customTimeRaw) {
      const parsed = new Date(customTimeRaw).getTime();
      if (Number.isNaN(parsed)) {
        timeError = `Invalid date "${customTimeRaw}"`;
      } else {
        targetTimestamp = parsed;
      }
    } else if (rows.length > 0) {
      const stepSec = minDelay + rng() * (maxDelay - minDelay);
      cursorTs += Math.round(stepSec * 1000);
      targetTimestamp = cursorTs;
    }

    const recipientCheck = adapter.validateRecipient(recipient);
    const error = !recipient
      ? 'Missing recipient'
      : !recipientCheck.valid
        ? (recipientCheck.hint ?? 'Invalid recipient')
        : !message
          ? 'Missing message'
          : timeError;

    rows.push({
      lineNumber: idx + 1,
      recipient,
      message,
      customTimeRaw,
      targetTimestamp,
      valid: !error,
      error,
    });
  }

  return rows;
}

export function createSeededRng(initialSeed = 42): () => number {
  let state = initialSeed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

export function rowsToJobDrafts(
  rows: ParsedBatchRow[],
  platform: PlatformType,
  jitterPercent = 15,
  accountId?: string,
  stopOnReply = true,
): JobDraft[] {
  const accounts = VaultStorage.getAccounts(platform);
  const rotate = accountId === ROTATE_ALL_ACCOUNTS && accounts.length > 0;
  const fixedAcc = !rotate ? VaultStorage.resolveAccount(platform, accountId) : null;

  return rows
    .filter((r) => r.valid)
    .map((r, idx) => {
      const chosenAcc = rotate ? accounts[idx % accounts.length]! : fixedAcc!;
      return {
        platform,
        accountId: chosenAcc.id,
        accountLabel: chosenAcc.label,
        recipient: r.recipient,
        message: resolveBulkVariation(r.message, r.recipient, idx),
        mode: 'SPECIFIC_TIME' as const,
        targetTimestamp: r.targetTimestamp,
        intervalMinutes: 0,
        maxRepeats: 1,
        jitterPercent,
        stopOnReply,
      };
    });
}
