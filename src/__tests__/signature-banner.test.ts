// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { SignatureBanner } from "../signature-banner";
import { SignCertModal } from "../sign-cert-modal";
import { setIpcTransport, type PdfSignatureInfo, type SignPdfRequest } from "../tauri-bridge";

const sampleSig = (status: PdfSignatureInfo["status"]): PdfSignatureInfo => ({
  fieldName: "EzSig_1234",
  signer: "Alice Tester",
  issuer: "Example CA",
  reason: "Approved",
  location: "Paris",
  signingTime: "D:20261221120000Z",
  subFilter: "ETSI.CAdES.detached",
  thumbprint: "AABBCCDD",
  isPades: true,
  coversWholeFile: status === "intact",
  digestMatches: status === "intact",
  status,
});

describe("SignatureBanner and SignCertModal", () => {
  beforeEach(() => {
    setIpcTransport(null);
    document.body.innerHTML = "";
  });

  it("stays hidden when empty and shows intact or modified states with expandable details", () => {
    const banner = new SignatureBanner();
    expect(banner.el.hidden).toBe(true);
    expect(banner.hasSignatures).toBe(false);

    banner.setSignatures([sampleSig("intact")]);
    expect(banner.el.hidden).toBe(false);
    expect(banner.hasSignatures).toBe(true);
    expect(banner.el.classList.contains("sig-valid")).toBe(true);
    expect(banner.el.textContent).toContain("Alice Tester");

    banner.el.querySelector<HTMLButtonElement>(".sig-banner-toggle")!.click();
    expect(banner.el.querySelector(".sig-banner-details")!.textContent).toContain("PAdES");
    expect(banner.el.querySelector(".sig-banner-details")!.textContent).toContain("Example CA");

    banner.setSignatures([sampleSig("modified")]);
    expect(banner.el.classList.contains("sig-invalid")).toBe(true);
    expect(banner.el.textContent).toContain("modified");
  });

  it("shows only the signatures of the document followed last", async () => {
    const banner = new SignatureBanner();
    let finishSlow = (_: PdfSignatureInfo[]): void => {};
    const slow = banner.follow("/docs/slow.pdf", () => new Promise((resolve) => { finishSlow = resolve; }));
    await banner.follow("/docs/plain.pdf", async () => []);
    finishSlow([sampleSig("intact")]);
    await slow;
    expect(banner.hasSignatures).toBe(false);

    await banner.follow("/docs/signed.pdf", async () => [sampleSig("intact")]);
    expect(banner.hasSignatures).toBe(true);
    await banner.follow("/docs/broken.pdf", async () => { throw new Error("unreadable"); });
    expect(banner.hasSignatures).toBe(false);
    await banner.follow(null, async () => [sampleSig("intact")]);
    expect(banner.hasSignatures).toBe(false);
  });

  it("lists OS certificates and submits a signing request", async () => {
    setIpcTransport(async (cmd) => {
      if (cmd === "list_signing_certificates") {
        return [{ id: "DEADBEEF", subject: "Alice Tester", issuer: "Example CA", notAfter: null, source: "os" }];
      }
      throw new Error(`unexpected ${cmd}`);
    });

    const modal = new SignCertModal();
    const onSubmit = vi.fn<(req: SignPdfRequest) => Promise<boolean>>(async () => true);
    await modal.open(2, onSubmit);
    expect(modal.isOpen).toBe(true);
    expect(modal.okBtn.disabled).toBe(false);

    modal.okBtn.click();
    await new Promise((r) => setTimeout(r, 0));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    const req = onSubmit.mock.calls[0][0];
    expect(req.thumbprint).toBe("DEADBEEF");
    expect(req.visible?.page).toBe(2);
    expect(modal.isOpen).toBe(false);
  });
});
