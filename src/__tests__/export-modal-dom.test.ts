// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AudioSource, Survey } from "../audio-export";
import { ExportModal, type ExportRequest } from "../export-modal";

const made: ExportModal[] = [];

function newModal(): ExportModal {
  const modal = new ExportModal();
  made.push(modal);
  return modal;
}

afterEach(() => made.splice(0).forEach((modal) => modal.close()));

function open(): { modal: ExportModal; requests: ExportRequest[] } {
  document.body.innerHTML = "";
  const modal = newModal();
  const requests: ExportRequest[] = [];
  modal.onExport((r) => requests.push(r));
  modal.open(4);
  return { modal, requests };
}

const card = (modal: ExportModal, label: string): HTMLButtonElement => {
  const all = [...modal.box.querySelectorAll<HTMLButtonElement>(".ez-card")].filter((b) => b.querySelector(".ez-card-label")?.textContent === label);
  return all.find((b) => !b.closest("[hidden]")) ?? all[0]!;
};

const cards = (modal: ExportModal) =>
  [...modal.box.querySelectorAll(".ez-card-label")].filter((e) => !e.closest("[hidden]")).map((e) => e.textContent);

const dpiField = (modal: ExportModal): HTMLElement => modal.box.querySelector("option[value='300']")!.closest("label")!;

describe("export dialog: convert", () => {
  it("offers Word, Excel, RTF, HTML, Text and XML next to the pictures", () => {
    const { modal } = open();
    expect(cards(modal)).toEqual(["PNG", "JPEG", "PDF", "Word", "Excel", "RTF", "HTML", "Text", "XML"]);
  });

  it("converts the text of the chosen pages, without picture options", () => {
    const { modal, requests } = open();
    card(modal, "Word").click();
    expect(modal.box.querySelector<HTMLElement>(".ez-summary")!.hidden).toBe(true);
    const dpi = dpiField(modal);
    expect(dpi.hidden).toBe(true);
    expect(modal.box.querySelector<HTMLElement>(".ez-check")!.hidden).toBe(true);
    modal.box.querySelector<HTMLInputElement>("input.ez-input")!.value = "2-3";
    modal.okBtn.click();
    expect(requests).toEqual([{ kind: "pages", format: "docx", pages: [2, 3], dpi: 300, annotations: false }]);
  });

  it("brings the picture options back for PNG", () => {
    const { modal } = open();
    card(modal, "Excel").click();
    card(modal, "PNG").click();
    expect(dpiField(modal).hidden).toBe(false);
    expect(modal.box.querySelector<HTMLElement>(".ez-check")!.hidden).toBe(false);
  });
});

describe("export dialog: message", () => {
  it("stays empty until the pages are wrong", () => {
    const { modal } = open();
    const message = modal.box.querySelector<HTMLElement>(".ez-summary")!;
    expect(message.hidden).toBe(true);
    const pages = modal.box.querySelector<HTMLInputElement>("input.ez-input")!;
    pages.value = "3-1";
    pages.dispatchEvent(new Event("input"));
    expect(message.hidden).toBe(false);
    expect(message.classList.contains("error")).toBe(true);
    expect(modal.okBtn.disabled).toBe(true);
  });
});

describe("export dialog: MP3", () => {
  const settle = () => new Promise((done) => setTimeout(done, 0));

  function openAudio(found: Survey, busy = false) {
    document.body.innerHTML = "";
    const source = { busy, survey: vi.fn(async () => found), listen: vi.fn(async () => {}), silence: vi.fn() } satisfies AudioSource;
    const modal = newModal();
    const requests: ExportRequest[] = [];
    modal.onExport((r) => requests.push(r));
    modal.open(40, source);
    card(modal, "MP3").click();
    const voice = (name: string) => [...modal.box.querySelectorAll<HTMLButtonElement>("[role=radio]")].find((b) => b.textContent === name)!;
    return { modal, requests, source, voice, summary: () => modal.box.querySelector(".ez-summary")!.textContent };
  }

  beforeEach(() => localStorage.clear());

  it("hides the MP3 card without the voices", () => {
    const { modal } = open();
    expect(card(modal, "MP3").parentElement!.hidden).toBe(true);
  });

  it("takes the language of the text and tells how long the file is", async () => {
    const { modal, requests, summary } = openAudio({ language: "fr", letters: 60_480 });
    expect(summary()).toBe("");
    await settle();
    expect(summary()).toBe("About 48 minutes of listening. Ready in about 7 minutes.");
    modal.okBtn.click();
    expect(requests).toEqual([{ kind: "audio", pages: Array.from({ length: 40 }, (_, i) => i + 1), choice: { language: "fr", voice: "victoire", speed: 1 } }]);
  });

  it("keeps the language that the person chose", async () => {
    const { modal, voice } = openAudio({ language: "fr", letters: 100 });
    const language = modal.box.querySelector<HTMLButtonElement>(".lang-select-button")!;
    language.click();
    modal.box.querySelector<HTMLButtonElement>("[data-lang=de]")!.click();
    await settle();
    expect(language.textContent).toBe("Deutsch");
    expect(language.querySelector(".lang-flag svg")).not.toBeNull();
    voice("Hans").click();
    expect(voice("Hans").getAttribute("aria-checked")).toBe("true");
    expect(localStorage.getItem("ezreader.readAloud.voice.de")).toBe("hans");
  });

  it("closes the list of languages before the dialog with Escape", () => {
    const { modal } = openAudio({ language: "fr", letters: 100 });
    const language = modal.box.querySelector<HTMLButtonElement>(".lang-select-button")!;
    const escape = () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    language.click();
    escape();
    expect([language.getAttribute("aria-expanded"), modal.isOpen]).toEqual(["false", true]);
    escape();
    expect(modal.isOpen).toBe(false);
  });

  it("does not guess a voice for a language that no voice speaks", async () => {
    const { modal, requests, summary } = openAudio({ language: "other", letters: 100 });
    await settle();
    expect(summary()).toContain("Read aloud speaks these languages");
    expect(modal.okBtn.disabled).toBe(true);
    modal.okBtn.click();
    expect(requests).toEqual([]);
  });

  it("does not start a second file, and is silent once closed", () => {
    const { modal, source, summary } = openAudio({ language: "en", letters: 100 }, true);
    expect(modal.okBtn.disabled).toBe(true);
    expect(summary()).toBe("An MP3 file is already being made.");
    source.silence.mockClear();
    modal.close();
    expect(source.silence).toHaveBeenCalled();
  });
});

describe("export dialog: a book", () => {
  function openBook(canConvert = true) {
    document.body.innerHTML = "";
    localStorage.clear();
    const source = { busy: false, survey: vi.fn(async () => ({ language: "fr", letters: 60_480 }) as Survey), listen: vi.fn(async () => {}), silence: vi.fn() } satisfies AudioSource;
    const modal = newModal();
    const requests: ExportRequest[] = [];
    modal.onExport((r) => requests.push(r));
    modal.openBook({ pageCount: 3, canConvert }, source);
    return { modal, requests, source, summary: () => modal.box.querySelector(".ez-summary")!.textContent };
  }
  const pages = (modal: ExportModal) => modal.box.querySelector<HTMLInputElement>("input[type=text]")!;

  it("offers a PDF of the whole book or an MP3 of its pages", () => {
    const { modal, requests, summary } = openBook();
    expect(cards(modal)).toEqual(["PDF", "MP3"]);
    pages(modal).value = "9";
    card(modal, "PDF").click();
    expect(pages(modal).closest("[hidden]")).not.toBeNull();
    expect(summary()).toBe("");
    expect(modal.okBtn.disabled).toBe(false);
    modal.okBtn.click();
    expect(requests).toEqual([{ kind: "book" }]);
  });

  it("saves the chosen pages as MP3", () => {
    const { modal, requests } = openBook();
    card(modal, "MP3").click();
    pages(modal).value = "2-3";
    modal.okBtn.click();
    expect(requests).toMatchObject([{ kind: "audio", pages: [2, 3] }]);
  });

  it("offers only the MP3 where books cannot become PDFs", () => {
    const { modal } = openBook(false);
    expect(cards(modal)).toEqual(["MP3"]);
  });

  it("gives a document its own formats back", () => {
    const { modal } = openBook();
    modal.close();
    modal.open(4);
    expect(cards(modal)).toHaveLength(9);
  });
});
