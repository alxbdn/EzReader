import { READING_LANGUAGES, readingLanguage, type ReadingLanguage } from "./reading-language";

export const VOICE_NAMES = {
  victoire: "Victoire", arthur: "Arthur", violet: "Violet", oliver: "Oliver", maria: "Maria", pablo: "Pablo", heidi: "Heidi", hans: "Hans",
  bianca: "Bianca", mario: "Mario", cristina: "Cristina", joao: "João", anneke: "Anneke", kees: "Kees",
} as const;

export type Voice = keyof typeof VOICE_NAMES;

export const VOICES: Record<ReadingLanguage, readonly [Voice, Voice]> = {
  fr: ["victoire", "arthur"],
  en: ["violet", "oliver"],
  es: ["maria", "pablo"],
  de: ["heidi", "hans"],
  it: ["bianca", "mario"],
  pt: ["cristina", "joao"],
  nl: ["anneke", "kees"],
};

export const CODE_BLOCK: Record<ReadingLanguage, string> = {
  fr: "Bloc de code.",
  en: "Block of code.",
  es: "Bloque de c\u00f3digo.",
  de: "Codeblock.",
  it: "Blocco di codice.",
  pt: "Bloco de c\u00f3digo.",
  nl: "Codeblok.",
};

const RENAMED: Record<string, Voice> = { alex: "arthur", loic: "arthur", brad: "oliver" };

export interface VoiceChoice {
  language: ReadingLanguage;
  voice: Voice;
  speed: number;
}

export const SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;

const SPEED_KEY = "ezreader.readAloud.speed";
const VOICE_KEY = "ezreader.readAloud.voice";

function load(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

function store(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch {}
}

export function savedSpeed(): number {
  const saved = Number(load(SPEED_KEY));
  return SPEEDS.find((speed) => speed === saved) ?? 1;
}

export function saveSpeed(speed: number): void {
  store(SPEED_KEY, String(speed));
}

export function savedVoice(language: ReadingLanguage): Voice {
  const saved = load(`${VOICE_KEY}.${language}`) ?? "";
  return VOICES[language].find((voice) => voice === (RENAMED[saved] ?? saved)) ?? VOICES[language][0];
}

export function saveVoice(language: ReadingLanguage, voice: Voice): void {
  store(`${VOICE_KEY}.${language}`, voice);
}

export function appReadingLanguage(): ReadingLanguage {
  return readingLanguage(document.documentElement.lang) ?? "en";
}

const locale = (): string => document.documentElement.lang || "en";

export const speedText = (speed: number): string => `${new Intl.NumberFormat(locale()).format(speed)}×`;

export function languageNames(): Map<ReadingLanguage, string> {
  const names = new Intl.DisplayNames([locale()], { type: "language" });
  return new Map(READING_LANGUAGES.map((code): [ReadingLanguage, string] => [code, names.of(code) ?? code])
    .sort(([, a], [, b]) => a.localeCompare(b, locale())));
}

export function spokenLanguages(): string {
  return new Intl.ListFormat(locale(), { type: "conjunction" }).format(languageNames().values());
}
