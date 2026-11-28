import {
  ROTATE_ALL_ACCOUNTS,
  type DelayUnit,
  type DripStepDraft,
  type JobDraft,
  type PlatformType,
} from '../../types';
import { VaultStorage } from '../security/VaultStorage.ts';
import { resolveBulkVariation } from '../templates/SpintaxEngine.ts';

export function delayUnitToMs(value: number, unit: DelayUnit): number {
  const safe = Math.max(1, value);
  if (unit === 'minutes') return safe * 60_000;
  if (unit === 'hours') return safe * 3_600_000;
  return safe * 86_400_000;
}

export function createDefaultFollowUpStep(existingCount: number): DripStepDraft {
  const isFirstFollowUp = existingCount === 0;
  return {
    id: crypto.randomUUID(),
    delayValue: isFirstFollowUp ? 3 : 7,
    delayUnit: 'days',
    message: isFirstFollowUp
      ? '{Hi|Hello} {recipient}, {circling back on my previous note|checking if you had a chance to review} — let me know.'
      : '{Hey|Hi} {recipient}, final check-in from my side. {Feel free to reach out anytime|Reply whenever timing is better}.',
    onlyIfNoReply: true,
  };
}

export interface CompileDripOptions {
  platform: PlatformType;
  recipients: string[];
  accountId?: string;
  subject?: string;
  initialMessage: string;
  initialTimestamp: number;
  stopOnReply: boolean;
  jitterPercent: number;
  timeWindow?: JobDraft['timeWindow'];
  sequenceVariables?: JobDraft['sequenceVariables'];
  followUpSteps: DripStepDraft[];
  staggerMinSec?: number;
  staggerMaxSec?: number;
  rng?: () => number;
}

/**
 * Compiles a multi-step drip sequence across 1 or 1,000+ recipients into linked `JobDraft`s.
 * Each recipient receives a shared `sequenceId` across Step 1..N so `SchedulerEngine` halts
 * all downstream follow-ups the moment that recipient replies.
 */
export function compileDripSequence(opts: CompileDripOptions): JobDraft[] {
  const rng = opts.rng ?? Math.random;
  const minS = Math.max(1, opts.staggerMinSec ?? 15);
  const maxS = Math.max(minS, opts.staggerMaxSec ?? 45);
  const accounts = VaultStorage.getAccounts(opts.platform);
  const rotate = opts.accountId === ROTATE_ALL_ACCOUNTS && accounts.length > 0;
  const fixedAcc = !rotate ? VaultStorage.resolveAccount(opts.platform, opts.accountId) : null;

  const validFollowUps = opts.followUpSteps.filter((s) => s.message.trim().length > 0);
  const totalSteps = 1 + validFollowUps.length;
  const drafts: JobDraft[] = [];

  let contactBaseTs = opts.initialTimestamp;

  opts.recipients.forEach((rawRecipient, contactIdx) => {
    const recipient = rawRecipient.trim();
    if (contactIdx > 0) {
      contactBaseTs += Math.round((minS + rng() * (maxS - minS)) * 1000);
    }

    const sequenceId = totalSteps > 1 ? crypto.randomUUID() : undefined;
    const chosenAcc = rotate ? accounts[contactIdx % accounts.length]! : fixedAcc!;
    const cleanSubject = opts.subject?.trim();
    const resolvedInitialSubject = cleanSubject
      ? opts.recipients.length > 1
        ? resolveBulkVariation(cleanSubject, recipient, contactIdx, 7)
        : cleanSubject
      : undefined;

    // Step 1: Initial message
    drafts.push({
      platform: opts.platform,
      accountId: chosenAcc.id,
      accountLabel: chosenAcc.label,
      sequenceId,
      stepIndex: totalSteps > 1 ? 1 : undefined,
      totalSteps: totalSteps > 1 ? totalSteps : undefined,
      recipient,
      subject: resolvedInitialSubject,
      message:
        opts.recipients.length > 1
          ? resolveBulkVariation(opts.initialMessage, recipient, contactIdx)
          : opts.initialMessage,
      mode: 'SPECIFIC_TIME',
      targetTimestamp: contactBaseTs,
      intervalMinutes: 0,
      maxRepeats: 1,
      jitterPercent: opts.jitterPercent,
      timeWindow: opts.timeWindow,
      sequenceVariables: opts.sequenceVariables,
      stopOnReply: opts.stopOnReply,
    });

    // Downstream Steps 2..N (cumulative delay from previous step)
    let stepCursorTs = contactBaseTs;
    validFollowUps.forEach((step, fIdx) => {
      const baseOffset = delayUnitToMs(step.delayValue, step.delayUnit);
      const jitterFactor =
        opts.jitterPercent > 0 ? 1 + ((rng() * 2 - 1) * Math.min(50, opts.jitterPercent)) / 100 : 1;
      stepCursorTs += Math.round(baseOffset * jitterFactor);

      drafts.push({
        platform: opts.platform,
        accountId: chosenAcc.id,
        accountLabel: chosenAcc.label,
        sequenceId,
        stepIndex: fIdx + 2,
        totalSteps,
        recipient,
        subject: resolvedInitialSubject ? `Re: ${resolvedInitialSubject.replace(/^Re:\s*/i, '')}` : undefined,
        message:
          opts.recipients.length > 1
            ? resolveBulkVariation(step.message, recipient, contactIdx, (fIdx + 1) * 17)
            : step.message,
        mode: 'SPECIFIC_TIME',
        targetTimestamp: stepCursorTs,
        intervalMinutes: 0,
        maxRepeats: 1,
        jitterPercent: opts.jitterPercent,
        timeWindow: opts.timeWindow,
        sequenceVariables: opts.sequenceVariables,
        stopOnReply: step.onlyIfNoReply,
      });
    });
  });

  return drafts;
}
