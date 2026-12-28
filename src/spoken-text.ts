const NOTE_FIGURES = /(?<=\p{L}{3}|[.,;:!?»”"])[¹²³⁴-⁹⁰]+/gu;
const CITATIONS = /\s?\[\d{1,3}(?:\s?[,;–-]\s?\d{1,3})*\]/gu;
const DOT_LEADERS = /(?:\s*[.·_…]){4,}\s*/gu;

export function spokenText(raw: string): string {
  return raw.replace(/\u00ad/g, "").replace(NOTE_FIGURES, "").replace(CITATIONS, "").replace(DOT_LEADERS, ", ").replace(/\s+/g, " ").trim();
}
