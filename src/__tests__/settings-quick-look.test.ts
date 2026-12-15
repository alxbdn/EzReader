// @vitest-environment jsdom
import indexHtml from "../../index.html?raw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CommandError } from "../errors";
import { fakeSettingsHost } from "./fake-backend";

vi.hoisted(() => {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

import { SettingsModal } from "../settings";

function mount(host = fakeSettingsHost()): SettingsModal {
  const start = indexHtml.indexOf('<div id="settings-modal"');
  const end = indexHtml.indexOf('<div id="toast"');
  document.body.innerHTML = indexHtml.slice(start, end);
  return new SettingsModal(host);
}

const flush = () => new Promise(r => setTimeout(r, 0));

describe("quick look setting", () => {
  beforeEach(() => localStorage.clear());

  it("stays hidden where the helper is not installed", async () => {
    const host = fakeSettingsHost({ quickLookState: vi.fn(async () => ({ available: false, enabled: false })) });
    mount(host).open();
    await flush();
    expect(document.getElementById("settings-quick-look-section")!.classList.contains("hidden")).toBe(true);
  });

  it("shows the current state and turns it on", async () => {
    const setQuickLook = vi.fn(async () => {});
    const host = fakeSettingsHost({
      quickLookState: vi.fn(async () => ({ available: true, enabled: false })),
      setQuickLook,
    });
    mount(host).open();
    await flush();
    const section = document.getElementById("settings-quick-look-section")!;
    const box = document.getElementById("settings-quick-look") as HTMLInputElement;
    expect(section.classList.contains("hidden")).toBe(false);
    expect(box.checked).toBe(false);
    box.checked = true;
    box.dispatchEvent(new Event("change"));
    await flush();
    expect(setQuickLook).toHaveBeenCalledWith(true);
    expect(box.checked).toBe(true);
  });

  it("goes back and explains when Windows blocks the startup helper", async () => {
    const host = fakeSettingsHost({
      quickLookState: vi.fn(async () => ({ available: true, enabled: false })),
      setQuickLook: vi.fn(async () => { throw new CommandError("other", "startup-blocked"); }),
    });
    mount(host).open();
    await flush();
    const box = document.getElementById("settings-quick-look") as HTMLInputElement;
    box.checked = true;
    box.dispatchEvent(new Event("change"));
    await flush();
    expect(box.checked).toBe(false);
    expect(document.getElementById("settings-quick-look-hint")!.textContent).toContain("Task Manager");
  });
});
