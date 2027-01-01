import type { AnnotationSession } from "./annotation-session";
import type { RedactAnnotation } from "./models";
import {
  collectDocumentRedactions,
  findLiteralMatches,
  findPatternMatches,
  REDACT_PATTERNS,
  type RedactionTextDoc,
  type RedactPatternKind,
} from "./redact-patterns";

export type RedactTarget = { query: string } | { pattern: RedactPatternKind };
export interface RedactMatches { count: number; marks: RedactAnnotation[] }

const TOLERANCE_PT = 2;

const keyOf = (target: RedactTarget): string =>
  "pattern" in target ? `pattern:${target.pattern}` : `query:${target.query.trim().toLocaleLowerCase()}`;

function sameBox(a: RedactAnnotation, b: RedactAnnotation): boolean {
  return a.page === b.page
    && Math.abs(a.x - b.x) < TOLERANCE_PT && Math.abs(a.y - b.y) < TOLERANCE_PT
    && Math.abs(a.width - b.width) < TOLERANCE_PT && Math.abs(a.height - b.height) < TOLERANCE_PT;
}

export class RedactFinder {
  private found = new WeakMap<RedactionTextDoc, Map<string, Promise<RedactMatches>>>();
  private known = new WeakMap<RedactionTextDoc, Map<RedactPatternKind, RedactMatches>>();

  constructor(
    private readonly session: Pick<AnnotationSession, "forPage" | "change" | "add" | "remove">,
    private readonly document: () => RedactionTextDoc | null,
  ) {}

  async matches(target: RedactTarget): Promise<RedactMatches> {
    const doc = this.document();
    if (!doc) return { count: 0, marks: [] };
    let searches = this.found.get(doc);
    if (!searches) this.found.set(doc, (searches = new Map()));
    const key = keyOf(target);
    let search = searches.get(key);
    if (!search) {
      search = this.collect(doc, target);
      searches.set(key, search);
      search.catch(() => searches.delete(key));
    }
    const found = await search;
    if ("pattern" in target) {
      const patterns = this.known.get(doc) ?? new Map<RedactPatternKind, RedactMatches>();
      this.known.set(doc, patterns.set(target.pattern, found));
    }
    return found;
  }

  isHidden({ marks }: RedactMatches): boolean {
    return marks.length > 0 && marks.every((mark) => this.covering(mark).length > 0);
  }

  get hiddenPatterns(): Set<RedactPatternKind> {
    const doc = this.document();
    const patterns = doc && this.known.get(doc);
    return new Set(REDACT_PATTERNS.filter((kind) => {
      const found = patterns?.get(kind);
      return !!found && this.isHidden(found);
    }));
  }

  hide({ marks }: RedactMatches): RedactAnnotation[] {
    const fresh = marks.filter((mark) => this.covering(mark).length === 0).map((mark) => ({ ...mark }));
    if (fresh.length > 0) this.session.change(() => fresh.forEach((mark) => this.session.add(mark)));
    return fresh;
  }

  show({ marks }: RedactMatches): RedactAnnotation[] {
    const shown = [...new Set(marks.flatMap((mark) => this.covering(mark)))];
    if (shown.length > 0) this.session.change(() => shown.forEach((mark) => this.session.remove(mark)));
    return shown;
  }

  private async collect(doc: RedactionTextDoc, target: RedactTarget): Promise<RedactMatches> {
    let count = 0;
    const marks = await collectDocumentRedactions(doc, (text) => {
      const matches = "pattern" in target ? findPatternMatches(text, target.pattern) : findLiteralMatches(text, target.query);
      count += matches.length;
      return matches;
    });
    return { count, marks };
  }

  private covering(mark: RedactAnnotation): RedactAnnotation[] {
    return this.session.forPage(mark.page)
      .filter((a): a is RedactAnnotation => a.kind === "redact" && sameBox(a, mark));
  }
}
