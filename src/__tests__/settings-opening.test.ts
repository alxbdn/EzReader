// @vitest-environment jsdom
import indexHtml from "../../index.html?raw";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

vi.mock("../tauri-bridge", () => ({
  quickLookState: vi.fn(async () => ({ available: false, enabled: false })),
  setQuickLook: vi.fn(),
  checkPdfAssociation: vi.fn(async () => false),
  registerPdfHandler: vi.fn(),
  unregisterPdfHandler: vi.fn(),
  registerPrintVerb: vi.fn(),
  openDefaultAppsSettings: vi.fn(),
}));

import { SettingsModal, loadSettings } from "../settings";

function mount(): SettingsModal {
  const start = indexHtml.indexOf('<div id="settings-modal"');
  const end = indexHtml.indexOf('<div id="toast"');
  document.body.innerHTML = `<div id="viewer-scroll"></div>${indexHtml.slice(start, end)}`;
  return new SettingsModal();
}

const select = () => document.getElementById("settings-opening") as HTMLSelectElement;

describe("opening files setting", () => {
  beforeEach(() => localStorage.clear());

  it("opens files from the file manager as tabs by default", () => {
    const settings = mount();
    expect(settings.getSettings().openingMode).toBe("tabs");
    expect(select().value).toBe("tabs");
    expect(select().options.length).toBe(2);
  });

  it("remembers separate windows", () => {
    mount();
    select().value = "windows";
    select().dispatchEvent(new Event("change"));
    expect(loadSettings().openingMode).toBe("windows");
    mount();
    expect(select().value).toBe("windows");
    expect(loadSettings().openingMode).toBe("windows");
  });

  it("falls back to tabs for an unknown stored value", () => {
    localStorage.setItem("pdf-rider-settings", JSON.stringify({ openingMode: "nope" }));
    expect(loadSettings().openingMode).toBe("tabs");
  });
});
