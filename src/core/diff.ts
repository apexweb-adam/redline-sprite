import type { Segment } from './types.ts';

const tokens = (text: string) => text.match(/\s+|\d+(?:[.,]\d+)*|[\p{L}\p{N}'\u2019]+|[^\s\p{L}\p{N}]/gu) ?? [];

function push(out: Segment[], op: Segment['op'], text: string) {
  if (!text) return;
  const last = out.at(-1);
  if (last?.op === op) last.text += text;
  else out.push({ op, text });
}

const MAX_CELLS = 4_000_000;

/** Word-level comparison. keep+del rebuilds `before`; keep+ins rebuilds `after`. */
export function diffWords(before: string, after: string): Segment[] {
  if (before === after) return before ? [{ op: 'keep', text: before }] : [];
  const a = tokens(before);
  const b = tokens(after);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;

  const x = a.slice(head, a.length - tail);
  const y = b.slice(head, b.length - tail);
  const middle: Segment[] = [];
  const whole = () => {
    middle.length = 0;
    push(middle, 'del', x.join(''));
    push(middle, 'ins', y.join(''));
  };

  if (!x.length || !y.length || x.length * y.length > MAX_CELLS) whole();
  else {
    const width = y.length + 1;
    const lcs = new Uint32Array((x.length + 1) * width);
    for (let i = x.length - 1; i >= 0; i--) {
      for (let j = y.length - 1; j >= 0; j--) {
        lcs[i * width + j] = x[i] === y[j]
          ? lcs[(i + 1) * width + j + 1]! + 1
          : Math.max(lcs[(i + 1) * width + j]!, lcs[i * width + j + 1]!);
      }
    }
    let i = 0;
    let j = 0;
    let shared = 0;
    let gone = '';
    let added = '';
    const flush = () => { push(middle, 'del', gone); push(middle, 'ins', added); gone = added = ''; };
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) {
        // A lone space between two changes would chop the redline into confetti.
        const bridge = /^\s+$/.test(x[i]!) && (gone || added) && !(x[i + 1] !== undefined && x[i + 1] === y[j + 1]);
        if (bridge) { gone += x[i]; added += y[j]; }
        else { flush(); push(middle, 'keep', x[i]!); if (x[i]!.trim().length > 1) shared++; }
        i++; j++;
      } else if (j >= y.length || (i < x.length && lcs[(i + 1) * width + j]! >= lcs[i * width + j + 1]!)) gone += x[i++];
      else added += y[j++];
    }
    flush();
    const words = Math.max(x.filter((t) => t.trim().length > 1).length, y.filter((t) => t.trim().length > 1).length);
    // Two sentences with little in common read better as one strike and one insertion.
    if (words > 6 && shared / words < 0.4) whole();
  }

  const out: Segment[] = [];
  push(out, 'keep', a.slice(0, head).join(''));
  for (const s of middle) push(out, s.op, s.text);
  push(out, 'keep', tail ? a.slice(a.length - tail).join('') : '');
  return out;
}

export const side = (segments: Segment[], drop: 'ins' | 'del') =>
  segments.filter((s) => s.op !== drop).map((s) => s.text).join('');
