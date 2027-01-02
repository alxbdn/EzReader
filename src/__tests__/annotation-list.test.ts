// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnnotationList, readingOrder } from "../annotation-list";
import { highlightedText } from "../highlight-text";
import type { Annotation, HighlightAnnotation } from "../models";

const color = { r: 0, g: 0, b: 0 };
const note = (page: number, y: number, content: string) => ({ kind: "note", page, x: 0, y, width: 10, height: 10, content, color }) as Annotation;
const highlight = (page: number, y: number) => {
  const rect = { x: 0, y, width: 50, height: 10 };
  return { kind: "highlight", page, ...rect, rects: [rect], color, opacity: 0.5 } as HighlightAnnotation;
};

beforeEach(() => {
  localStorage.clear();
  document.body.replaceChildren();
  vi.stubGlobal("requestAnimationFrame", (work: () => void) => { work(); return 0; });
});

function open(anns: Annotation[], words = "", locked = false) {
  const hooks = {
    list: () => anns,
    selected: vi.fn((): Annotation | null => null),
    locked: () => locked,
    pick: vi.fn(),
    remove: vi.fn((ann: Annotation) => { anns.splice(anns.indexOf(ann), 1); }),
    textUnder: vi.fn(async () => words),
  };
  const list = new AnnotationList(hooks);
  document.body.append(list.el);
  const rows = () => [...list.el.querySelectorAll<HTMLElement>(".sb-mark")];
  const labels = () => rows().map((r) => r.querySelector(".epub-mark-label")!.textContent);
  return { list, hooks, rows, labels };
}

const settled = () => new Promise((done) => setTimeout(done, 0));

describe("AnnotationList", () => {
  it("goes down each page, whatever the order of the layers", () => {
    const [low, high, next] = [note(1, 100, "low"), note(1, 700, "high"), note(2, 400, "next")];
    expect(readingOrder([next, low, high])).toEqual([high, low, next]);
  });

  it("shows an example for the welcome tour, but only when the document has no annotation", () => {
    const empty = open([]);
    empty.list.demonstrate(true);
    expect(empty.labels()).toEqual(["Highlight"]);
    empty.list.demonstrate(false);
    expect(empty.labels()).toEqual([]);
    const used = open([note(1, 100, "mine")]);
    used.list.demonstrate(true);
    expect(used.labels()).toEqual(["mine"]);
  });

  it("names a highlight, then shows the words under it once they are known", async () => {
    const mark = highlight(3, 10);
    const { list, hooks, rows, labels } = open([mark], "The  rent\nis due");
    expect(labels()).toEqual(["Highlight"]);
    await settled();
    expect(labels()).toEqual(["The rent is due"]);
    expect(rows()[0]!.title).toBe("Highlight\nThe rent is due");
    list.refresh();
    expect(hooks.textUnder).toHaveBeenCalledTimes(1);
    mark.rects = [{ x: 0, y: 10, width: 20, height: 10 }];
    list.refresh();
    expect(hooks.textUnder).toHaveBeenCalledTimes(2);
  });

  it("reads the words again when the document is ready, and keeps the known words meanwhile", async () => {
    const { list, hooks, labels } = open([highlight(1, 10)]);
    await settled();
    expect(labels()).toEqual(["Highlight"]);
    hooks.textUnder.mockResolvedValue("The rent");
    list.documentLoaded();
    await settled();
    expect(labels()).toEqual(["The rent"]);
    list.documentLoaded();
    expect(labels()).toEqual(["The rent"]);
  });

  it("picks, marks and removes an annotation, and keeps the focus in the list", () => {
    const [first, second] = [note(1, 700, "first"), note(1, 100, "second")];
    const { list, hooks, rows, labels } = open([first, second]);
    rows()[1]!.click();
    expect(hooks.pick).toHaveBeenCalledWith(second);
    hooks.selected.mockReturnValue(second);
    list.setSelected(second);
    expect(rows().map((r) => r.classList.contains("current"))).toEqual([false, true]);

    rows()[0]!.focus();
    rows()[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
    expect(labels()).toEqual(["second"]);
    expect(document.activeElement).toBe(rows()[0]);
    rows()[0]!.querySelector<HTMLElement>(".epub-mark-remove")!.click();
    list.refresh();
    expect(list.el.querySelector<HTMLElement>(".sb-marks-empty")!.hidden).toBe(false);
  });

  it("removes nothing from a protected document", () => {
    const { hooks, list, rows } = open([note(1, 1, "kept")], "", true);
    rows()[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
    expect(hooks.remove).not.toHaveBeenCalled();
    expect(list.el.classList.contains("locked")).toBe(true);
  });

  it("draws only the rows around the view of a long list", () => {
    const { list, rows, labels } = open(Array.from({ length: 1000 }, (_, i) => note(i + 1, 0, `note ${i + 1}`)));
    expect(rows().length).toBeLessThan(40);
    const box = list.el.querySelector<HTMLElement>(".sb-marks")!;
    box.scrollTop = 500 * 34;
    box.dispatchEvent(new Event("scroll"));
    expect(labels()).toContain("note 501");
    expect(labels()).not.toContain("note 1");
  });
});

describe("highlightedText", () => {
  beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null); });
  afterEach(() => { vi.restoreAllMocks(); });

  const pageWith = (...items: object[]) => ({ getTextContent: async () => ({ items }) }) as never;

  it("reads the words that the highlight covers, without drawing the page", async () => {
    const page = pageWith(
      { str: "The rent is due", transform: [10, 0, 0, 10, 100, 700], width: 150 },
      { str: "on the fifth", transform: [10, 0, 0, 10, 100, 680], width: 120 },
      { str: "elsewhere", transform: [10, 0, 0, 10, 100, 300], width: 90 },
    );
    const rects = [{ x: 140, y: 697, width: 120, height: 12 }, { x: 100, y: 677, width: 60, height: 12 }];
    expect(await highlightedText(page, rects)).toBe("rent is due\non the");
  });

  it.each([
    ["up", [0, 10, -10, 0, 100, 300], { x: 91, y: 300, width: 12, height: 80 }, [0, 10, -10, 0, 120, 300], { x: 111, y: 300, width: 12, height: 60 }],
    ["down", [0, -10, 10, 0, 100, 300], { x: 97, y: 220, width: 12, height: 80 }, [0, -10, 10, 0, 80, 300], { x: 77, y: 240, width: 12, height: 60 }],
  ])("keeps the spaces and the lines of a text that goes %s", async (_, first, firstRect, second, secondRect) => {
    const page = pageWith({ str: "The rent is due", transform: first, width: 150 }, { str: "on the fifth", transform: second, width: 120 });
    expect(await highlightedText(page, [firstRect, secondRect])).toBe("The rent\non the");
  });
});
