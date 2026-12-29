// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import page from "../../index.html?raw";
import { PrintModal, parseScalePercent, type PrintSettings } from "../print-modal";

const field = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

async function open(defaultPrinter = "Office printer"): Promise<PrintSettings[]> {
  const modal = new PrintModal(async () => ({ printers: ["Office printer", "Microsoft Print to PDF"], defaultPrinter }));
  const sent: PrintSettings[] = [];
  modal.onConfirm((settings) => sent.push(settings));
  await modal.open(3, 1, { w: 595, h: 842 });
  return sent;
}

function choose(id: string, value: string): void {
  field<HTMLSelectElement>(id).value = value;
  field(id).dispatchEvent(new Event("change"));
}

const print = (): void => field("print-confirm-btn").click();

describe("scale of the print dialog", () => {
  beforeEach(() => {
    document.body.innerHTML = new DOMParser().parseFromString(page, "text/html").getElementById("print-modal")!.outerHTML;
  });

  it("fits the page unless another scale is chosen", async () => {
    const sent = await open();
    expect(field("print-scale-custom").hidden).toBe(true);
    print();
    expect(sent[0]!.scalePercent).toBeNull();
  });

  it("prints the actual size at 100 %", async () => {
    const sent = await open();
    choose("print-scale-select", "actual");
    expect(field("print-scale-custom").hidden).toBe(true);
    print();
    expect(sent[0]!.scalePercent).toBe(100);
  });

  it("prints at the percentage typed", async () => {
    const sent = await open();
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
    expect(field<HTMLInputElement>("print-scale-input").value).toBe("200");
  });

  it("has no scale for a PDF file, which keeps the size of its pages", async () => {
    await open();
    choose("print-scale-select", "custom");
    choose("print-printer-select", "Microsoft Print to PDF");
    expect(field<HTMLSelectElement>("print-scale-select").disabled).toBe(true);
    expect(field("print-scale-custom").hidden).toBe(true);
    choose("print-printer-select", "Office printer");
    expect(field<HTMLSelectElement>("print-scale-select").disabled).toBe(false);
  });
});

describe("parseScalePercent", () => {
  it("keeps whole percentages between 10 and 200", () => {
    expect(["110", "97.6", "5", "-20", "900", "", "abc"].map(parseScalePercent)).toEqual([110, 98, 10, 10, 200, 100, 100]);
  });
});
