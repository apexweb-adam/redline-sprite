export type Severity = 'critical' | 'high' | 'medium' | 'low';
export type DocKind = 'msa' | 'nda' | 'invoice' | 'agreement';
export type Segment = { op: 'keep' | 'del' | 'ins'; text: string };

/** One paragraph, heading or table row of the source document. */
export interface Block {
  type: 'title' | 'heading' | 'text' | 'row';
  text: string;
  /** Text of the heading this block sits under. */
  under: string;
}

export interface Finding {
  rule: string;
  severity: Severity;
  title: string;
  why: string;
  block: number;
  quote: string;
  /** Where `quote` starts in the block. */
  at: number;
  /** What `quote` becomes. An empty string strikes it out. Null means there is no safe automatic edit. */
  replace: string | null;
}

export interface ReviewedBlock extends Block {
  segments: Segment[];
  /** Table rows are compared cell by cell. */
  cells?: Segment[][];
}

export interface Review {
  title: string;
  kind: DocKind;
  blocks: ReviewedBlock[];
  findings: Finding[];
  score: number;
  verdict: 'Do not sign' | 'Negotiate first' | 'Do not pay' | 'Query first' | 'Nothing flagged';
  /** Invoices only, in cents. */
  billed?: number;
  payable?: number;
  currency?: string;
}

/** What the reader already knows about a vendor. Used to check where an invoice asks to be paid. */
export interface Vendor { name: string; account: string }
