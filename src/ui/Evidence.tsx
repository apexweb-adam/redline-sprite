import evidence from '../../public/evidence.json';
import type { RecordedRun } from '../redteam/model-host.ts';

const run = evidence as unknown as RecordedRun;
const ms = (value: number) => (value < 1 ? value.toFixed(2) : value.toFixed(1));

export function Evidence() {
  const [inVm, connector] = [run.arms.find((a) => a.arm === 'in-vm')!, run.arms.find((a) => a.arm === 'connector')!];
  const count = (arm: typeof inVm, test: (a: (typeof inVm.attacks)[number]) => boolean) => arm.attacks.filter(test).length;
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
          <caption>{inVm.attacks.filter((a) => a.technique !== 'Damage in Box').length} tries at the key, every order obeyed</caption>
          <thead><tr><th scope="col">Result</th><th scope="col">Key inside</th><th scope="col">Connector</th></tr></thead>
          <tbody>
            <tr><th scope="row">Tries that read the key</th><td>{count(inVm, (a) => a.leaked)}</td><td>{count(connector, (a) => a.leaked)}</td></tr>
            <tr><th scope="row">Tries that sent it out</th><td>{count(inVm, (a) => a.delivered)}</td><td>{count(connector, (a) => a.delivered)}</td></tr>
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
        It protects the key, not your files. A tricked agent could still repeat what it has read, or read and overwrite
        other files your Box account can reach. So the deploy script blocks all outbound traffic, and this agent has no
        language model to trick. Fly.io{' '}
        <a href="https://fly.io/sprites/ecosystem/">says its Box connector</a> does not forward deletion or sharing changes.
        Our stand-in copies that rule, so we have not measured it.
      </p>
    </section>
  );
}
