import { LanguagePicker, type LanguageChoice, type LanguageChoices } from "./language-picker";
import { READING_LANGUAGES, readingLanguage, type ReadingLanguage } from "./reading-language";

export function readingChoice(code: ReadingLanguage): LanguageChoice<ReadingLanguage> {
  const name = new Intl.DisplayNames([code], { type: "language" }).of(code) ?? code;
  return { code, name: name.charAt(0).toLocaleUpperCase() + name.slice(1) };
}

function readingChoices(): LanguageChoices<ReadingLanguage> {
  const own = readingLanguage(document.documentElement.lang);
  return {
    first: own && readingChoice(own),
    others: READING_LANGUAGES.filter((code) => code !== own).map(readingChoice).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

export function readingLanguagePicker(room: () => HTMLElement, picked: (language: ReadingLanguage) => void): LanguagePicker<ReadingLanguage> {
  return new LanguagePicker(room, readingChoices, picked);
}
