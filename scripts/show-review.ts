import { reviewDocument } from '../src/core/review.ts';
import { SAMPLES, VENDORS } from '../src/samples/index.ts';

// Prints every sample review as text. Deletions are [-…-], insertions are {+…+}.
for (const sample of SAMPLES) {
  const review = reviewDocument(sample.text, VENDORS);
  console.log(`\n## ${sample.id}: ${review.kind}, ${review.score}, ${review.verdict}`, review.billed ?? '', review.payable ?? '');
  for (const f of review.findings) console.log(`  ${f.severity} ${f.rule}: ${f.why}`);
  for (const b of review.blocks) {
    if (b.segments.every((s) => s.op === 'keep')) continue;
    console.log('  >', b.segments.map((s) => (s.op === 'keep' ? s.text : s.op === 'del' ? `[-${s.text}-]` : `{+${s.text}+}`)).join(''));
  }
}
