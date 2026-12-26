import { expect, it } from 'vitest';
import { money } from '../src/core/money.ts';
import { reviewDocument } from '../src/core/review.ts';

// Names chosen to look like totals, taxes, payments and invoice facts.
const NAMES = ['Logo design', 'Tax preparation', 'VAT advice', 'Total redesign', 'Hosting (12 months)', 'Net installation', 'Credit card terminal', 'Deposit box rental',
  'Paid search', 'Order picking', 'Items storage', 'Hours of support', 'Discounted rack', 'Invoice automation', 'Gross weight fee', 'Balance check', 'Subtotal report tool',
  'Account management', 'Units assembly', 'Shipping', 'Includes setup', 'Rebate handling', 'Bank fee'];
const FACTS = [['Invoice #', '2048'], ['Invoice date', '2027-01-08'], ['Terms', 'Net 30'], ['PO Number', '12345'], ['Customer ID', '500'], ['VAT number', 'GB123456789'], ['Due date', '8 February 2027']];
const HEADINGS = ['Item | Qty | Unit price | Amount', '# | Description | Hours | Rate | Total', 'Description | Amount', 'Item | Qty | Unit | Amount', 'Date | Description | Amount', 'Item | Qty | Unit | Rate | Amount'];
const MEASURES = ['hours', 'each', 'units', 'pcs', 'month', 'items'];

let seed = 77;
const next = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
const pick = <T,>(list: T[]) => list[next(list.length)]!;

function invoice(over: boolean): string {
  const show = (cents: number) => money(cents, currency);
  const currency = pick(['$', '\u20ac', '\u00a3', 'USD ', '']);
  const layout = next(HEADINGS.length);
  const heading = HEADINGS[layout]!;
  const columns = heading.split('|').length;
  const out = [`Invoice ${next(999)}`, ''];
  if (next(2)) out.push(...FACTS.slice(next(4)).map((f) => f.join(' | ')), '');
  if (next(5) || !currency) out.push(heading);
  let sum = 0;
  const from = next(NAMES.length);
  for (let i = 0; i < 1 + next(5); i++) {
    const name = NAMES[(from + i) % NAMES.length]!;
    const quantity = 1 + next(12);
    const price = 100 * (1 + next(400)) + next(99);
    const amount = show(quantity * price);
    sum += quantity * price;
    out.push([
      [name, quantity, show(price), amount], [i + 1, name, quantity, show(price), amount], [name, amount],
      [name, quantity, pick(MEASURES), amount], [`2027-01-0${i + 1}`, name, amount], [name, quantity, pick(MEASURES), show(price), amount],
    ][layout]!.join(' | '));
  }
  const right = next(2);
  const total = (label: string, value: number) => {
    const cells = Array<string>(columns).fill('');
    cells[right ? columns - 2 : 0] = label;
    cells[columns - 1] = show(value);
    out.push(cells.join(' | '));
  };
  if (next(2)) total(pick(['Subtotal', 'Net total', 'Total excl. VAT', 'Sub total']), sum);
  const rate = pick([0, 5, 20, 27]);
  const tax = Math.round((sum * rate) / 100);
  if (rate) total(pick([`VAT ${rate}%`, `Sales tax (${rate}%)`, `Tax @ ${rate}%`]), tax);
  total(pick(['Total', 'Amount due', 'Grand total', 'Balance due', 'Total inc. VAT']), sum + tax + (over ? pick([100, 5000, 50_000, sum]) : 0));
  return out.join('\n');
}

it('never accuses 3,000 correct invoices, and checks most of them fully', () => {
  let clean = 0;
  for (let i = 0; i < 3000; i++) {
    const text = invoice(false);
    const { findings } = reviewDocument(text);
    expect(findings.filter((f) => f.rule !== 'unread'), text).toEqual([]);
    if (!findings.length) clean++;
  }
  expect(clean).toBeGreaterThan(2000);
});

it('never passes any of 3,000 overbilled invoices', () => {
  let caught = 0;
  for (let i = 0; i < 3000; i++) {
    const text = invoice(true);
    const { findings } = reviewDocument(text);
    expect(findings, text).not.toEqual([]);
    if (findings.some((f) => f.title.startsWith('Overbilled'))) caught++;
  }
  expect(caught).toBeGreaterThan(2000);
});
