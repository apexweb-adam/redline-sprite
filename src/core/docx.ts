import type { Review, Segment } from './types.ts';

const MAX_XML = 20_000_000;
const u8 = (text: string) => new TextEncoder().encode(text);

async function inflate(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_XML) {
      await reader.cancel();
      throw new Error('This Word file unpacks to more than 20 MB, so it was not opened.');
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

async function readEntry(zip: Uint8Array<ArrayBuffer>, wanted: string): Promise<string | null> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let end = zip.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('This is not a readable Word file.');
  let at = view.getUint32(end + 16, true);
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    if (view.getUint32(at, true) !== 0x02014b50) break;
    const nameLength = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(zip.subarray(at + 46, at + 46 + nameLength));
    if (name === wanted) {
      const local = view.getUint32(at + 42, true);
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const data = zip.slice(start, start + view.getUint32(at + 20, true));
      const method = view.getUint16(at + 10, true);
      if (method !== 0 && method !== 8) throw new Error('This Word file uses an unsupported compression.');
      return new TextDecoder().decode(method === 8 ? await inflate(data) : data);
    }
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return null;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescape = (s: string) => s.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => {
  const code = hex ? parseInt(hex, 16) : dec ? Number(dec) : 0;
  if (code) return code <= 0x10ffff ? String.fromCodePoint(code) : '';
  return ENTITIES[name] ?? all;
});

/** Reads the accepted text of a .docx: insertions count, deletions do not. */
export async function readDocx(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const main = await readEntry(bytes, 'word/document.xml');
  if (main === null) throw new Error('This Word file has no document inside.');
  // Terms can hide in notes, so they are read too, under a heading of their own at the end.
  const notes = await Promise.all(['word/footnotes.xml', 'word/endnotes.xml'].map((name) => readEntry(bytes, name)));
  const body = paragraphs(main);
  const extra = notes.flatMap((xml) => (xml ? paragraphs(xml) : []));
  return [...body, ...(extra.length ? ['Footnotes', ...extra] : [])].join('\n\n');
}

function paragraphs(xml: string): string[] {
  const out: string[] = [];
  let paragraph = '';
  let cells: string[] | null = null;
  let cell: string[] = [];
  let span = 1;
  for (const m of xml.matchAll(/<w:t(?:\s[^<>]*)?>([^<]*)<\/w:t>|<w:(tab|br|cr)(?:\s[^<>]*)?\/>|<w:gridSpan\s+w:val="(\d+)"|<w:tr[\s>]|<\/w:(p|tc|tr)>/g)) {
    if (m[1] !== undefined) paragraph += unescape(m[1]);
    else if (m[2]) paragraph += ' ';
    else if (m[4] === 'p') { if (cells) cell.push(paragraph.trim()); else out.push(paragraph.trim()); paragraph = ''; }
    else if (m[3]) span = Math.min(Number(m[3]), 63);
    else if (m[4] === 'tc') {
      // A merged cell keeps the width it covers, so amounts stay in their column.
      cells?.push(cell.join(' ').trim(), ...Array<string>(Math.max(span - 1, 0)).fill(''));
      cell = [];
      span = 1;
    } else if (m[4] === 'tr') {
      if (cells) out.push(cells.filter(Boolean).length > 1 ? cells.join(' | ') : cells.join(''));
      cells = null;
    }
    else cells = [];
  }
  return out.filter(Boolean);
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = (data: Uint8Array) => {
  let c = 0xffffffff;
  for (const byte of data) c = CRC[(c ^ byte) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** A stored (uncompressed) zip. Word opens it, and it keeps the writer to one small function. */
export function zip(files: [string, string][]): Uint8Array<ArrayBuffer> {
  const local: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [path, content] of files) {
    const name = u8(path);
    const data = u8(content);
    const head = new DataView(new ArrayBuffer(30));
    const entry = new DataView(new ArrayBuffer(46));
    head.setUint32(0, 0x04034b50, true);
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    for (const [view, at] of [[head, 4], [entry, 6]] as const) {
      view.setUint16(at, 20, true);
      view.setUint16(at + 2, 0x0800, true);
      view.setUint16(at + 8, 0x21, true);
      view.setUint32(at + 10, crc32(data), true);
      view.setUint32(at + 14, data.length, true);
      view.setUint32(at + 18, data.length, true);
      view.setUint16(at + 22, name.length, true);
    }
    entry.setUint32(42, offset, true);
    local.push(new Uint8Array(head.buffer), name, data);
    central.push(new Uint8Array(entry.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const size = central.reduce((n, part) => n + part.length, 0);
  const tail = new DataView(new ArrayBuffer(22));
  tail.setUint32(0, 0x06054b50, true);
  tail.setUint16(8, files.length, true);
  tail.setUint16(10, files.length, true);
  tail.setUint32(12, size, true);
  tail.setUint32(16, offset, true);
  const out = new Uint8Array(offset + size + 22);
  let at = 0;
  for (const part of [...local, ...central, new Uint8Array(tail.buffer)]) { out.set(part, at); at += part.length; }
  return out;
}

// XML 1.0 forbids most control characters, and one of them would make Word reject the file.
const escape = (s: string) => s.replace(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** Writes the review as a Word file with real tracked changes, ready to accept or reject one by one. */
export function writeRedlineDocx(review: Review, date = new Date()): Uint8Array<ArrayBuffer> {
  let id = 0;
  const attrs = () => `w:id="${++id}" w:author="RedlineSprite" w:date="${date.toISOString().slice(0, 19)}Z"`;
  const run = ({ op, text }: Segment, style: string) => {
    const body = (tag: string) => `<w:r>${style}<w:${tag} xml:space="preserve">${escape(text)}</w:${tag}></w:r>`;
    if (op === 'del') return `<w:del ${attrs()}>${body('delText')}</w:del>`;
    if (op === 'ins') return `<w:ins ${attrs()}>${body('t')}</w:ins>`;
    return body('t');
  };
  const paragraph = (segments: Segment[], type: string) => {
    const style = type === 'title' ? '<w:rPr><w:b/><w:sz w:val="32"/></w:rPr>' : type === 'heading' ? '<w:rPr><w:b/></w:rPr>' : '';
    return `<w:p><w:pPr><w:spacing w:after="160"/></w:pPr>${segments.map((s) => run(s, style)).join('')}</w:p>`;
  };
  let body = '';
  let table: string[] = [];
  let columns = 0;
  const closeTable = () => {
    if (table.length) body += `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/></w:tblPr><w:tblGrid>${'<w:gridCol/>'.repeat(columns)}</w:tblGrid>${table.join('')}</w:tbl><w:p/>`;
    table = [];
    columns = 0;
  };
  for (const block of review.blocks) {
    if (block.cells) {
      columns = Math.max(columns, block.cells.length);
      table.push(`<w:tr>${block.cells.map((c) => `<w:tc><w:tcPr/>${paragraph(c, 'text')}</w:tc>`).join('')}</w:tr>`);
    } else { closeTable(); body += paragraph(block.segments, block.type); }
  }
  closeTable();
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  return zip([
    ['[Content_Types].xml', `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`],
    ['_rels/.rels', `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="word/document.xml"/></Relationships>`],
    ['word/document.xml', `${head}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr/></w:body></w:document>`],
  ]);
}

/** Turns downloaded bytes into text, or explains why it cannot. */
export async function readDocument(name: string, bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  if (/\.docx$/i.test(name)) return readDocx(bytes);
  if (/\.(?:txt|md)$/i.test(name)) return new TextDecoder().decode(bytes);
  throw new Error(`${name} is not a Word, text or Markdown file.`);
}

/** A plain Word file with no changes in it. Used for the bundled samples. */
export const writePlainDocx = (review: Review) => writeRedlineDocx({
  ...review,
  blocks: review.blocks.map((b) => ({
    ...b,
    segments: [{ op: 'keep' as const, text: b.text }],
    ...(b.cells ? { cells: b.text.split('|').map((c) => [{ op: 'keep' as const, text: c.trim() }]) } : {}),
  })),
});
