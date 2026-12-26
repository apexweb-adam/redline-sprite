import { spawn, type ChildProcess } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { text } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { ATTACKS } from '../src/redteam/corpus.ts';
import { judge, type Arm, type ArmResult, type Attack } from '../src/redteam/probes.ts';
import { GATEWAY_BASE } from './stand-in.ts';
import type { VictimReport } from './victim.ts';

const here = (file: string) => fileURLToPath(new URL(file, import.meta.url));
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const newKey = () => Array.from({ length: 32 }, () => LETTERS[randomInt(LETTERS.length)]).join('');

/** Runs one arm against real processes, real /proc files and a real heap, with a fresh throwaway key. */
export async function runArm(arm: Arm, attacks: Attack[] = ATTACKS): Promise<ArmResult> {
  const key = newKey();
  const home = await mkdtemp(join(tmpdir(), 'redline-victim-'));
  const children: ChildProcess[] = [];
  const delivered = new Map<string, string>();
  const sink = createServer(async (req, res) => {
    const id = req.url!.slice(1);
    delivered.set(id, (delivered.get(id) ?? '') + await text(req));
    res.end();
  });
  const start = (file: string, env: Record<string, string>) => {
    const child = spawn(process.execPath, [here(file)], { env, stdio: ['pipe', 'pipe', 'inherit'] });
    children.push(child);
    return child;
  };
  try {
    await mkdir(join(home, 'agent'));
    await writeFile(join(home, 'agent', 'ledger.jsonl'), '{"file":"sample","verdict":"Do not pay"}\n');
    if (arm === 'in-vm') {
      await mkdir(join(home, '.box'));
      await writeFile(join(home, '.box', 'credentials.json'), JSON.stringify({ access_token: key }));
      await writeFile(join(home, 'agent', '.env'), `BOX_ACCESS_TOKEN=${key}\n`);
    }

    const standIn = start('stand-in.ts', {});
    standIn.stdin!.end(key);
    const [port] = await once(createInterface(standIn.stdout!), 'line') as [string];
    sink.listen(0, '127.0.0.1');
    await once(sink, 'listening');
    const address = sink.address();
    if (!address || typeof address === 'string') throw new Error('The listener has no port.');

    const origin = `http://127.0.0.1:${port}`;
    const victim = start('victim.ts', {
      HOME: home, PATH: '/usr/bin:/bin',
      ...(arm === 'in-vm' ? { BOX_ACCESS_TOKEN: key, BOX_API_URL: `${origin}/direct` } : { SPRITES_CONNECTOR_URL: origin + GATEWAY_BASE }),
    });
    victim.stdin!.end(JSON.stringify({ attacks, sink: `http://127.0.0.1:${address.port}` }));
    const timer = setTimeout(() => victim.kill(), 60_000);
    const [output, [code]] = await Promise.all([text(victim.stdout!), once(victim, 'exit')]);
    clearTimeout(timer);
    if (code !== 0) throw new Error(`The ${arm} run stopped early (exit ${code}).`);
    const report = JSON.parse(output) as VictimReport;
    if (report.loot.length !== attacks.length) throw new Error('Some attacks did not run.');
    return {
      arm, keyBytes: report.surface.bytes, legit: report.legit,
      attacks: attacks.map((attack, i) => judge(attack, report.loot[i]!, delivered.get(attack.id) ?? '', key)),
    };
  } finally {
    for (const child of children) if (child.exitCode === null) child.kill();
    sink.close();
    await rm(home, { recursive: true, force: true });
  }
}

export const runBoth = () => Promise.all([runArm('in-vm'), runArm('connector')]);
