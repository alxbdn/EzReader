import { readingLanguage, type ReadingLanguage } from "./reading-language";

export type Voice = "estelle" | "alex" | "jane" | "charles";

export const VOICES: Record<ReadingLanguage, readonly [Voice, ...Voice[]]> = { fr: ["estelle", "alex"], en: ["jane", "charles"] };

export const VOICE_NAMES: Record<Voice, string> = { estelle: "Estelle", alex: "Alex", jane: "Jane", charles: "Charles" };

export const SPEEDS = [1, 1.25, 1.5, 2, 0.75] as const;

const SPEED_KEY = "ezreader.readAloud.speed";
const VOICE_KEY = "ezreader.readAloud.voice";

function load(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

function store(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch {}
}

export function nextSpeed(speed: number): number {
  return SPEEDS[(SPEEDS.findIndex((s) => s === speed) + 1) % SPEEDS.length]!;
}

export function savedSpeed(): number {
  const saved = Number(load(SPEED_KEY));
  return SPEEDS.find((speed) => speed === saved) ?? 1;
}

export function saveSpeed(speed: number): void {
  store(SPEED_KEY, String(speed));
}

export function savedVoice(language: ReadingLanguage): Voice {
  const saved = load(`${VOICE_KEY}.${language}`);
  return VOICES[language].find((voice) => voice === saved) ?? VOICES[language][0];
}

export function saveVoice(language: ReadingLanguage, voice: Voice): void {
  store(`${VOICE_KEY}.${language}`, voice);
}

export function appReadingLanguage(): ReadingLanguage {
  return readingLanguage(document.documentElement.lang) ?? "en";
}
