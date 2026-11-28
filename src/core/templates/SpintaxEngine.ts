export interface TemplateContext {
  recipient: string;
  now?: number;
  rng?: () => number;
}

const SPINTAX_INNER_RE = /\{([^{}|]+(?:\|[^{}|]*)+)\}/g;
const VARIABLE_TOKEN_RE = /\{(recipient|time|date|random_id)\}/i;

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

/** Returns true if the message contains `{a|b}` spintax or `{recipient|time|date|random_id}` variables. */
export function hasTemplateTokens(template: string): boolean {
  SPINTAX_INNER_RE.lastIndex = 0;
  return SPINTAX_INNER_RE.test(template) || VARIABLE_TOKEN_RE.test(template);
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

/** Resolves nested `{a|b|c}` spintax and `{recipient}`, `{time}`, `{date}`, `{random_id}` variables. */
export function resolveTemplate(template: string, ctx: TemplateContext): string {
  const rng = ctx.rng ?? Math.random;
  const now = ctx.now ?? Date.now();
  const recipientDisplay = ctx.recipient.trim() || '@contact';

  const spun = spinChoicesOnly(template, rng);

  return spun.replace(/\{(recipient|time|date|random_id)\}/gi, (match, key: string) => {
    switch (key.toLowerCase()) {
      case 'recipient':
        return recipientDisplay;
      case 'time':
        return timeFmt.format(now);
      case 'date':
        return dateFmt.format(now);
      case 'random_id':
        return makeRandomId(rng);
      default:
        return match;
    }
  });
}

/**
 * Resolves unique spintax wording + `{recipient}` + `{random_id}` per contact in a bulk campaign
 * using a golden-ratio low-discrepancy sequence so adjacent contacts get distinct phrasing,
 * while preserving `{time}` and `{date}` to evaluate at exact delivery time.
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
    // Coprime irrational strides per group position guarantee maximal spread across permutations
    const stride = step === 1 ? 0.618033988749895 : (step * 0.381966011250105) % 1 || 0.27182818;
    return ((recipientIndex + 1 + seedOffset) * stride + step * 0.137) % 1;
  };

  const spun = spinChoicesOnly(template, quasiRng);
  const recipientDisplay = recipient.trim() || '@contact';

  return spun.replace(/\{(recipient|random_id)\}/gi, (_, key: string) =>
    key.toLowerCase() === 'recipient' ? recipientDisplay : makeRandomId(quasiRng),
  );
}
