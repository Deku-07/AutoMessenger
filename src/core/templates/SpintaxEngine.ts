import type { SequenceVariable } from '../../types';

export interface TemplateContext {
  recipient: string;
  currentCount?: number;
  sequenceVariables?: SequenceVariable[];
  now?: number;
  rng?: () => number;
}

const SPINTAX_INNER_RE = /\{([^{}|]+(?:\|[^{}|]*)+)\}/g;
const VARIABLE_TOKEN_RE = /\{(recipient|time|date|random_id|(?:count|day)(?::-?\d+)?|[vV]\d+)\}/i;

const timeFmt = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

function makeRandomId(rng: () => number): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += alphabet[Math.floor(rng() * alphabet.length) % alphabet.length];
  }
  return out;
}

/** Evaluates a single Excel-style `SequenceVariable` (`number` arithmetic or `list` series) at run index `i`. */
export function evaluateSequenceVariable(variable: SequenceVariable, iterationIndex: number): string {
  const i = Math.max(0, Math.floor(iterationIndex));
  if (variable.type === 'number') {
    const start = Number.isFinite(variable.start) ? variable.start : 1;
    const step = Number.isFinite(variable.step) ? variable.step : 1;
    return String(start + i * step);
  }

  const cleanItems = variable.items.map((item) => item.trim()).filter((item) => item.length > 0);
  if (cleanItems.length === 0) return '';
  if (variable.mode === 'clamp') {
    return cleanItems[Math.min(i, cleanItems.length - 1)]!;
  }
  return cleanItems[i % cleanItems.length]!;
}

/**
 * Returns true if the message contains `{a|b}` spintax, built-in dynamic variables,
 * or any configured `{V1}`, `{V2}` / custom sequence variables.
 */
export function hasTemplateTokens(template: string, sequenceVariables?: SequenceVariable[]): boolean {
  SPINTAX_INNER_RE.lastIndex = 0;
  if (SPINTAX_INNER_RE.test(template) || VARIABLE_TOKEN_RE.test(template)) return true;
  if (sequenceVariables && sequenceVariables.length > 0) {
    return sequenceVariables.some((v) => {
      const clean = v.name.trim();
      if (!clean) return false;
      const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`\\{${escaped}\\}`, 'i').test(template);
    });
  }
  return false;
}

/** Computes total combinatoric spintax permutations (supports nested `{a|{b|c}}` groups). */
export function countSpintaxPermutations(template: string): number {
  let expr = template;
  const counts: number[] = [];

  let safety = 0;
  while (safety++ < 32) {
    let matched = false;
    expr = expr.replace(SPINTAX_INNER_RE, (_, body: string) => {
      matched = true;
      const parts = body.split('|').map((part) => {
        let subProduct = 1;
        part.replace(/\uE000(\d+)\uE001/g, (__, idx: string) => {
          subProduct *= counts[Number(idx)] ?? 1;
          return '';
        });
        return subProduct;
      });
      const totalForGroup = parts.reduce((sum, n) => sum + n, 0);
      const tokenIdx = counts.length;
      counts.push(totalForGroup);
      return `\uE000${tokenIdx}\uE001`;
    });
    if (!matched) break;
  }

  let total = 1;
  expr.replace(/\uE000(\d+)\uE001/g, (_, idx: string) => {
    total *= counts[Number(idx)] ?? 1;
    return '';
  });
  return total;
}

function spinChoicesOnly(template: string, rng: () => number): string {
  let output = template;
  let guard = 0;
  while (guard++ < 32) {
    let changed = false;
    output = output.replace(SPINTAX_INNER_RE, (_, group: string) => {
      changed = true;
      const choices = group.split('|');
      const index = Math.floor(rng() * choices.length) % choices.length;
      return choices[index] ?? '';
    });
    if (!changed) break;
  }
  return output;
}

/**
 * Resolves nested `{a|b|c}` spintax, Excel-style `sequenceVariables` (`{V1}`, `{V2}`...),
 * and built-in `{recipient}`, `{time}`, `{date}`, `{random_id}`, `{count}`, `{day}` variables.
 */
export function resolveTemplate(template: string, ctx: TemplateContext): string {
  const rng = ctx.rng ?? Math.random;
  const now = ctx.now ?? Date.now();
  const runIndex = Math.max(0, Math.floor(ctx.currentCount ?? 0));
  const recipientDisplay = ctx.recipient.trim() || '@contact';

  let output = spinChoicesOnly(template, rng);

  // 1. Evaluate custom Excel-style Sequence Autofill Variables ({V1}, {V2}, custom names)
  if (ctx.sequenceVariables && ctx.sequenceVariables.length > 0) {
    const seqMap = new Map<string, string>();
    for (const variable of ctx.sequenceVariables) {
      const key = variable.name.trim().toLowerCase();
      if (key) {
        seqMap.set(key, evaluateSequenceVariable(variable, runIndex));
      }
    }
    if (seqMap.size > 0) {
      output = output.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (full, varName: string) => {
        const val = seqMap.get(varName.toLowerCase());
        return val !== undefined ? val : full;
      });
    }
  }

  // 2. Evaluate built-in dynamic variables
  return output.replace(
    /\{(recipient|time|date|random_id|(?:count|day)(?::(-?\d+))?)\}/gi,
    (match, rawToken: string, offsetStr?: string) => {
      const lower = rawToken.toLowerCase();
      if (lower === 'recipient') return recipientDisplay;
      if (lower === 'time') return timeFmt.format(now);
      if (lower === 'date') return dateFmt.format(now);
      if (lower === 'random_id') return makeRandomId(rng);
      if (lower.startsWith('count') || lower.startsWith('day')) {
        const startAt = offsetStr !== undefined ? Number(offsetStr) : 1;
        return String((Number.isFinite(startAt) ? startAt : 1) + runIndex);
      }
      return match;
    },
  );
}

/**
 * Resolves unique spintax wording + `{recipient}` + `{random_id}` per contact in a bulk campaign
 * using a golden-ratio low-discrepancy sequence so adjacent contacts get distinct phrasing,
 * while preserving `{time}`, `{date}`, `{count}`, `{day}`, and `{V1}`/`{V2}` to evaluate at delivery time.
 */
export function resolveBulkVariation(
  template: string,
  recipient: string,
  recipientIndex: number,
  seedOffset = 0,
): string {
  let step = 0;
  const quasiRng = () => {
    step++;
    const stride = step === 1 ? 0.618033988749895 : (step * 0.381966011250105) % 1 || 0.27182818;
    return ((recipientIndex + 1 + seedOffset) * stride + step * 0.137) % 1;
  };

  const spun = spinChoicesOnly(template, quasiRng);
  const recipientDisplay = recipient.trim() || '@contact';

  return spun.replace(/\{(recipient|random_id)\}/gi, (_, key: string) =>
    key.toLowerCase() === 'recipient' ? recipientDisplay : makeRandomId(quasiRng),
  );
}
