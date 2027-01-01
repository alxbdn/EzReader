import type { AudioSource } from "./audio-export";
import { AudioOptions } from "./audio-options";
import { Modal } from "./modal";
import { limitToPages, pageExample } from "./page-field";
import { parsePageRange } from "./page-range";
import { ICON_EXPORT } from "./icons";
import type { Key } from "./modal";
import { spokenLanguages, type VoiceChoice } from "./reading-voices";
import { durationText, listeningSeconds, makingSeconds } from "./spoken-length";

export type DocFormat = "docx" | "xlsx" | "rtf" | "html" | "txt" | "xml";
export type ExportFormat = "png" | "jpeg" | "pdf" | "mp3" | DocFormat;

export const DOC_FORMATS: readonly DocFormat[] = ["docx", "xlsx", "rtf", "html", "txt", "xml"];

export function isDocFormat(f: ExportFormat): f is DocFormat {
  return (DOC_FORMATS as readonly string[]).includes(f);
}

export function docFileName(stem: string, format: DocFormat | "mp3"): string {
  return `${stem}.${format}`;
}

export type ExportRequest =
  | { kind: "pages"; format: Exclude<ExportFormat, "mp3">; pages: number[]; dpi: number; annotations: boolean }
  | { kind: "audio"; pages: number[]; choice: VoiceChoice }
  | { kind: "book" };

const DPIS: [number, "expDpiLight" | "expDpiScreen" | "expDpiPrint", string][] = [
  [96, "expDpiLight", "96 dpi · light"],
  [150, "expDpiScreen", "150 dpi · screen"],
  [300, "expDpiPrint", "300 dpi · print"],
];

export function pageFileName(stem: string, n: number, count: number, format: "png" | "jpeg"): string {
  const width = Math.max(2, String(count).length);
  return `${stem}-p${String(n).padStart(width, "0")}.${format === "jpeg" ? "jpg" : "png"}`;
}

export class ExportModal extends Modal {
  private format: ExportFormat = "png";
  private dpi = 300;
  private pageCount = 0;
  private handlers: ((r: ExportRequest) => void)[] = [];

  private book: { canConvert: boolean } | null = null;
  private formatBtns: [ExportFormat, HTMLButtonElement][] = [];
  private documentFormats: HTMLElement[];
  private bookFormats: HTMLElement;
  private bookPdf: HTMLButtonElement;
  private optionsRow: HTMLElement;
  private pagesInput: HTMLInputElement;
  private dpiField: HTMLElement;
  private dpiSelect: HTMLSelectElement;
  private keep: HTMLInputElement;
  private keepRow: HTMLElement;
  private summary: HTMLElement;
  private audio: AudioOptions;
  private audioSection: HTMLElement;
  private audioFields: HTMLElement[];
  private listenLabel: HTMLElement;

  constructor() {
    super("export-box", "expTitle", "Export & convert", "expOk", "Export", ICON_EXPORT);

    const pane = this.el("div", "ez-pane");
    const fmtLabel = this.el("span", "ez-label", "expPictures", "Pictures & PDF");
    const grid = this.el("div", "ez-grid3");
    const card = (f: ExportFormat, label: string, sub: string, subKey: Key, labelKey?: Key): HTMLButtonElement => {
      const b = this.el("button", "ez-card ez-card-center");
      b.type = "button";
      const name = this.el("b", "ez-card-label");
      if (labelKey) this.text(name, labelKey, label); else name.textContent = label;
      b.append(name, this.el("span", "ez-card-sub", subKey, sub));
      b.addEventListener("click", () => { this.format = f; this.refresh(); });
      this.formatBtns.push([f, b]);
      return b;
    };
    grid.append(
      card("png", "PNG", "Lossless", "expPngSub"),
      card("jpeg", "JPEG", "Lighter", "expJpegSub"),
      card("pdf", "PDF", "Flattened copy", "expPdfSub"),
    );
    const docLabel = this.el("span", "ez-label", "expDocuments", "Editable text");
    const docGrid = this.el("div", "ez-grid3");
    docGrid.append(
      card("docx", "Word", "Document .docx", "expDocxSub"),
      card("xlsx", "Excel", "Tables .xlsx", "expXlsxSub"),
      card("rtf", "RTF", "Rich text", "expRtfSub"),
      card("html", "HTML", "Web page", "expHtmlSub"),
      card("txt", "Text", "Plain text", "expTxtSub", "expTextLabel"),
      card("xml", "XML", "Structured data", "expXmlSub"),
    );
    this.audioSection = this.el("div", "ez-pane");
    this.audioSection.append(this.el("span", "ez-label", "expAudio", "Audio"), card("mp3", "MP3", "Read by a voice", "expMp3Sub"));
    this.documentFormats = [fmtLabel, grid, docLabel, docGrid];
    this.bookFormats = this.el("div", "ez-row2");
    this.bookPdf = card("pdf", "PDF", "The whole book", "expBookPdfSub");
    this.bookFormats.append(this.bookPdf, card("mp3", "MP3", "Read by a voice", "expMp3Sub"));
    const row = this.optionsRow = this.el("div", "ez-row2");
    const pagesField = this.el("label", "ez-field");
    pagesField.append(this.el("span", "ez-label", "expPages", "Pages"));
    this.pagesInput = this.el("input", "ez-input");
    this.pagesInput.type = "text";
    limitToPages(this.pagesInput, () => this.pageCount);
    this.pagesInput.addEventListener("input", () => this.refresh());
    this.pagesInput.addEventListener("keydown", (e) => { if (e.key === "Enter") this.confirm(); });
    pagesField.append(this.pagesInput);
    this.dpiField = this.el("label", "ez-field");
    this.dpiField.append(this.el("span", "ez-label", "expResolution", "Resolution"));
    this.dpiSelect = this.el("select", "ez-input");
    for (const [dpi, key, fb] of DPIS) {
      const o = this.el("option", "", key, fb);
      o.value = String(dpi);
      this.dpiSelect.append(o);
    }
    this.dpiSelect.addEventListener("change", () => { this.dpi = Number(this.dpiSelect.value); this.refresh(); });
    this.dpiField.append(this.dpiSelect);
    const field = (key: Key, label: string, control: HTMLElement, value?: HTMLElement): HTMLElement => {
      const f = this.el("label", "ez-field");
      const head = this.el("span", "ez-label ez-label-row");
      head.append(this.el("span", "", key, label), ...(value ? [value] : []));
      f.append(head, control);
      return f;
    };
    const language = this.el("div", "ez-field");
    const languageLabel = this.el("span", "ez-label", "infoLanguage", "Language");
    language.append(languageLabel);
    const voices = this.el("div", "ez-segments");
    voices.setAttribute("role", "radiogroup");
    const voiceField = this.el("div", "ez-field");
    voiceField.append(this.el("span", "ez-label", "readAloudVoice", "Voice"), voices);
    const speed = this.el("input", "settings-range");
    const speedValue = this.el("span", "ez-value");
    this.audioFields = [
      language, voiceField, field("ttReadAloudSpeed", "Reading speed", speed, speedValue),
    ];
    const [languageField, , speedField] = this.audioFields as [HTMLElement, HTMLElement, HTMLElement];
    row.append(languageField, voiceField, pagesField, this.dpiField, speedField);
    const keep = this.check("expKeepAnn", "Keep annotations", "expKeepAnnSub", "Highlights, sticky notes, drawings, signatures and stamps");
    this.keep = keep.input;
    this.keep.checked = true;
    this.keep.addEventListener("change", () => this.refresh());
    this.keepRow = keep.row;
    pane.append(...this.documentFormats, this.audioSection, this.bookFormats, row, keep.row);

    this.summary = this.el("div", "ez-summary");
    this.body.append(pane, this.summary);
    this.okBtn.addEventListener("click", () => this.confirm());
    const listen = this.el("button", "btn ez-listen");
    listen.type = "button";
    this.listenLabel = this.el("span");
    listen.append(this.el("span", "ez-listen-icon"), this.listenLabel);
    this.footer.prepend(listen);
    this.audio = new AudioOptions({ language, languageLabel, voices, speed, speedValue, listen }, () => this.refresh());
    this.audioFields.push(listen);
    this.picker = this.audio.picker;
  }

  onExport(cb: (r: ExportRequest) => void): void { this.handlers.push(cb); }

  open(pageCount: number, audio: AudioSource | null = null): void {
    this.book = null;
    if (!audio && this.format === "mp3") this.format = "png";
    this.start(pageCount, audio);
  }

  openBook(book: { pageCount: number; canConvert: boolean }, audio: AudioSource): void {
    this.book = book;
    if (this.format !== "mp3") this.format = book.canConvert ? "pdf" : "mp3";
    this.start(book.pageCount, audio);
  }

  private start(pageCount: number, audio: AudioSource | null): void {
    this.pageCount = pageCount;
    this.pagesInput.value = "";
    this.audio.open(audio);
    this.refresh();
    this.show();
  }

  override close(): void {
    super.close();
    this.audio.close();
  }

  private pages(): number[] | null {
    return parsePageRange(this.pagesInput.value, this.pageCount);
  }

  private confirm(): void {
    if (this.okBtn.disabled) return;
    if (this.book && this.format === "pdf") {
      this.close();
      for (const h of this.handlers) h({ kind: "book" });
      return;
    }
    const pages = this.pages();
    if (!pages) return;
    const { choice } = this.audio;
    if (this.format === "mp3" && !choice) return;
    const req: ExportRequest = this.format === "mp3"
      ? { kind: "audio", pages, choice: choice! }
      : { kind: "pages", format: this.format, pages, dpi: this.dpi, annotations: this.keep.checked && !isDocFormat(this.format) };
    this.close();
    for (const h of this.handlers) h(req);
  }

  private summarizeAudio(pages: number[]): void {
    this.audio.look(pages);
    const { choice, letters, busy } = this.audio;
    const problem = busy
      ? this.tr("msgAudioBusy", "An MP3 file is already being made.")
      : choice ? null : this.tr("msgReadAloudLanguage", "Read aloud speaks these languages: {languages}.").replace("{languages}", spokenLanguages());
    this.okBtn.disabled = problem !== null;
    if (problem !== null) this.say(problem, true);
    else if (choice && letters) {
      this.say(this.tr("expAudioSummary", "About {time} of listening. Ready in about {wait}.")
        .replace("{time}", durationText(listeningSeconds(letters, choice.language, choice.speed)))
        .replace("{wait}", durationText(makingSeconds(letters, choice.language))));
    }
  }

  private say(text: string, error = false): void {
    this.summary.textContent = text;
    this.summary.hidden = !text && this.format !== "mp3";
    this.summary.classList.toggle("error", error);
  }

  protected override refresh(): void {
    if (!this.audio) return;
    for (const [f, b] of this.formatBtns) b.classList.toggle("active", f === this.format);
    const doc = isDocFormat(this.format);
    const mp3 = this.format === "mp3";
    const book = this.book !== null;
    const wholeBook = book && !mp3;
    for (const el of this.documentFormats) el.hidden = book;
    this.bookFormats.hidden = !book;
    this.bookPdf.hidden = !this.book?.canConvert;
    this.dpiField.hidden = this.format === "pdf" || doc || mp3;
    this.keepRow.hidden = book || doc || mp3;
    this.optionsRow.hidden = wholeBook;
    this.audioSection.hidden = book || !this.audio.available;
    for (const field of this.audioFields) field.hidden = !mp3;
    this.listenLabel.textContent = this.audio.state === "stopped" ? this.tr("expAudioListen", "Listen to a sample") : this.tr("expAudioStop", "Stop");
    this.audio.render();
    this.dpiSelect.value = String(this.dpi);
    this.pagesInput.placeholder = this.tr("expAllPages", "All ({n})").replace("{n}", String(this.pageCount));

    this.say("");
    const pages = wholeBook ? [] : this.pages();
    this.okBtn.disabled = !pages;
    if (!pages) this.say(this.tr("expBadPages", "Pages: type for example {example} (the document has {n}).")
      .replace("{example}", pageExample(this.pageCount)).replace("{n}", String(this.pageCount)), true);
    else if (mp3) this.summarizeAudio(pages);
  }
}
