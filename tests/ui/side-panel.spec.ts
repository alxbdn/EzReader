import type { Page } from "@playwright/test";
import { expect, start, test } from "./fixture";
import { harbourPaper, PAGE } from "./pdf-file";

test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });

const title = (page: Page, section: string) => page.locator(`.sb-${section} .sb-title`);
const edges = (page: Page, selector: string) => page.locator(selector).first().evaluate((el) => {
  const box = el.getBoundingClientRect();
  return [box.left, box.right];
});

test("the bookmarks and the pages fold, and stay folded in the next session", async ({ page }) => {
  await start(page, { doc: true });
  const mark = page.locator(".sb-bookmarks .sb-mark");
  const thumbs = page.locator(".page-sidebar-list");
  await expect(page.locator(".side-tabs .sb-chevron")).toHaveCount(0);

  await page.locator("#viewer-scroll .page-mark").first().click();
  await expect(mark).toBeVisible();
  await title(page, "bookmarks").click();
  await expect(mark).toBeHidden();
  await expect(thumbs).toBeVisible();
  await title(page, "pages").click();
  await expect(thumbs).toBeHidden();
  await expect(page.locator("#page-sidebar .page-nav-pill")).toBeHidden();

  await page.reload();
  await expect(title(page, "pages")).toBeVisible();
  await expect(mark).toHaveCount(1);
  await expect(mark).toBeHidden();
  await expect(thumbs).toBeHidden();
  await title(page, "pages").click();
  await expect(thumbs).toBeVisible();
  await expect(title(page, "bookmarks")).toHaveAttribute("aria-expanded", "false");
});

test("the bookmarks and the annotations are folded while they are empty", async ({ page }) => {
  await start(page, { doc: true });
  for (const section of ["bookmarks", "annotations"]) await expect(title(page, section)).toHaveAttribute("aria-expanded", "false");
  await title(page, "annotations").click();
  await expect(page.locator(".sb-annotations .sb-marks-empty")).toHaveText("No annotations yet.");
  await expect(page.locator(".sb-annotations .sb-marks-empty")).toBeVisible();

  await page.keyboard.press("Control+b");
  await expect(page.locator(".sb-bookmarks .sb-mark")).toBeVisible();
  await page.keyboard.press("Control+b");
  await expect(title(page, "bookmarks")).toHaveAttribute("aria-expanded", "false");
});

test("every section has the same columns, with or without a scrollbar", async ({ page }) => {
  await start(page, { doc: true });
  await page.locator("#viewer-scroll .page-mark").first().click();
  const row = await edges(page, ".sb-mark");
  expect(await edges(page, ".side-tab.active")).toEqual(row);
  expect(await edges(page, ".side-tab-open")).toEqual(row);
  expect(await edges(page, ".sb-bookmarks .sb-chevron")).toEqual(await edges(page, ".sb-mark .epub-mark-remove"));
  expect(await edges(page, ".sb-pages .sb-chevron")).toEqual(await edges(page, ".side-tab.active .side-tab-close"));

  const list = page.locator(".sb-bookmarks .sb-marks");
  await list.evaluate((el) => { el.style.minHeight = el.style.maxHeight = "20px"; });
  const bar = await list.evaluate((el) => ({ width: el.offsetWidth - el.clientWidth, sideways: el.scrollWidth > el.clientWidth }));
  expect(bar).toEqual({ width: 8, sideways: false });
  expect(await edges(page, ".sb-mark")).toEqual(row);
});

const yellow = { r: 254, g: 240, b: 138 };
const mark = (page: number, x: number, y: number, width: number) => {
  const rect = { x, y: PAGE.height - y - 3, width, height: 14 };
  return { kind: "highlight", page, ...rect, rects: [rect], color: yellow, opacity: 0.5 };
};

test("the annotations are in reading order, and a highlight shows its words before its page is drawn", async ({ page }) => {
  const annotations = [
    mark(2, 54, 560, 200),
    { kind: "note", page: 1, x: 400, y: 300, width: 90, height: 60, content: "Ask the museum", color: yellow },
    mark(1, 54, 140, 230),
  ];
  await start(page, { stub: { startupFile: "/docs/paper.pdf", pages: 2, annotations }, files: { "paper.pdf": harbourPaper() } });
  const section = page.locator(".sb-annotations");
  const labels = section.locator(".epub-mark-label");
  await expect(labels).toHaveText(["The old lighthouse stood at the end of", "Ask the museum", "The town never forgot that long night."]);
  await expect(section.locator(".epub-mark-page")).toHaveText(["1", "1", "2"]);

  const last = section.locator(".sb-mark").last();
  await expect(last).toHaveAttribute("title", "Highlight\nThe town never forgot that long night.");
  await last.click();
  await expect(last).toHaveClass(/current/);
  await expect(page.locator("#page-sidebar .page-nav-input")).toHaveValue("2");

  await last.locator(".epub-mark-remove").click();
  await expect(labels).toHaveCount(2);
  await page.keyboard.press("Control+z");
  await expect(labels).toHaveCount(3);
});

test("the panel scrolls in the smallest window, and the rest of the window stays in place", async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 480 });
  await start(page, { doc: true });
  expect(await page.locator("#page-sidebar").evaluate((el) => el.scrollTop)).toBe(0);
  await page.locator("#page-sidebar").evaluate((el) => { el.scrollTop = el.scrollHeight; });
  const moved = await page.evaluate(() => [document.documentElement, document.body, document.getElementById("app")!].map((el) => el.scrollTop));
  expect(moved).toEqual([0, 0, 0]);
  const bottom = (selector: string) => page.locator(selector).evaluate((el) => el.getBoundingClientRect().bottom);
  expect(await bottom("#page-sidebar .sb-pages")).toBeLessThanOrEqual(await bottom("#page-sidebar") + 1);
});
