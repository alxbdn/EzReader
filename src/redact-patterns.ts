import type { RedactAnnotation } from "./models";

export type RedactPatternKind = "email" | "phone" | "iban" | "card" | "id";

export const REDACT_PATTERNS: readonly RedactPatternKind[] = ["email", "phone", "iban", "card", "id"];

export interface TextMatch {
  start: number;
  end: number;
  match: string;
}

export interface PageTextSpan {
  str: string;
  transform: readonly number[];
  width: number;
  height: number;
  hasEOL?: boolean;
}

export interface RedactionTextDoc {
  numPages: number;
  getPage(pageNum: number): Promise<{ getTextContent(): Promise<{ items: readonly unknown[] }> }>;
}

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const IBAN_RE = /\b[A-Z]{2}\d{2}(?:[ \t-]?[A-Z0-9]){11,30}\b/gi;
const CARD_RE = /(?<!\d)(?:\d[ \t-]?){13,19}(?!\d)/g;
const PHONE_RE = /(?<![\d\w])(?:\+\d{1,3}[ \t.-]?(?:\(0?\d{1,4}\)|\d{1,4})(?:[ \t.-]?\d{2,4}){2,4}|\(\d{2,4}\)[ \t.-]?\d{3,4}[ \t.-]?\d{3,4}|0\d(?:[ \t.-]?\d{2}){4}|\d{3}[ \t.-]\d{3}[ \t.-]\d{4})(?![\d\w])/g;
const NIR_RE = /\b[12][ \t.-]?\d{2}[ \t.-]?\d{2}[ \t.-]?(?:2[ABab]|\d{2})[ \t.-]?\d{3}[ \t.-]?\d{3}[ \t.-]?\d{2}\b/g;
const SSN_RE = /\b\d{3}[- ]\d{2}[- ]\d{4}\b/g;
const DATE_LIKE_RE = /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$|^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/;

export function isValidIban(raw: string): boolean {
  const clean = raw.replace(/[\s-]+/g, "").toUpperCase();
  if (clean.length < 15 || clean.length > 34) return false;
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(clean)) return false;
  const rearranged = clean.slice(4) + clean.slice(0, 4);
  let rem = 0;
  for (let i = 0; i < rearranged.length; i++) {
    const code = rearranged.charCodeAt(i);
    if (code >= 48 && code <= 57) {
      rem = (rem * 10 + (code - 48)) % 97;
    } else if (code >= 65 && code <= 90) {
      const val = code - 55;
      rem = (rem * 100 + val) % 97;
    } else {
      return false;
    }
  }
  return rem === 1;
}

export function isValidLuhn(raw: string): boolean {
  const digits = raw.replace(/[\s-]+/g, "");
  if (!/^\d{13,19}$/.test(digits)) return false;
  if (/^(\d)\1+$/.test(digits)) return false;
  let sum = 0;
  let dbl = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (dbl) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}

export function isValidFrenchNir(raw: string): boolean {
  const clean = raw.replace(/[\s.-]+/g, "").toUpperCase();
  if (clean.length !== 15) return false;
  if (!/^[12]\d{2}(?:0[1-9]|1[0-2]|[2-9]\d)(?:2[AB]|\d{2})\d{8}$/.test(clean)) return false;
  const baseStr = clean.slice(0, 13).replace("2A", "19").replace("2B", "18");
  const key = Number.parseInt(clean.slice(13), 10);
  if (!Number.isFinite(key) || key < 1 || key > 97) return false;
  let rem = 0;
  for (let i = 0; i < baseStr.length; i++) {
    rem = (rem * 10 + (baseStr.charCodeAt(i) - 48)) % 97;
  }
  return 97 - rem === key;
}

export function isValidUsSsn(raw: string): boolean {
  const digits = raw.replace(/[\s-]+/g, "");
  if (!/^\d{9}$/.test(digits)) return false;
  const area = Number.parseInt(digits.slice(0, 3), 10);
  const group = Number.parseInt(digits.slice(3, 5), 10);
  const serial = Number.parseInt(digits.slice(5, 9), 10);
  if (area === 0 || area === 666 || area >= 900) return false;
  if (group === 0 || serial === 0) return false;
  return true;
}

function collectRegex(text: string, re: RegExp, accept?: (s: string) => boolean): TextMatch[] {
  const out: TextMatch[] = [];
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const raw = m[0];
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const lead = raw.indexOf(trimmed);
    if (accept && !accept(trimmed)) continue;
    out.push({ start: m.index + lead, end: m.index + lead + trimmed.length, match: trimmed });
  }
  return out;
}

function isPlausiblePhone(raw: string): boolean {
  if (DATE_LIKE_RE.test(raw)) return false;
  if (/^\d{3}[-\s]\d{2}[-\s]\d{4}$/.test(raw)) return false;
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 9 || digits.length > 15) return false;
  if (!raw.startsWith("+") && !/[(\s.-]/.test(raw)) return false;
  if (digits.length >= 13 && isValidLuhn(digits)) return false;
  return true;
}

export function findPatternMatches(text: string, kind: RedactPatternKind): TextMatch[] {
  switch (kind) {
    case "email":
      return collectRegex(text, EMAIL_RE);
    case "iban":
      return collectRegex(text, IBAN_RE, isValidIban);
    case "card":
      return collectRegex(text, CARD_RE, isValidLuhn);
    case "phone":
      return collectRegex(text, PHONE_RE, isPlausiblePhone);
    case "id": {
      const hits = [
        ...collectRegex(text, NIR_RE, isValidFrenchNir),
        ...collectRegex(text, SSN_RE, isValidUsSsn),
      ];
      hits.sort((a, b) => a.start - b.start || b.end - a.end);
      const deduped: TextMatch[] = [];
      for (const h of hits) {
        const prev = deduped[deduped.length - 1];
        if (prev && h.start < prev.end) continue;
        deduped.push(h);
      }
      return deduped;
    }
  }
}

export function findLiteralMatches(text: string, query: string): TextMatch[] {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const hay = text.toLocaleLowerCase();
  const needle = trimmed.toLocaleLowerCase();
  if (hay.length !== text.length) {
    const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return collectRegex(text, new RegExp(escaped, "gi"));
  }
  const out: TextMatch[] = [];
  let at = hay.indexOf(needle);
  while (at !== -1) {
    out.push({ start: at, end: at + needle.length, match: text.slice(at, at + needle.length) });
    at = hay.indexOf(needle, at + needle.length);
  }
  return out;
}

interface PlacedSpan {
  item: PageTextSpan;
  start: number;
  end: number;
}

function spanHeight(item: PageTextSpan): number {
  const t = item.transform;
  const h = Math.max(
    item.height || 0,
    t.length >= 4 ? Math.hypot(t[2], t[3]) : 0,
    t.length >= 2 ? Math.hypot(t[0], t[1]) : 0,
  );
  return h > 0.5 ? h : 10;
}

function isPageTextSpan(v: unknown): v is PageTextSpan {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return typeof o["str"] === "string" && Array.isArray(o["transform"]) && typeof o["width"] === "number";
}

export function collectPageRedactionRects(
  page: number,
  items: readonly PageTextSpan[],
  findMatches: (text: string) => TextMatch[],
): RedactAnnotation[] {
  const placed: PlacedSpan[] = [];
  let joined = "";
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (i > 0 && joined.length > 0) {
      const prev = items[i - 1];
      const prevEndsSpace = /\s$/.test(joined);
      const currStartsSpace = /^\s/.test(item.str);
      if (prev.hasEOL) {
        if (!joined.endsWith("\n")) joined += "\n";
      } else if (!prevEndsSpace && !currStartsSpace && item.str.length > 0) {
        joined += " ";
      }
    }
    const start = joined.length;
    joined += item.str;
    const end = joined.length;
    if (end > start) placed.push({ item, start, end });
  }
  if (!joined) return [];

  const matches = findMatches(joined);
  if (matches.length === 0) return [];

  const results: RedactAnnotation[] = [];
  for (const m of matches) {
    const boxes: { x: number; y: number; width: number; height: number }[] = [];
    for (const span of placed) {
      if (span.end <= m.start) continue;
      if (span.start >= m.end) break;
      const len = span.end - span.start;
      const subStart = Math.max(0, m.start - span.start);
      const subEnd = Math.min(len, m.end - span.start);
      if (subEnd <= subStart) continue;

      const x0 = span.item.transform[4] ?? 0;
      const y0 = span.item.transform[5] ?? 0;
      const totalW = Math.max(span.item.width, len * 4);
      const h = spanHeight(span.item);
      const rx = x0 + (totalW * subStart) / len;
      const rw = Math.max(2, (totalW * (subEnd - subStart)) / len);
      const next = {
        x: rx - 1,
        y: y0 - h * 0.25,
        width: rw + 2,
        height: h * 1.25,
      };

      const prev = boxes[boxes.length - 1];
      if (prev && Math.abs(prev.y - next.y) <= Math.max(prev.height, next.height) * 0.45 && next.x <= prev.x + prev.width + h * 1.5) {
        const right = Math.max(prev.x + prev.width, next.x + next.width);
        const top = Math.max(prev.y + prev.height, next.y + next.height);
        prev.x = Math.min(prev.x, next.x);
        prev.y = Math.min(prev.y, next.y);
        prev.width = right - prev.x;
        prev.height = top - prev.y;
      } else {
        boxes.push(next);
      }
    }
    for (const box of boxes) {
      results.push({
        kind: "redact",
        page,
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
        text: m.match,
      });
    }
  }
  return results;
}

export async function collectDocumentRedactions(
  doc: RedactionTextDoc,
  findMatches: (text: string) => TextMatch[],
): Promise<RedactAnnotation[]> {
  const out: RedactAnnotation[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const spans = tc.items.filter(isPageTextSpan);
    out.push(...collectPageRedactionRects(p, spans, findMatches));
  }
  return out;
}
