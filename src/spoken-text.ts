import { mendLetters } from "./mend-letters";

const NOTE_FIGURES = /(?<=\p{L}{3}|[.,;:!?»”"])[¹²³⁴-⁹⁰]+/gu;
const CITATIONS = /\s?\[\d{1,3}(?:\s?[,;–-]\s?\d{1,3})*\]/gu;
const DOT_LEADERS = /(?:\s*[.·_…]){4,}\s*/gu;
const LONG_PAUSE = /(?<=\p{L})\.{4,6}(?=\s+\P{N}|$)/gu;
const ORNAMENTS = /[+*=_~#•·■◆/|-]{3,}/gu;
const SPACED_WORD = /(?<!\p{L} ?)\p{L}(?: \p{L}){3,}(?! ?\p{L})/gu;
const RAISED = "⁰¹²³⁴⁵⁶⁷⁸⁹";

export function raisedFigures(text: string): string {
  return text.replace(/\d/g, (figure) => RAISED[Number(figure)]!);
}

export function spokenText(raw: string): string {
  return mendLetters(raw)
    .replace(/\u00ad/g, "")
    .replace(NOTE_FIGURES, "")
    .replace(CITATIONS, "")
    .replace(LONG_PAUSE, "...")
    .replace(DOT_LEADERS, ", ")
    .replace(ORNAMENTS, " ")
    .replace(SPACED_WORD, (word) => word.replaceAll(" ", ""))
    .replace(/\s+/g, " ")
    .trim();
}
