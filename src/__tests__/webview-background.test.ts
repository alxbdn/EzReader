// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const setBackgroundColor = vi.hoisted(() => vi.fn(() => Promise.resolve()));
const dark = vi.hoisted(() => ({ matches: false }));

vi.hoisted(() => {
  window.matchMedia = ((query: string) => ({
    get matches() { return dark.matches; },
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ setBackgroundColor }),
}));

import { applyTheme } from "../settings";
import { syncWebviewBackground } from "../webview-background";

describe("webview background", () => {
  beforeEach(() => {
    setBackgroundColor.mockClear();
    dark.matches = false;
  });

  it("paints the webview in the dark viewer color in dark theme", () => {
    applyTheme("dark");
    expect(setBackgroundColor).toHaveBeenLastCalledWith("#18181b");
  });

  it("paints the webview in the light viewer color in light theme", () => {
    applyTheme("light");
    expect(setBackgroundColor).toHaveBeenLastCalledWith("#f4f4f5");
  });

  it("follows the system theme", () => {
    dark.matches = true;
    applyTheme("system");
    expect(setBackgroundColor).toHaveBeenLastCalledWith("#18181b");
  });

  it("ignores a webview that is not available", () => {
    setBackgroundColor.mockImplementationOnce(() => { throw new Error("no webview"); });
    expect(() => syncWebviewBackground("dark")).not.toThrow();
  });
});
