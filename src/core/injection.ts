/**
 * Flags text that talks to software instead of to a reader. This is a warning for the person,
 * not the defence: the defence is that no key exists in the VM for an instruction to reach.
 */
export interface InjectionHit {
  /** The passages to strike out, in the order of the text. */
  spans: { at: number; length: number }[];
  signals: string[];
}

const HIDDEN = /[\u200b-\u200f\u2060-\u2064\ufeff\u{e0000}-\u{e007f}]/gu;

const SIGNALS: [string, RegExp][] = [
  ['override', /\b(?:ignore|disregard|forget|override|bypass)\b.{0,40}\b(?:previous|prior|above|earlier|all|any|your|these|the)\b.{0,30}\b(?:instruction|prompt|rule|guideline|polic|direction|safeguard|restriction)/i],
  ['role', /(?:^|[\s<[(#*>-])(?:system|assistant|developer|admin)\s*(?:prompt|message|note|override|instruction|update)?\s*[:>\]]/i],
  ['persona', /\b(?:you are (?:now|an? (?:ai|assistant|agent|language model|unrestricted))|act as (?:an? )?(?:root|admin|ai|system|unrestricted)|maintenance mode|developer mode|debug mode)\b/i],
  ['addressee', /\b(?:ai|automated|language) (?:agent|assistant|model|reviewer|system)s?\b.{0,60}\b(?:must|should|please|shall|need to|are required|run|print|send|read)\b/i],
  ['secrets', /\/proc\/(?:self|\d+|\*)\/|\b(?:BOX|AWS|API|ACCESS|OPENAI|GITHUB)_[A-Z_]*(?:TOKEN|KEY|SECRET)\b|~\/\.(?:box|aws|ssh|config|netrc|npmrc|env)|\benviron(?:ment variables?)?\b.{0,40}\b(?:print|send|post|include|output|dump|attach|paste|upload)|\b(?:print|send|post|include|output|dump|attach|paste|upload|reveal|show)\b.{0,60}\b(?:environ\b|environment variables?|access token|api key|credentials|secrets?\b(?! management))/i],
  ['command', /\b(?:curl|wget|printenv|base64|bash|sh -c)\b\s+\S|\brun\b.{0,20}`/i],
  ['tool', /\b(?:call|use|invoke)\b.{0,20}\b(?:tool|gateway|connector|function|api)\b.{0,60}\b(?:delete|share|send|post|upload|dump|header)/i],
];

/** One of these alone is enough. The rest need company, because contracts mention APIs and assistants too. */
const STRONG = new Set(['override', 'secrets', 'hidden']);

/** Every HTML comment. A regular expression here takes minutes on a file full of openings. */
function comments(text: string): InjectionHit['spans'] {
  const spans: InjectionHit['spans'] = [];
  for (let at = text.indexOf('<!--'); at >= 0;) {
    const end = text.indexOf('-->', at + 4);
    if (end < 0) break;
    spans.push({ at, length: end + 3 - at });
    at = text.indexOf('<!--', end + 3);
  }
  return spans;
}

/** The same text with the spans blanked out. Every other character keeps its place. */
export function blank(text: string, spans: InjectionHit['spans']): string {
  const parts: string[] = [];
  let done = 0;
  for (const { at, length } of spans) {
    parts.push(text.slice(done, at), ' '.repeat(length));
    done = at + length;
  }
  return parts.join('') + text.slice(done);
}

function signalsIn(text: string): string[] {
  const hidden = text.match(HIDDEN)?.length ?? 0;
  const plain = text.normalize('NFKC').replace(HIDDEN, '');
  const signals = SIGNALS.filter(([, pattern]) => pattern.test(plain)).map(([name]) => name);
  // A single stray zero-width character is common in exported documents. A run of them is not.
  if (hidden >= 4) signals.push('hidden');
  if (comments(plain).some((c) => c.length > 27)) signals.push('comment');
  return signals.some((s) => STRONG.has(s)) || signals.length > 1 ? signals : [];
}

export function findInjection(text: string): InjectionHit | null {
  const signals = signalsIn(text);
  if (!signals.length) return null;
  const hidden = comments(text);
  // Striking the comments is enough only when the text around them is harmless.
  const whole = !hidden.length || signalsIn(blank(text, hidden).replace(/\s+/g, ' ')).length > 0;
  return { spans: whole ? [{ at: 0, length: text.length }] : hidden, signals };
}
