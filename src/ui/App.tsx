import { useEffect, useMemo, useState } from 'react';
import { readDocument } from '../core/docx.ts';
import { reviewDocument } from '../core/review.ts';
import type { Review } from '../core/types.ts';
import { SAMPLES, VENDORS } from '../samples/index.ts';
import { getInbox, getReview, getStatus, hasServer, type InboxFile, type Status } from './api.ts';
import { BreakIn } from './BreakIn.tsx';
import { Desk, type Item } from './Desk.tsx';
import { Evidence } from './Evidence.tsx';

const samples = SAMPLES.map((s): Item & { review: Review } => ({ id: s.id, name: s.file, from: s.from, review: reviewDocument(s.text, VENDORS) }));

export function App() {
  const [selected, setSelected] = useState('msa');
  const [own, setOwn] = useState<(Item & { review: Review }) | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [inbox, setInbox] = useState<InboxFile[]>([]);
  const [remote, setRemote] = useState<Record<string, Review>>({});
  const [problem, setProblem] = useState('');
  const [obeyed, setObeyed] = useState(0);

  useEffect(() => {
    if (!hasServer) return;
    getStatus().then((s) => {
      setStatus(s);
      if (s.watching) return getInbox().then(({ files }) => setInbox(files));
    }).catch((e: Error) => setProblem(e.message));
  }, []);

  const items = useMemo((): Item[] => [
    ...inbox.map((f) => ({ id: `box:${f.id}`, name: f.name, from: f.error ?? 'Your Box inbox', review: remote[f.id] ?? (f.entry?.state === 'reviewed' ? f.entry : null) })),
    ...(own ? [own] : []),
    ...samples,
  ], [inbox, own, remote]);

  const pick = (id: string) => {
    setProblem('');
    setSelected(id);
    const file = id.startsWith('box:') ? id.slice(4) : null;
    if (file && !remote[file]) getReview(file).then((r) => setRemote((all) => ({ ...all, [file]: r })), (e: Error) => setProblem(e.message));
  };

  const open = async (file: File) => {
    try {
      if (file.size > 20 * 1024 * 1024) throw new Error(`${file.name} is larger than 20 MB.`);
      const text = await readDocument(file.name, new Uint8Array(await file.arrayBuffer()));
      if (!text.trim()) throw new Error(`${file.name} has no text to review.`);
      setOwn({ id: 'own', name: file.name, from: 'Opened from your computer', review: reviewDocument(text) });
      setProblem('');
      setSelected('own');
    } catch (e) { setProblem(e instanceof Error ? e.message : 'That file could not be opened.'); }
  };

  const review = selected.startsWith('box:') ? remote[selected.slice(4)] ?? null
    : selected === 'own' ? own?.review ?? null : samples.find((s) => s.id === selected)!.review;

  return (
    <>
      <header className="top">
        <a className="mark" href="#desk"><span>Redline</span>Sprite</a>
        <nav aria-label="Page">
          <a href="#break-in">Attack it</a>
          <a href="#evidence">Measurements</a>
          <a href="https://github.com/apexweb-adam/redline-sprite">Source</a>
        </nav>
      </header>
      <main>
        <section className="intro">
          <h1>It marks up your contracts. It never holds your Box key.</h1>
          <p>
            RedlineSprite is built for a Fly.io Sprite and reads your Box folder through a Sprites connector.
            The key stays outside the machine, so a contract that tricks the agent finds nothing to steal.
          </p>
        </section>
        <Desk items={items} selected={selected} review={review} problem={problem} status={status} onPick={pick} onOpen={open}
          onAttack={() => { setObeyed((n) => n + 1); document.getElementById('break-in')!.scrollIntoView(); }} />
        <BreakIn status={status} obeyed={obeyed} />
        <Evidence />
      </main>
      <footer>
        <p>RedlineSprite points at wording worth a second look. It does not give legal advice.</p>
        <p>Every company, person and document on this page is made up. MIT licence.</p>
      </footer>
    </>
  );
}
