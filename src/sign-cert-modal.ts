import { Modal } from "./modal";
import { ICON_LOCK } from "./icons";
import {
  listSigningCertificates,
  openCertificateDialog,
  type CertificateSummary,
  type SignPdfRequest,
} from "./tauri-bridge";

type CertSource = "os" | "p12";

export class SignCertModal extends Modal {
  private source: CertSource = "os";
  private certs: CertificateSummary[] = [];
  private p12Path = "";
  private pageNum = 1;
  private onSubmit: ((req: SignPdfRequest) => Promise<boolean>) | null = null;
  private busy = false;

  private osBtn: HTMLButtonElement;
  private p12Btn: HTMLButtonElement;
  private osSection: HTMLElement;
  private certSelect: HTMLSelectElement;
  private osEmpty: HTMLElement;
  private p12Section: HTMLElement;
  private p12Name: HTMLElement;
  private p12Browse: HTMLButtonElement;
  private pwInput: HTMLInputElement;
  private reasonInput: HTMLInputElement;
  private locationInput: HTMLInputElement;
  private visibleCheck: HTMLInputElement;
  private errorEl: HTMLElement;

  constructor() {
    super("sig-cert-box", "certSignTitle", "Sign with a certificate", "certSignOk", "Sign and save…", ICON_LOCK);

    const seg = this.el("div", "toolbar-segment sig-cert-seg");
    this.osBtn = this.el("button", "tool-btn");
    this.osBtn.type = "button";
    this.osBtn.dataset["certSource"] = "os";
    this.text(this.osBtn, "certSourceOs", "System certificate");
    this.osBtn.addEventListener("click", () => this.setSource("os"));

    this.p12Btn = this.el("button", "tool-btn");
    this.p12Btn.type = "button";
    this.p12Btn.dataset["certSource"] = "p12";
    this.text(this.p12Btn, "certSourceP12", "File (.p12 / .pfx)");
    this.p12Btn.addEventListener("click", () => this.setSource("p12"));
    seg.append(this.osBtn, this.p12Btn);

    this.osSection = this.el("div", "sig-cert-section");
    const certLabel = this.el("label", "ez-field");
    const certCap = this.el("span", "ez-label");
    this.text(certCap, "certSelectLabel", "Certificate");
    this.certSelect = this.el("select", "ez-input");
    this.certSelect.addEventListener("change", () => this.refresh());
    certLabel.append(certCap, this.certSelect);
    this.osEmpty = this.el("p", "sig-cert-note");
    this.text(this.osEmpty, "certNoneFound", "No signing certificate found in your system store. Use a .p12 or .pfx file instead.");
    this.osEmpty.hidden = true;
    this.osSection.append(certLabel, this.osEmpty);

    this.p12Section = this.el("div", "sig-cert-section");
    const fileRow = this.el("div", "sig-cert-file-row");
    this.p12Name = this.el("span", "sig-cert-file-name");
    this.p12Browse = this.el("button", "btn");
    this.p12Browse.type = "button";
    this.text(this.p12Browse, "optBrowse", "Browse…");
    this.p12Browse.addEventListener("click", () => void this.pickP12());
    fileRow.append(this.p12Name, this.p12Browse);

    const pwField = this.el("label", "ez-field");
    const pwCap = this.el("span", "ez-label");
    this.text(pwCap, "certPasswordLabel", "Certificate password");
    this.pwInput = this.el("input", "ez-input");
    this.pwInput.type = "password";
    this.pwInput.autocomplete = "off";
    this.pwInput.addEventListener("input", () => { this.errorEl.hidden = true; });
    pwField.append(pwCap, this.pwInput);
    this.p12Section.append(fileRow, pwField);

    const reasonField = this.el("label", "ez-field");
    const reasonCap = this.el("span", "ez-label");
    this.text(reasonCap, "certReasonLabel", "Reason (optional)");
    this.reasonInput = this.el("input", "ez-input");
    this.reasonInput.type = "text";
    reasonField.append(reasonCap, this.reasonInput);

    const locField = this.el("label", "ez-field");
    const locCap = this.el("span", "ez-label");
    this.text(locCap, "certLocationLabel", "Location (optional)");
    this.locationInput = this.el("input", "ez-input");
    this.locationInput.type = "text";
    locField.append(locCap, this.locationInput);

    const visRow = this.el("label", "sig-cert-check");
    this.visibleCheck = this.el("input", "");
    this.visibleCheck.type = "checkbox";
    this.visibleCheck.checked = true;
    const visCap = this.el("span", "");
    this.text(visCap, "certVisibleStamp", "Place visible signature stamp on the current page");
    visRow.append(this.visibleCheck, visCap);

    this.errorEl = this.el("p", "ez-error");
    this.errorEl.hidden = true;

    this.body.append(seg, this.osSection, this.p12Section, reasonField, locField, visRow, this.errorEl);
    this.okBtn.addEventListener("click", () => void this.confirm());
  }

  async open(pageNum: number, onSubmit: (req: SignPdfRequest) => Promise<boolean>): Promise<void> {
    this.pageNum = pageNum;
    this.onSubmit = onSubmit;
    this.busy = false;
    this.p12Path = "";
    this.pwInput.value = "";
    this.reasonInput.value = "";
    this.locationInput.value = "";
    this.errorEl.hidden = true;
    try {
      this.certs = await listSigningCertificates();
    } catch {
      this.certs = [];
    }
    this.populateCerts();
    this.source = this.certs.length > 0 ? "os" : "p12";
    this.refresh();
    this.show();
  }

  showError(message: string): void {
    this.errorEl.textContent = message;
    this.errorEl.hidden = false;
  }

  private setSource(src: CertSource): void {
    this.source = src;
    this.errorEl.hidden = true;
    this.refresh();
  }

  private populateCerts(): void {
    this.certSelect.replaceChildren();
    for (const c of this.certs) {
      const opt = document.createElement("option");
      opt.value = c.id;
      opt.textContent = c.issuer ? `${c.subject} — ${c.issuer}` : c.subject;
      this.certSelect.append(opt);
    }
  }

  private async pickP12(): Promise<void> {
    try {
      const path = await openCertificateDialog();
      if (!path) return;
      this.p12Path = path;
      this.errorEl.hidden = true;
      this.refresh();
    } catch {}
  }

  protected override refresh(): void {
    this.osBtn.classList.toggle("active", this.source === "os");
    this.p12Btn.classList.toggle("active", this.source === "p12");
    this.osSection.hidden = this.source !== "os";
    this.p12Section.hidden = this.source !== "p12";
    this.osEmpty.hidden = this.certs.length > 0;
    this.certSelect.disabled = this.certs.length === 0;
    this.p12Name.textContent = this.p12Path
      ? this.p12Path.split(/[\\/]/).pop() ?? this.p12Path
      : this.tr("certNoFile", "No file selected");
    const ready = this.source === "os" ? this.certs.length > 0 && !!this.certSelect.value : !!this.p12Path;
    this.okBtn.disabled = this.busy || !ready;
  }

  private async confirm(): Promise<void> {
    if (this.busy || !this.onSubmit) return;
    const req: SignPdfRequest = {
      ...(this.source === "os"
        ? { thumbprint: this.certSelect.value }
        : { p12Path: this.p12Path, password: this.pwInput.value }),
      ...(this.reasonInput.value.trim() ? { reason: this.reasonInput.value.trim() } : {}),
      ...(this.locationInput.value.trim() ? { location: this.locationInput.value.trim() } : {}),
      ...(this.visibleCheck.checked
        ? { visible: { page: this.pageNum, x: 36, y: 36, width: 210, height: 48 } }
        : {}),
    };
    this.busy = true;
    this.errorEl.hidden = true;
    this.refresh();
    try {
      const ok = await this.onSubmit(req);
      if (ok) this.close();
    } finally {
      this.busy = false;
      this.refresh();
    }
  }
}
