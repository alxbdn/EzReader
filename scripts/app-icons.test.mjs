import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FULL_BLEED_LOGOS, ICO_SIZES, PADDED_LOGOS, TARGET_SIZES, packIcns, packIco, svgFor } from "./app-icons.mjs";

const icon = (name) => readFileSync(`src-tauri/icons/${name}`);
const pngSize = (png) => [png.readUInt32BE(16), png.readUInt32BE(20)];
const shapes = (svg) => [...svg.matchAll(/ d="([^"]+)"/g)].map((match) => match[1]);

describe("app icons", () => {
  it("ships every PNG logo at the size its name promises", () => {
    for (const [name, size] of Object.entries({ ...FULL_BLEED_LOGOS, ...PADDED_LOGOS })) {
      expect(pngSize(icon(name)), name).toEqual([size, size]);
    }
    for (const size of TARGET_SIZES) {
      for (const suffix of ["", "_altform-unplated", "_altform-lightunplated"]) {
        expect(pngSize(icon(`msix/Square44x44Logo.targetsize-${size}${suffix}.png`))).toEqual([size, size]);
      }
    }
  });

  it("puts the same drawing in the Windows icon and the Store package", () => {
    const ico = icon("icon.ico");
    expect(ico.readUInt16LE(4)).toBe(ICO_SIZES.length);
    ICO_SIZES.forEach((size, i) => {
      const at = 6 + 16 * i;
      const png = ico.subarray(ico.readUInt32LE(at + 12), ico.readUInt32LE(at + 12) + ico.readUInt32LE(at + 8));
      expect(pngSize(png)).toEqual([size, size]);
      if (TARGET_SIZES.includes(size)) expect(png.equals(icon(`msix/Square44x44Logo.targetsize-${size}.png`))).toBe(true);
    });
  });

  it("uses pixel-aligned drawings where the full logo blurs", () => {
    expect(svgFor(16)).toContain('viewBox="0 0 16 16"');
    expect(svgFor(20)).toContain('viewBox="0 0 20 20"');
    expect(svgFor(24)).toContain('viewBox="64 64 896 896"');
    expect(svgFor(32, { padded: true })).toContain('viewBox="0 0 1024 1024"');
  });

  it("shows the app icon on the welcome screen", () => {
    const html = readFileSync("index.html", "utf8");
    const welcome = html.slice(html.indexOf('class="welcome-logo"'), html.indexOf('class="welcome-title"'));
    expect(shapes(welcome)).toEqual(shapes(svgFor(1024)));
  });

  it("packs icon containers whose lengths match their content", () => {
    const png = Buffer.from("png");
    const ico = packIco([{ size: 256, png }, { size: 16, png }]);
    expect([ico.length, ico.readUInt8(6), ico.readUInt8(22), ico.readUInt32LE(34)]).toEqual([44, 0, 16, 41]);
    const icns = packIcns([{ type: "ic07", png }]);
    expect([icns.toString("ascii", 0, 4), icns.readUInt32BE(4), icns.length]).toEqual(["icns", 19, 19]);
  });
});
