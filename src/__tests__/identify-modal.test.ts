// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import type { CopyRecord } from "../copy-tracking";
import { IdentifyModal } from "../identify-modal";

const RECORD: CopyRecord = {
  fingerprint: "f", code: "SZE2MM", recipient: "contact@bank.example", text: "Bank 2026", date: "2027-01-01",
  pages: [1], file: "lease-watermarked.pdf", madeAt: "2027-01-01T10:00:00Z",
};

function mount() {
  const modal = new IdentifyModal();
  modal.open();
  const find = (selector: string) => modal.box.querySelector<HTMLElement>(selector)!;
  const found = (change: Partial<CopyRecord> = {}) =>
    modal.set({ kind: "found", madeAt: "January 1, 2027", match: { page: 1, score: 20, record: { ...RECORD, ...change } } });
  return { modal, find, found };
}

describe("IdentifyModal", () => {
  beforeEach(() => { document.body.innerHTML = ""; });

  it("shows the progress of the search", () => {
    const { modal, find } = mount();
    expect(find(".id-search").hidden).toBe(false);
    expect(find(".id-main").hidden).toBe(true);
    expect(find(".id-search").textContent).toBe("Reading the hidden code…");
    modal.set({ kind: "searching", done: 10, total: 40 });
    expect(find(".id-search .settings-label").textContent).toBe("Comparing with your copies…");
    expect(find(".wm-count").textContent).toBe("10/40");
    expect(find(".ez-bar-fill").style.width).toBe("25%");
    expect(find(".wm-note").hidden).toBe(false);
  });

  it("puts the recipient and the code first when it finds the copy", () => {
    const { modal, find, found } = mount();
    found();
    expect(find(".id-search").hidden).toBe(true);
    expect(find(".wm-note").hidden).toBe(true);
    expect(find(".id-main").textContent).toBe("Recipientcontact@bank.exampleSZE2MM");
    expect(find(".id-mark").classList.contains("ok")).toBe(true);
    expect([...modal.box.querySelectorAll(".id-cell")].map((cell) => [cell.children[0]!.textContent, cell.children[1]!.textContent])).toEqual([
      ["Watermark text", "Bank 2026"],
      ["Date on the watermark", "2027-01-01"],
      ["Saved as", "lease-watermarked.pdf"],
      ["Made on", "January 1, 2027"],
    ]);
  });

  it("names a copy that has no recipient, no code or no date", () => {
    const { modal, find, found } = mount();
    found({ recipient: null, date: null });
    expect(find(".id-title").textContent).toBe("This is the copy");
    expect(find(".id-main .settings-hint").hidden).toBe(true);
    expect(modal.box.querySelectorAll(".id-cell")).toHaveLength(3);
    found({ recipient: null, code: null });
    expect(find(".id-title").textContent).toBe("This is a copy without a code");
    expect(find(".wm-code").hidden).toBe(true);
  });

  it("explains why there is no result and forgets the last copy", () => {
    const { modal, find, found } = mount();
    found();
    for (const [state, text] of [
      [{ kind: "none" }, "None of the copies watermarked on this computer matches this document."],
      [{ kind: "empty" }, "No copy has been watermarked on this computer yet."],
      [{ kind: "failed", error: "broken" }, "Couldn't read the document: broken"],
    ] as const) {
      modal.set(state);
      expect(find(".id-title").textContent).toBe(text);
      expect(find(".id-rows").hidden).toBe(true);
      expect(find(".wm-code").hidden).toBe(true);
      expect(find(".id-mark").classList.contains("ok")).toBe(false);
      expect(find(".wm-note").hidden).toBe(false);
    }
  });
});
