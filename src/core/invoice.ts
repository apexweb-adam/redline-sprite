import type { Block, Finding, Vendor } from './types.ts';

export const splitRow = (text: string) => text.split('|').map((cell) => cell.trim());

const AMOUNT = /^(\()?(-)?\s*([A-Z]{3}\s|[$\u20ac\u00a3])?\s*(-)?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(\s[A-Z]{3})?\s*\)?$/;

/** Parses "$1,008.00", "USD 1,008.00" or "1,008.00 USD" to 100800. Integer cents, so totals never drift. */
export function cents(value: string): number | null {
  const m = AMOUNT.exec(value.trim());
  if (!m) return null;
  const amount = Number(m[5]!.replaceAll(',', '')) * 100 + Number((m[6] ?? '0').padEnd(2, '0'));
  return m[1] || m[2] || m[4] ? -amount : amount;
}

const currencyOf = (value: string) => {
  const m = AMOUNT.exec(value.trim());
  const code = (m?.[3] ?? m?.[7])?.trim();
  return code && (code.length === 3 ? `${code} ` : code);
};

export const money = (value: number, currency = '$') =>
  `${value < 0 ? '-' : ''}${currency}${(Math.abs(value) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export interface InvoiceResult { findings: Finding[]; billed: number | null; payable: number | null; currency: string }

type Row = 'line' | 'count' | 'section' | 'subtotal' | 'tax' | 'total' | 'payment';

/** What a row without a quantity and price means, from its label. */
function rowType(label: string): Row {
  const tax = /\b(?:tax|vat|gst)\b/i.test(label);
  if (/^(?:total )?(?:hours|qty|quantity|units|items)$/i.test(label)) return 'count';
  if (/^(?:sub[\s-]?total|net (?:amount|total|price)|total net)\b/i.test(label)) return 'subtotal';
  if (/\bsub[\s-]?total\b/i.test(label)) return 'section';
  if (/^(?:(?:grand|invoice) )?total\b|^(?:amount|balance) (?:due|payable)\b/i.test(label)) {
    if (/\b(?:excl\w*|excluding|before|without|ex)\b/i.test(label)) return 'subtotal';
    return tax && !/\b(?:incl\w*|with|after|and|plus)\b/i.test(label) ? 'tax' : 'total';
  }
  if (tax) return 'tax';
  return /\b(?:paid|prepaid|deposit|payments? received|credit(?! card)|retainer (?:applied|used))\b/i.test(label) ? 'payment' : 'line';
}

/** Judges a sum only when every row above it was understood. Otherwise it says the sum was not checked. */
export function auditInvoice(blocks: Block[], vendors: Vendor[]): InvoiceResult {
  const findings: Finding[] = [];
  const seen = new Set<string>();
  let lines = 0;
  let correct = 0;
  let correctTax = 0;
  let section = 0;
  let unclear = false;
  let skipped = false;
  let billed: number | null = null;
  let payable: number | null = null;
  let currency = '$';
  let lastRow = -1;

  const add = (block: number, rule: string, severity: Finding['severity'], title: string, why: string, value: string | null) =>
    findings.push({ rule, severity, title, why, block, quote: blocks[block]!.text, replace: value && blocks[block]!.text.replace(/[^|]*$/, ` ${value}`) });
  const notChecked = (block: number) => {
    if (!skipped) add(block, 'unread', 'medium', 'Not checked', 'The rows are not clear enough to add up. Check the total yourself.', null);
    skipped = true;
  };

  blocks.forEach((block, i) => {
    if (block.type !== 'row') return;
    const first = lastRow < 0;
    lastRow = i;
    const cells = splitRow(block.text);
    const label = cells[0]!;
    const last = cents(cells.at(-1)!);
    if (last === null) {
      // The heading row has no amounts. Later, an amount in a form we cannot read must not be ignored.
      if (!first && /\d/.test(cells.at(-1)!)) unclear = true;
      return;
    }
    currency = currencyOf(cells.at(-1)!) ?? currency;
    const show = (value: number) => money(value, currency);

    const unit = cells.length >= 4 ? cents(cells.at(-2)!) : null;
    const quantity = cells.length >= 4 && cells.at(-3) ? Number(cells.at(-3)!.replaceAll(',', '')) : NaN;
    const priced = unit !== null && Number.isFinite(quantity) && !/^(?:grand )?total$/i.test(label);
    const type = priced ? 'line' : rowType(label);

    if (type === 'count') return;
    if (type === 'payment') { unclear = true; return; }
    if (type === 'line') {
      lines++;
      const key = cells.join('|').toLowerCase();
      if (seen.has(key)) {
        findings.push({ rule: 'duplicate-line', severity: 'high', title: 'Charged twice', why: `An identical line for ${show(last)} appears above.`, block: i, quote: block.text, replace: '' });
        return;
      }
      seen.add(key);
      const due = priced ? Math.round(quantity * unit) : last;
      correct += due;
      section += due;
      if (due !== last) add(i, 'line-math', 'high', 'Line does not add up', `${cells.at(-3)} at ${cells.at(-2)} is ${show(due)}, not ${show(last)}.`, show(due));
      return;
    }
    if (unclear || !lines) return notChecked(i);
    if (type === 'section') {
      if (last !== section) { unclear = true; notChecked(i); }
      section = 0;
    } else if (type === 'subtotal') {
      if (last !== correct) add(i, 'subtotal', 'medium', 'Subtotal is wrong', `The lines you owe add up to ${show(correct)}.`, show(correct));
    } else if (type === 'tax') {
      const rate = /(\d+(?:\.\d+)?)\s*%/.exec(block.text);
      const due = rate ? Math.round((correct * Number(rate[1])) / 100) : last;
      // Less tax than expected usually means some lines are exempt, and tax is often rounded line by line.
      const wrong = last > due + lines;
      correctTax += wrong ? due : last;
      if (wrong) add(i, 'tax', 'medium', 'Tax is wrong', `${rate![1]}% of ${show(correct)} is ${show(due)}.`, show(due));
    } else {
      billed = last;
      payable = correct + correctTax;
      if (last !== payable) {
        add(i, 'total', 'high', `${last > payable ? 'Overbilled' : 'Underbilled'} by ${show(Math.abs(last - payable))}`, `The corrected total is ${show(payable)}.`, show(payable));
      }
    }
  });
  if (billed === null && blocks.length) notChecked(lastRow < 0 ? blocks.length - 1 : lastRow);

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
  return { findings, billed, payable, currency };
}
