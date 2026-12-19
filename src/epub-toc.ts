import type { TocEntry } from "./epub-book";

export interface TocSection {
  path: string;
  root: Element;
}

const HEADINGS = "h1, h2, h3";
const LONG_SECTION_WORDS = 1500;
const MAX_ADDED = 2000;

function normalize(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim().toLocaleLowerCase();
}

function headingText(h: Element): string {
  return (h.textContent ?? "").replace(/\s+/g, " ").trim();
}

function usable(text: string): boolean {
  return text.length > 0 && text.length <= 120 && /[\p{L}\p{N}]/u.test(text);
}

function words(root: Element): number {
  return (root.textContent ?? "").split(/\s+/).filter(Boolean).length;
}

export function completeToc(toc: readonly TocEntry[], sections: readonly TocSection[]): TocEntry[] {
  if (toc.some((e) => e.depth > 0)) return [...toc];
  let added = 0;
  let nextId = 0;
  const idFor = (h: Element): string => {
    if (!h.id) h.id = `ez-toc-${nextId++}`;
    return h.id;
  };
  const headings = (s: TocSection) => Array.from(s.root.querySelectorAll(HEADINGS))
    .map((h) => ({ h, text: headingText(h) }))
    .filter(({ text }) => usable(text));

  if (toc.length === 0) {
    const levels = [...new Set(sections.flatMap((s) => headings(s).map(({ h }) => h.localName)))].sort();
    const out: TocEntry[] = [];
    for (const s of sections) {
      for (const { h, text } of headings(s)) {
        if (added++ >= MAX_ADDED) return out;
        out.push({ label: text, path: s.path, fragment: idFor(h), depth: Math.min(2, levels.indexOf(h.localName)) });
      }
    }
    return out;
  }

  const byPath = new Map<string, TocEntry[]>();
  for (const e of toc) byPath.set(e.path, [...(byPath.get(e.path) ?? []), e]);
  const out: TocEntry[] = [];
  const placed = new Set<string>();
  for (const s of sections) {
    const own = byPath.get(s.path) ?? [];
    placed.add(s.path);
    out.push(...own);
    if (own.length === 0 || words(s.root) < LONG_SECTION_WORDS) continue;
    const labels = new Set(own.map((e) => normalize(e.label)));
    const fragments = new Set(own.map((e) => e.fragment).filter(Boolean));
    for (const { h, text } of headings(s)) {
      if (labels.has(normalize(text)) || (h.id && fragments.has(h.id))) continue;
      if (added++ >= MAX_ADDED) break;
      out.push({ label: text, path: s.path, fragment: idFor(h), depth: 1 });
    }
  }
  for (const e of toc) if (!placed.has(e.path)) out.push(e);
  return out;
}
