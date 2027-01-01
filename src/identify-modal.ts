import { Modal } from "./modal";
import { ICON_CHECK, ICON_IDENTIFY, ICON_INFO } from "./icons";
import type { CopyMatch } from "./copy-tracking";

export type IdentifyState =
  | { kind: "reading" }
  | { kind: "searching"; done: number; total: number }
  | { kind: "found"; match: CopyMatch; madeAt: string }
  | { kind: "none" }
  | { kind: "empty" }
  | { kind: "failed"; error: string };

export class IdentifyModal extends Modal {
  private readonly search = this.el("div", "settings-card id-search");
  private readonly searchText = this.el("span", "settings-label");
  private readonly count = this.el("span", "wm-count");
  private readonly fill = this.el("div", "ez-bar-fill");
  private readonly main = this.el("div", "settings-card settings-card-row id-main");
  private readonly mark = this.el("span", "id-mark");
  private readonly caption = this.el("span", "settings-hint", "idRecipient", "Recipient");
  private readonly headline = this.el("span", "id-title");
  private readonly code = this.el("span", "wm-code");
  private readonly rows = this.el("dl", "settings-grid id-rows");
  private readonly note = this.el("div", "wm-note");
  private state: IdentifyState = { kind: "reading" };

  constructor() {
    super("identify-box", "idTitle", "Identify a copy", "dlgClose", "Close", ICON_IDENTIFY);
    this.cancelBtn.hidden = true;
    this.okBtn.addEventListener("click", () => this.close());
    const line = this.el("div", "wm-row");
    line.append(this.searchText, this.count);
    const bar = this.el("div", "ez-bar id-bar");
    bar.append(this.fill);
    this.search.append(line, bar);
    const text = this.el("span", "settings-card-text");
    text.append(this.caption, this.headline);
    this.main.append(this.mark, text, this.code);
    this.note.innerHTML = ICON_INFO;
    this.note.append(this.el("span", "", "idNote", "Works with copies watermarked by EzReader on this computer, even resized or recompressed. A photo or a cropped page may not be recognized."));
    this.body.append(this.search, this.main, this.rows, this.note);
  }

  open(): void {
    this.set({ kind: "reading" });
    this.show();
    this.okBtn.focus();
  }

  set(state: IdentifyState): void {
    this.state = state;
    this.refresh();
  }

  protected override refresh(): void {
    const s = this.state;
    const busy = s.kind === "reading" || s.kind === "searching";
    const record = s.kind === "found" ? s.match.record : null;
    this.search.hidden = !busy;
    this.main.hidden = busy;
    this.rows.hidden = !record;
    this.note.hidden = !!record;
    if (busy) {
      const { done, total } = s.kind === "searching" ? s : { done: 0, total: 0 };
      this.searchText.textContent = s.kind === "searching"
        ? this.tr("idSearching", "Comparing with your copies…")
        : this.tr("idReading", "Reading the hidden code…");
      this.count.textContent = total ? `${done}/${total}` : "";
      this.fill.style.width = `${total ? (100 * done) / total : 0}%`;
      return;
    }
    this.mark.innerHTML = record ? ICON_CHECK : ICON_IDENTIFY;
    this.mark.classList.toggle("ok", !!record);
    this.caption.hidden = !record?.recipient;
    this.code.textContent = record?.code ?? "";
    this.code.hidden = !record?.code;
    this.headline.classList.toggle("found", !!record);
    this.headline.textContent = this.verdict();
    if (s.kind !== "found") return;
    const r = s.match.record;
    const rows: [string, string][] = [
      [this.tr("idText", "Watermark text"), r.text],
      ...(r.date ? [[this.tr("idDate", "Date on the watermark"), r.date] as [string, string]] : []),
      [this.tr("idFile", "Saved as"), r.file],
      [this.tr("idMadeAt", "Made on"), s.madeAt],
    ];
    this.rows.replaceChildren(...rows.map(([name, value]) => {
      const cell = this.el("div", "settings-card id-cell");
      const dt = this.el("dt", "settings-hint");
      dt.textContent = name;
      const dd = this.el("dd", "id-value");
      dd.textContent = value;
      cell.append(dt, dd);
      return cell;
    }));
  }

  private verdict(): string {
    const s = this.state;
    if (s.kind === "found") {
      const { recipient, code } = s.match.record;
      return recipient || (code ? this.tr("idFound", "This is the copy") : this.tr("idFoundNoCode", "This is a copy without a code"));
    }
    if (s.kind === "empty") return this.tr("idEmpty", "No copy has been watermarked on this computer yet.");
    if (s.kind === "failed") return this.tr("idFailed", "Couldn't read the document: {err}").replace("{err}", s.error);
    return this.tr("idNone", "None of the copies watermarked on this computer matches this document.");
  }
}
