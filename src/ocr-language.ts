import type { Recognizer } from "./live-text";
import type { OcrLanguage } from "./ocr-modal";
import { guessReadingLanguage, readingLanguage } from "./reading-language";

export function recognizeInItsLanguage(
  recognize: Recognizer,
  languages: () => Promise<readonly OcrLanguage[]>,
): Recognizer {
  let known: Promise<readonly OcrLanguage[]> | null = null;
  let last: { asked: string; tag: string } | null = null;
  return async (picture, asked) => {
    const first = last?.asked === asked ? last.tag : asked;
    const found = await recognize(picture, first);
    const guess = guessReadingLanguage(found.text);
    if (!guess || guess === readingLanguage(found.language)) return found;
    known ??= languages().catch(() => []);
    const better = guess === "other" ? asked : (await known).find(({ tag }) => readingLanguage(tag) === guess)?.tag;
    if (better === undefined || better === first) return found;
    const again = await recognize(picture, better).catch(() => null);
    if (!again) return found;
    last = { asked, tag: better };
    return again;
  };
}
