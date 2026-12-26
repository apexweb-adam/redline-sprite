import type { DocKind, Severity } from './types.ts';

export interface Rule {
  id: string;
  title: string;
  why: string;
  severity: Severity | ((plain: string, kind: DocKind) => Severity);
  /** Receives the sentence after `plainWords`, so number words and quote styles are already settled. */
  test: (plain: string, kind: DocKind) => boolean;
  /** The clause heading a reader would expect this under. */
  home?: RegExp;
  only?: DocKind[];
  /** Works on the original sentence. An empty string strikes it out. */
  rewrite: (sentence: string) => string;
}

const THEM = '(?:provider|supplier|vendor|licensor|contractor|company|discloser|disclosing party|we|us|our)';
const YOU = '(?:customer|client|licensee|subscriber|buyer|purchaser|recipient|receiving party|you|your)';
const rx = (source: string) => new RegExp(source.replaceAll('THEM', THEM).replaceAll('YOU', YOU), 'i');

const UNITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const NUMBER_WORD = new RegExp(`\\b(?:${UNITS.join('|')})\\b(?=[\\s-]+(?:months?|years?|percent|days?))`, 'gi');

/** Straight quotes, digits instead of number words, and no "including without limitation" to confuse the liability rules. */
export const plainWords = (sentence: string) => sentence
  .replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"')
  .replace(/\b[a-z-]+\s*\((\d[\d,.]*)\)/gi, '$1')
  .replace(NUMBER_WORD, (word) => String(UNITS.indexOf(word.toLowerCase())))
  .replace(/(\d)-(month|year|day)/gi, '$1 $2')
  .replace(/,?\s*(?:including|includes?),?\s+(?:but not limited to|without limitation)\b/gi, ' including');

const values = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((m) => Number(m[1]!.replaceAll(',', '')));
const months = (text: string) => values(text, /(\d+)\s*(?:full |calendar )?months?\b/gi);
const dollars = (text: string) => values(text, /\$\s?(\d[\d,]*(?:\.\d+)?)/g);
const monthlyRate = (text: string) => Math.max(0,
  ...values(text, /(\d+(?:\.\d+)?)\s*(?:%|percent)[)\s]*(?:\(\d[\d.]*%\)\s*)?(?:per|a|each|every)\s+(?:calendar\s+)?month/gi),
  ...values(text, /monthly[^.%]{0,40}?(\d+(?:\.\d+)?)\s*(?:%|percent)/gi),
  ...values(text, /(\d+(?:\.\d+)?)\s*(?:%|percent)[)\s]*monthly/gi));

const mutual = /\b(?:each|either|neither|both|other) part(?:y|ies)\b|\bmutual/i;
const signedByAll = /\b(?:signed|executed|agreed|writing|consent|agreement)\b.{0,40}\b(?:both|each|all|the) part(?:y|ies)\b|\bmutual/i;

/** Whose liability the sentence is about. */
function liable(text: string): 'you' | 'them' | 'both' | null {
  if (rx("\\b(?:each|either|neither|both) part(?:y|ies)(?:'s|')?\\b.{0,40}\\bliab").test(text)) return 'both';
  const owner = (who: string) => rx(`\\b${who}(?:'s|')?\\s+(?:[\\w-]+,?\\s+){0,4}liab|\\bliab\\w*\\s+(?:[\\w-]+\\s+){0,2}(?:of|for|by)\\s+(?:the\\s+)?${who}\\b`).test(text);
  const [you, them] = [owner('YOU'), owner('THEM')];
  return you && them ? 'both' : you ? 'you' : them ? 'them' : null;
}

/** Keeps a leading clause number such as "3.2 " in front of replaced text. */
const keepNumber = (sentence: string, replacement: string) => (/^\d+(?:\.\d+)*[.)]?\s+/.exec(sentence)?.[0] ?? '') + replacement;
const fixed = (replacement: string) => (sentence: string) => keepNumber(sentence, replacement);

const NO = "(?:(?:shall|will|may|does|do|is|are|can|must|would)\\s?not|cannot|never|no)";
const AT_WILL = /\b(?:(?:sole|own|absolute) discretion|at any time|without (?:[\w']+\s+){0,6}(?:notice|consent|approval|countersignature)|from time to time|by posting|unilateral(?:ly)?|as (?:it|we) (?:sees?|deems?|considers?))\b/i;
const MONTHS = /\b(?:one|two|three|[1-3])(?:\s*\([1-3]\))?[\s-]+months?\b/i;

export const RULES: Rule[] = [
  {
    id: 'auto-renewal',
    title: 'Renews by itself',
    why: 'You are bound for another full term unless you remember to cancel in time.',
    severity: (s) => (Math.max(0, ...values(s, /(\d+)\s*(?:calendar |business )?days?/gi)) >= 60 || Math.max(0, ...months(s)) > 12
      || Math.max(0, ...values(s, /(\d+)\s*years?/gi)) > 1 ? 'high' : 'medium'),
    test: (s) => [
      /\b(?:automatic(?:ally)?|deemed|evergreen)\b.{0,60}\b(?:renew|exten[ds])/i,
      /\b(?:renew(?:s|ed|al)?|exten(?:ds?|ded)|continues?)\b.{0,60}\bautomatic/i,
      /\broll(?:s|ed)? over\b/i,
      /\b(?:shall|will)\s+(?:be\s+)?(?:renew|exten[ds]|continue)\w*\b.{0,140}\b(?:unless|until|absent|in the absence)\b.{0,100}\b(?:notice|notif|cancel|terminat|object|non-renewal)/i,
      /\bsuccessive\b.{0,60}\b(?:terms?|periods?)\b.{0,140}\bunless\b/i,
    ].some((p) => p.test(s)) && !rx(`\\b${NO}\\b(?!\\s+(?:wish|intend|want|elect|desire|later|less|fewer|more))\\s+(?:be\\s+)?(?:[\\w-]+\\s+){0,2}(?:automatic|deemed|renew|exten|roll)`).test(s),
    home: /renew|\bterm\b/i,
    rewrite: (s) => {
      const subject = /^(.*?)\s+(?:shall|will|is|are)\s+(?:be\s+)?(?:automatically|deemed|renew|extend)/i.exec(s)?.[1];
      const usable = subject && subject.length < 120 && !/\b(?:if|unless|upon|unless|when)\b/i.test(subject);
      const rule = 'shall not automatically renew and may be renewed only by written agreement of both parties before the end of the then-current term.';
      return usable ? `${subject} ${rule}` : keepNumber(s, `This Agreement ${rule}`);
    },
  },
  {
    id: 'uncapped-liability',
    title: 'Your liability has no limit',
    why: 'One claim could cost more than the whole contract is worth.',
    severity: 'critical',
    test: (s) => /\bliab(?:le|ility|ilities)\b/i.test(s)
      && /\bunlimited\b|\buncapped\b|\bwithout (?:any )?(?:limit|limitation|cap|ceiling|maximum)\b|\bno (?:limit|limitation|cap|ceiling|maximum)\b|\bnot (?:be )?(?:subject to|limited|capped|restricted)\b|\b(?:limit|cap|exclusion|ceiling)\w*\b.{0,140}\bnot (?:apply|limit|benefit|extend)/i.test(s)
      && !/\b(?:fraud|death|personal injury|wil?lful|gross negligence|by law)\b/i.test(s)
      && !/\b(?:no event|not|never)\b.{0,90}\b(?:unlimited|uncapped|without limit)/i.test(s)
      && !['them', 'both'].includes(liable(s) ?? ''),
    home: /liab|indemn/i,
    rewrite: fixed("Each party's total liability under this Agreement shall not exceed the fees paid or payable in the twelve (12) months before the claim."),
  },
  {
    id: 'thin-provider-cap',
    title: 'The provider barely pays if it fails',
    why: 'Their cap is so low that a serious outage or data loss would be your cost.',
    severity: 'high',
    test: (s) => /\bliab/i.test(s) && /\bexceed|\bin excess of\b|\blimited to\b|\bcapped at\b|\bmaximum\b|\bnot be liable for more\b/i.test(s)
      && (liable(s) === 'them' || rx('\\bTHEM\\b.{0,30}\\bliable\\b').test(s))
      && !/\bgreater of\b/i.test(s)
      && (months(s).length ? Math.max(...months(s)) <= 3 : dollars(s).length > 0 && Math.max(...dollars(s)) < 1000),
    home: /liab/i,
    rewrite: (s) => (MONTHS.test(s) ? s.replace(MONTHS, 'twelve (12) months')
      : keepNumber(s, "Provider's total liability under this Agreement shall not exceed the fees paid or payable in the twelve (12) months before the claim.")),
  },
  {
    id: 'price-at-will',
    title: 'They can raise the price whenever they like',
    why: 'The price you sign for is not the price you will pay.',
    severity: 'high',
    test: (s) => /\b(?:increas|rais|adjust|chang|revis|modif|amend|updat|var(?:y|ied))\w*/i.test(s) && /\b(?:fees?|prices?|pricing|rates?|charges|tariffs?)\b/i.test(s)
      && AT_WILL.test(s) && !/\b(?:late|overdue|interest|exchange rate)\b/i.test(s)
      && !rx(`\\b${NO}\\b.{0,40}\\b(?:increas|rais|adjust|chang|revis|modif|amend|updat|vary)|\\bYOU may\\b`).test(s)
      && !/\bnot (?:to )?exceed|\bno more than\b|\bcapped\b/i.test(s) && !signedByAll.test(s),
    home: /fee|pric|pay|charge/i,
    rewrite: fixed('Provider may increase the fees only at renewal, by no more than five percent (5%), on sixty (60) days\' written notice.'),
  },
  {
    id: 'unilateral-change',
    title: 'They can rewrite the contract alone',
    why: 'Any protection you negotiate can be removed later without your signature.',
    severity: 'high',
    test: (s) => /\b(?:modif|amend|chang|updat|revis|var(?:y|ied)|alter|replac|supplement)\w*/i.test(s)
      && /\b(?:this (?:agreement|contract)|(?:these|the|its|our) (?:[\w-]+ )?(?:terms|conditions|policies)|any (?:provision|term|part))\b/i.test(s)
      && AT_WILL.test(s) && !signedByAll.test(s) && !mutual.test(s)
      && !rx(`\\b${NO}\\b.{0,40}\\b(?:modif|amend|chang|updat|revis|var(?:y|iation)|alter|replac)|\\bYOU may\\b`).test(s),
    home: /amend|change|general|modif/i,
    rewrite: fixed('This Agreement may be amended only in writing signed by both parties.'),
  },
  {
    id: 'data-for-training',
    title: 'Your data trains their models',
    why: 'Once your data is in a model or a perpetual licence, you cannot take it back.',
    severity: 'high',
    test: (s) => (rx("\\b(?:YOU|users?)(?:'s|')?\\s+(?:[\\w-]+\\s+){0,2}(?:data|content|information|materials|inputs?|files|documents)\\b").test(s)
        || /\b(?:data|content|information|materials|files|documents)\b.{0,80}\b(?:submit|upload|input|provided|enter|stor)/i.test(s))
      && /\b(?:train(?:s|ing)?|machine[- ]learning|artificial intelligence|\bAI\b|fine-tun\w+|perpetual|irrevocable|in perpetuity)\b/i.test(s)
      && !rx(`\\b${NO}\\b.{0,80}\\b(?:use|used|train|permit|allow|licen[cs]e|right|incorporat)`).test(s)
      && !/\btrade secrets?\b|\bconfidentiality\b|\bpersonnel\b|\bemployee/i.test(s),
    only: ['msa', 'agreement'],
    home: /data|content|licen/i,
    rewrite: fixed('Provider may use Customer Data only to provide the Services to Customer, and shall not use it to train machine learning models.'),
  },
  {
    id: 'one-sided-exit',
    title: 'Only they can walk away',
    why: 'They can leave on short notice while you stay locked in.',
    severity: 'medium',
    test: (s) => rx('\\bTHEM\\b(?:(?!\\bYOU (?:may|shall|will)\\b).){0,120}\\b(?:may|right|entitled|reserves?|can)\\b(?:(?!\\bYOU (?:may|shall|will)\\b).){0,120}\\b(?:terminate|end|cancel|discontinue)\\b').test(s)
      && /\b(?:convenience|(?:any|no) reason|any time|without cause)\b/i.test(s)
      && !/\b(?:either|each|both) part(?:y|ies)\b|\b(?:may|can) each\b|\beach may\b/i.test(s)
      && !rx('\\bTHEM\\b.{0,20}\\b(?:may|shall|can|will)\\s?not\\b.{0,30}\\bterminate').test(s)
      && !/\bbreach\b.{0,60}$/i.test(s.replace(/\b(?:whereas|while|but)\b.*$/i, '')),
    home: /terminat/i,
    rewrite: (s) => {
      const simple = rx('^((?:\\d[\\d.]*[.)]?\\s+)?)(?:the\\s+)?THEM\\s+may\\s+(?=terminate)').exec(s);
      if (!simple || /\b(?:whereas|while|but|customer|client|subscriber|licensee|you)\b/i.test(s)) {
        return keepNumber(s, "Either party may terminate this Agreement for convenience on thirty (30) days' written notice.");
      }
      return `${simple[1]}Either party may ${s.slice(simple[0].length)}`.replace(/\b(?:[a-z]+\s*)?\(?\d+\)?\s*days?(?:['\u2019])?/i, "thirty (30) days'");
    },
  },
  {
    id: 'late-fee',
    title: 'Steep late fee',
    why: 'More than 1.5% a month is above 18% a year.',
    severity: 'medium',
    test: (s) => /\b(?:late|overdue|unpaid|past due|not paid|when due|interest|outstanding|delinquent)\b/i.test(s) && monthlyRate(s) > 1.5,
    home: /fee|pay|charge/i,
    rewrite: (s) => s.replace(/(?:[a-z]+(?:\s+and\s+[a-z-]+)?\s+percent\s*)?\(?\d+(?:\.\d+)?\s*(?:%|percent)\)?/i, 'one percent (1%)')
      .replace(/\b(?!one\b)[a-z]+(?:\s+and\s+[a-z-]+)?\s+percent\b(?!\s*\(1%\))/i, 'one percent'),
  },
  {
    id: 'one-sided-indemnity',
    title: 'You cover their legal costs, they do not cover yours',
    why: 'You would pay for claims you did not cause.',
    severity: 'medium',
    test: (s) => rx('\\bYOU\\b(?:(?!\\bTHEM\\b).){0,60}\\b(?:shall|will|agrees?|must|undertakes?)\\b(?:(?!\\bTHEM (?:shall|will)\\b).){0,80}\\b(?:indemnif|hold\\b.{0,40}\\bharmless)').test(s)
      && !mutual.test(s) && !/\bto the extent (?:caused|arising)\b/i.test(s)
      && !rx(`\\bYOU\\b.{0,20}\\b${NO}\\b.{0,30}\\bindemnif`).test(s),
    home: /indemn|liab/i,
    rewrite: fixed('Each party shall indemnify the other against third-party claims arising from its own breach of this Agreement.'),
  },
  {
    id: 'ip-assignment',
    title: 'You hand over your inventions',
    why: 'This gives away ownership of what you build. A confidentiality agreement has no need for it.',
    severity: (_s, kind) => (kind === 'nda' ? 'critical' : 'high'),
    test: (s, kind) => /\b(?:intellectual property|inventions?|improvements?|enhancements?|modifications?|derivative works?|ideas?|right, title|know-how|developments?|discover(?:y|ies)|work product|feedback|suggestions?)\b/i.test(s)
      && (rx('\\b(?:hereby|shall|will|agrees? to|does)\\s+(?:[\\w-]+\\s+){0,2}(?:assign|transfer|convey)|\\bassign(?:s|ed)\\b.{0,20}\\bto\\b|\\bvests?\\b.{0,30}\\bin\\b|\\b(?:owned by|belongs? (?:solely |exclusively )?to|property of)\\s+(?:the\\s+)?THEM|\\bTHEM\\s+(?:shall|will)\\s+(?:[\\w-]+\\s+){0,2}own\\b').test(s)
        || /\bowned by [A-Z]\w+/.test(s))
      && (kind === 'nda' || rx('\\bYOU\\b.{0,60}\\bassign').test(s))
      && !rx(`\\bnothing\\b|\\bremains?\\b|\\bretains?\\b|\\bits own\\b|\\beach party\\b|\\b${NO}\\b.{0,40}\\b(?:assign|transfer|convey|vest|own|right|licen[cs]e)`).test(s),
    home: /intellectual|ownership|assign|propert/i,
    rewrite: fixed('Each party keeps all right, title and interest in its own intellectual property, and nothing in this Agreement assigns any of it.'),
  },
  {
    id: 'residuals',
    title: 'Secrets are free to use once remembered',
    why: 'A residuals clause lets the other side use anything their people can recall, which empties the agreement.',
    severity: 'high',
    test: (s) => /\bresiduals?\b|\bunaided (?:memor|recollect)|\b(?:retain|held|kept|stay)\w*\b.{0,40}\bmemor|\bremember|\brecall/i.test(s)
      && /\b(?:use|using|used|exploit|disclose|free|freely|employ)\b/i.test(s)
      && !rx(`\\b${NO}\\b.{0,50}\\b(?:residual|right|licen[cs]e|use|relieve|free|exploit|disclose)`).test(s),
    only: ['nda', 'agreement'],
    home: /residual/i,
    rewrite: () => '',
  },
  {
    id: 'endless-secrecy',
    title: 'Confidentiality never ends',
    why: 'You would have to track and protect ordinary information for ever.',
    severity: 'medium',
    test: (s) => /\bperpetu|\bindefinite|\bforever\b|\bfor ever\b|\bwithout (?:expiry|expiration|limit (?:in|of) time|limitation (?:in|of|as to) time|time limit)|\bnever expire|\bno expir|\bfor all time\b/i.test(s)
      && /\bconfiden|\bsecre|\bdisclos|\bobligation|\bdut(?:y|ies)\b/i.test(s)
      && !/\btrade secrets?\b/i.test(s) && !rx(`\\b${NO}\\b.{0,40}\\b(?:perpetu|indefinit|forever)`).test(s),
    only: ['nda'],
    home: /term|duration/i,
    rewrite: fixed('The obligations in this Agreement continue for three (3) years after disclosure, and for trade secrets for as long as they remain trade secrets.'),
  },
  {
    id: 'no-hire',
    title: 'A hiring ban inside a confidentiality agreement',
    why: 'It limits who you can employ and has nothing to do with keeping secrets.',
    severity: 'medium',
    test: (s) => /\b(?:shall not|will not|may not|must not|agrees? not to|refrain from|neither party (?:shall|will|may)|prohibited from|undertakes? not to)\b.{0,120}\b(?:solicit|hir(?:e|ing)|recruit|employ|engag(?:e|ing)|entice|poach|offer)\w*\b.{0,100}\b(?:employees?|personnel|staff|contractors?|workers?|team|consultants?|employment|person)\b/i.test(s)
      && !/\bnot (?:be )?(?:restrict|prohibit|prevent|preclude)|\bno non-?solicit|\bis restricted from\b|\bdisclose\b/i.test(s),
    only: ['nda'],
    home: /solicit|hir|employ/i,
    rewrite: () => '',
  },
];
