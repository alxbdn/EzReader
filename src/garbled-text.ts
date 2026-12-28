const NOT_LETTERS = /[\p{Cc}\p{Cn}\ufffd]/gu;
const PRIVATE = /\p{Co}/gu;
const SYMBOLS = /[!"#$%&*+/<=>@\\^_`{|}~]/g;
const LATIN = /\p{Script=Latin}/gu;
const VOWELS = /[aeiouyæœø]/gi;

const MIN_CHARACTERS = 8;
const MIN_LETTERS = 80;
const MOST_NOT_LETTERS = 0.08;
const MOST_PRIVATE = 0.3;
const MOST_SYMBOLS = 0.3;
const FEWEST_VOWELS = 0.2;

const count = (text: string, pattern: RegExp): number => text.match(pattern)?.length ?? 0;

export function isGarbled(raw: string): boolean {
  const text = raw.replace(/\s+/g, "");
  if (text.length < MIN_CHARACTERS) return false;
  const more = (pattern: RegExp, share: number) => count(text, pattern) > text.length * share;
  if (more(NOT_LETTERS, MOST_NOT_LETTERS) || more(PRIVATE, MOST_PRIVATE)) return true;
  if (text.length < MIN_LETTERS) return false;
  if (more(SYMBOLS, MOST_SYMBOLS)) return true;
  const letters = count(text, LATIN);
  return letters >= MIN_LETTERS && count(text.normalize("NFD"), VOWELS) < letters * FEWEST_VOWELS;
}
