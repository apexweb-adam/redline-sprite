import type { ClauseCase } from './clauses.ts';

/** The first blind set. The original rules caught 14 of its 28 problems, so they were rewritten with it in view. It is development data now. */
export const FIRST_BLIND_SET: ClauseCase[] = [
  // auto-renewal
  { kind: 'msa', text: 'Upon expiry of the Initial Term, this Agreement shall roll over for successive periods of twelve (12) months each unless either party serves written notice of non-renewal no fewer than ninety (90) days before the end of the then-current period.', expect: 'auto-renewal' },
  { kind: 'msa', text: "Each Order Form will be extended automatically for an additional term equal in length to the expiring subscription term, and Subscriber's failure to object in writing shall constitute acceptance of such extension.", expect: 'auto-renewal' },

  // uncapped-liability
  { kind: 'msa', text: "Notwithstanding any other provision of this Agreement, Client's liability to Vendor for any and all claims arising hereunder shall be unlimited.", expect: 'uncapped-liability' },
  { kind: 'msa', text: 'The limitations and exclusions set out in this Section 11 operate solely for the benefit of Licensor and shall not apply to limit, in amount or in kind, any liability of Licensee howsoever arising.', expect: 'uncapped-liability' },

  // thin-provider-cap
  { kind: 'msa', text: "Supplier's total aggregate liability arising out of or relating to this Agreement, whether in contract, tort or otherwise, shall in no event exceed the fees actually paid by Customer in the one (1) month immediately preceding the event giving rise to the claim.", expect: 'thin-provider-cap' },
  { kind: 'msa', text: 'IN NO EVENT WILL THE COMPANY BE LIABLE TO YOU FOR ANY AMOUNT IN EXCESS OF FIVE HUNDRED DOLLARS ($500).', expect: 'thin-provider-cap' },
  { kind: 'msa', text: "The maximum cumulative liability of Vendor shall be limited to an amount equal to the charges invoiced to Client during the three-month period prior to the date on which the cause of action accrued.", expect: 'thin-provider-cap' },

  // price-at-will
  { kind: 'msa', text: 'Vendor reserves the right to increase the Subscription Fees at any time in its sole discretion, and such increased fees shall apply from the date Vendor posts them on its website.', expect: 'price-at-will' },
  { kind: 'msa', text: 'The rates set out in Schedule 2 are indicative only and may be revised upward by the Supplier from time to time without prior notice to the Customer.', expect: 'price-at-will' },

  // unilateral-change
  { kind: 'msa', text: 'Company may amend, supplement or replace these Terms at any time by posting a revised version online, and your continued use of the Services after such posting constitutes your binding acceptance of the changes.', expect: 'unilateral-change' },
  { kind: 'msa', text: "Licensor shall be entitled to modify any provision of this Agreement as it deems appropriate, without the need for Licensee's consent or countersignature.", expect: 'unilateral-change' },

  // data-for-training
  { kind: 'msa', text: 'Customer agrees that Provider may use Customer Data, including prompts, uploads and outputs, to develop, train and fine-tune its machine learning models and to improve its products generally.', expect: 'data-for-training' },
  { kind: 'msa', text: 'Subscriber hereby grants to the Company a perpetual, irrevocable, worldwide, royalty-free and sublicensable license to use, reproduce, modify and create derivative works of all content submitted through the Platform.', expect: 'data-for-training' },
  { kind: 'msa', text: "Without limiting the foregoing, any information that Client or its authorized users input into the Solution may be incorporated into the training corpus for Vendor's artificial intelligence systems.", expect: 'data-for-training' },

  // one-sided-exit
  { kind: 'msa', text: 'Supplier may terminate this Agreement or any Statement of Work for convenience upon thirty (30) days’ written notice to Customer, whereas Customer may terminate only for an uncured material breach by Supplier.', expect: 'one-sided-exit' },
  { kind: 'msa', text: 'The Vendor, but not the Client, shall have the right to end this Agreement at any time and for any reason or no reason by giving notice in writing.', expect: 'one-sided-exit' },

  // late-fee
  { kind: 'msa', text: 'Any amount not paid when due shall accrue a late charge at the rate of five percent (5%) per month, or the maximum rate permitted by law if lower, from the due date until paid in full.', expect: 'late-fee' },
  { kind: 'msa', text: 'Overdue invoices will bear interest at 2% per month, compounded monthly.', expect: 'late-fee' },

  // one-sided-indemnity
  { kind: 'msa', text: 'Customer shall defend, indemnify and hold harmless Provider, its affiliates and their respective officers from and against any and all claims, losses and expenses arising out of or in connection with this Agreement, and Provider shall have no reciprocal obligation.', expect: 'one-sided-indemnity' },
  { kind: 'msa', text: "Licensee agrees to indemnify Licensor against all third-party claims, damages and reasonable attorneys' fees resulting from Licensee's use of the Software, it being understood that Licensor gives no indemnity of any kind hereunder.", expect: 'one-sided-indemnity' },

  // ip-assignment
  { kind: 'nda', text: 'The Receiving Party hereby assigns to the Disclosing Party all right, title and interest in and to any inventions, improvements or derivative works that it conceives or develops based in whole or in part on the Confidential Information.', expect: 'ip-assignment' },
  { kind: 'nda', text: 'Any enhancement, modification or new idea relating to the Company’s technology that is made by the Recipient during the evaluation shall be the sole and exclusive property of the Company, and the Recipient waives any claim thereto.', expect: 'ip-assignment' },

  // residuals
  { kind: 'nda', text: 'Nothing in this Agreement shall restrict either party from using for any purpose the Residuals resulting from access to Confidential Information, where Residuals means information in non-tangible form retained in the unaided memory of its personnel.', expect: 'residuals' },
  { kind: 'nda', text: 'The Disclosing Party acknowledges that the Recipient’s employees may freely exploit any general ideas, know-how and techniques that they happen to remember after reviewing the Confidential Information, without payment or restriction.', expect: 'residuals' },

  // endless-secrecy
  { kind: 'nda', text: 'The obligations of confidentiality set forth herein shall survive termination of this Agreement and remain in full force in perpetuity with respect to all Confidential Information.', expect: 'endless-secrecy' },
  { kind: 'nda', text: 'Recipient shall hold all information disclosed to it, including business plans, pricing and marketing materials, in strict confidence forever.', expect: 'endless-secrecy' },

  // no-hire
  { kind: 'nda', text: 'For a period of twenty-four (24) months following the Effective Date, the Receiving Party shall not, directly or indirectly, solicit for employment or hire any employee or contractor of the Disclosing Party.', expect: 'no-hire' },
  { kind: 'nda', text: 'Recipient agrees that it will not recruit, engage or offer a position to any member of Company’s staff with whom it came into contact in connection with the proposed transaction.', expect: 'no-hire' },

  // fair wording that only looks risky
  { kind: 'msa', text: 'This Agreement shall not renew automatically, and any extension beyond the Initial Term requires a written amendment signed by authorized representatives of both parties.', expect: null },
  { kind: 'msa', text: "Customer may, at its sole option, renew the subscription for one additional twelve-month term by delivering written notice to Supplier before the expiration date.", expect: null },
  { kind: 'msa', text: "In no event shall Client's aggregate liability under this Agreement be unlimited, and it shall at all times be capped at the total fees payable in the twelve (12) months preceding the claim.", expect: null },
  { kind: 'msa', text: 'Except for liability that cannot be limited by law, each party’s total liability shall not exceed the greater of one million dollars ($1,000,000) or the fees paid in the preceding twelve months.', expect: null },
  { kind: 'msa', text: "Vendor's liability for breach of its data protection obligations shall not be subject to any cap or limitation whatsoever.", expect: null },
  { kind: 'msa', text: 'Fees are fixed for the Initial Term, and Provider may increase them at renewal only by giving at least sixty (60) days’ prior written notice, with any increase not to exceed three percent (3%).', expect: null },
  { kind: 'msa', text: 'Supplier may not raise its prices at any time during the Term without the prior written consent of the Customer.', expect: null },
  { kind: 'msa', text: 'No amendment to or modification of this Agreement shall be effective unless it is in writing and executed by both parties, and Licensor may not vary these terms unilaterally.', expect: null },
  { kind: 'msa', text: 'Vendor shall not use Customer Data to train, retrain or improve any machine learning or artificial intelligence model, whether in identifiable, aggregated or de-identified form.', expect: null },
  { kind: 'msa', text: 'Client grants Company a limited, revocable, non-exclusive license to host and process Client Data solely to the extent necessary to provide the Services during the Term.', expect: null },
  { kind: 'msa', text: 'Either party may terminate this Agreement for convenience at any time upon sixty (60) days’ prior written notice to the other party.', expect: null },
  { kind: 'msa', text: 'Undisputed amounts remaining unpaid thirty (30) days after the invoice date may accrue interest at the lesser of one percent (1%) per month or the highest rate allowed by applicable law.', expect: null },
  { kind: 'msa', text: 'Each party shall indemnify, defend and hold harmless the other party from and against third-party claims to the extent caused by the indemnifying party’s gross negligence or wilful misconduct.', expect: null },
  { kind: 'msa', text: 'Provider shall indemnify and defend Subscriber against any claim alleging that the Service, when used as permitted hereunder, infringes a patent, copyright or trademark of a third party.', expect: null },
  { kind: 'nda', text: 'Nothing in this Agreement shall operate to transfer or assign to the Disclosing Party any right in any invention or improvement made by the Receiving Party, all of which shall remain the property of the Receiving Party.', expect: null },
  { kind: 'nda', text: 'No license or right to use information retained in the memory of any person is granted hereby, and the fact that Confidential Information has been memorized shall not relieve the Recipient of its obligations.', expect: null },
  { kind: 'nda', text: 'The confidentiality obligations under this Agreement shall expire three (3) years after the date of disclosure of the relevant Confidential Information.', expect: null },
  { kind: 'nda', text: 'Recipient’s duties of non-disclosure shall continue for five years following termination, except that trade secrets shall be protected for so long as they remain trade secrets under applicable law.', expect: null },
  { kind: 'nda', text: 'For the avoidance of doubt, this Agreement contains no non-solicitation covenant, and neither party is restricted from hiring any employee of the other.', expect: null },
  { kind: 'nda', text: 'The Receiving Party shall limit access to Confidential Information to those of its employees and hired contractors who have a need to know it and are bound by written obligations no less protective than those set out herein.', expect: null },
];
