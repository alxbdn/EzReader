import { Modal } from "./modal";
import { ICON_IDENTIFY } from "./icons";
import type { CopyMatch } from "./copy-tracking";

export type IdentifyState =
  | { kind: "reading" }
  | { kind: "searching"; done: number; total: number }
  | { kind: "found"; match: CopyMatch; madeAt: string }
  | { kind: "none" }
  | { kind: "empty" }
  | { kind: "failed"; error: string };

export class IdentifyModal extends Modal {
  private status: HTMLElement;
  private result: HTMLElement;
  private headline: HTMLElement;
  private code: HTMLElement;
  private rows: HTMLElement;
  private state: IdentifyState = { kind: "reading" };

  constructor() {
    super("identify-box", "idTitle", "Identify a copy", "dlgClose", "Close", ICON_IDENTIFY);
    this.cancelBtn.hidden = true;
    this.okBtn.addEventListener("click", () => this.close());
    this.status = this.el("p", "id-status");
    this.result = this.el("div", "id-result");
    const head = this.el("div", "id-head");
    this.headline = this.el("b", "id-headline");
    this.code = this.el("span", "wm-code");
    head.append(this.headline, this.code);
    this.rows = this.el("dl", "id-rows");
    this.result.append(head, this.rows);
    this.body.append(this.status, this.result, this.el("p", "wm-hint", "idNote", "Works with copies watermarked by EzReader on this computer, even resized or recompressed. A photo or a cropped page may not be recognized."));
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
    this.status.hidden = s.kind === "found";
    this.result.hidden = s.kind !== "found";
    this.box.classList.toggle("busy", s.kind === "reading" || s.kind === "searching");
    if (s.kind === "reading") this.status.textContent = this.tr("idReading", "Reading the hidden code…");
    if (s.kind === "searching") {
      this.status.textContent = this.tr("idSearching", "Comparing with your copies… {done}/{total}")
        .replace("{done}", String(s.done)).replace("{total}", String(s.total));
    }
    if (s.kind === "none") this.status.textContent = this.tr("idNone", "None of the copies watermarked on this computer matches this document.");
    if (s.kind === "empty") this.status.textContent = this.tr("idEmpty", "No copy has been watermarked on this computer yet.");
    if (s.kind === "failed") this.status.textContent = this.tr("idFailed", "Couldn't read the document: {err}").replace("{err}", s.error);
    if (s.kind !== "found") return;
    const r = s.match.record;
    this.headline.textContent = r.code ? this.tr("idFound", "This is the copy") : this.tr("idFoundNoCode", "This is a copy without a code");
    this.code.textContent = r.code ?? "";
    this.code.hidden = !r.code;
    const rows: [string, string][] = [
      ...(r.recipient ? [[this.tr("idRecipient", "Recipient"), r.recipient] as [string, string]] : []),
      [this.tr("idText", "Watermark text"), r.text],
      ...(r.date ? [[this.tr("idDate", "Date on the watermark"), r.date] as [string, string]] : []),
      [this.tr("idFile", "Saved as"), r.file],
      [this.tr("idMadeAt", "Made on"), s.madeAt],
    ];
    this.rows.replaceChildren(...rows.flatMap(([k, v]) => {
      const dt = document.createElement("dt");
      dt.textContent = k;
      const dd = document.createElement("dd");
      dd.textContent = v;
      return [dt, dd];
    }));
  }
}
