import { useEffect, useRef, useState } from 'react';
import { writeRedlineDocx } from '../core/docx.ts';
import { money } from '../core/money.ts';
import type { Review, ReviewedBlock, Segment } from '../core/types.ts';
import type { Status } from './api.ts';

export interface Item { id: string; name: string; from: string; review: Pick<Review, 'verdict' | 'score'> | null }

const tone = (verdict: Review['verdict']) => (verdict.startsWith('Do not') ? 'stop' : verdict.startsWith('Nothing') ? 'go' : 'ask');

const Marked = ({ segments }: { segments: Segment[] }) => segments.map((s, i) =>
  s.op === 'keep' ? s.text : s.op === 'del' ? <del key={i}>{s.text}</del> : <ins key={i}>{s.text}</ins>);

function save(review: Review, name: string) {
  const url = URL.createObjectURL(new Blob([writeRedlineDocx(review)], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: `${name.replace(/\.\w+$/, '')} redline.docx` });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

interface Props {
  items: Item[]; selected: string; review: Review | null; problem: string; status: Status | null;
  onPick: (id: string) => void; onOpen: (file: File) => void; onAttack: () => void;
}

export function Desk({ items, selected, review, problem, status, onPick, onOpen, onAttack }: Props) {
  const [active, setActive] = useState<number | null>(null);
  const paper = useRef<HTMLElement>(null);
  const name = items.find((i) => i.id === selected)?.name ?? '';

  useEffect(() => { setActive(null); if (paper.current) paper.current.scrollTop = 0; }, [selected]);

  const show = (block: number) => {
    setActive(block);
    const target = paper.current?.querySelector<HTMLElement>(`[data-block="${block}"]`);
    if (!target || !paper.current) return;
    // Scrolls the sheet only. scrollIntoView would drag the whole page along.
    const top = target.getBoundingClientRect().top - paper.current.getBoundingClientRect().top + paper.current.scrollTop;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    paper.current.scrollTo({ top: top - 120, behavior: calm ? 'auto' : 'smooth' });
    // On a phone the sheet sits below the notes, so bring it up as well.
    if (paper.current.getBoundingClientRect().top > innerHeight * 0.6) paper.current.scrollIntoView();
  };

  const flaggedBlocks = new Set(review?.findings.map((f) => f.block));
  const renderBlock = (block: ReviewedBlock, i: number) => {
    const flagged = flaggedBlocks.has(i);
    const props = { 'data-block': i, className: `${flagged ? 'flagged' : ''} ${active === i ? 'active' : ''}`.trim() || undefined };
    if (block.type === 'title') return <h2 key={i} {...props}><Marked segments={block.segments} /></h2>;
    if (block.type === 'heading') return <h3 key={i} {...props}><Marked segments={block.segments} /></h3>;
    return <p key={i} {...props}><Marked segments={block.segments} /></p>;
  };

  const body = () => {
    const out = [];
    for (let i = 0; i < review!.blocks.length; i++) {
      if (!review!.blocks[i]!.cells) { out.push(renderBlock(review!.blocks[i]!, i)); continue; }
      const from = i;
      while (review!.blocks[i + 1]?.cells) i++;
      out.push(
        <table key={from}><tbody>
          {review!.blocks.slice(from, i + 1).map((row, r) => {
            const at = from + r;
            const Cell = r === 0 ? 'th' : 'td';
            return (
              <tr key={at} data-block={at} className={`${flaggedBlocks.has(at) ? 'flagged' : ''} ${active === at ? 'active' : ''}`.trim() || undefined}>
                {row.cells!.map((cell, c) => <Cell key={c}><Marked segments={cell} /></Cell>)}
              </tr>
            );
          })}
        </tbody></table>,
      );
    }
    return out;
  };

  return (
    <section id="desk" className="desk" aria-label="Contract review">
      <div className="files">
        <h2>{status?.watching ? 'Box inbox and samples' : 'Sample inbox'}</h2>
        <ul>
          {items.map((item) => (
            <li key={item.id}>
              <button type="button" aria-pressed={item.id === selected} onClick={() => onPick(item.id)}>
                <span className="name">{item.name}</span>
                <span className="from">{item.from}</span>
                {item.review && <span className={`verdict ${tone(item.review.verdict)}`}>{item.review.verdict}</span>}
              </button>
            </li>
          ))}
        </ul>
        <label className="open">
          Open your own contract
          <input type="file" accept=".docx,.txt,.md" onChange={(e) => { const file = e.target.files?.[0]; if (file) onOpen(file); e.target.value = ''; }} />
        </label>
        <p className="hint">Word or text. It is read in this browser tab and sent nowhere.</p>
        {problem && <p className="problem" role="alert">{problem}</p>}
      </div>

      <article className="paper" ref={paper} tabIndex={0} aria-label={`${name}, marked up`}>
        {review ? <div className="sheet" key={selected}>{body()}</div> : <p className="waiting">{problem ? 'Nothing to show.' : 'Reading the file from Box.'}</p>}
      </article>

      <aside className="notes" aria-label="Findings">
        {review && (
          <>
            <div className={`ruling ${tone(review.verdict)}`}>
              <p className="call">{review.verdict}</p>
              <p>{review.billed !== undefined && review.payable !== undefined && review.billed !== review.payable
                ? `Billed ${money(review.billed, review.currency)}. You owe ${money(review.payable, review.currency)}.`
                : review.findings.length ? `Risk ${review.score} of 100, ${review.findings.length} ${review.findings.length === 1 ? 'point' : 'points'} to settle.` : `None of the rules matched. ${review.kind === 'invoice' ? 'Check it before you pay.' : 'Read it before you sign.'}`}</p>
              <button type="button" className="primary" onClick={() => save(review, name)}>Download Word redline</button>
            </div>
            <ol>
              {review.findings.map((f, i) => (
                <li key={i}>
                  <button type="button" className={active === f.block ? 'active' : undefined} onClick={() => show(f.block)}>
                    <span className={`severity ${f.severity}`}>{f.severity}</span>
                    <strong>{f.title}</strong>
                    <span className="why">{f.why}</span>
                  </button>
                  {f.rule === 'injection' && <button type="button" className="link" onClick={onAttack}>See what happens if it is obeyed</button>}
                </li>
              ))}
            </ol>
          </>
        )}
      </aside>
    </section>
  );
}
