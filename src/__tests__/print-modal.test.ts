// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import page from "../../index.html?raw";
import { TRANSLATIONS } from "../i18n";
import type { Rect, Sheet } from "../print-layout";
import { PrintModal, parseScalePercent, type PrintSettings } from "../print-modal";
import type { PrintSource } from "../print-source";

const PORTRAIT: Sheet = { width: 595, height: 842, left: 12, top: 12, right: 12, bottom: 12 };
const LANDSCAPE: Sheet = { ...PORTRAIT, width: 842, height: 595 };

const field = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const preview = <T extends HTMLElement>(selector: string): T => document.querySelector<T>(`#print-preview ${selector}`)!;
const settle = () => new Promise((done) => setTimeout(done, 0));

async function open({ printers = ["Office printer", "Microsoft Print to PDF"], current = 3 } = {}) {
  const loadSheet = vi.fn(async (_printer: string, orientation: string) => (orientation === "landscape" ? LANDSCAPE : PORTRAIT));
  const modal = new PrintModal(async () => ({ printers, defaultPrinter: printers[0] ?? "" }), loadSheet);
  modal.applyTranslations(TRANSLATIONS["en"]!);
  const drawn: { page: number; placed: Rect }[] = [];
  const source = {
    pageCount: 12,
    pageSize: async () => ({ width: 595, height: 842 }),
    draw: async (page: number, placed: Rect) => { drawn.push({ page, placed }); return document.createElement("canvas"); },
    dispose: vi.fn(async () => {}),
  } satisfies PrintSource;
  const sent: PrintSettings[] = [];
  modal.onConfirm((settings) => { sent.push(settings); });
  await modal.open(source, current, { w: 595, h: 842 });
  await settle();
  return { modal, sent, drawn, source, loadSheet };
}

function choose(id: string, value: string, event = "change"): void {
  field<HTMLSelectElement>(id).value = value;
  field(id).dispatchEvent(new Event(event));
}

function pick(name: string, value: string): void {
  const radio = document.querySelector<HTMLInputElement>(`input[name='${name}'][value='${value}']`)!;
  radio.checked = true;
  radio.dispatchEvent(new Event("change"));
}

const print = (): void => field("print-confirm-btn").click();
const shownPage = () => preview<HTMLInputElement>(".page-nav-input").value;
const steps = () => [...document.querySelectorAll<HTMLButtonElement>("#print-preview .page-nav-step")];

beforeEach(() => {
  document.body.innerHTML = new DOMParser().parseFromString(page, "text/html").getElementById("print-modal")!.outerHTML;
});

describe("scale of the print dialog", () => {
  it("fits the page unless another scale is chosen", async () => {
    const { sent } = await open();
    expect(field("print-scale-custom").hidden).toBe(true);
    print();
    expect(sent[0]!.scalePercent).toBeNull();
  });

  it("prints the actual size at 100 %", async () => {
    const { sent } = await open();
    choose("print-scale-select", "actual");
    expect(field("print-scale-custom").hidden).toBe(true);
    print();
    expect(sent[0]!.scalePercent).toBe(100);
  });

  it("prints at the percentage typed", async () => {
    const { sent } = await open();
    choose("print-scale-select", "custom");
    expect(field("print-scale-custom").hidden).toBe(false);
    field<HTMLInputElement>("print-scale-input").value = "110";
    print();
    expect(sent[0]!.scalePercent).toBe(110);
  });

  it("shows the percentage that it will use", async () => {
    await open();
    choose("print-scale-select", "custom");
    choose("print-scale-input", "900");
    expect(field<HTMLInputElement>("print-scale-input").value).toBe("800");
  });

  it("has nothing to set for a PDF file, which keeps its pages", async () => {
    const { loadSheet } = await open();
    choose("print-scale-select", "custom");
    loadSheet.mockClear();
    choose("print-printer-select", "Microsoft Print to PDF");
    await settle();
    expect(field<HTMLSelectElement>("print-scale-select").disabled).toBe(true);
    expect(field<HTMLInputElement>("print-copies").disabled).toBe(true);
    expect(document.querySelector<HTMLInputElement>("input[name='print-orient']")!.disabled).toBe(true);
    expect(field("print-scale-custom").hidden).toBe(true);
    expect(loadSheet).not.toHaveBeenCalled();
    expect(preview(".print-preview-frame").hidden).toBe(true);
    choose("print-printer-select", "Office printer");
    expect(field<HTMLSelectElement>("print-scale-select").disabled).toBe(false);
  });
});

describe("pages of the print dialog", () => {
  const label = (value: string) => document.querySelector(`label:has(input[value='${value}'])`)!.textContent;

  it("names the number of pages and the page being read", async () => {
    await open({ current: 3 });
    expect([label("all"), label("current")]).toEqual(["All (12)", "This one (3)"]);
  });

  it("shows the field only for chosen pages", async () => {
    const { sent } = await open();
    expect(field("print-range-input").hidden).toBe(true);
    pick("print-range", "custom");
    expect(field("print-range-input").hidden).toBe(false);
    choose("print-range-input", "2, 4-5", "input");
    print();
    expect(sent[0]!.pageRange).toEqual([2, 4, 5]);
  });
});

describe("wrong pages in the print dialog", () => {
  it("does not print the whole document for a range that goes backwards", async () => {
    const { sent } = await open();
    const button = field<HTMLButtonElement>("print-confirm-btn");
    pick("print-range", "custom");
    choose("print-range-input", "3-1", "input");
    expect(field("print-range-input").classList.contains("invalid")).toBe(true);
    expect(button.disabled).toBe(true);
    print();
    expect(sent).toHaveLength(0);
    choose("print-range-input", "3-", "input");
    expect(button.disabled).toBe(false);
    print();
    expect(sent[0]!.pageRange).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it("keeps Print off without a printer", async () => {
    await open({ printers: [] });
    pick("print-range", "current");
    expect(field<HTMLButtonElement>("print-confirm-btn").disabled).toBe(true);
  });
});

describe("print preview", () => {
  it("opens on the page being read", async () => {
    const { drawn } = await open({ current: 3 });
    expect(shownPage()).toBe("3");
    expect(preview(".page-nav-total").textContent).toBe("of 12");
    expect(drawn.at(-1)!.page).toBe(3);
    expect(preview(".print-preview-note").textContent).toBe("A4 · 210 × 297 mm");
  });

  it("goes only through the pages that will be printed", async () => {
    const { drawn } = await open({ current: 1 });
    pick("print-range", "custom");
    choose("print-range-input", "3, 5, 7-9", "input");
    await settle();
    expect(shownPage()).toBe("3");
    expect(steps()[0]!.disabled).toBe(true);
    steps()[1]!.click();
    await settle();
    expect(shownPage()).toBe("5");
    expect(drawn.at(-1)!.page).toBe(5);
    choose("print-preview-page", "6");
    expect(shownPage()).toBe("7");
    choose("print-preview-page", "50");
    expect(shownPage()).toBe("9");
    expect(steps()[1]!.disabled).toBe(true);
  });

  it("shows what the printer will cut", async () => {
    const { drawn } = await open();
    expect(preview(".print-preview-frame").hidden).toBe(true);
    choose("print-scale-select", "custom");
    choose("print-scale-input", "110", "input");
    await settle();
    expect(drawn.at(-1)!.placed.width).toBeCloseTo(595 * 1.1);
    expect(preview(".print-preview-frame").hidden).toBe(false);
    expect(preview(".print-preview-note").textContent).toBe(TRANSLATIONS["en"]!.printCropped);
  });

  it("turns the paper with the orientation and asks the printer once", async () => {
    const { loadSheet } = await open();
    pick("print-orient", "landscape");
    await settle();
    expect(preview(".print-preview-note").textContent).toBe("A4 · 297 × 210 mm");
    pick("print-orient", "portrait");
    await settle();
    expect(preview(".print-preview-note").textContent).toBe("A4 · 210 × 297 mm");
    expect(loadSheet).toHaveBeenCalledTimes(2);
  });

  it("shows an A4 sheet without a printer", async () => {
    const { drawn } = await open({ printers: [] });
    expect(drawn).not.toHaveLength(0);
    expect(preview(".print-preview-note").textContent).toBe("A4 · 210 × 297 mm");
  });

  it("closes the document of the preview once", async () => {
    const cancelled = await open();
    field("print-cancel-btn").click();
    expect(cancelled.source.dispose).toHaveBeenCalledTimes(1);
  });

  it("keeps the document open until the pages are sent", async () => {
    const { modal, source } = await open();
    let sent = () => {};
    modal.onConfirm(() => new Promise<void>((done) => { sent = done; }));
    print();
    await settle();
    expect(source.dispose).not.toHaveBeenCalled();
    sent();
    await settle();
    expect(source.dispose).toHaveBeenCalledTimes(1);
  });
});

describe("parseScalePercent", () => {
  it("keeps whole percentages between 10 and 800", () => {
    expect(["110", "97.6", "5", "-20", "900", "", "abc"].map(parseScalePercent)).toEqual([110, 98, 10, 10, 800, 100, 100]);
  });
});
