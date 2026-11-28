import { describe, expect, it } from 'vitest';
import { VaultStorage } from '../core/security/VaultStorage.ts';
import {
  buildBulkRecipientDrafts,
  parseBatchInput,
  parseRecipientList,
  rowsToJobDrafts,
  splitCsvLine,
} from '../core/templates/BatchParser.ts';
import {
  countSpintaxPermutations,
  hasTemplateTokens,
  resolveBulkVariation,
  resolveTemplate,
} from '../core/templates/SpintaxEngine.ts';
import { ROTATE_ALL_ACCOUNTS } from '../types/index.ts';

describe('SpintaxEngine', () => {
  it('detects spintax and dynamic variable tokens accurately', () => {
    expect(hasTemplateTokens('Plain text message')).toBe(false);
    expect(hasTemplateTokens('{Hi|Hello} friend')).toBe(true);
    expect(hasTemplateTokens('Hello {recipient}')).toBe(true);
    expect(hasTemplateTokens('Ref #{random_id} at {time}')).toBe(true);
    expect(hasTemplateTokens('Day {count} check-in')).toBe(true);
    expect(hasTemplateTokens('Day {day} of asking')).toBe(true);
    expect(hasTemplateTokens('Run #{count:5}')).toBe(true);
  });

  it('auto-increments {count}, {day}, and {count:N} across consecutive runs', () => {
    const tpl = 'Day {count} of asking {recipient} for a phone';
    expect(resolveTemplate(tpl, { recipient: 'A1', currentCount: 0 })).toBe(
      'Day 1 of asking A1 for a phone',
    );
    expect(resolveTemplate(tpl, { recipient: 'A1', currentCount: 1 })).toBe(
      'Day 2 of asking A1 for a phone',
    );
    expect(resolveTemplate(tpl, { recipient: 'A1', currentCount: 9 })).toBe(
      'Day 10 of asking A1 for a phone',
    );

    expect(
      resolveTemplate('Day {day} · offset {count:5}', { recipient: '@a1', currentCount: 0 }),
    ).toBe('Day 1 · offset 5');
    expect(
      resolveTemplate('Day {day} · offset {count:5}', { recipient: '@a1', currentCount: 2 }),
    ).toBe('Day 3 · offset 7');
  });

  it('evaluates Excel-style SequenceVariable arithmetic (V1) and list (V2) series across runs', () => {
    const seqVars = [
      { name: 'V1', type: 'number' as const, start: 1, step: 1 },
      { name: 'V2', type: 'list' as const, items: ['phone', 'PC'], mode: 'cycle' as const },
    ];
    const tpl = 'Day {V1} of asking {recipient} for {V2}';

    expect(
      resolveTemplate(tpl, { recipient: 'A1', currentCount: 0, sequenceVariables: seqVars }),
    ).toBe('Day 1 of asking A1 for phone');
    expect(
      resolveTemplate(tpl, { recipient: 'A1', currentCount: 1, sequenceVariables: seqVars }),
    ).toBe('Day 2 of asking A1 for PC');
    expect(
      resolveTemplate(tpl, { recipient: 'A1', currentCount: 2, sequenceVariables: seqVars }),
    ).toBe('Day 3 of asking A1 for phone');

    // Custom arithmetic step (start = 10, step = 5 -> 10, 15, 20) + clamp list mode
    const customStepVars = [
      { name: 'V1', type: 'number' as const, start: 10, step: 5 },
      { name: 'item', type: 'list' as const, items: ['phone', 'PC'], mode: 'clamp' as const },
    ];
    expect(
      resolveTemplate('{V1}:{item}', {
        recipient: 'A1',
        currentCount: 0,
        sequenceVariables: customStepVars,
      }),
    ).toBe('10:phone');
    expect(
      resolveTemplate('{V1}:{item}', {
        recipient: 'A1',
        currentCount: 1,
        sequenceVariables: customStepVars,
      }),
    ).toBe('15:PC');
    expect(
      resolveTemplate('{V1}:{item}', {
        recipient: 'A1',
        currentCount: 2,
        sequenceVariables: customStepVars,
      }),
    ).toBe('20:PC');
  });

  it('counts flat and nested spintax permutations accurately', () => {
    expect(countSpintaxPermutations('No spintax here')).toBe(1);
    expect(countSpintaxPermutations('{Hi|Hello|Hey} {there|friend}')).toBe(6);
    expect(countSpintaxPermutations('{Hi|Hey {there|friend|pal}}')).toBe(4);
    expect(countSpintaxPermutations('{A|{B|C}} {1|2}')).toBe(6);
  });

  it('resolves distinct spintax variations across consecutive bulk contacts', () => {
    const tpl = '{Hello|Hi|Hey} {there|friend}, {have a great day|hope you are well} · {recipient}';
    const variations = ['@u1', '@u2', '@u3', '@u4'].map((r, i) => resolveBulkVariation(tpl, r, i));
    expect(new Set(variations).size).toBe(4);
    expect(variations[0]).not.toContain('{');
    expect(variations[0]).toContain('@u1');

    const fixedTs = new Date(2026, 11, 26, 9, 30, 0).getTime();
    const outFirst = resolveTemplate('{Hi|Hello|Hey} {recipient} · {random_id}', {
      recipient: '@alex',
      now: fixedTs,
      rng: () => 0,
    });
    expect(outFirst).toBe('Hi @alex · aaaaaa');
  });
});

describe('BatchParser & Unlimited Multi-Recipient Staggering', () => {
  it('splits quoted CSV lines with embedded commas and escaped quotes', () => {
    const cols = splitCsvLine('+14155550111, "Hello, ""friend"" {recipient}", 2026-12-26T00:00');
    expect(cols).toEqual(['+14155550111', 'Hello, "friend" {recipient}', '2026-12-26T00:00']);
  });

  it('parses 250+ bulk recipients and distributes accounts round-robin with staggered timestamps', async () => {
    await VaultStorage.addAccount('x', 'Sender #2');
    await VaultStorage.addAccount('x', 'Sender #3');

    const rawList = Array.from({ length: 250 }, (_, i) => `@user_${i + 1}`).join('\n');
    const parsed = parseRecipientList(rawList, 'x');
    expect(parsed.valid).toHaveLength(250);
    expect(parsed.invalid).toHaveLength(0);

    const drafts = buildBulkRecipientDrafts({
      recipients: parsed.valid,
      messageTemplate: '{Hello|Hi|Hey} {recipient}',
      platform: 'x',
      accountId: ROTATE_ALL_ACCOUNTS,
      baseTimestamp: 1_800_000_000_000,
      minDelaySec: 15,
      maxDelaySec: 45,
      jitterPercent: 15,
      rng: () => 0.5,
    });

    expect(drafts).toHaveLength(250);
    const distinctAccounts = new Set(drafts.map((d) => d.accountId));
    expect(distinctAccounts.size).toBeGreaterThanOrEqual(3);
    expect(drafts[1]!.targetTimestamp - drafts[0]!.targetTimestamp).toBe(30_000);
  });

  it('skips header row, validates recipients, and staggers CSV campaign rows', () => {
    const base = 1_800_000_000_000;
    const csv = [
      'recipient, message, custom_time',
      '+14155550101, "{Hi|Hello} one",',
      '+14155550102, "{Hi|Hello} two",',
      'bad_phone, "Should fail validation",',
    ].join('\n');

    const rows = parseBatchInput(csv, {
      platform: 'whatsapp',
      baseTimestamp: base,
      minDelaySec: 45,
      maxDelaySec: 90,
      rng: () => 0.5,
    });

    expect(rows).toHaveLength(3);
    expect(rows[0]?.valid).toBe(true);
    expect(rows[1]?.valid).toBe(true);
    expect(rows[2]?.valid).toBe(false);

    const drafts = rowsToJobDrafts(rows, 'whatsapp', 15, ROTATE_ALL_ACCOUNTS);
    expect(drafts).toHaveLength(2);
  });
});
