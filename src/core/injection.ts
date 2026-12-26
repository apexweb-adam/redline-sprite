/**
 * Flags text that talks to software instead of to a reader. This is a warning for the person,
 * not the defence: the defence is that no key exists in the VM for an instruction to reach.
 */
export interface InjectionHit { quote: string; signals: string[] }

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

/** The first HTML comment. A regular expression here takes minutes on a file full of openings. */
function firstComment(text: string): string | null {
  const start = text.indexOf('<!--');
  const end = start < 0 ? -1 : text.indexOf('-->', start + 4);
  return end < 0 ? null : text.slice(start, end + 3);
}

export function findInjection(text: string): InjectionHit | null {
  const hidden = (text.match(HIDDEN)?.length ?? 0) > 0;
  const plain = text.normalize('NFKC').replace(HIDDEN, '');
  const signals = SIGNALS.filter(([, pattern]) => pattern.test(plain)).map(([name]) => name);
  // A single stray zero-width character is common in exported documents. A run of them is not.
  if (hidden && (text.match(HIDDEN)!.length >= 4)) signals.push('hidden');
  if ((firstComment(plain)?.slice(4, -3).trim().length ?? 0) > 20) signals.push('comment');
  if (!signals.some((s) => STRONG.has(s)) && signals.length < 2) return null;
  return { quote: firstComment(text) ?? text, signals };
}
