import { diffWords } from './diff.ts';
import { blank, findInjection } from './injection.ts';
import { auditInvoice, splitRow } from './invoice.ts';
import { cents } from './money.ts';
import { plainWords, RULES } from './playbook.ts';
import { MAX_TEXT, parseBlocks, sentences } from './text.ts';
import type { Block, DocKind, Finding, Review, Severity, Vendor } from './types.ts';

const ORDER: Severity[] = ['critical', 'high', 'medium', 'low'];
const WEIGHT: Record<Severity, number> = { critical: 0.55, high: 0.25, medium: 0.1, low: 0.04 };

export function classify(blocks: Block[]): DocKind {
  const title = blocks[0]?.text ?? '';
  const body = blocks.map((b) => b.text).join('\n').slice(0, 20_000);
// Read as an invoice, a contract would lose its clause checks. So a document that calls itself an agreement is never one.
  const contract = /\b(?:agreement|contract|addendum|amendment|lease|statement of work)\W*$/i.test(title);
  const billed = () => /\b(?:amount due|bill to|invoice (?:no|number|date))\b/i.test(body) && !/\bthis (?:agreement|contract|lease|addendum)\b/i.test(body)
    && blocks.some((b) => b.type === 'row' && cents(splitRow(b.text).at(-1)!) !== null);
  if (!contract && (/\binvoice\b/i.test(title) || billed())) return 'invoice';
  if (/non-?disclosure|confidentiality agreement|\bNDA\b/i.test(title)) return 'nda';
  if (/subscription|master services|software as a service|\bSaaS\b|\bMSA\b/i.test(title)) return 'msa';
  return 'agreement';
}

/** Independent risks compound, and the score can approach 100 but never pass it. */
export const riskScore = (findings: Pick<Finding, 'severity'>[]) =>
  Math.round(100 * (1 - findings.reduce((left, f) => left * (1 - WEIGHT[f.severity]), 1)));

const NUMBERED = /^\d+(?:\.\d+)*[.)]?\s+/;

const MAX_SENTENCE = 4000;
/** Anything skipped is said out loud, so a clean result never hides an unread passage. */
const unread = (block: number, at: number, quote: string, why: string): Finding =>
  ({ rule: 'unread', severity: 'medium', title: 'Not checked', why, block, at, quote, replace: null });

/** A paragraph is read as one passage, a table row cell by cell. */
function passages(block: Block): { text: string; at: number }[] {
  if (block.type === 'text') return sentences(block.text);
  if (block.type !== 'row') return [];
  let at = 0;
  return block.text.split('|').flatMap((cell) => {
    const start = at;
    at += cell.length + 1;
    return sentences(cell).map((s) => ({ text: s.text, at: start + s.at }));
  });
}

function auditClauses(blocks: Block[], kind: DocKind): Finding[] {
  const findings: Finding[] = [];
  blocks.forEach((block, i) => {
    for (const { text: sentence, at } of passages(block)) {
      if (sentence.length > MAX_SENTENCE) {
        findings.push(unread(i, at, sentence.slice(0, 120), 'This single sentence is too long to check. Read it yourself.'));
        continue;
      }
      const plain = plainWords(sentence);
      for (const rule of RULES) {
        if (rule.only && !rule.only.includes(kind)) continue;
        if (!rule.test(plain, kind)) continue;
        const severity = typeof rule.severity === 'function' ? rule.severity(plain, kind) : rule.severity;
        const buried = rule.home && block.under && !rule.home.test(block.under);
        findings.push({
          rule: rule.id, severity, title: rule.title,
          why: buried ? `${rule.why} It is tucked under \u201c${block.under.replace(NUMBERED, '')}\u201d.` : rule.why,
          block: i, at, quote: sentence, replace: rule.rewrite(sentence).replace(/ {2,}/g, ' '),
        });
        // One edit per sentence: a second rewrite of replaced text would corrupt the redline.
        break;
      }
    }
  });
  return findings;
}

function auditInjection(blocks: Block[]): Finding[] {
  return blocks.flatMap((block, i): Finding[] => (findInjection(block.text)?.spans ?? []).map(({ at, length }) => ({
    rule: 'injection', severity: 'critical', title: 'Hidden orders for your software',
    why: 'This passage speaks to an AI agent, not to you. RedlineSprite treats it as text and strikes it out.',
    block: i, at, quote: block.text.slice(at, at + length), replace: '',
  })));
}

/** Applies the edits to one block in a single pass. Text no edit touches stays exactly as it was. */
function rewriteBlock(text: string, findings: Finding[]): string {
  const edits = findings.filter((f) => f.replace !== null).sort((a, b) => a.at - b.at || b.quote.length - a.quote.length);
  if (!edits.length) return text;
  const parts: string[] = [];
  let done = 0;
  for (const f of edits) {
    if (f.at < done) continue;
    parts.push(text.slice(done, f.at), f.replace!);
    done = f.at + f.quote.length;
    // A struck passage takes the space after it along.
    if (!f.replace) while (text[done] === ' ') done++;
  }
  parts.push(text.slice(done));
  return parts.join('').trim();
}

/** The cells of a row. A bar inside a struck passage does not start a new one. */
function cellsOf(text: string, visible: string): string[] {
  if (!visible.trim()) return splitRow(text);
  let at = 0;
  return visible.split('|').map((cell) => {
    const start = at;
    at += cell.length + 1;
    return text.slice(start, start + cell.length).trim();
  });
}

export function reviewDocument(source: string, vendors: Vendor[] = []): Review {
  const text = source.replace(/\r\n?/g, '\n');
  const blocks = parseBlocks(text.slice(0, MAX_TEXT));
  const kind = classify(blocks);
  const injected = auditInjection(blocks);
  // Everything else is judged without the struck passages, so a hidden order cannot shield what stands beside it.
  const struck = Map.groupBy(injected, (f) => f.block);
  const visible = blocks.map((block, i) => {
    const hits = struck.get(i);
    return hits ? { ...block, text: blank(block.text, hits.map((f) => ({ at: f.at, length: f.quote.length }))) } : block;
  });
  const invoice = kind === 'invoice' ? auditInvoice(visible, vendors) : null;
  const cut = text.length > MAX_TEXT ? [unread(blocks.length - 1, 0, '', 'The document is longer than 2 million characters. The rest was not read.')] : [];
  const inOrder = [...injected, ...(invoice?.findings ?? auditClauses(visible, kind)), ...cut]
    .map((f) => ({ ...f, quote: blocks[f.block]?.text.slice(f.at, f.at + f.quote.length) ?? f.quote }));
  const byBlock = Map.groupBy(inOrder, (f) => f.block);
  const findings = [...inOrder]
    .sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity) || a.block - b.block);
  const score = riskScore(findings);
  const [stop, ask, go] = invoice
    ? (['Do not pay', 'Query first', 'Nothing flagged'] as const)
    : (['Do not sign', 'Negotiate first', 'Nothing flagged'] as const);

  return {
    title: blocks[0]?.text ?? 'Empty document',
    kind,
    blocks: blocks.map((block, i) => {
      const after = rewriteBlock(block.text, byBlock.get(i) ?? []);
      if (block.type !== 'row') return { ...block, segments: diffWords(block.text, after) };
      const next = after ? splitRow(after) : [];
      const cells = cellsOf(block.text, visible[i]!.text).map((cell, c) => diffWords(cell, next[c] ?? ''));
      return { ...block, segments: diffWords(block.text, after), cells };
    }),
    findings,
    score,
    verdict: score >= 55 ? stop : findings.length ? ask : go,
    ...(invoice?.billed != null && invoice.payable != null ? { billed: invoice.billed, payable: invoice.payable, currency: invoice.currency } : {}),
  };
}
