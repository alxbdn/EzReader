const MAX_MATCHES = 1000;

export interface MatchCount {
  index: number;
  total: number;
}

export const MATCH_CSS = `
::highlight(ez-hit) { background-color: #fde68a; color: inherit; }
::highlight(ez-hit-on) { background-color: #fb923c; color: inherit; }
`;

export class TextMatches {
  private doc: Document | null = null;
  private matches: Range[] = [];
  private index = -1;

  constructor(private readonly reveal: (match: Range) => void) {}

  attach(doc: Document | null): void {
    this.doc = doc;
    this.matches = [];
    this.index = -1;
  }

  find(query: string, isNext: (match: Range) => boolean): MatchCount {
    this.matches = query ? this.collect(query.toLocaleLowerCase()) : [];
    this.index = -1;
    if (this.matches.length === 0) {
      this.paint();
      return { index: -1, total: 0 };
    }
    return this.select(Math.max(0, this.matches.findIndex(isNext)));
  }

  step(dir: 1 | -1): MatchCount {
    const total = this.matches.length;
    return total === 0 ? { index: -1, total } : this.select((this.index + dir + total) % total);
  }

  private collect(needle: string): Range[] {
    const found: Range[] = [];
    const d = this.doc;
    if (!d) return found;
    const walker = d.createTreeWalker(d.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node && found.length < MAX_MATCHES; node = walker.nextNode()) {
      const hay = (node.nodeValue ?? "").toLocaleLowerCase();
      for (let i = hay.indexOf(needle); i >= 0 && found.length < MAX_MATCHES; i = hay.indexOf(needle, i + needle.length)) {
        const r = d.createRange();
        r.setStart(node, i);
        r.setEnd(node, i + needle.length);
        found.push(r);
      }
    }
    return found;
  }

  private select(index: number): MatchCount {
    this.index = index;
    this.paint();
    this.reveal(this.matches[index]!);
    return { index, total: this.matches.length };
  }

  private paint(): void {
    const w = this.doc?.defaultView as (Window & typeof globalThis & { Highlight?: typeof Highlight }) | null | undefined;
    const registry = w?.CSS?.highlights;
    if (!w?.Highlight || !registry) return;
    registry.delete("ez-hit");
    registry.delete("ez-hit-on");
    if (this.matches.length === 0) return;
    registry.set("ez-hit", new w.Highlight(...this.matches.filter((_, i) => i !== this.index)));
    const on = this.matches[this.index];
    if (on) registry.set("ez-hit-on", new w.Highlight(on));
  }
}
