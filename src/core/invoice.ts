import { cents, currencyOf, money } from './money.ts';
import type { Block, Finding, Vendor } from './types.ts';

export const splitRow = (text: string) => text.split('|').map((cell) => cell.trim());

export interface InvoiceResult { findings: Finding[]; billed: number | null; payable: number | null; currency: string }

type Row = 'line' | 'info' | 'section' | 'subtotal' | 'tax' | 'total' | 'payment' | 'unclear';

const words = (list: string) => new Set(list.split(' '));
const TAX = /\b(?:tax|vat|gst|hst|pst|qst)\b/i;
const TAX_WORDS = words('tax vat gst hst pst qst sales state local city county federal estimated total plus add and at of on the rate output standard reduced subtotal net usd eur gbp cad aud nzd uk us');
const TOTAL_WORDS = words('total grand invoice gross final order overall amount balance sum due payable owed owing to pay now price charges for this inc incl including includes inclusive with after and plus all taxes tax vat gst hst pst qst sales discount shipping usd eur gbp cad aud nzd chf in');
const SUBTOTAL_WORDS = new Set([...TOTAL_WORDS, ...words('sub subtotal net pre taxable value of before excl excluding exclusive ex without')]);
const known = (label: string, list: Set<string>) => (label.toLowerCase().match(/[a-z]+/g) ?? []).every((w) => list.has(w));

/** What a row without a quantity and price means, from its label. */
function rowType(label: string): Row {
  const tax = TAX.test(label);
  if (/^total (?:hours|qty|quantity|units|items)\b|^(?:hours|qty|quantity|units|items)$/i.test(label)) return 'info';
  // Tax that is already inside the prices is a note, not a charge.
  if (tax && /^(?:incl|of which|thereof)|\bincluded\b/i.test(label)) return 'info';
  if (/^(?:sub[\s-]?total|total net|net(?: (?:amount|total|price|value|sum))?(?! \w)|(?:taxable|pre-?tax) (?:amount|total))\b/i.test(label)) return known(label, SUBTOTAL_WORDS) ? 'subtotal' : 'section';
  if (/\bsub[\s-]?total\b/i.test(label)) return 'section';
  if (/^total (?:paid|payments?|credits?|savings?|discounts?)\b/i.test(label)) return 'payment';
  if (/^(?:(?:grand|invoice|gross|final|order|overall) )?total\b|^(?:net )?(?:amount|balance|sum) (?:due|payable|owed|owing|to pay)\b|^(?:total|net|gross) (?:due|payable)\b|^gross(?: amount)?$/i.test(label)) {
    if (/\b(?:excl\w*|before|without|ex|pre-?tax|net)\b/i.test(label)) return /^net\b/i.test(label) ? 'total' : 'subtotal';
    if (!known(label, TOTAL_WORDS)) return 'section';
    return tax && !/\b(?:inc\w*|with|after|and|plus)\b|[+&]/i.test(label) ? 'tax' : 'total';
  }
  if (/\btotal$/i.test(label)) return 'section';
  if (tax && known(label, TAX_WORDS)) return 'tax';
  if (tax && label.includes('%') && !/\b(?:prep|return|advi|consult|filing|service|software|complian|account|plan|audit|regist|train|support)/i.test(label)) return 'tax';
  if (/\b(?:discount|rebate)\b/i.test(label)) return 'unclear';
  return /\b(?:paid|prepaid|deposit|payments? received|credit(?! card)|retainer (?:applied|used))\b/i.test(label) ? 'payment' : 'line';
}

/** The first cell with words in it. Sums often stand on the right, below an empty first column. */
const labelOf = (cells: string[]) => cells.slice(0, -1).find(Boolean) ?? '';

/** A fact about the invoice, such as its number, and not something to pay for. */
const FACT = /^(?:(?:our|your|tax|vat|gst|due|issue|delivery|payment|billing|purchase|sales) )?(?:invoice|order|p\.?\s?o\.?|customer|client|account|bank|iban|bic|swift|sort code|routing|reference|ref|date|due|terms|page|phone|tel|fax|vat|tax|gst|abn|ein|reg|registration|project|contract|quote|period|id)\.?\s*(?:#|no\.?|number|num|id|code|date|ref|reference|period|due|terms)?\s*:?$/i;
const DATE = /^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}$/;

interface Columns { count: number; amounts: boolean; about: boolean; quantity: number; unit: number; adjusted: boolean }

const AMOUNTS = /\b(?:amount|(?:sub[\s-]?)?total|ext|extended|line|price|sum|cost|fee|charge|value|net|gross|usd|eur|gbp)s?\b|[$\u20ac\u00a3]/i;

/** Reads a heading row. A row with numbers in it is not one, apart from a tax rate. */
function readHeading(cells: string[]): Columns | null {
  if (!cells.at(-1) || cells.some((c) => /\d/.test(c.replace(/\d+(?:\.\d+)?\s*%/g, '')))) return null;
  const inner = cells.slice(0, -1);
  const quantity = inner.findIndex((c) => /^(?:qty|quantity|hours|hrs|units|days|months|count|pcs)\b/i.test(c));
  const price = inner.findIndex((c) => /\b(?:price|rate|cost|each)\b/i.test(c));
  const unit = price >= 0 ? price : inner.findIndex((c) => /^unit$/i.test(c));
  const priced = quantity >= 0 && unit >= 0;
  // A table about the invoice itself, such as its number and date, holds nothing to add up.
  const about = !priced && cells.some((c) => /\b(?:invoice|terms|due|customer|account|p\.?o)\b/i.test(c));
  return {
    count: cells.length, quantity, unit, about,
    amounts: AMOUNTS.test(cells.at(-1)!) && !about,
    adjusted: cells.some((c) => /\b(?:discount|disc|tax|vat|gst|hst)\b/i.test(c) && !/\b(?:inc|ex)/i.test(c)),
  };
}

const NUMBER = /^((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*(hrs?|hours?|h|days?|d|weeks?|wks?|months?|mos?|years?|yrs?|units?|pcs?|pieces?|ea|each|items?|x)?\.?$/i;
const PER = /\s*(?:\/|\bper\b)\s*(hr|hour|h|day|d|week|wk|month|mo|year|yr|unit|pc|piece|ea|each|item)\.?$|\s+(ea|each)\.?$/i;
const TIME = /^[hdwmy]/i;

/**
 * What quantity times price comes to. Null means the row has no such sum to check, and
 * undefined means it has one that cannot be read with certainty.
 */
function product(quantity: string, unit: string, last: number): number | null | undefined {
  const q = NUMBER.exec(quantity);
  const per = PER.exec(unit);
  const price = cents(unit.replace(PER, ''));
  if (q && price !== null) {
    const [a, b] = [q[2], per?.[1]];
    if (a && b && (TIME.test(a) || TIME.test(b)) && a[0]!.toLowerCase() !== b[0]!.toLowerCase()) return undefined;
    return Math.round(Number(q[1]!.replaceAll(',', '')) * price);
  }
  if (price === last) return null;
  return (!q && /\d/.test(quantity)) || (price === null ? /\d/.test(unit) : true) ? undefined : null;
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
  let columns: Columns | null = null;
  /** Amounts of rows left out of the sum. If one of them explains a difference, nobody is accused. */
  const leftOut: number[] = [];
  /** Totals printed above the items. */
  const claimed: number[] = [];

  /** Points at the amount, the last cell of the row. */
  const add = (block: number, rule: string, severity: Finding['severity'], title: string, why: string, value: string) => {
    const { text } = blocks[block]!;
    const cell = text.slice(text.lastIndexOf('|') + 1);
    const at = text.length - cell.trimStart().length;
    findings.push({ rule, severity, title, why, block, at, quote: cell.trim(), replace: value });
  };
  const notChecked = (block: number) => {
    if (!skipped) findings.push({
      rule: 'unread', severity: 'medium', title: 'Not checked', why: 'The rows are not clear enough to add up. Check the total yourself.',
      block, at: 0, quote: blocks[block]!.text, replace: null,
    });
    skipped = true;
  };

  const explained = (gap: number) => gap !== 0 && (leftOut.includes(Math.abs(gap)) || leftOut.reduce((a, b) => a + b, 0) === Math.abs(gap));

  blocks.forEach((block, i) => {
    if (block.type !== 'row') return;
    if (lastRow !== i - 1) columns = null;
    lastRow = i;
    const cells = splitRow(block.text);
    const heading = readHeading(cells);
    if (heading && (!columns || heading.amounts)) { columns = heading; return; }
    const amount = cells.at(-1)!;
    const last = cents(amount);
    if (columns?.about) return;
    if (last === null) {
      // An amount in a form we cannot read must not be ignored. A fact or a date is not an amount.
      const fact = !columns?.amounts && !/[$\u20ac\u00a3]/.test(amount) && (FACT.test(labelOf(cells)) || DATE.test(amount) || /^(?!(?:usd|eur|gbp)\b)[a-z]/i.test(amount));
      if (/\d/.test(amount) && !fact) unclear = true;
      return;
    }
    const bare = /^\d+$/.test(amount);
    if (!columns?.amounts && bare && FACT.test(labelOf(cells))) return;
    if (columns && !columns.amounts && !currencyOf(amount)) { unclear = true; return; }
    currency = currencyOf(amount) ?? currency;
    const show = (value: number) => money(value, currency);

    const fits = columns?.count === cells.length ? columns : null;
    const named = fits !== null && fits.quantity >= 0 && fits.unit >= 0;
    const quantity = named ? cells[fits.quantity]! : cells.length >= 4 ? cells.at(-3)! : '';
    const unit = named ? cells[fits.unit]! : cells.length >= 4 ? cells.at(-2)! : '';
    const numeric = NUMBER.test(quantity) && cents(unit.replace(PER, '')) !== null;
    const type = numeric && !cells.some((c) => /^(?:grand )?total$/i.test(c)) ? 'line' : rowType(labelOf(cells));

    if (type === 'info') {
      leftOut.push(last);
      return;
    }
    if (type === 'total' && !lines) { claimed.push(last); return; }
    if (type === 'payment' || (type === 'unclear' && last > 0)) { unclear = true; return; }
    if (type === 'line' || type === 'unclear') {
      lines++;
      const key = cells.join('|').toLowerCase();
      if (seen.has(key)) {
        findings.push({ rule: 'duplicate-line', severity: 'high', title: 'Charged twice', why: `An identical line for ${show(last)} appears above.`, block: i, at: 0, quote: block.text, replace: '' });
        return;
      }
      seen.add(key);
      let due = type === 'line' && (!fits || named || numeric) ? product(quantity, unit, last) : null;
      // A discount or tax between price and amount, or unnamed columns, can explain a difference.
      const extra = fits ? fits.adjusted || !named : cells.length > 4 && cells.slice(1, -3).some((c) => cents(c) !== null);
      // A lone number without a heading or a currency could be anything.
      if (due === null && bare && !columns?.amounts) unclear = true;
      if (due === undefined || fits?.adjusted || (extra && due !== null && due !== last)) { unclear = true; due = null; }
      correct += due ?? last;
      section += due ?? last;
      if (due !== null && due !== last) add(i, 'line-math', 'high', 'Line does not add up', `${quantity} at ${unit} is ${show(due)}, not ${show(last)}.`, show(due));
      return;
    }
    if (unclear || !lines) { unclear = true; return notChecked(i); }
    if (type === 'section') {
      leftOut.push(last);
      if (last !== section) { unclear = true; notChecked(i); }
      section = 0;
    } else if (type === 'subtotal') {
      if (explained(last - correct)) { unclear = true; return notChecked(i); }
      if (last !== correct) add(i, 'subtotal', 'medium', 'Subtotal is wrong', `The lines you owe add up to ${show(correct)}.`, show(correct));
    } else if (type === 'tax') {
      const rate = /(\d+(?:\.\d+)?)\s*%/.exec(block.text);
      const due = rate ? Math.round((correct * Number(rate[1])) / 100) : last;
      // Less tax than expected usually means some lines are exempt, and tax is often rounded line by line.
      const wrong = last > due + lines;
      correctTax += wrong ? due : last;
      if (wrong) add(i, 'tax', 'medium', 'Tax is wrong', `${rate![1]}% of ${show(correct)} is ${show(due)}.`, show(due));
    } else {
      if (explained(last - correct - correctTax)) { unclear = true; return notChecked(i); }
      billed = last;
      payable = correct + correctTax;
      if (last !== payable) {
        add(i, 'total', 'high', `${last > payable ? 'Overbilled' : 'Underbilled'} by ${show(Math.abs(last - payable))}`, `The corrected total is ${show(payable)}.`, show(payable));
      }
    }
  });
  if ((billed === null || claimed.some((c) => c !== billed)) && blocks.length) notChecked(lastRow < 0 ? blocks.length - 1 : lastRow);

  const body = blocks.map((b) => b.text).join('\n').toLowerCase();
  const vendor = vendors.find((v) => body.includes(v.name.toLowerCase()));
  if (vendor) {
    blocks.forEach((block, i) => {
      for (const m of block.text.matchAll(/\b(?:account|iban)\b[^\d]{0,20}((?:[A-Z]{2}\d{2}\s?)?\d[\d\s-]{5,}\d)/dgi)) {
        if (m[1]!.replace(/\W/g, '') === vendor.account.replace(/\W/g, '')) continue;
        findings.push({
          rule: 'bank-change', severity: 'critical', title: 'The bank account changed',
          why: `Your record for ${vendor.name} says ${vendor.account}. Call them on a number you already have before you pay.`,
          block: i, at: m.indices![1]![0], quote: m[1]!, replace: vendor.account,
        });
      }
    });
  }
  return { findings, billed, payable, currency };
}
