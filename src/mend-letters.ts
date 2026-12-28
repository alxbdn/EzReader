const GLYPH_NUMBERS: Record<string, string> = {
  "\u019e": "tf", "\u019f": "ti", "\u01a2": "tî", "\u01a3": "tï", "\u01a9": "tt", "\u01aa": "ttf", "\u01ab": "tti", "\u01ae": "ttî",
};
const ACCENTS: Record<string, string> = { "´": "\u0301", "`": "\u0300", "¨": "\u0308", "ˆ": "\u0302", "¸": "\u0327" };

const BROKEN = /[\u019e\u019f\u01a2\u01a3\u01a9\u01aa\u01ab\u01ae]/g;
const BROKEN_FT = /(?<=\p{Ll})\u014c/gu;
const JOINED = /[\ufb00-\ufb06\u2160-\u217f]/g;
const LOOSE_ACCENT = /(?<!(?<!\p{L})(?:[ldjcnmst]|qu))([´¨ˆ¸]) ?([aeiouyc\u0131])/giu;
const LOOSE_GRAVE = /(?<=\p{L}\p{L})`([aeu])|(?<=^|\s)`([aà])(?=\s)/giu;

export function mendLetters(text: string): string {
  return text
    .replace(BROKEN, (c) => GLYPH_NUMBERS[c]!)
    .replace(BROKEN_FT, "ft")
    .replace(JOINED, (c) => c.normalize("NFKC"))
    .replace(LOOSE_ACCENT, (_, accent: string, letter: string) => (letter === "ı" ? "i" : letter) + ACCENTS[accent]!)
    .replace(LOOSE_GRAVE, (_, inside: string | undefined, alone: string) => (inside ?? alone) + ACCENTS["`"]!)
    .normalize("NFC");
}
