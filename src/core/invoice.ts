import type { Block, Finding, Vendor } from './types.ts';

export const splitRow = (text: string) => text.split('|').map((cell) => cell.trim());

/** Parses "$1,008.00" to 100800. Integer cents, so totals never drift. */
export function cents(value: string): number | null {
  const m = /^\(?-?\s*[$\u20ac\u00a3]?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s*\)?$/.exec(value.trim());
  if (!m) return null;
  const amount = Number(m[1]!.replaceAll(',', '')) * 100 + Number((m[2] ?? '0').padEnd(2, '0'));
  return /^\(|-/.test(value.trim()) ? -amount : amount;
}

export const money = (value: number) =>
  `${value < 0 ? '-' : ''}$${(Math.abs(value) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export interface InvoiceResult { findings: Finding[]; billed: number | null; payable: number | null }

export function auditInvoice(blocks: Block[], vendors: Vendor[]): InvoiceResult {
  const findings: Finding[] = [];
  const seen = new Set<string>();
  let lines = 0;
  /** A row whose effect on the total is unclear, such as a deposit. Then no sum is judged. */
  let unclear = false;
  let skipped = false;
  let correct = 0;
  let correctTax = 0;
  let billed: number | null = null;
  let payable: number | null = null;

  const swapLast = (row: string, value: string) => row.replace(/[^|]*$/, ` ${value}`);

  blocks.forEach((block, i) => {
    if (block.type !== 'row') return;
    const cells = splitRow(block.text);
    const label = cells[0]!;
    const last = cents(cells.at(-1)!);
    if (last === null) return;
    const add = (rule: string, severity: Finding['severity'], title: string, why: string, replace: string | null) =>
      findings.push({ rule, severity, title, why, block: i, quote: block.text, replace });

    if (/^(?:total )?(?:hours|qty|quantity|units|items)\b/i.test(label)) return;
    if (/\b(?:paid|payments?|deposit|prepaid|retainer|credit)\b/i.test(label) && last > 0) { unclear = true; return; }
    const isTotal = /^(?:grand )?total|^(?:amount|balance) due|^sub[\s-]?total|^net (?:amount|total)|\b(?:tax|vat|gst)\b/i.test(label);
    if (isTotal && (unclear || !lines)) {
      if (!skipped) add('unread', 'medium', 'Not checked', 'The rows above this one are not clear enough to add up. Check the total yourself.', null);
      skipped = true;
      return;
    }

    if (/^sub[\s-]?total|^net (?:amount|total)/i.test(label)) {
      if (last !== correct) add('subtotal', 'medium', 'Subtotal is wrong', `The lines you owe add up to ${money(correct)}.`, swapLast(block.text, money(correct)));
    } else if (/\b(?:tax|vat|gst)\b/i.test(label)) {
      const rate = /(\d+(?:\.\d+)?)\s*%/.exec(label);
      if (!rate) { correctTax += last; return; }
      const due = Math.round((correct * Number(rate[1])) / 100);
      correctTax += due;
      if (last !== due) add('tax', 'medium', 'Tax is wrong', `${rate[1]}% of ${money(correct)} is ${money(due)}.`, swapLast(block.text, money(due)));
    } else if (/^(?:grand )?total|^amount due|^balance due/i.test(label)) {
      billed = last;
      payable = correct + correctTax;
      if (last !== payable) {
        add('total', 'high', `${last > payable ? 'Overbilled' : 'Underbilled'} by ${money(Math.abs(last - payable))}`,
          `The corrected total is ${money(payable)}.`, swapLast(block.text, money(payable)));
      }
    } else {
      const priced = cells.length >= 4;
      const quantity = priced ? Number(cells.at(-3)!.replaceAll(',', '')) : NaN;
      const unit = priced ? cents(cells.at(-2)!) : null;
      lines++;
      const key = cells.map((c) => c.toLowerCase()).join('|');
      if (seen.has(key)) {
        add('duplicate-line', 'high', 'Charged twice', `An identical line for ${money(last)} appears above.`, '');
        return;
      }
      seen.add(key);
      const due = unit !== null && Number.isFinite(quantity) && cells.at(-3) !== '' ? Math.round(quantity * unit) : last;
      correct += due;
      if (due !== last) {
        add('line-math', 'high', 'Line does not add up', `${cells.at(-3)} at ${cells.at(-2)} is ${money(due)}, not ${money(last)}.`, swapLast(block.text, money(due)));
      }
    }
  });

  const body = blocks.map((b) => b.text).join('\n').toLowerCase();
  const vendor = vendors.find((v) => body.includes(v.name.toLowerCase()));
  if (vendor) {
    blocks.forEach((block, i) => {
      const m = /\b(?:account|iban)\b[^\d]{0,20}((?:[A-Z]{2}\d{2}\s?)?\d[\d\s-]{5,}\d)/i.exec(block.text);
      if (!m || m[1]!.replace(/\W/g, '') === vendor.account.replace(/\W/g, '')) return;
      findings.push({
        rule: 'bank-change', severity: 'critical', title: 'The bank account changed',
        why: `Your record for ${vendor.name} says ${vendor.account}. Call them on a number you already have before you pay.`,
        block: i, quote: m[1]!, replace: vendor.account,
      });
    });
  }
  return { findings, billed, payable };
}
