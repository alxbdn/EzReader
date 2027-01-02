import type { Page } from "@playwright/test";
import { expect, start, test } from "./fixture";
import { toolBar } from "./helpers";

const reader = (page: Page) => page.locator("#web-page-reader");
const picture = (page: Page) => page.frameLocator("#web-page-reader .web-page-frame").locator("img");
const zoom = (page: Page) => toolBar(page).locator(".zoom-label");
const box = (page: Page) => picture(page).evaluate((el) => {
  const { left, top, width, height } = el.getBoundingClientRect();
  return { left, top, width, height, window: el.ownerDocument.documentElement.clientWidth };
});

const PLAN = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2400 1600" onload="parent.document.title='hacked'">
<script>top.document.title = "hacked"</script>
<image href="http://example.org/tracker.png" width="10" height="10"/>
<rect x="100" y="100" width="600" height="300" fill="#1d4ed8"/><circle cx="1800" cy="1200" r="200" fill="#166534"/>
<foreignObject x="100" y="600" width="600" height="200"><div xmlns="http://www.w3.org/1999/xhtml" style="font-size:80px">Label</div></foreignObject></svg>`;

async function openPlan(page: Page, svg = PLAN, storage: Record<string, string> = {}, stub = {}) {
  await page.addInitScript((entries) => { for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v); }, storage);
  await start(page, { stub: { startupFile: "/books/plan.svg", ...stub }, files: { "plan.svg": Buffer.from(svg) } });
}

test.describe("SVG pictures", () => {
  test("fit the window without running scripts or loading anything", async ({ page }) => {
    const outside: string[] = [];
    page.on("request", (r) => { if (!["", "127.0.0.1"].includes(new URL(r.url()).hostname)) outside.push(r.url()); });
    await openPlan(page);
    await expect(picture(page)).toBeVisible();
    await expect.poll(() => picture(page).evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
    const { left, width, height, window } = await box(page);
    expect(width).toBeCloseTo(window - 40, 0);
    expect(left).toBeCloseTo(20, 0);
    expect(width / height).toBeCloseTo(1.5, 1);
    await expect(page).toHaveTitle(/^plan\.svg/);
    expect(outside).toEqual([]);
    for (const tool of [".search-pill", ".tb-export"]) await expect(toolBar(page).locator(tool)).toHaveJSProperty("inert", true);
    await expect(reader(page).locator(".sb-contents")).toBeHidden();
  });

  test("zoom around the pointer and keep the zoom of web pages", async ({ page }) => {
    await openPlan(page, PLAN, { "ezreader.web.zoom": "1.5" });
    await expect(zoom(page)).toHaveText("100 %");
    const frame = (await page.locator("#web-page-reader .web-page-frame").boundingBox())!;
    for (const percent of ["110 %", "125 %"]) {
      await page.keyboard.press("Control+=");
      await expect(zoom(page)).toHaveText(percent);
    }
    const at = { x: 600, y: 300 };
    const under = async () => {
      const b = await box(page);
      return { x: (at.x - b.left) / b.width, y: (at.y - b.top) / b.height };
    };
    const before = await under();
    await page.mouse.move(frame.x + at.x, frame.y + at.y);
    await page.keyboard.down("Control");
    for (let i = 0; i < 3; i++) await page.mouse.wheel(0, -100);
    await page.keyboard.up("Control");
    await expect(zoom(page)).toHaveText("200 %");
    const after = await under();
    expect(after.x).toBeCloseTo(before.x, 2);
    expect(after.y).toBeCloseTo(before.y, 2);
    expect((await box(page)).width).toBeGreaterThan(frame.width * 1.8);
    expect(await page.evaluate(() => localStorage.getItem("ezreader.web.zoom"))).toBe("1.5");
    await page.keyboard.press("Control+0");
    await expect(zoom(page)).toHaveText("100 %");
  });

  test("lie on white paper in both themes", async ({ page }) => {
    await openPlan(page, '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><path d="M4 12h16" stroke="#000"/></svg>');
    await expect.poll(async () => (await box(page)).width).toBeCloseTo(320, 0);
    const surface = page.frameLocator("#web-page-reader .web-page-frame").locator("html");
    for (const [theme, color] of [["light", "rgb(244, 244, 245)"], ["dark", "rgb(24, 24, 27)"]] as const) {
      await page.locator("html").evaluate((el, name) => { el.dataset["theme"] = name; }, theme);
      await expect(surface).toHaveCSS("background-color", color);
      await expect(picture(page)).toHaveCSS("background-color", "rgb(255, 255, 255)");
    }
  });

  test("offer a PDF where the system can print one", async ({ page }) => {
    await openPlan(page, PLAN, {}, { canPrintHtml: true });
    await expect(toolBar(page).locator(".tb-export")).toHaveJSProperty("inert", false);
  });

  test("say so when the file is not a picture", async ({ page }) => {
    await openPlan(page, "<svg");
    await expect(page.getByText(/Couldn't open this picture/)).toBeVisible();
    await expect(reader(page)).toBeHidden();
  });
});
