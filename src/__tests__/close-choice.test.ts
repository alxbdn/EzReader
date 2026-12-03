// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

import { askWhatToClose, hasSeveralTabs } from "../close-choice";

function button(label: string): HTMLButtonElement {
  const found = [...document.querySelectorAll("button")].find((b) => b.textContent === label);
  if (!found) throw new Error(`no button labelled ${label}`);
  return found as HTMLButtonElement;
}

describe("closing a window that holds several tabs", () => {
  it("only asks when more than one tab is open", () => {
    expect(hasSeveralTabs(0)).toBe(false);
    expect(hasSeveralTabs(1)).toBe(false);
    expect(hasSeveralTabs(2)).toBe(true);
  });

  it("offers closing the current tab", async () => {
    const answer = askWhatToClose("fr");
    expect(document.body.textContent).toContain("Fermer l'application");
    button("Fermer cet onglet").click();
    await expect(answer).resolves.toBe("tab");
    expect(document.querySelector(".confirm-dialog")).toBeNull();
  });

  it("offers closing the whole application", async () => {
    const answer = askWhatToClose("fr");
    button("Fermer l'application").click();
    await expect(answer).resolves.toBe("app");
  });

  it("cancels on Escape", async () => {
    const answer = askWhatToClose("fr");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await expect(answer).resolves.toBe("cancel");
  });
});
