import type { Block } from './types.ts';

export const MAX_TEXT = 2_000_000;

const HEADING = /^(?:\d+(?:\.\d+)*[.)]?\s+)?[A-Z][^.!?|]{1,80}$/;

/** Two cells make a row only when both are short. One bar in a paragraph is not a table. */
const isRow = (line: string) => {
  const bar = line.indexOf('|');
  return bar >= 0 && (line.includes('|', bar + 1)
    || (line.length <= 160 && !!line.slice(0, bar).trim() && !!line.slice(bar + 1).trim()));
};

/** Splits plain text into a title, headings, paragraphs and table rows. */
export function parseBlocks(source: string): Block[] {
  const text = source.replace(/\r\n?/g, '\n');
  const paragraphs = /\n[ \t]*\n/.test(text) ? text.split(/\n[ \t]*\n/) : text.split('\n');
  const lines: string[] = [];
  for (const paragraph of paragraphs) {
    // A hard-wrapped paragraph becomes one line. Rows and headings keep theirs.
    let open = '';
    for (const raw of paragraph.split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      const alone = isRow(line) || (!open && /^\d+[.)]\s/.test(line) && HEADING.test(line));
      if (alone) {
        if (open) lines.push(open);
        open = '';
        lines.push(line);
      } else open = open ? `${open} ${line}` : line;
    }
    if (open) lines.push(open);
  }

  let under = '';
  return lines.map((line, i): Block => {
    if (i === 0 && line.length < 140 && line.split('|').length < 3) return { type: 'title', text: line, under: '' };
    if (isRow(line)) return { type: 'row', text: line, under };
    if (HEADING.test(line) && !line.includes(':')) {
      under = line;
      return { type: 'heading', text: line, under };
    }
    return { type: 'text', text: line, under };
  });
}

const ABBREVIATION = /(?:\b(?:Inc|Ltd|Co|Corp|No|Nos|Sec|Art|vs|e\.g|i\.e|U\.S|Mr|Ms|Dr))\.$/;
const CLAUSE_NUMBER = /^\d+(?:\.\d+)*\.$/;

export function sentences(text: string): { text: string; at: number }[] {
  const out: { text: string; at: number }[] = [];
  let start = text.length - text.trimStart().length;
  for (const match of text.matchAll(/[.!?]["')\u201d]?\s+(?=["'(\u201c]?[A-Z0-9])/g)) {
    const end = match.index + match[0].trimEnd().length;
    // Only the last few characters matter. Testing the whole sentence each time is slow on hostile text.
    if (ABBREVIATION.test(text.slice(Math.max(start, end - 16), end))) continue;
    if (end - start < 16 && CLAUSE_NUMBER.test(text.slice(start, end))) continue;
    out.push({ text: text.slice(start, end), at: start });
    start = match.index + match[0].length;
  }
  const last = text.slice(start).trimEnd();
  if (last) out.push({ text: last, at: start });
  return out;
}
