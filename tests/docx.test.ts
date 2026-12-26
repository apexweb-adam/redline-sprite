import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { readDocument, readDocx, writePlainDocx, writeRedlineDocx, zip } from '../src/core/docx.ts';
import { reviewDocument } from '../src/core/review.ts';
import { SAMPLES, VENDORS } from '../src/samples/index.ts';

const raw = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

/** A minimal compressed .docx, the way Word writes one. */
function compressed(xml: string): Uint8Array<ArrayBuffer> {
  const name = Buffer.from('word/document.xml');
  const data = deflateRawSync(xml);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(30 + name.length + data.length, 16);
  return new Uint8Array(Buffer.concat([local, name, data, central, name, end]));
}

describe('Word files', () => {
  it('stays fast on tags that never close', async () => {
    const start = performance.now();
    await readDocx(compressed('<w:t '.repeat(1_000_000)));
    expect(performance.now() - start).toBeLessThan(5000);
  });
  it('gives every table its column grid', () => {
    expect(raw(writeRedlineDocx(reviewDocument(SAMPLES[2]!.text)))).toContain(`<w:tblGrid>${'<w:gridCol/>'.repeat(4)}</w:tblGrid><w:tr>`);
  });
  it('reads terms hidden in a footnote', async () => {
    const p = (t: string) => `<w:p><w:r><w:t>${t}</w:t></w:r></w:p>`;
    const file = zip([['word/document.xml', p('Subscription Agreement')], ['word/footnotes.xml', p('The Term will automatically renew each year.')]]);
    expect(reviewDocument(await readDocx(file)).findings.map((f) => f.rule)).toEqual(['auto-renewal']);
  });
  it('keeps amounts in their column when cells are merged', async () => {
    const cell = (t: string, span = 1) => `<w:tc><w:tcPr>${span > 1 ? `<w:gridSpan w:val="${span}"/>` : ''}</w:tcPr><w:p><w:r><w:t>${t}</w:t></w:r></w:p></w:tc>`;
    const row = (...cells: string[]) => `<w:tr>${cells.join('')}</w:tr>`;
    const xml = `<w:p><w:r><w:t>Invoice 99</w:t></w:r></w:p><w:tbl>${row(...['Item', 'Qty', 'Unit', 'Amount'].map((t) => cell(t)))}${row(...['Desk', '2', '$500.00', '$1,000.00'].map((t) => cell(t)))}${row(cell('Total', 3), cell('$1,500.00'))}</w:tbl>`;
    const text = await readDocx(zip([['word/document.xml', xml]]));
    expect(text).toContain('Total |  |  | $1,500.00');
    expect(reviewDocument(text).findings.map((f) => f.title)).toEqual(['Overbilled by $500.00']);
  });
  it.each(SAMPLES)('$id: a saved document reviews the same as its text', async (s) => {
    const direct = reviewDocument(s.text, VENDORS);
    const again = reviewDocument(await readDocx(writePlainDocx(direct)), VENDORS);
    const seen = (r: typeof direct) => r.findings.map((f) => [f.rule, f.quote.replace(/\s+/g, ' ')]);
    expect(seen(again)).toEqual(seen(direct));
  });
  it('writes real tracked changes with unique ids', () => {
    const xml = raw(writeRedlineDocx(reviewDocument(SAMPLES[0]!.text)));
    expect(xml).toMatch(/<w:del w:id="\d+" w:author="RedlineSprite"[^>]*><w:r><w:delText/);
    expect(xml).toMatch(/<w:ins w:id="\d+"/);
    const ids = [...xml.matchAll(/w:id="(\d+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('escapes markup and drops characters Word rejects', async () => {
    const bytes = writePlainDocx(reviewDocument('Deed\n\nA <b>bold</b> & "odd"\u0001 clause'));
    expect(raw(bytes)).toContain('&quot;odd&quot; clause'.replaceAll('&quot;', '"'));
    expect(await readDocx(bytes)).toBe('Deed\n\nA <b>bold</b> & "odd" clause');
  });
  it('reads compressed files and ignores text that was already deleted', async () => {
    const xml = '<w:p><w:r><w:t>Kept &amp; read</w:t></w:r><w:del><w:r><w:delText>gone</w:delText></w:r></w:del></w:p>';
    expect(await readDocx(compressed(xml))).toBe('Kept & read');
  });
  it('stops a file that unpacks to far more than its size', async () => {
    await expect(readDocx(compressed(' '.repeat(21_000_000)))).rejects.toThrow('20 MB');
  });
  it('explains files it cannot read', async () => {
    await expect(readDocument('a.docx', new Uint8Array(40))).rejects.toThrow('not a readable Word file');
    await expect(readDocument('a.pdf', new Uint8Array(4))).rejects.toThrow('not a Word, text or Markdown file');
  });
});
