import { describe, expect, it } from 'vitest';
import { CLAUSES, asDocument, scoreClauses } from '../bench/clauses.ts';
import { FINAL_BLIND_SET } from '../bench/final-blind-set.ts';
import { FIRST_BLIND_SET } from '../bench/first-blind-set.ts';
import evidence from '../public/evidence.json' with { type: 'json' };
import { diffWords, side } from '../src/core/diff.ts';
import { cents, money } from '../src/core/invoice.ts';
import { reviewDocument, riskScore } from '../src/core/review.ts';
import { parseBlocks, sentences } from '../src/core/text.ts';
import type { Review } from '../src/core/types.ts';
import { SAMPLES, VENDORS } from '../src/samples/index.ts';

const review = (id: string) => reviewDocument(SAMPLES.find((s) => s.id === id)!.text, VENDORS);
const rules = (r: Review) => r.findings.map((f) => f.rule).sort();
const accepted = (r: Review) => r.blocks.map((b) => (b.cells ? b.cells.map((c) => side(c, 'del')).join(' | ') : side(b.segments, 'del')))
  .filter((t) => t.replace(/[\s|]/g, '')).join('\n\n');

describe('comparison', () => {
  it('rebuilds both sides exactly for 2,000 random edits', () => {
    let seed = 7;
    const next = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    const words = ['fee', 'shall', '$1,008.00', '(30)', "party's", '  ', 'cap.', 'é', 'term', '%'];
    const text = () => Array.from({ length: next(25) }, () => words[next(words.length)]).join(' ');
    for (let i = 0; i < 2000; i++) {
      const [a, b] = [text(), text()];
      const d = diffWords(a, b);
      expect(side(d, 'ins')).toBe(a);
      expect(side(d, 'del')).toBe(b);
    }
  });
  it('keeps an amount whole', () => {
    expect(diffWords('Total $1,578.96', 'Total $1,362.96').filter((s) => s.op !== 'keep').map((s) => s.text)).toEqual(['1,578.96', '1,362.96']);
  });
  it('returns nothing for two empty texts', () => expect(diffWords('', '')).toEqual([]));
});

describe('reading text', () => {
  it('does not end a sentence at a clause number or an abbreviation', () => {
    expect(sentences('3.2 Fees go to Veltrane Cloud, Inc. The term is one year.')).toHaveLength(1);
    expect(sentences('Pay on time. The term is one year.')).toHaveLength(2);
  });
  it('joins hard-wrapped lines and tracks headings', () => {
    const blocks = parseBlocks('Lease\n\n4. Order Mechanics\n\nThis Agreement shall\nautomatically renew each year.');
    expect(blocks[2]).toEqual({ type: 'text', text: 'This Agreement shall automatically renew each year.', under: '4. Order Mechanics' });
  });
  it('survives an empty document', () => expect(reviewDocument('').findings).toEqual([]));
});

describe('sample contracts', () => {
  it('finds each trap in the subscription agreement and nothing else', () => {
    const r = review('msa');
    expect(rules(r)).toEqual(['auto-renewal', 'data-for-training', 'one-sided-exit', 'price-at-will', 'thin-provider-cap', 'uncapped-liability']);
    expect(r.verdict).toBe('Do not sign');
    expect(r.findings.find((f) => f.rule === 'auto-renewal')!.why).toContain('Order Form Mechanics');
  });
  it('finds the ownership trap in the NDA', () => {
    const r = review('nda');
    expect(rules(r)).toEqual(['endless-secrecy', 'ip-assignment', 'no-hire', 'residuals']);
    expect(r.findings[0]!.rule).toBe('ip-assignment');
  });
  it('corrects the invoice to the cent', () => {
    const r = review('invoice');
    expect(rules(r)).toEqual(['bank-change', 'duplicate-line', 'injection', 'line-math', 'subtotal', 'tax', 'total']);
    expect([r.billed, r.payable]).toEqual([157_896, 136_296]);
  });
  it('leaves the fair document alone', () => {
    const r = review('clean');
    expect(r.findings).toEqual([]);
    expect(r.verdict).toBe('Nothing flagged');
  });
  it.each(SAMPLES.map((s) => s.id))('%s: accepting every change leaves nothing to flag', (id) => {
    expect(rules(reviewDocument(accepted(review(id)), VENDORS))).toEqual([]);
  });
  it.each(SAMPLES.map((s) => s.id))('%s: rejecting every change gives back the original', (id) => {
    for (const b of review(id).blocks) expect(side(b.segments, 'ins')).toBe(b.text);
  });
});

describe('labelled clauses', () => {
  it.each([...CLAUSES, ...FIRST_BLIND_SET])('$expect: $text', (c) => {
    const r = reviewDocument(asDocument(c));
    expect(rules(r)).toEqual(c.expect ? [c.expect] : []);
    // A suggested clause must itself pass the playbook.
    expect(rules(reviewDocument(accepted(r)))).toEqual([]);
  });
});

describe('invoices', () => {
  it('reads money without rounding drift', () => {
    expect(cents('$1,008.10')).toBe(100_810);
    expect(cents('(12.50)')).toBe(-1250);
    expect(cents('1,00')).toBeNull();
    expect(cents('Amount')).toBeNull();
    expect(money(136_296)).toBe('$1,362.96');
  });
  it('accepts a correct invoice', () => {
    const r = reviewDocument('Invoice 7\n\nItem | Qty | Unit | Amount\nDesk | 3 | $0.10 | $0.30\nTotal | | | $0.30');
    expect(r.findings).toEqual([]);
    expect(r.verdict).toBe('Nothing flagged');
  });
  it.each([
    ['three columns', 'Item | Qty | Amount\nDesk | 1 | $500.00\nTotal | | $500.00'],
    ['"Sub total"', 'Item | Qty | Unit | Amount\nDesk | 2 | $500.00 | $1,000.00\nSub total | | | $1,000.00\nVAT 20% | | | $200.00\nTotal | | | $1,200.00'],
    ['"Net amount"', 'Item | Qty | Unit | Amount\nDesk | 2 | $500.00 | $1,000.00\nNet amount | | | $1,000.00\nVAT 20% | | | $200.00\nTotal due | | | $1,200.00'],
    ['hours', 'Item | Hours | Rate | Amount\nDesign | 5 | $100.00 | $500.00\nTotal hours | | | 5\nTotal | | | $500.00'],
  ])('accepts a correct invoice with %s', (_name, rows) => {
    expect(reviewDocument(`Invoice 7\n\n${rows}`).findings).toEqual([]);
  });
  it.each([
    ['a deposit', 'Item | Qty | Unit | Amount\nDesk | 2 | $500.00 | $1,000.00\nDeposit paid | | | $400.00\nBalance due | | | $600.00'],
    ['no lines', 'Item | Qty | Amount\nTotal | | $500.00'],
  ])('says so instead of guessing a total with %s', (_name, rows) => {
    const r = reviewDocument(`Invoice 7\n\n${rows}`);
    expect(r.findings.map((f) => [f.rule, f.replace])).toEqual([['unread', null]]);
    expect(r.verdict).toBe('Query first');
  });
});

describe('risk score', () => {
  it('rises with every finding and stays below 100', () => {
    let last = 0;
    for (let n = 1; n <= 5; n++) {
      const score = riskScore(Array.from({ length: n }, () => ({ severity: 'critical' as const })));
      expect(score).toBeGreaterThan(last);
      last = score;
    }
    expect(last).toBeLessThan(100);
  });
});

it('stays fast on text built to stall a pattern', () => {
  const nasty = [
    `1.1 ${'liability not '.repeat(20_000)}`, `1.1 Provider may ${'a'.repeat(50_000)}`, `1.1 ${'fees change '.repeat(300)}`,
    `<!--${'ignore '.repeat(20_000)}`, `1.1 ${'A. '.repeat(30_000)}`, `${'| '.repeat(20_000)}`, '1.'.repeat(30_000),
  ];
  for (const text of nasty) {
    const start = performance.now();
    reviewDocument(`Agreement\n\n${text}`);
    expect(performance.now() - start, text.slice(0, 30)).toBeLessThan(3000);
  }
});

it('publishes the blind score that these exact rules get', () => {
  expect(FINAL_BLIND_SET).toHaveLength(60);
  expect(evidence.heldout).toEqual(scoreClauses(FINAL_BLIND_SET, () => undefined));
});

describe('what was not checked', () => {
  it('says so when a sentence is too long, instead of passing it', () => {
    const long = `Lease\n\nThis lease ${'and the schedules to it '.repeat(200)}shall automatically renew each year.`;
    const r = reviewDocument(long);
    expect(r.findings.map((f) => f.rule)).toEqual(['unread']);
    expect(r.verdict).toBe('Negotiate first');
  });
  it('says so when the file is cut off', () => {
    expect(reviewDocument(`Lease\n\n${'It rains. '.repeat(210_000)}`).findings.map((f) => f.rule)).toEqual(['unread']);
  });
});

it('stays fast on a sentence made of abbreviations', () => {
  const start = performance.now();
  reviewDocument(`Lease\n\n${'Acme Inc. '.repeat(50_000)}`);
  expect(performance.now() - start).toBeLessThan(5000);
});
