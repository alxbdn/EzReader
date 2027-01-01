// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { SplitModal, type SplitRequest } from "../split-modal";

function open(pages = 4): { modal: SplitModal; requests: SplitRequest[] } {
  document.body.innerHTML = "";
  const modal = new SplitModal();
  const requests: SplitRequest[] = [];
  modal.onConfirm((r) => requests.push(r));
  modal.open(pages);
  return { modal, requests };
}

const hints = (modal: SplitModal) => [...modal.box.querySelectorAll(".ez-card-sub")].map((e) => e.textContent);

function write(id: string, text: string): HTMLInputElement {
  const field = document.getElementById(id) as HTMLInputElement;
  field.focus();
  field.value = text;
  field.dispatchEvent(new Event("input"));
  return field;
}

describe("split dialog", () => {
  it("shows on each card how many files it makes", () => {
    const { modal } = open(4);
    expect(hints(modal)).toEqual(["4 files", "2 files", "One file for each range"]);
    write("split-every-n", "4");
    write("split-custom-input", "1-2, 3, 4");
    expect(hints(modal)).toEqual(["4 files", "1 file", "3 files"]);
  });

  it("selects a card when its field gets the focus", () => {
    const { modal, requests } = open(4);
    write("split-custom-input", "1-3, 4");
    modal.okBtn.click();
    expect(requests).toEqual([{ mode: "custom", ranges: [{ start: 1, end: 3 }, { start: 4, end: 4 }] }]);
    expect(modal.isOpen).toBe(false);
  });

  it("does not split with a missing or wrong value", () => {
    const { modal, requests } = open(4);
    write("split-custom-input", "");
    expect(modal.okBtn.disabled).toBe(true);
    write("split-custom-input", "2-9");
    expect(modal.okBtn.disabled).toBe(true);
    expect(modal.box.querySelectorAll(".ez-error")).toHaveLength(1);
    write("split-every-n", "0");
    expect(modal.okBtn.disabled).toBe(true);
    modal.okBtn.click();
    expect(requests).toEqual([]);
    modal.box.querySelector<HTMLInputElement>("input[value=each]")!.click();
    modal.okBtn.click();
    expect(requests[0].ranges).toHaveLength(4);
  });

  it("forgets the pages that the next document does not have", () => {
    const { modal } = open(12);
    const groups = write("split-every-n", "10");
    const ranges = write("split-custom-input", "1-10");
    expect(ranges.placeholder).toBe("1-3, 5");
    modal.close();
    modal.open(4);
    expect([groups.value, ranges.value, ranges.placeholder]).toEqual(["4", "", "1-2, 4"]);
  });

  it("marks the choice with the outline of its card only", () => {
    const { modal } = open(4);
    expect(modal.box.querySelectorAll(".ez-radio-card > .ez-radio-input")).toHaveLength(3);
    expect(modal.box.querySelector(".ez-radio")).toBeNull();
  });
});
