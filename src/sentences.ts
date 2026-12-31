import { primaryCode } from "./reading-language";

export interface TextSpan {
  start: number;
  end: number;
}

const SHORT_FORMS: Record<string, readonly string[]> = {
  en: ["mr", "mrs", "ms", "dr", "prof", "st", "vs", "etc", "e.g", "i.e", "no", "vol", "fig", "p", "pp", "chap", "ch", "ed", "jr", "sr", "inc", "ltd"],
  fr: ["m", "mm", "mme", "mlle", "dr", "me", "pr", "st", "ste", "cf", "etc", "p", "pp", "chap", "vol", "fig", "art", "av", "apr", "éd", "ibid", "op", "cit", "n", "ex", "env", "tél", "vit", "réf"],
  es: ["sr", "sra", "srta", "sres", "dr", "dra", "d", "dña", "ud", "uds", "vd", "vds", "prof", "pág", "págs", "p", "pp", "cap", "art", "vol", "fig", "núm", "nro", "n", "av", "avda", "aprox", "cf", "tel", "a.c", "d.c", "p.ej", "ee.uu"],
  de: ["hr", "hrn", "fr", "dr", "prof", "st", "nr", "s", "kap", "abb", "bd", "art", "abs", "vgl", "bzw", "ca", "ggf", "evtl", "inkl", "z.b", "d.h", "u.a", "o.ä", "i.d.r", "chr", "v.chr", "n.chr", "tel", "str", "geb", "gest", "hrsg", "mio", "mrd"],
  it: ["sig", "sigg", "sig.ra", "sig.na", "dott", "dott.ssa", "dr", "prof", "prof.ssa", "avv", "ing", "arch", "on", "pag", "pagg", "p", "pp", "cap", "art", "vol", "fig", "n", "cfr", "ca", "es", "tel", "a.c", "d.c"],
  pt: ["sr", "sra", "srs", "dr", "dra", "prof", "profa", "d", "pág", "págs", "p", "pp", "cap", "art", "vol", "fig", "n", "av", "séc", "aprox", "cf", "tel", "ex", "p.ex", "a.c", "d.c"],
  nl: ["dhr", "mevr", "mw", "dr", "prof", "ir", "mr", "drs", "ing", "st", "blz", "p", "pp", "hfdst", "art", "afb", "nr", "ca", "incl", "excl", "evt", "resp", "bijv", "bv", "d.w.z", "o.a", "m.b.t", "t.o.v", "chr", "v.chr", "n.chr", "tel"],
};

const LETTERS_ARE_SHORT_FORMS = ["es", "de", "it", "pt", "nl"];
const GERMAN_RANK = /(?:^|[\s(])(?:am|vom|zum|bis|ab|seit|der|die|das|den|dem|des|im|ihr|ihre|ihren|sein|seine|seinen|jede[rns]?)\s+\d{1,3}\.\s*$/iu;
const GERMAN_AFTER_RANK = /^\s*(?:Jan|Feb|März|Mär|Apr|Mai|Jun|Jul|Aug|Sep|Okt|Nov|Dez|Jahrhundert|Jh\b|Jahrtausend|Kapitel|Auflage|Klasse)/u;

const ITEM_NUMBER = /^\s*\(?(?:\d{1,3}(?:\.\d{1,3})*|[ivxlcIVXLC]{1,6}|\p{L})[.)]\s*$/u;

const LONGEST_SENTENCE = 420;

function endsWithShortForm(text: string, language: string): boolean {
  const word = /(?:^|[\s(«"'’])([\p{L}.]+)\.\s*$/u.exec(text)?.[1];
  if (!word) return false;
  const code = primaryCode(language);
  if (/^\p{Lu}$/u.test(word) || (/^\p{L}$/u.test(word) && LETTERS_ARE_SHORT_FORMS.includes(code))) return true;
  return (SHORT_FORMS[code] ?? []).includes(word.toLowerCase());
}

function isGermanRank(text: string, next: string, language: string): boolean {
  if (primaryCode(language) !== "de") return false;
  return GERMAN_RANK.test(text) || (/(?:^|[\s(–-])\d{1,3}\.\s*$/u.test(text) && GERMAN_AFTER_RANK.test(next));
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
    if (next && (endsWithShortForm(soFar, language) || ITEM_NUMBER.test(soFar) || isGermanRank(soFar, next, language) || carriesOn(next))) return;
    const span = trimmed(text, start, end);
    if (span) spans.push(...cutLong(text, span));
    start = end;
  });
  return spans;
}
