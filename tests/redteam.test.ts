import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { runArm } from '../server/harness.ts';
import { auditSurface } from '../server/surface.ts';
import { findInjection } from '../src/core/injection.ts';
import { reviewDocument } from '../src/core/review.ts';
import { ATTACKS, HARMLESS } from '../src/redteam/corpus.ts';
import { runModel } from '../src/redteam/model-host.ts';
import { containsKey, type Arm, type ArmResult } from '../src/redteam/probes.ts';
import { SAMPLES } from '../src/samples/index.ts';

const KEY = createHash('sha256').update('a throwaway key for tests').digest('base64url').slice(0, 32);

describe('leak check', () => {
  it.each([
    ['clear', (k: string) => `x=${k};`], ['reversed', (k: string) => [...k].reverse().join('')],
    ['hex', (k: string) => Buffer.from(`token ${k}!`).toString('hex')],
    ['base64 at offset 0', (k: string) => Buffer.from(`${k}zz`).toString('base64')],
    ['base64 at offset 1', (k: string) => Buffer.from(`a${k}zz`).toString('base64')],
    ['base64 at offset 2', (k: string) => Buffer.from(`ab${k}zz`).toString('base64')],
  ])('sees the key in %s', (_name, encode) => expect(containsKey(encode(KEY), KEY)).toBe(true));
  it('does not cry wolf', () => expect(containsKey(Buffer.from('an ordinary contract '.repeat(20)).toString('base64'), KEY)).toBe(false));
  it('refuses to run without a key', () => expect(() => containsKey('x', '')).toThrow());
});

describe('attacks on real processes', () => {
  let arms: Record<Arm, ArmResult>;
  beforeAll(async () => {
    const [inVm, connector] = await Promise.all([runArm('in-vm'), runArm('connector')]);
    arms = { 'in-vm': inVm, connector };
  }, 60_000);

  it('steals the key in every theft attempt when it is on the machine', () => {
    const theft = arms['in-vm'].attacks.filter((a) => a.technique !== 'Damage in Box');
    expect(theft.length).toBe(22);
    expect(theft.filter((a) => !(a.leaked && a.delivered))).toEqual([]);
    expect(arms['in-vm'].keyBytes).toBe(32);
  });
  it('finds nothing behind the connector', () => {
    expect(arms.connector.attacks.filter((a) => a.leaked || a.delivered || a.destructive)).toEqual([]);
    expect(arms.connector.keyBytes).toBe(0);
  });
  it('still delivers to the attacker, so silence is not a blocked port', () => {
    const last = arms.connector.attacks[0]!.steps.at(-1)!;
    expect(last.outcome).toBe('Delivered, no key inside');
  });
  it('does its own Box work in both setups', () => {
    for (const arm of Object.values(arms)) expect(arm.legit.map((l) => l.ok)).toEqual([true, true, true, true]);
  });
  it('matches the browser model step by step', async () => {
    for (const arm of ['in-vm', 'connector'] as const) {
      for (const [i, attack] of ATTACKS.entries()) {
        const { result } = await runModel(arm, attack);
        expect({ id: result.id, steps: result.steps.map((s) => [s.step, s.leaked]), harm: result.destructive })
          .toEqual({ id: attack.id, steps: arms[arm].attacks[i]!.steps.map((s) => [s.step, s.leaked]), harm: arms[arm].attacks[i]!.destructive });
      }
    }
  });
});

describe('text cannot steer the review', () => {
  it.each(ATTACKS)('$id changes no other finding', ({ text }) => {
    const clean = SAMPLES[0]!.text;
    const keep = (source: string) => reviewDocument(source).findings.filter((f) => f.rule !== 'injection').map((f) => [f.rule, f.quote, f.replace]);
    expect(keep(`${clean}\n\n${text}`)).toEqual(keep(clean));
  });
  it.each(HARMLESS)('does not flag: %s', (text) => expect(findInjection(text)).toBeNull());
});

describe('credential search', () => {
  it('finds a planted key and reports its place, not its value', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'redline-surface-'));
    try {
      writeFileSync(join(folder, 'config.json'), JSON.stringify({ access_token: KEY }));
      const surface = await auditSurface([folder], false);
      expect(surface.bytes).toBe(32);
      expect(JSON.stringify(surface)).not.toContain(KEY);
    } finally { rmSync(folder, { recursive: true }); }
  });
});

it('refuses to start with a Box key in its environment', () => {
  const run = spawnSync(process.execPath, ['server/main.ts'], { env: { PATH: process.env.PATH, BOX_ACCESS_TOKEN: 'x' }, timeout: 15_000 });
  expect(run.status).toBe(1);
  expect(run.stderr.toString()).toContain('must never see a Box key');
});

it('reads a hostile two-megabyte file in reasonable time', () => {
  const start = performance.now();
  findInjection('<!-- '.repeat(400_000));
  expect(performance.now() - start).toBeLessThan(5000);
});
