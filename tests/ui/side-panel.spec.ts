import type { Page } from "@playwright/test";
import { expect, start, test } from "./fixture";

test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });

const title = (page: Page, section: string) => page.locator(`.sb-${section} .sb-title`);
const edges = (page: Page, selector: string) => page.locator(selector).first().evaluate((el) => {
  const box = el.getBoundingClientRect();
  return [box.left, box.right];
});

test("the bookmarks and the pages fold, and stay folded in the next session", async ({ page }) => {
  await start(page, { doc: true });
  const tip = page.locator(".sb-marks-empty");
  const thumbs = page.locator(".page-sidebar-list");
  await expect(page.locator(".side-tabs .sb-chevron")).toHaveCount(0);

  await title(page, "bookmarks").click();
  await expect(tip).toBeHidden();
  await expect(thumbs).toBeVisible();
  await title(page, "pages").click();
  await expect(thumbs).toBeHidden();
  await expect(page.locator("#page-sidebar .page-nav-pill")).toBeHidden();

  await page.reload();
  await expect(title(page, "pages")).toBeVisible();
  await expect(tip).toBeHidden();
  await expect(thumbs).toBeHidden();
  await title(page, "pages").click();
  await expect(thumbs).toBeVisible();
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

  const list = page.locator(".sb-marks");
  await list.evaluate((el) => { el.style.maxHeight = "20px"; });
  const bar = await list.evaluate((el) => ({ width: el.offsetWidth - el.clientWidth, sideways: el.scrollWidth > el.clientWidth }));
  expect(bar).toEqual({ width: 8, sideways: false });
  expect(await edges(page, ".sb-mark")).toEqual(row);
});

test("the panel gives room back to the page in a small window", async ({ page }) => {
  await start(page, { doc: true });
  const width = () => page.locator("#page-sidebar").evaluate((el) => el.getBoundingClientRect().width);
  expect(await width()).toBe(290);
  await page.setViewportSize({ width: 720, height: 640 });
  expect(await width()).toBe(232);
  expect(await edges(page, ".side-tab.active")).toEqual([8, 223]);
  const middle = page.locator("#page-sidebar .page-nav-mid");
  await middle.evaluate((el) => {
    el.querySelector<HTMLInputElement>("input")!.style.width = "5ch";
    el.querySelector(".page-nav-total")!.textContent = "/ 1200";
  });
  expect(await middle.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});
