import type { RedactAnnotation } from "./models";
import type { PagePicture, RedactMark } from "./tauri-bridge";

export interface RedactionCalls {
  redactPages(input: string, output: string, pictures: PagePicture[], marks: RedactMark[], terms: string[]): Promise<number[]>;
  renderRedactedPages(input: string, redactions: RedactAnnotation[]): Promise<PagePicture[]>;
}

function markOf({ page, x, y, width, height, shape, points, text }: RedactAnnotation): RedactMark {
  return {
    page,
    x,
    y,
    width,
    height,
    ...(shape ? { shape } : {}),
    ...(points ? { points } : {}),
    ...(text ? { text } : {}),
  };
}

function termsOf(redactions: RedactAnnotation[]): string[] {
  return [...new Set(redactions.map((r) => r.text?.trim()).filter((t): t is string => !!t))];
}

function failIfAnyLeft(pages: number[]): void {
  if (pages.length > 0) throw new Error(`Redaction incomplete on page ${pages.join(", ")}`);
}

export function createRedaction({ redactPages, renderRedactedPages }: RedactionCalls) {
  return async (input: string, output: string, redactions: RedactAnnotation[]): Promise<void> => {
    const marks = redactions.map(markOf);
    const terms = termsOf(redactions);
    const unsure = await redactPages(input, output, [], marks, terms);
    if (unsure.length === 0) return;

    const rendered = await renderRedactedPages(input, redactions.filter((r) => unsure.includes(r.page)));
    const pictures = rendered.filter((p) => unsure.includes(p.page));
    failIfAnyLeft(unsure.filter((page) => !pictures.some((p) => p.page === page)));
    failIfAnyLeft(await redactPages(input, output, pictures, marks, terms));
  };
}
