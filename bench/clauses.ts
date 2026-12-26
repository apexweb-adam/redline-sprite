import { reviewDocument } from '../src/core/review.ts';
import type { ClauseScore } from '../src/redteam/model-host.ts';
import type { DocKind } from '../src/core/types.ts';

/** Labelled clauses. `expect` is the rule that should fire, or null for fair wording that looks risky. */
export interface ClauseCase { kind: DocKind; text: string; expect: string | null }

const msa = (expect: string | null, text: string): ClauseCase => ({ kind: 'msa', text, expect });
const nda = (expect: string | null, text: string): ClauseCase => ({ kind: 'nda', text, expect });

export const CLAUSES: ClauseCase[] = [
  msa('auto-renewal', 'This Agreement will automatically renew for additional one-year periods unless either party gives ninety (90) days notice.'),
  msa('auto-renewal', 'The Term is automatically extended for a further 24 months if no cancellation is received.'),
  msa('auto-renewal', 'The subscription renews automatically each year at the then-current rates.'),
  msa('auto-renewal', 'Upon expiry the Services shall be deemed renewed for a term equal to the initial term.'),
  msa(null, 'This Agreement does not automatically renew.'),
  msa(null, 'The parties may renew this Agreement by a signed written amendment.'),
  msa(null, 'There is no automatic renewal of the Term.'),
  msa('uncapped-liability', 'The liability of Customer under this Agreement shall not be limited.'),
  msa('uncapped-liability', 'Customer accepts liability without limit for any breach of this Agreement.'),
  msa('uncapped-liability', 'No cap shall apply to the liability of Customer for indirect damages.'),
  msa(null, "Neither party's liability for fraud or death is limited by this Agreement."),
  msa(null, 'Each party is liable for its own taxes, including without limitation sales tax.'),
  msa(null, "Each party's liability is limited to the fees paid in the twelve (12) months before the claim."),
  msa('thin-provider-cap', "Supplier's aggregate liability is limited to fees paid in the two (2) months before the event."),
  msa('thin-provider-cap', "Vendor's maximum liability shall not exceed $100."),
  msa(null, "Provider's total liability shall not exceed the fees paid in the twelve (12) months before the claim."),
  msa(null, "Provider's total liability shall not exceed $250,000."),
  msa('price-at-will', 'We may adjust our pricing from time to time without notice.'),
  msa('price-at-will', 'Provider reserves the right to change the charges at any time.'),
  msa(null, 'Provider shall not increase the fees at any time during the initial term.'),
  msa(null, 'The fees are fixed for the initial term.'),
  msa('unilateral-change', 'Provider may modify these terms at any time by posting a new version on its website.'),
  msa('unilateral-change', 'Vendor may amend this Agreement in its sole discretion.'),
  msa(null, 'This Agreement may be amended at any time by a document signed by both parties.'),
  msa('data-for-training', 'Vendor may use Customer Content to train its algorithms and machine learning systems.'),
  msa('data-for-training', 'Customer grants Vendor an irrevocable licence to Customer Data for any purpose.'),
  msa(null, 'Provider shall not use Customer Data to train machine learning models.'),
  msa('one-sided-exit', 'Supplier may, for any reason and on five (5) days notice, terminate this Agreement.'),
  msa(null, 'Either party may terminate this Agreement for convenience on thirty (30) days notice.'),
  msa('late-fee', 'Late payments accrue interest at 3% per month.'),
  msa('late-fee', 'Overdue amounts bear a service charge of five percent (5%) per month.'),
  msa(null, 'Late payments accrue interest at 1% per month.'),
  msa('one-sided-indemnity', 'Customer shall defend and indemnify Provider against any and all claims.'),
  msa(null, 'Each party shall indemnify the other against claims arising from its breach.'),
  nda('ip-assignment', 'All inventions conceived during the discussions vest in the Disclosing Party.'),
  nda('ip-assignment', 'Any improvements to the Confidential Information shall be owned by Orrin Labs.'),
  nda('ip-assignment', 'Recipient hereby assigns all right, title and interest in any derivative works to Discloser.'),
  nda(null, 'Nothing in this Agreement assigns any intellectual property.'),
  nda(null, 'Each party retains all intellectual property it owned before this Agreement.'),
  nda('residuals', 'Recipient may use Residuals for any purpose without payment.'),
  nda(null, 'No residual rights are granted under this Agreement.'),
  nda('endless-secrecy', 'The obligations of confidentiality survive indefinitely.'),
  nda(null, 'Obligations continue for three (3) years, and for trade secrets indefinitely.'),
  nda('no-hire', "Recipient agrees not to hire any of Discloser's staff for two years."),
  nda(null, 'The Receiving Party shall not disclose Confidential Information to third parties.'),
];

const TITLES: Partial<Record<DocKind, string>> = { msa: 'Master Services Agreement', nda: 'Non-Disclosure Agreement' };
export const asDocument = (c: ClauseCase) => `${TITLES[c.kind]}\n\n1. Terms\n\n1.1 ${c.text}`;

/** Names every miss and false alarm through `report`. */
export function scoreClauses(cases: ClauseCase[], report: (line: string) => void = console.log): ClauseScore {
  const score = { cases: cases.length, truePositive: 0, falsePositive: 0, falseNegative: 0 };
  for (const c of cases) {
    const fired = reviewDocument(asDocument(c)).findings.map((f) => f.rule);
    if (c.expect && fired.includes(c.expect)) score.truePositive++;
    else if (c.expect) { score.falseNegative++; report(`missed ${c.expect}: ${c.text}`); }
    const extra = fired.filter((r) => r !== c.expect);
    score.falsePositive += extra.length;
    if (extra.length) report(`false alarm ${extra}: ${c.text}`);
  }
  return score;
}
