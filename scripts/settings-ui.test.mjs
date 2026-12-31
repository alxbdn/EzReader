import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const INDEX_HTML = readFileSync("index.html", "utf8");
const APP_CSS = readFileSync("src/styles/app.css", "utf8");

describe("settings dialog and select controls", () => {
  it("replaces native dropdown arrows with the EzDesign chevron", () => {
    expect(APP_CSS).toContain("--select-chevron:");
    expect(APP_CSS).toMatch(/\.settings-select,\s*\.opt-select,\s*\.toolbar-select\s*\{[\s\S]*?appearance:\s*none;[\s\S]*?background-image:\s*var\(--select-chevron\);/);
  });

  it("styles the settings dialog with EzDesign groups, switches, and gear icon", () => {
    const start = INDEX_HTML.indexOf('<div id="settings-modal"');
    const end = INDEX_HTML.indexOf('<div id="toast"');
    const modal = INDEX_HTML.slice(start, end);
    expect(modal).toContain('class="ez-modal-title"');
    expect(modal).toContain('class="ez-modal-icon"');
    expect(modal).toContain('class="settings-group"');
    expect(modal).toContain('class="settings-switch"');
    for (const id of [
      "settings-lang",
      "settings-theme",
      "settings-zoom",
      "settings-date-format",
      "settings-opening",
      "settings-brightness",
      "settings-brightness-val",
      "settings-outline-expanded",
      "settings-spellcheck",
      "settings-ppi",
      "settings-calib-card",
      "settings-default-btn",
      "settings-quick-look",
      "settings-quick-look-hint",
    ]) {
      expect(modal, id).toContain(`id="${id}"`);
    }
  });
});
