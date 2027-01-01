// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { StampStore } from "../stamp-store";
import type { ToolbarEvent } from "../toolbar";
import { brushOf, BRUSHES, ToolRow } from "../tool-row";

function setup(mode: "annotate" | "edit", group: string) {
  const events: ToolbarEvent[] = [];
  const row = new ToolRow((e) => events.push(e), () => true);
  document.body.append(row.row, row.options);
  row.setMode(mode);
  row.row.querySelector<HTMLButtonElement>(`[data-group=${group}]`)!.click();
  const panel = () => row.options.querySelector<HTMLElement>(".opt-panel:not([hidden])")!;
  const q = <T extends HTMLElement = HTMLButtonElement>(css: string) => panel().querySelector<T>(css)!;
  const last = <K extends ToolbarEvent["type"]>(type: K) => events.filter((e): e is Extract<ToolbarEvent, { type: K }> => e.type === type).at(-1);
  return { row, panel, q, last };
}

const type = (input: HTMLInputElement, value: string) => {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
};
const enter = (input: HTMLInputElement) => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));

afterEach(() => { document.body.innerHTML = ""; vi.useRealTimers(); });

describe("brushes", () => {
  it("are ten, and a thickness and opacity name one back", () => {
    expect(BRUSHES).toHaveLength(10);
    for (const b of BRUSHES) expect(brushOf(b.width, b.opacity)).toBe(b.id);
    expect(brushOf(7, 1)).toBeNull();
  });
});

describe("options bar", () => {
  it("gives the font and the size a box each, and the letter styles one box together", () => {
    const { q, panel } = setup("annotate", "text");
    expect(panel().querySelectorAll(".opt-pick")).toHaveLength(2);
    expect(panel().querySelectorAll(".opt-pick select")).toHaveLength(2);
    expect([...q(".opt-box").children].map((b) => b.textContent)).toEqual(["B", "I", "U"]);
  });

  it("gives a note the same letters as a text box, a color for the font and one for the note", () => {
    const { q, panel, last } = setup("annotate", "note");
    expect(panel().querySelectorAll(".opt-pick select")).toHaveLength(2);
    expect([...q(".opt-box").children].map((b) => b.textContent)).toEqual(["B", "I", "U"]);
    const labels = [...panel().querySelectorAll<HTMLElement>(".opt-label")].filter((el) => !el.hidden).map((el) => el.textContent);
    expect(labels).toEqual(["Font", "Sticky note"]);
    q(".opt-bold").click();
    const style = last("style-change")!.style;
    expect(style.noteText.bold).toBe(true);
    expect(style.bold).toBe(false);
  });

  it("has no background for an arrow or a straight line", () => {
    const shapes = setup("annotate", "shapes");
    const fills = (panel: HTMLElement) => [...panel.querySelectorAll<HTMLElement>(".color-row")].filter((el) => !el.hidden).length;
    expect(fills(shapes.panel())).toBe(2);
    shapes.q("[data-style=arrow]").click();
    expect(fills(shapes.panel())).toBe(1);

    const pencil = setup("annotate", "pencil");
    expect(fills(pencil.panel())).toBe(2);
    pencil.q("[data-style=line]").click();
    expect(fills(pencil.panel())).toBe(1);
  });
});

describe("redaction options", () => {
  it("searches after a pause and shows the count", () => {
    vi.useFakeTimers();
    const { row, q, last } = setup("edit", "redact");
    type(q<HTMLInputElement>(".opt-find input"), "lamp");
    expect(last("redact-search")).toBeUndefined();
    vi.runAllTimers();
    expect(last("redact-search")).toEqual({ type: "redact-search", query: "lamp" });
    row.setRedactMatches("other", 9, false);
    expect(q(".opt-find-count").textContent).toBe("");
    row.setRedactMatches("lamp", 3, false);
    expect(q(".opt-find-count").textContent).toBe("3");
  });

  it("the eye hides the words, then shows them again", () => {
    const { row, q, last } = setup("edit", "redact");
    const input = q<HTMLInputElement>(".opt-find input");
    expect(q(".opt-find-eye").disabled).toBe(true);
    type(input, "lamp");
    row.setRedactMatches("lamp", 3, false);
    q(".opt-find-eye").click();
    expect(last("redact-all")).toMatchObject({ target: { query: "lamp" }, hide: true });
    row.setRedactMatches("lamp", 3, true);
    q(".opt-find-eye").click();
    expect(last("redact-all")).toMatchObject({ hide: false });
  });

  it("Enter always hides, also right after another word was hidden", () => {
    const { row, q, last } = setup("edit", "redact");
    const input = q<HTMLInputElement>(".opt-find input");
    type(input, "lamp");
    row.setRedactMatches("lamp", 3, true);
    enter(input);
    expect(last("redact-all")).toMatchObject({ target: { query: "lamp" }, hide: true });
    type(input, "keeper");
    q(".opt-find-eye").click();
    expect(last("redact-all")).toMatchObject({ target: { query: "keeper" }, hide: true });
  });

  it("a pattern stays pressed while its words are hidden", () => {
    const { row, q, last } = setup("edit", "redact");
    const email = q("[data-pattern=email]");
    email.click();
    expect(last("redact-all")).toMatchObject({ target: { pattern: "email" }, hide: true });
    row.setHiddenPatterns(new Set(["email"]));
    expect(email.getAttribute("aria-pressed")).toBe("true");
    email.click();
    expect(last("redact-all")).toMatchObject({ hide: false });
  });
});

describe("stamp sizes", () => {
  const stamp = { id: "s1", name: "Paid", dataUrl: "data:image/png;base64,AAAA", ratio: 2 };

  it("each stamp keeps its own size", () => {
    const { row, q, last } = setup("edit", "stamp");
    row.setStamps([stamp]);
    const size = q<HTMLInputElement>(".slider-row input");
    type(size, "12");
    expect(last("stamp-size")).toEqual({ type: "stamp-size", id: "check", size: 12 });
    q(".stamp-chip-use").click();
    type(size, "40");
    expect(last("stamp-size")).toEqual({ type: "stamp-size", id: "s1", size: 40 });
    q("[data-mark=cross]").click();
    expect(size.value).toBe("3");
    q("[data-mark=check]").click();
    expect(size.value).toBe("12");
    q(".stamp-chip-use").click();
    expect(size.value).toBe("40");
    expect(row.getStyle().stampSize).toBe(40);
  });

  it("are kept between two starts, and go with the stamp", () => {
    const kept = new Map<string, string>();
    const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); } };
    const store = new StampStore(storage);
    const saved = store.add("Paid", stamp.dataUrl, 2)!;
    store.setSize(saved.id, 40);
    store.setSize("check", 12);
    expect(new StampStore(storage).sizes).toEqual({ [saved.id]: 40, check: 12 });
    store.delete(saved.id);
    expect(new StampStore(storage).sizes).toEqual({ check: 12 });
  });
});
