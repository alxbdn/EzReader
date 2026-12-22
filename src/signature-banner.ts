import type { Translations } from "./i18n";
import { ICON_CIRCLE_CHECK, ICON_CIRCLE_X, ICON_LOCK } from "./icons";
import type { PdfSignatureInfo } from "./tauri-bridge";

type Key = keyof Translations;

export class SignatureBanner {
  readonly el: HTMLElement;
  private bar: HTMLElement;
  private iconEl: HTMLElement;
  private summaryEl: HTMLElement;
  private toggleBtn: HTMLButtonElement;
  private detailsEl: HTMLElement;
  private signatures: PdfSignatureInfo[] = [];
  private expanded = false;
  private request = 0;
  private t: Translations = {} as Translations;

  constructor() {
    this.el = document.createElement("div");
    this.el.className = "sig-banner";
    this.el.hidden = true;

    this.bar = document.createElement("div");
    this.bar.className = "sig-banner-bar";
    this.iconEl = document.createElement("span");
    this.iconEl.className = "sig-banner-icon";
    this.summaryEl = document.createElement("span");
    this.summaryEl.className = "sig-banner-summary";
    this.toggleBtn = document.createElement("button");
    this.toggleBtn.type = "button";
    this.toggleBtn.className = "btn sig-banner-toggle";
    this.toggleBtn.addEventListener("click", () => {
      this.expanded = !this.expanded;
      this.render();
    });
    this.bar.append(this.iconEl, this.summaryEl, this.toggleBtn);

    this.detailsEl = document.createElement("div");
    this.detailsEl.className = "sig-banner-details";
    this.detailsEl.hidden = true;

    this.el.append(this.bar, this.detailsEl);
  }

  get hasSignatures(): boolean {
    return this.signatures.length > 0;
  }

  async follow(path: string | null, inspect: (path: string) => Promise<PdfSignatureInfo[]>): Promise<void> {
    const request = ++this.request;
    this.setSignatures([]);
    if (!path) return;
    const signatures = await inspect(path).catch(() => []);
    if (request === this.request) this.setSignatures(signatures);
  }

  setSignatures(signatures: PdfSignatureInfo[]): void {
    this.signatures = signatures;
    this.expanded = false;
    this.render();
  }

  applyTranslations(t: Translations): void {
    this.t = t;
    this.render();
  }

  private tr(key: Key, fb: string): string {
    const v = this.t[key];
    return typeof v === "string" ? v : fb;
  }

  private render(): void {
    if (this.signatures.length === 0) {
      this.el.hidden = true;
      return;
    }
    this.el.hidden = false;
    const anyModified = this.signatures.some((s) => s.status === "modified");
    const allIntact = this.signatures.every((s) => s.status === "intact");
    this.el.classList.toggle("sig-valid", allIntact);
    this.el.classList.toggle("sig-invalid", anyModified);

    this.iconEl.innerHTML = anyModified ? ICON_CIRCLE_X : allIntact ? ICON_CIRCLE_CHECK : ICON_LOCK;
    const first = this.signatures[0];
    const count = this.signatures.length;
    if (anyModified) {
      this.summaryEl.textContent = this.tr("sigBannerModified", "Signed by {signer} · Document modified after signing")
        .replace("{signer}", first.signer);
    } else if (allIntact) {
      this.summaryEl.textContent = count === 1
        ? this.tr("sigBannerIntactOne", "Signed by {signer} · Document intact").replace("{signer}", first.signer)
        : this.tr("sigBannerIntactMany", "{n} valid digital signatures · Document intact").replace("{n}", String(count));
    } else {
      this.summaryEl.textContent = this.tr("sigBannerUnknown", "Signed by {signer} · Unverified signature")
        .replace("{signer}", first.signer);
    }
    this.toggleBtn.textContent = this.expanded
      ? this.tr("sigBannerHide", "Hide details")
      : this.tr("sigBannerShow", "Details");

    this.detailsEl.hidden = !this.expanded;
    if (!this.expanded) return;

    this.detailsEl.replaceChildren();
    for (const sig of this.signatures) {
      const row = document.createElement("div");
      row.className = "sig-detail-row";
      const head = document.createElement("div");
      head.className = "sig-detail-head";
      const name = document.createElement("strong");
      name.textContent = sig.signer;
      const badge = document.createElement("span");
      badge.className = `sig-detail-badge ${sig.status}`;
      badge.textContent = sig.status === "intact"
        ? this.tr("sigStatusIntact", "Intact")
        : sig.status === "modified"
          ? this.tr("sigStatusModified", "Modified")
          : this.tr("sigStatusUnknown", "Unverified");
      head.append(name, badge);
      if (sig.isPades) {
        const pades = document.createElement("span");
        pades.className = "sig-detail-tag";
        pades.textContent = "PAdES";
        head.append(pades);
      }
      const meta = document.createElement("div");
      meta.className = "sig-detail-meta";
      const parts: string[] = [];
      if (sig.issuer) parts.push(`${this.tr("sigIssuer", "Issuer")}: ${sig.issuer}`);
      if (sig.reason) parts.push(`${this.tr("sigReason", "Reason")}: ${sig.reason}`);
      if (sig.location) parts.push(`${this.tr("sigLocation", "Location")}: ${sig.location}`);
      if (sig.signingTime) parts.push(sig.signingTime.replace(/^D:/, ""));
      meta.textContent = parts.join(" · ");
      row.append(head, meta);
      this.detailsEl.append(row);
    }
  }
}
