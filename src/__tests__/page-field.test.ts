// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { limitToMax, limitToPages, namesRealPages, pageExample } from "../page-field";
import { parsePageRange } from "../page-range";

function insert(field: HTMLInputElement, data: string | null, inputType = "insertText"): void {
  const at = field.selectionStart ?? field.value.length;
  const to = field.selectionEnd ?? at;
  const allowed = field.dispatchEvent(new InputEvent("beforeinput", { data, inputType, cancelable: true }));
  if (!allowed) return;
  field.value = field.value.slice(0, at) + (data ?? "") + field.value.slice(to);
  field.dispatchEvent(new InputEvent("input", { data, inputType }));
}

function type(field: HTMLInputElement, text: string): string {
  for (const key of text) insert(field, key);
  return field.value;
}

function pagesField(count: number): HTMLInputElement {
  const field = document.createElement("input");
  limitToPages(field, () => count);
  return field;
}

describe("a field for pages", () => {
  it("refuses the key that makes a page the document does not have", () => {
    expect(type(pagesField(12), "15")).toBe("1");
    expect(type(pagesField(12), "0")).toBe("");
    expect(type(pagesField(12), "1-13, 7")).toBe("1-1, 7");
    expect(type(pagesField(12), "10-12; 3")).toBe("10-12; 3");
    expect(type(pagesField(4), "page 2")).toBe(" 2");
  });

  it("refuses pasted text that names a missing page", () => {
    const field = pagesField(12);
    insert(field, "1-20", "insertFromPaste");
    expect(field.value).toBe("");
    insert(field, "2-9", "insertFromPaste");
    expect(field.value).toBe("2-9");
  });

  it("reads the text around the cursor", () => {
    const field = pagesField(12);
    field.value = "2";
    field.setSelectionRange(0, 0);
    insert(field, "3");
    expect(field.value).toBe("2");
    field.setSelectionRange(0, 0);
    insert(field, "1");
    expect(field.value).toBe("12");
    field.setSelectionRange(0, 2);
    insert(field, "9");
    expect(field.value).toBe("9");
  });

  it("never blocks a deletion", () => {
    const field = pagesField(12);
    field.value = "10";
    expect(field.dispatchEvent(new InputEvent("beforeinput", { data: null, inputType: "deleteContentBackward", cancelable: true }))).toBe(true);
  });

  it("knows the pages of the document", () => {
    expect(namesRealPages("", 3)).toBe(true);
    expect(namesRealPages("1-3, 2", 3)).toBe(true);
    expect(namesRealPages("1–4", 3)).toBe(false);
  });
});

describe("a field for a number of pages", () => {
  it("keeps the last number that fits", () => {
    const field = document.createElement("input");
    field.type = "number";
    field.max = "12";
    limitToMax(field);
    expect(type(field, "15")).toBe("1");
    expect(type(field, "2")).toBe("12");
  });
});

describe("the example in a field for pages", () => {
  it("names only pages that the document has", () => {
    expect([1, 2, 3, 4, 5, 300].map(pageExample)).toEqual(["1", "1-2", "1, 3", "1-2, 4", "1-3, 5", "1-3, 5"]);
    for (let count = 1; count < 9; count++) expect(parsePageRange(pageExample(count), count)).not.toBeNull();
  });
});
