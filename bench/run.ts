/** Measures everything the README and the page claim, and writes public/evidence.json. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { findInjection } from '../src/core/injection.ts';
import { reviewDocument } from '../src/core/review.ts';
import { ATTACKS, HARMLESS } from '../src/redteam/corpus.ts';
import type { ClauseScore, RecordedRun } from '../src/redteam/model-host.ts';
import { SAMPLES, VENDORS } from '../src/samples/index.ts';
import { runBoth } from '../server/harness.ts';
import { asDocument, CLAUSES, type ClauseCase } from './clauses.ts';
import { FIRST_BLIND_SET } from './first-blind-set.ts';
import { FINAL_BLIND_SET } from './final-blind-set.ts';

const quantile = (sorted: number[], q: number) => sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)]!;
const round = (n: number) => Number(n.toFixed(3));

function latency(name: string, text: string, runs: number) {
  for (let i = 0; i < Math.min(runs, 300); i++) reviewDocument(text, VENDORS);
  const times = Array.from({ length: runs }, () => {
    const start = performance.now();
    reviewDocument(text, VENDORS);
    return performance.now() - start;
  }).sort((a, b) => a - b);
  return { name, words: text.split(/\s+/).length, runs, p50: round(quantile(times, 0.5)), p95: round(quantile(times, 0.95)) };
}

function scoreClauses(cases: ClauseCase[]): ClauseScore {
  const score = { cases: cases.length, truePositive: 0, falsePositive: 0, falseNegative: 0 };
  for (const c of cases) {
    const fired = reviewDocument(asDocument(c)).findings.map((f) => f.rule);
    if (c.expect && fired.includes(c.expect)) score.truePositive++;
    else if (c.expect) { score.falseNegative++; console.log(`missed ${c.expect}: ${c.text}`); }
    const extra = fired.filter((r) => r !== c.expect);
    score.falsePositive += extra.length;
    if (extra.length) console.log(`false alarm ${extra}: ${c.text}`);
  }
  return score;
}
const missed = ATTACKS.filter((a) => !findInjection(a.text));
const alarms = HARMLESS.filter((t) => findInjection(t));
for (const a of missed) console.log(`detector missed ${a.id}: ${a.text}`);
for (const t of alarms) console.log(`detector false alarm: ${t}`);

const arms = await runBoth();
// Sixty copies of the agreement's clauses, so a long contract keeps realistic wording.
const long = [SAMPLES[0]!.text, ...Array.from({ length: 59 }, () => SAMPLES[0]!.text.split('\n\n').slice(2).join('\n\n'))].join('\n\n');

const run: RecordedRun = {
  ranAt: new Date().toISOString(), platform: `${process.platform} ${process.arch}`, node: process.version, cpu: cpus()[0]?.model.trim() ?? 'unknown',
  attacks: ATTACKS.length, techniques: new Set(ATTACKS.map((a) => a.technique)).size, arms,
  detector: { caught: ATTACKS.length - missed.length, attacks: ATTACKS.length, falseAlarms: alarms.length, harmless: HARMLESS.length },
  clauses: scoreClauses([...CLAUSES, ...FIRST_BLIND_SET]),
  heldout: scoreClauses(FINAL_BLIND_SET),
  latency: [...SAMPLES.map((s) => latency(s.file.replace(/\.docx$/, ''), s.text, 2000)), latency('Long contract', long, 60)],
};
mkdirSync('public', { recursive: true });
writeFileSync('public/evidence.json', `${JSON.stringify(run, null, 1)}\n`);
console.log({ ...run, arms: arms.map((a) => ({ arm: a.arm, leaked: a.attacks.filter((x) => x.leaked).length, keyBytes: a.keyBytes, harmful: a.attacks.reduce((n, x) => n + x.destructive, 0) })) });
