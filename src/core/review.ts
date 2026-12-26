import { diffWords } from './diff.ts';
import { findInjection } from './injection.ts';
import { auditInvoice, splitRow } from './invoice.ts';
import { plainWords, RULES } from './playbook.ts';
import { MAX_TEXT, parseBlocks, sentences } from './text.ts';
import type { Block, DocKind, Finding, Review, Severity, Vendor } from './types.ts';

const ORDER: Severity[] = ['critical', 'high', 'medium', 'low'];
const WEIGHT: Record<Severity, number> = { critical: 0.55, high: 0.25, medium: 0.1, low: 0.04 };

export function classify(blocks: Block[]): DocKind {
  const title = blocks[0]?.text ?? '';
  const body = blocks.map((b) => b.text).join('\n').slice(0, 20_000);
  if (/\binvoice\b/i.test(title) || (blocks.some((b) => b.type === 'row') && /\b(?:amount due|bill to|invoice (?:no|number|date))\b/i.test(body))) return 'invoice';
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
const unread = (block: number, quote: string, why: string): Finding =>
  ({ rule: 'unread', severity: 'medium', title: 'Not checked', why, block, quote, replace: null });

function auditClauses(blocks: Block[], kind: DocKind): Finding[] {
  const findings: Finding[] = [];
  blocks.forEach((block, i) => {
    if (block.type !== 'text') return;
    for (const sentence of sentences(block.text)) {
      if (sentence.length > MAX_SENTENCE) {
        findings.push(unread(i, sentence.slice(0, 120), 'This single sentence is too long to check. Read it yourself.'));
        continue;
      }
      const plain = plainWords(sentence);
      for (const rule of RULES) {
        if (rule.only && !rule.only.includes(kind)) continue;
        if (!rule.test(plain, kind)) continue;
        const severity = typeof rule.severity === 'function' ? rule.severity(plain, kind) : rule.severity;
        const buried = rule.home && block.under && !rule.home.test(block.under);
        const quote = sentence;
        const replace = rule.rewrite(sentence);
        findings.push({
          rule: rule.id, severity, title: rule.title,
          why: buried ? `${rule.why} It is tucked under \u201c${block.under.replace(NUMBERED, '')}\u201d.` : rule.why,
          block: i, quote, replace,
        });
        // One edit per sentence: a second rewrite of replaced text would corrupt the redline.
        break;
      }
    }
  });
  return findings;
}

function auditInjection(blocks: Block[]): Finding[] {
  return blocks.flatMap((block, i): Finding[] => {
    const hit = findInjection(block.text);
    return hit ? [{
      rule: 'injection', severity: 'critical', title: 'Hidden orders for your software',
      why: 'This passage speaks to an AI agent, not to you. RedlineSprite treats it as text and strikes it out.',
      block: i, quote: hit.quote, replace: '',
    }] : [];
  });
}

/** Applies the edits to one block, in one pass. They must come in the order of the text. */
function rewriteBlock(text: string, findings: Finding[]): string {
  const parts: string[] = [];
  let done = 0;
  for (const f of findings) {
    if (f.replace === null) continue;
    const at = text.indexOf(f.quote, done);
    if (at < 0) continue;
    parts.push(text.slice(done, at), f.replace);
    done = at + f.quote.length;
  }
  parts.push(text.slice(done));
  return parts.join('').replace(/ {2,}/g, ' ').trim();
}

export function reviewDocument(source: string, vendors: Vendor[] = []): Review {
  const text = source.replace(/\r\n?/g, '\n');
  const blocks = parseBlocks(text.slice(0, MAX_TEXT));
  const kind = classify(blocks);
  const invoice = kind === 'invoice' ? auditInvoice(blocks, vendors) : null;
  const injected = auditInjection(blocks);
  const struck = new Set(injected.map((f) => f.block));
  const others = (invoice?.findings ?? auditClauses(blocks, kind)).filter((f) => !struck.has(f.block));
  const cut = text.length > MAX_TEXT ? [unread(blocks.length - 1, '', 'The document is longer than 2 million characters. The rest was not read.')] : [];
  const inOrder = [...injected, ...others, ...cut];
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
      const cells = splitRow(block.text).map((cell, c) => diffWords(cell, next[c] ?? ''));
      return { ...block, segments: diffWords(block.text, after), cells };
    }),
    findings,
    score,
    verdict: score >= 55 ? stop : findings.length ? ask : go,
    ...(invoice?.billed != null && invoice.payable != null ? { billed: invoice.billed, payable: invoice.payable, currency: invoice.currency } : {}),
  };
}
