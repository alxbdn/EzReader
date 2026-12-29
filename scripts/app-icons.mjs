import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ICONS = resolve(import.meta.dirname, "../src-tauri/icons");
const FULL_BLEED = 'viewBox="64 64 896 896"';

export const ICO_SIZES = [256, 128, 64, 48, 40, 32, 24, 20, 16];
export const TARGET_SIZES = [16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 256];
export const FULL_BLEED_LOGOS = { "Square30x30Logo.png": 30, "Square44x44Logo.png": 44, "StoreLogo.png": 50 };
export const PADDED_LOGOS = {
  "32x32.png": 32,
  "64x64.png": 64,
  "128x128.png": 128,
  "128x128@2x.png": 256,
  "icon.png": 512,
  "icon-source.png": 1024,
  "Square71x71Logo.png": 71,
  "Square89x89Logo.png": 89,
  "Square107x107Logo.png": 107,
  "Square142x142Logo.png": 142,
  "Square150x150Logo.png": 150,
  "Square284x284Logo.png": 284,
  "Square310x310Logo.png": 310,
};
const ICNS_TYPES = { ic11: 32, ic12: 64, ic07: 128, ic13: 256, ic08: 256, ic14: 512, ic09: 512, ic10: 1024 };

export function svgFor(size, { padded = false } = {}) {
  const read = (name) => readFileSync(join(ICONS, name), "utf8");
  if (!padded && (size === 16 || size === 20)) return read(`icon-${size}.svg`);
  const svg = read("icon.svg");
  return padded ? svg : svg.replace('viewBox="0 0 1024 1024"', FULL_BLEED);
}

export function packIco(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, png }, i) => {
    const at = 6 + 16 * i;
    header.writeUInt8(size % 256, at);
    header.writeUInt8(size % 256, at + 1);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(png.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...images.map(({ png }) => png)]);
}

export function packIcns(images) {
  const chunks = images.map(({ type, png }) => {
    const head = Buffer.alloc(8);
    head.write(type, 0, "ascii");
    head.writeUInt32BE(png.length + 8, 4);
    return Buffer.concat([head, png]);
  });
  const head = Buffer.alloc(8);
  head.write("icns", 0, "ascii");
  head.writeUInt32BE(8 + chunks.reduce((total, chunk) => total + chunk.length, 0), 4);
  return Buffer.concat([head, ...chunks]);
}

async function main() {
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 1 });

  const render = async (size, options) => {
    const svg = svgFor(size, options).replace(/ width="\d+" height="\d+">/, ` width="${size}" height="${size}">`);
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>*{margin:0}svg{display:block}</style>${svg}`);
    return page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
  };
  const save = (name, data) => writeFileSync(join(ICONS, name), data);

  for (const [name, size] of Object.entries(FULL_BLEED_LOGOS)) save(name, await render(size));
  for (const [name, size] of Object.entries(PADDED_LOGOS)) save(name, await render(size, { padded: true }));
  for (const size of TARGET_SIZES) {
    const png = await render(size);
    for (const suffix of ["", "_altform-unplated", "_altform-lightunplated"]) {
      save(`msix/Square44x44Logo.targetsize-${size}${suffix}.png`, png);
    }
  }

  const ico = [];
  for (const size of ICO_SIZES) ico.push({ size, png: await render(size) });
  save("icon.ico", packIco(ico));

  const icns = [];
  for (const [type, size] of Object.entries(ICNS_TYPES)) icns.push({ type, png: await render(size, { padded: true }) });
  save("icon.icns", packIcns(icns));

  await browser.close();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
