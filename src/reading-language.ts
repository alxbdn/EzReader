export const READING_LANGUAGES = ["fr", "en", "es"] as const;
export type ReadingLanguage = (typeof READING_LANGUAGES)[number];

const COMMON_WORDS = {
  fr: ["le", "la", "les", "des", "du", "une", "un", "et", "est", "dans", "que", "qui", "pour", "pas", "sur", "au", "ce", "il", "elle", "avec", "plus", "par", "sont", "vous", "nous"],
  en: ["the", "of", "and", "to", "in", "is", "that", "for", "it", "was", "with", "as", "on", "are", "this", "be", "by", "from", "at", "or", "you", "not", "he", "she", "have"],
  es: ["el", "la", "los", "las", "de", "que", "y", "en", "un", "una", "del", "por", "con", "para", "es", "se", "no", "su", "al", "como", "más", "pero", "lo", "sus", "fue"],
  pt: ["o", "a", "os", "as", "de", "que", "e", "em", "um", "uma", "do", "da", "por", "com", "para", "é", "se", "não", "seu", "ao", "como", "mais", "mas", "dos", "foi"],
  it: ["il", "la", "gli", "le", "di", "che", "e", "in", "un", "una", "del", "per", "con", "è", "si", "non", "suo", "al", "come", "più", "ma", "lo", "della", "sono", "era"],
  de: ["der", "die", "das", "und", "in", "zu", "den", "ist", "nicht", "von", "mit", "ein", "eine", "auf", "für", "sich", "dem", "des", "es", "im", "er", "sie", "wie", "auch", "war"],
  nl: ["de", "het", "een", "en", "van", "in", "is", "dat", "op", "te", "voor", "met", "zijn", "niet", "aan", "er", "om", "ook", "als", "maar", "bij", "hij", "was", "naar", "door"],
  ca: ["el", "la", "els", "les", "de", "que", "i", "en", "un", "una", "del", "per", "amb", "a", "és", "es", "no", "seu", "al", "com", "més", "però", "ho", "dels", "va"],
} as const;

type KnownLanguage = keyof typeof COMMON_WORDS;

const MIN_WORDS = 5;
const MAX_WORDS = 2000;
const MIN_SHARE = 0.12;

export function readingLanguage(code: string | null | undefined): ReadingLanguage | null {
  const primary = code?.trim().toLowerCase().split(/[-_]/)[0];
  return READING_LANGUAGES.find((language) => language === primary) ?? null;
}

export type Guess = ReadingLanguage | "other" | null;

export function guessReadingLanguage(text: string): Guess {
  const words = text.toLowerCase().match(/\p{L}+/gu)?.slice(0, MAX_WORDS) ?? [];
  if (words.length < MIN_WORDS) return null;
  const [best] = (Object.keys(COMMON_WORDS) as KnownLanguage[])
    .map((language) => {
      const common = new Set<string>(COMMON_WORDS[language]);
      return { language, share: words.filter((word) => common.has(word)).length / words.length };
    })
    .sort((a, b) => b.share - a.share);
  if (!best || best.share < MIN_SHARE) return null;
  return READING_LANGUAGES.find((language) => language === best.language) ?? "other";
}

export function documentLanguage(declared: string | null | undefined, sample: string): Guess {
  const guess = guessReadingLanguage(sample);
  if (guess) return guess;
  if (declared?.trim()) return readingLanguage(declared) ?? "other";
  return null;
}
