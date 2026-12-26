/** Copies the measured review times from public/evidence.json into README.md. Run it after `npm run bench`. */
import { readFileSync, writeFileSync } from 'node:fs';
import type { RecordedRun } from '../src/redteam/model-host.ts';

const { latency } = JSON.parse(readFileSync('public/evidence.json', 'utf8')) as RecordedRun;
let readme = readFileSync('README.md', 'utf8');
for (const l of latency) {
  const row = readme.split('\n').find((line) => line.startsWith(`| ${l.name} |`));
  if (!row) throw new Error(`README.md has no row for ${l.name}.`);
  readme = readme.replace(row, `| ${l.name} | ${l.words.toLocaleString('en-US')} | ${l.p50.toFixed(2)} ms | ${l.p95.toFixed(2)} ms |`);
}
writeFileSync('README.md', readme);
