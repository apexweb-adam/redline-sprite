import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { BoxFile } from '../src/connector/box.ts';
import type { DocumentStore } from '../src/connector/github.ts';
import { readDocument, writeRedlineDocx } from '../src/core/docx.ts';
import { reviewDocument } from '../src/core/review.ts';
import type { Review, Vendor } from '../src/core/types.ts';

export type LedgerEntry = { at: string; fileId: string; sha1: string; name: string } & (
  | { state: 'reviewed'; verdict: Review['verdict']; score: number; findings: number; redlineId: string }
  | { state: 'skipped'; reason: string }
);

/** Keeps .txt and .md in the name, so "Lease.md" and "Lease.docx" never overwrite each other. */
const redlineName = (name: string) => `${name.replace(/\.docx$/i, '')} redline.docx`;

/** Watches one folder via a Sprites connector (Box or GitHub), reviews each new file once and saves the redline. */
export class Agent {
  readonly errors = new Map<string, string>();
  private readonly box: DocumentStore;
  private readonly inbox: string;
  private readonly reviewed: string;
  private readonly dataDir: string;
  private entries: LedgerEntry[] | null = null;
  private running: Promise<LedgerEntry[]> | null = null;

  constructor(options: { box: DocumentStore; inbox: string; reviewed: string; dataDir: string }) {
    if (options.inbox === options.reviewed) throw new Error('The inbox and the reviewed folder must differ, or the agent would review its own redlines.');
    this.box = options.box;
    this.inbox = options.inbox;
    this.reviewed = options.reviewed;
    this.dataDir = options.dataDir;
  }

  private get path() { return join(this.dataDir, 'ledger.jsonl'); }

  async ledger(): Promise<LedgerEntry[]> {
    if (this.entries) return this.entries;
    const raw = await readFile(this.path, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return '';
      throw error;
    });
    const entries = raw.split('\n').flatMap((line): LedgerEntry[] => {
      // The Sprite can stop in the middle of a write. A torn line means that file is simply reviewed again.
      try { return line ? [JSON.parse(line) as LedgerEntry] : []; } catch { return []; }
    });
    if (raw && !raw.endsWith('\n')) await appendFile(this.path, '\n');
    return this.entries = entries;
  }

  async vendors(): Promise<Vendor[]> {
    const raw = await readFile(join(this.dataDir, 'vendors.json'), 'utf8').catch(() => '[]');
    const list = JSON.parse(raw) as unknown;
    return Array.isArray(list) ? list.filter((v): v is Vendor => typeof v?.name === 'string' && typeof v?.account === 'string') : [];
  }

  files(): Promise<BoxFile[]> { return this.box.list(this.inbox); }

  async review(file: BoxFile): Promise<Review> {
    return reviewDocument(await readDocument(file.name, await this.box.download(file)), await this.vendors());
  }

  /** One pass over the inbox. A second call while one is running joins it. */
  tick(): Promise<LedgerEntry[]> {
    return this.running ??= this.pass().finally(() => { this.running = null; });
  }

  private async pass(): Promise<LedgerEntry[]> {
    const ledger = await this.ledger();
    const done = new Set(ledger.map((e) => `${e.fileId}:${e.sha1}`));
    const added: LedgerEntry[] = [];
    for (const file of await this.files()) {
      if (done.has(`${file.id}:${file.sha1}`)) continue;
      const base = { at: new Date().toISOString(), fileId: file.id, sha1: file.sha1, name: file.name };
      try {
        let entry: LedgerEntry;
        if (!/\.(?:docx|txt|md)$/i.test(file.name)) entry = { ...base, state: 'skipped', reason: 'Not a Word, text or Markdown file.' };
        else {
          const review = await this.review(file);
          const saved = await this.box.upload(this.reviewed, redlineName(file.name), writeRedlineDocx(review));
          entry = { ...base, state: 'reviewed', verdict: review.verdict, score: review.score, findings: review.findings.length, redlineId: saved.id };
        }
        await mkdir(this.dataDir, { recursive: true });
        await appendFile(this.path, `${JSON.stringify(entry)}\n`);
        ledger.push(entry);
        added.push(entry);
        this.errors.delete(file.id);
      } catch (error) {
        // One bad file must not stop the others. It is tried again on the next pass.
        this.errors.set(file.id, error instanceof Error ? error.message : String(error));
      }
    }
    return added;
  }
}
