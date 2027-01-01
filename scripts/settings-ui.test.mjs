import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const INDEX_HTML = readFileSync("index.html", "utf8");
const APP_CSS = readFileSync("src/styles/app.css", "utf8");

describe("settings dialog and select controls", () => {
  it("replaces native dropdown arrows with the EzDesign chevron", () => {
    expect(APP_CSS).toContain("--select-chevron:");
    expect(APP_CSS).toMatch(/\.settings-select,\s*\.toolbar-select\s*\{[^}]*?appearance:\s*none;[^}]*?background-image:\s*var\(--select-chevron\);/);
    expect(APP_CSS).toMatch(/\.opt-pick select\s*\{[^}]*?appearance:\s*none;[^}]*?background:\s*var\(--select-chevron\)/);
  });

  it("styles the settings dialog with EzDesign cards and omits controls already in the chrome", () => {
    const start = INDEX_HTML.indexOf('<div id="settings-modal"');
    const end = INDEX_HTML.indexOf('<div id="toast"');
    const modal = INDEX_HTML.slice(start, end);
    expect(modal).toContain('class="ez-modal-title"');
    expect(modal).toContain('class="ez-modal-icon"');
    expect(modal).toContain('class="settings-grid"');
    expect(modal).toContain('class="settings-card');
    expect(modal).toContain('class="settings-switch"');
    for (const id of [
      "settings-zoom",
      "settings-date-format",
      "settings-opening",
      "settings-outline-expanded",
      "settings-spellcheck",
      "settings-ppi",
      "settings-calib-card",
      "settings-quick-look",
      "settings-quick-look-hint",
    ]) {
      expect(modal, id).toContain(`id="${id}"`);
    }
    for (const removed of [
      "settings-lang",
      "settings-theme",
      "settings-brightness",
      "settings-default-btn",
      "settingsInterface",
      "settingsDefaultApp",
    ]) {
      expect(modal, removed).not.toContain(removed);
    }
  });
});
