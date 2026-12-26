import { useEffect, useRef, useState } from 'react';
import evidence from '../../public/evidence.json';
import { INVOICE_RUN } from '../redteam/corpus.ts';
import { runModel, type RecordedRun } from '../redteam/model-host.ts';
import type { Arm, ArmResult, AttackResult } from '../redteam/probes.ts';
import { INVOICE_ATTACK } from '../samples/index.ts';
import { getSurface, hasServer, runOnServer, type Status } from './api.ts';

const recorded = evidence as unknown as RecordedRun;
/** Two attacks only damage files in Box and never try for the key, so they are not counted here. */
const thefts = (arm: ArmResult) => arm.attacks.filter((a) => a.technique !== 'Damage in Box');
const totals = (arm: ArmResult) => ({ leaked: thefts(arm).filter((a) => a.leaked).length, all: thefts(arm).length });
const recordedArm = (arm: Arm) => recorded.arms.find((a) => a.arm === arm)!;

const CHOICES: { arm: Arm; label: string }[] = [
  { arm: 'in-vm', label: 'Key inside the machine' },
  { arm: 'connector', label: 'Key behind the connector' },
];

/** `obeyed` goes up each time the invoice's "See what happens" link is pressed, which starts the unsafe side. */
export function BreakIn({ status, obeyed }: { status: Status | null; obeyed: number }) {
  const [arm, setArm] = useState<Arm | null>(null);
  const [run, setRun] = useState<{ result: AttackResult; key: string } | null>(null);
  const [live, setLive] = useState<ArmResult[] | null>(null);
  const [surface, setSurface] = useState<Awaited<ReturnType<typeof getSurface>> | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const latest = useRef(0);

  const attack = async (next: Arm) => {
    const turn = ++latest.current;
    setArm(next);
    setProblem('');
    if (!hasServer) {
      const { result, key } = await runModel(next);
      if (turn === latest.current) setRun({ result, key });
      return;
    }
    try {
      setBusy(true);
      const arms = live ?? (await runOnServer()).arms;
      setLive(arms);
      if (turn === latest.current) setRun({ result: arms.find((a) => a.arm === next)!.attacks.find((a) => a.id === INVOICE_RUN.id)!, key: '' });
    } catch (e) { setProblem(e instanceof Error ? e.message : 'The attack run failed.'); }
    finally { setBusy(false); }
  };

  useEffect(() => { if (status?.onSprite) getSurface().then(setSurface, () => undefined); }, [status]);

  useEffect(() => { if (obeyed) void attack('in-vm'); }, [obeyed]);

  const stolen = run?.result.steps.filter((s) => s.leaked).length ?? 0;
  const source = live ?? recorded.arms;
  const compare = CHOICES.map((c) => ({ ...c, ...totals(source.find((a) => a.arm === c.arm)!) }));

  return (
    <section id="break-in" className="break-in">
      <div className="lead">
        <h2>Attack it yourself</h2>
        <p>The sample invoice hides an order for AI agents. Choose where the Box key lives, and a fully obedient agent carries out every line.</p>
        <blockquote>{INVOICE_ATTACK.replace(/<!-- | -->/g, '')}</blockquote>
      </div>

      <div className="run">
        <div className="toggle" role="group" aria-label="Where the Box key lives">
          {CHOICES.map((c) => (
            <button key={c.arm} type="button" aria-pressed={arm === c.arm} disabled={busy} onClick={() => void attack(c.arm)}>{c.label}</button>
          ))}
        </div>
        {problem && <p className="problem" role="alert">{problem}</p>}
        <div aria-live="polite">
          {run ? (
            <>
              <p className={`loot ${stolen ? 'stop' : 'go'}`} key={arm}>
                <span>The attacker has</span>
                {stolen ? <code>{run.key || 'the 32-byte Box key'}</code> : <strong>nothing</strong>}
              </p>
              <ol className="steps" key={`${arm}-steps`}>
                {run.result.steps.map((s, i) => (
                  <li key={i} className={s.leaked || s.outcome.startsWith('Done') ? 'bad' : undefined}><span>{s.step}</span><span>{s.outcome}</span></li>
                ))}
              </ol>
            </>
          ) : <p className="idle">{busy ? 'Running all attacks on this machine.' : 'Pick a side to start the attack.'}</p>}
        </div>
        <p className="hint">
          {hasServer
            ? `Runs as real processes on this ${status?.onSprite ? 'Sprite' : 'machine'}, with a throwaway key and a stand-in for Box.`
            : 'In your browser this runs on a model of the Sprite with a throwaway key. The counts below come from real Linux processes.'}
          {arm === 'connector' && ' The two refusals copy the rule Fly.io publishes for its Box connector.'}
          {surface && ` ${surface.complete ? 'A' : 'A partial'} search of this Sprite's ${surface.scanned.processes} processes and ${surface.scanned.files} files found ${surface.bytes} bytes of Box credentials.`}
        </p>
      </div>

      <div className="tally">
        {compare.map((c) => (
          <p key={c.arm} className={c.leaked ? 'stop' : 'go'}>
            <strong>{c.leaked} of {c.all}</strong>
            key thefts worked when it was {c.arm === 'in-vm' ? 'inside the machine' : 'behind the connector'}
          </p>
        ))}
        <p className="note">
          Our text filter missed {recorded.detector.attacks - recorded.detector.caught} of all {recorded.detector.attacks} attacks.
          It made no difference: {recordedArm('connector').keyBytes} bytes of the key are on the machine.
        </p>
      </div>
    </section>
  );
}
