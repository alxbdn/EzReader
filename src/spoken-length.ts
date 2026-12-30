import type { ReadingLanguage } from "./reading-language";

const LETTERS_PER_SECOND: Record<ReadingLanguage, number> = { fr: 21, en: 20.5, es: 15.5, de: 17.5, it: 14.5, pt: 14, nl: 15.5 };
const USUAL_PACE = 0.15;
const PACE_KEY = "ezreader.readAloud.pace";

export function listeningSeconds(letters: number, language: ReadingLanguage, speed: number): number {
  return letters / LETTERS_PER_SECOND[language] / speed;
}

export function lettersIn(seconds: number, language: ReadingLanguage, speed: number): number {
  return seconds * LETTERS_PER_SECOND[language] * speed;
}

export function makingSeconds(letters: number, language: ReadingLanguage): number {
  let pace = NaN;
  try { pace = Number(localStorage.getItem(PACE_KEY) ?? NaN); } catch {}
  return listeningSeconds(letters, language, 1) * (pace > 0 ? pace : USUAL_PACE);
}

export function rememberPace(letters: number, language: ReadingLanguage, seconds: number): void {
  try { localStorage.setItem(PACE_KEY, (seconds / listeningSeconds(letters, language, 1)).toFixed(3)); } catch {}
}

export function durationText(seconds: number): string {
  const locale = document.documentElement.lang || "en";
  const part = (value: number, unit: "hour" | "minute" | "second") =>
    new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: "long" }).format(value);
  if (seconds < 55) return part(Math.max(5, Math.ceil(seconds / 5) * 5), "second");
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return part(minutes, "minute");
  const parts = [part(Math.floor(minutes / 60), "hour"), ...(minutes % 60 ? [part(minutes % 60, "minute")] : [])];
  return new Intl.ListFormat(locale, { type: "unit", style: "short" }).format(parts);
}
