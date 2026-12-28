export interface TextSpan {
  start: number;
  end: number;
}

const SHORT_FORMS: Record<string, readonly string[]> = {
  en: ["mr", "mrs", "ms", "dr", "prof", "st", "vs", "etc", "e.g", "i.e", "no", "vol", "fig", "p", "pp", "chap", "ch", "ed", "jr", "sr", "inc", "ltd"],
  fr: ["m", "mm", "mme", "mlle", "dr", "me", "pr", "st", "ste", "cf", "etc", "p", "pp", "chap", "vol", "fig", "art", "av", "apr", "éd", "ibid", "op", "cit", "n"],
  es: ["sr", "sra", "sres", "srta", "dr", "dra", "d", "dña", "ud", "uds", "p", "pp", "pág", "págs", "cap", "vol", "fig", "art", "núm", "etc", "ej", "av"],
};

const ITEM_NUMBER = /^\s*\(?(?:\d{1,3}|[ivxlcIVXLC]{1,6}|\p{L})[.)]\s*$/u;

const LONGEST_SENTENCE = 420;

function endsWithShortForm(text: string, language: string): boolean {
  const word = /(?:^|[\s(«"'’])([\p{L}.]+)\.\s*$/u.exec(text)?.[1];
  if (!word) return false;
  return (SHORT_FORMS[language] ?? []).includes(word.toLowerCase()) || /^\p{Lu}$/u.test(word);
}

function carriesOn(text: string): boolean {
  return /^[\s»”"')\]]*[\p{Ll},;:]/u.test(text);
}

function trimmed(text: string, start: number, end: number): TextSpan | null {
  while (start < end && /\s/.test(text[start]!)) start++;
  while (end > start && /\s/.test(text[end - 1]!)) end--;
  return end > start && /[\p{L}\p{N}]/u.test(text.slice(start, end)) ? { start, end } : null;
}

function cutLong(text: string, span: TextSpan): TextSpan[] {
  const out: TextSpan[] = [];
  let { start } = span;
  while (span.end - start > LONGEST_SENTENCE) {
    const part = text.slice(start, start + LONGEST_SENTENCE);
    const cut = Math.max(part.lastIndexOf("; "), part.lastIndexOf(": "), part.lastIndexOf(", "));
    const at = cut > LONGEST_SENTENCE / 4 ? cut + 1 : part.lastIndexOf(" ");
    if (at <= 0) break;
    out.push({ start, end: start + at });
    start += at + 1;
  }
  out.push({ start, end: span.end });
  return out;
}

export function splitSentences(text: string, language: string): TextSpan[] {
  const segments = [...new Intl.Segmenter(language, { granularity: "sentence" }).segment(text.replace(/\s/g, " "))];
  const spans: TextSpan[] = [];
  let start = 0;
  segments.forEach(({ index, segment }, i) => {
    const end = index + segment.length;
    const next = segments[i + 1]?.segment ?? "";
    const soFar = text.slice(start, end);
    if (next && (endsWithShortForm(soFar, language) || ITEM_NUMBER.test(soFar) || carriesOn(next))) return;
    const span = trimmed(text, start, end);
    if (span) spans.push(...cutLong(text, span));
    start = end;
  });
  return spans;
}
