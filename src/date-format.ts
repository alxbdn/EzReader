export const DATE_FORMATS = ["YYYY-MM-DD", "DD/MM/YYYY", "MM/DD/YYYY", "DD.MM.YYYY", "long"] as const;

export type DateFormat = (typeof DATE_FORMATS)[number];

export const DEFAULT_DATE_FORMAT: DateFormat = "YYYY-MM-DD";

export function isDateFormat(value: unknown): value is DateFormat {
  return typeof value === "string" && (DATE_FORMATS as readonly string[]).includes(value);
}

export function formatDate(date: Date, format: DateFormat, language?: string): string {
  if (format === "long") return new Intl.DateTimeFormat(language || undefined, { dateStyle: "long" }).format(date);
  const parts: Record<string, string> = {
    YYYY: String(date.getFullYear()).padStart(4, "0"),
    MM: String(date.getMonth() + 1).padStart(2, "0"),
    DD: String(date.getDate()).padStart(2, "0"),
  };
  return format.replace(/YYYY|MM|DD/g, (token) => parts[token]!);
}

export function dateFormatLabel(format: DateFormat, language: string | undefined, today: Date = new Date()): string {
  const example = formatDate(today, format, language);
  return format === "long" ? example : `${format} · ${example}`;
}
