import { formatPageRange } from "./page-range";

const LARGEST_EXAMPLE_PAGE = 5;

export function pageExample(count: number): string {
  const last = Math.min(count, LARGEST_EXAMPLE_PAGE);
  const pages = Array.from({ length: last }, (_, i) => i + 1);
  return formatPageRange(last < 3 ? pages : pages.filter((n) => n !== last - 1));
}

export function namesRealPages(text: string, count: number): boolean {
  if (!/^[\d\s,;–-]*$/.test(text)) return false;
  return (text.match(/\d+/g) ?? []).every((n) => Number(n) >= 1 && Number(n) <= count);
}

export function limitToPages(field: HTMLInputElement, pageCount: () => number): void {
  field.addEventListener("beforeinput", (e) => {
    if (!e.data || e.isComposing) return;
    const { value } = field;
    const from = field.selectionStart ?? value.length;
    const to = field.selectionEnd ?? from;
    if (!namesRealPages(value.slice(0, from) + e.data + value.slice(to), pageCount())) e.preventDefault();
  });
}

export function limitToMax(field: HTMLInputElement): void {
  let before = "";
  field.addEventListener("beforeinput", () => { before = field.value; });
  field.addEventListener("input", () => {
    if (Number(field.value) > Number(field.max)) field.value = before;
  });
}
