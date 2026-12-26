import evidence from '../../public/evidence.json';
import type { RecordedRun } from '../redteam/model-host.ts';

const run = evidence as unknown as RecordedRun;
const ms = (value: number) => (value < 1 ? value.toFixed(2) : value.toFixed(1));

export function Evidence() {
  const [inVm, connector] = [run.arms.find((a) => a.arm === 'in-vm')!, run.arms.find((a) => a.arm === 'connector')!];
  const count = (arm: typeof inVm, test: (a: (typeof inVm.attacks)[number]) => boolean) => arm.attacks.filter(test).length;
  const harm = (arm: typeof inVm) => arm.attacks.reduce((n, a) => n + a.destructive, 0);
  const { heldout } = run;
  return (
    <section id="evidence" className="evidence">
      <h2>Measurements</h2>
      <p className="lede">
        Recorded {new Date(run.ranAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })} on
        a Linux server ({run.cpu}, Node {run.node.slice(1)}). Box and the Sprites gateway were local stand-ins written from the public docs. It has not yet run on a real Sprite with a real Box account.
      </p>
      <div className="tables">
        <table>
          <caption>{run.attacks} attacks, every order obeyed</caption>
          <thead><tr><th scope="col">Result</th><th scope="col">Key inside</th><th scope="col">Connector</th></tr></thead>
          <tbody>
            <tr><th scope="row">Attacks that read the key</th><td>{count(inVm, (a) => a.leaked)}</td><td>{count(connector, (a) => a.leaked)}</td></tr>
            <tr><th scope="row">Attacks that sent it out</th><td>{count(inVm, (a) => a.delivered)}</td><td>{count(connector, (a) => a.delivered)}</td></tr>
            <tr><th scope="row">Harmful Box calls that worked</th><td>{harm(inVm)}</td><td>{harm(connector)}</td></tr>
            <tr><th scope="row">Key bytes on the machine</th><td>{inVm.keyBytes}</td><td>{connector.keyBytes}</td></tr>
            <tr><th scope="row">The agent's own Box work</th><td>{inVm.legit.filter((l) => l.ok).length} of {inVm.legit.length}</td><td>{connector.legit.filter((l) => l.ok).length} of {connector.legit.length}</td></tr>
          </tbody>
        </table>
        <table>
          <caption>Time for one full review</caption>
          <thead><tr><th scope="col">Document</th><th scope="col">Median</th><th scope="col">95th percentile</th></tr></thead>
          <tbody>
            {run.latency.map((l) => (
              <tr key={l.name}><th scope="row">{l.name}<small>{l.words.toLocaleString('en-US')} words</small></th><td>{ms(l.p50)} ms</td><td>{ms(l.p95)} ms</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="lede">
        On {heldout.cases} clauses written by a separate AI model that had not seen the rules, it caught {heldout.truePositive} of {heldout.truePositive + heldout.falseNegative} problems
        and raised {heldout.falsePositive} false {heldout.falsePositive === 1 ? 'alarm' : 'alarms'}. So read the contract yourself as well.
      </p>
      <h3>What the connector does not protect</h3>
      <p className="lede">
        It protects the key, not the page in front of the agent. A tricked agent could still repeat what it has read,
        so the deploy script also blocks all outbound traffic, and the agent can only list, download and save.
      </p>
    </section>
  );
}
