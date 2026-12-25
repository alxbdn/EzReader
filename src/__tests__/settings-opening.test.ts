// @vitest-environment jsdom
import indexHtml from "../../index.html?raw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSettingsHost } from "./fake-backend";

vi.hoisted(() => {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

import { SettingsModal, loadSettings } from "../settings";

function mount(): SettingsModal {
  const start = indexHtml.indexOf('<div id="settings-modal"');
  const end = indexHtml.indexOf('<div id="toast"');
  document.body.innerHTML = `<div id="viewer-scroll"></div>${indexHtml.slice(start, end)}`;
  return new SettingsModal(fakeSettingsHost());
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

  it("knows whether the user chose, also from before the question existed", () => {
    expect(loadSettings().openingChosen).toBe(false);
    localStorage.setItem("pdf-rider-settings", JSON.stringify({ openingMode: "tabs" }));
    expect(loadSettings().openingChosen).toBe(false);
    localStorage.setItem("pdf-rider-settings", JSON.stringify({ openingMode: "windows" }));
    expect(loadSettings().openingChosen).toBe(true);

    localStorage.clear();
    mount();
    select().value = "tabs";
    select().dispatchEvent(new Event("change"));
    expect(loadSettings()).toMatchObject({ openingMode: "tabs", openingChosen: true });
  });

  it("keeps the choice made in another window", () => {
    const first = mount();
    const second = new SettingsModal(fakeSettingsHost());
    first.setOpeningMode("windows");
    second.setTheme("dark");
    expect(loadSettings()).toMatchObject({ theme: "dark", openingMode: "windows", openingChosen: true });
  });

  it("falls back to tabs for an unknown stored value", () => {
    localStorage.setItem("pdf-rider-settings", JSON.stringify({ openingMode: "nope" }));
    expect(loadSettings().openingMode).toBe("tabs");
  });
});
