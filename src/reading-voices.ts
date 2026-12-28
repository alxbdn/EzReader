import { readingLanguage, type ReadingLanguage } from "./reading-language";

export type Voice = "estelle" | "jane";

export const VOICES: Record<ReadingLanguage, Voice> = { fr: "estelle", en: "jane" };

export const VOICE_NAMES: Record<Voice, string> = { estelle: "Estelle", jane: "Jane" };

export const SPEEDS = [1, 1.25, 1.5, 2, 0.75] as const;

const SPEED_KEY = "ezreader.readAloud.speed";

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

export function appReadingLanguage(): ReadingLanguage {
  return readingLanguage(document.documentElement.lang) ?? "en";
}
