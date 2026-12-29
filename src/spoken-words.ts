export interface Span {
  start: number;
  end: number;
}

const FARTHEST_WORD = 60;

function writtenWord(raw: string, from: number): Span | null {
  const found = /\S+/.exec(raw.slice(from));
  return found ? { start: from + found.index, end: from + found.index + found[0].length } : null;
}

export function wordSpans(raw: string, spoken: string): Span[] {
  const spans: (Span | null)[] = [];
  let at = 0;
  for (const word of spoken.split(" ")) {
    const start = raw.indexOf(word, at);
    const found = word && start >= 0 && start - at <= FARTHEST_WORD ? { start, end: start + word.length } : null;
    if (found) at = found.end;
    spans.push(found);
  }
  at = 0;
  return spans.map((span, i) => {
    if (span) {
      at = span.end;
      return span;
    }
    const next = spans.slice(i + 1).find((later) => later !== null);
    const written = writtenWord(raw, at);
    const limit = next?.start ?? raw.length;
    if (!written || written.start >= limit) return { start: at, end: at };
    const alone = spans[i + 1] !== null;
    const end = alone ? raw.slice(0, limit).trimEnd().length : Math.min(written.end, limit);
    at = end;
    return { start: written.start, end };
  });
}
