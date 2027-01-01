import type { Page } from "@playwright/test";
import { expect, start, test } from "./fixture";
import { pageBox, settle } from "./helpers";
import { harbourPaper } from "./pdf-file";

const bar = (page: Page) => page.locator(".tb-options");
const rows = (page: Page) => page.locator(".sb-annotations .sb-mark");

async function openPaper(page: Page) {
  await start(page, { stub: { startupFile: "/docs/harbour.pdf", pages: 2 }, files: { "harbour.pdf": harbourPaper() } });
  await expect(page.locator("#viewer-scroll .page-wrapper")).toHaveCount(2);
}

async function toolGroups(page: Page) {
  return page.locator(".tool-btn[data-group]:visible").evaluateAll((all) => all.map((b) => (b as HTMLElement).dataset["group"]!));
}

test.describe("options bar", () => {
  test("the page keeps its place and its size when the bar comes and goes", async ({ page }) => {
    await start(page, { doc: true });
    await page.click("[data-mode=annotate]");
    await expect(bar(page)).toBeHidden();
    const scroll = page.locator("#viewer-scroll");
    for (const top of [0, 500]) {
      await scroll.evaluate((el, top) => { el.scrollTop = top; }, top);
      const before = await pageBox(page);
      const current = await page.locator(".page-sidebar-thumb.current").getAttribute("data-page");
      await page.click("[data-group=pencil]");
      await expect(bar(page)).toBeVisible();
      const during = await pageBox(page);
      expect(Math.abs(during.y - before.y)).toBeLessThan(1);
      expect(during.width).toBe(before.width);
      expect(await page.locator(".page-sidebar-thumb.current").getAttribute("data-page")).toBe(current);
      await page.keyboard.press("Escape");
      await expect(bar(page)).toBeHidden();
      const after = await pageBox(page);
      expect(Math.abs(after.y - before.y)).toBeLessThan(1);
      expect(after.width).toBe(before.width);
    }
  });

  test("every tool fits in the smallest window", async ({ page }) => {
    await start(page, { doc: true });
    for (const width of [1280, 900, 720]) {
      await page.setViewportSize({ width, height: 800 });
      for (const mode of ["annotate", "edit"]) {
        await page.click(`[data-mode=${mode}]`);
        for (const group of await toolGroups(page)) {
          await page.click(`[data-group=${group}]`);
          await expect(bar(page)).toBeVisible();
          await expect.poll(() => bar(page).evaluate((el) => el.scrollWidth - el.clientWidth), { message: `${group} at ${width}` }).toBeLessThanOrEqual(0);
        }
      }
    }
  });

  test("the color menu opens when the pointer rests on it, not when it flies over", async ({ page }) => {
    await start(page, { doc: true });
    await page.click("[data-mode=annotate]");
    await page.click("[data-group=text]");
    const menu = page.locator(".color-menu:visible");
    const dot = page.locator(".color-drop:visible").first();
    const at = (await dot.boundingBox())!;
    await page.mouse.move(at.x - 40, at.y + 10);
    await page.mouse.move(at.x + 10, at.y + 10);
    await page.mouse.move(at.x + 10, at.y + 300);
    await settle(page, 600);
    await expect(menu).toHaveCount(0);
    await dot.hover();
    await expect(menu).toHaveCount(1);
    await expect(menu.locator(".cp-sv")).toBeVisible();
    await page.mouse.move(at.x + 500, at.y + 400);
    await expect(menu).toHaveCount(0);
  });

  test("the eye hides every place of a word and shows them again", async ({ page }) => {
    await openPaper(page);
    await page.click("[data-mode=edit]");
    await page.click("[data-group=redact]");
    const eye = page.locator(".opt-find-eye");
    await page.locator(".opt-find input").fill("lamp");
    await expect(page.locator(".opt-find-count")).toHaveText("3");
    await eye.click();
    await expect(rows(page)).toHaveCount(3);
    await expect(eye).toHaveAttribute("aria-pressed", "true");
    await eye.click();
    await expect(rows(page)).toHaveCount(0);
    await expect(eye).toHaveAttribute("aria-pressed", "false");
    await page.locator(".opt-find input").press("Enter");
    await expect(rows(page)).toHaveCount(3);
    await page.locator(".opt-find input").press("Enter");
    await expect(eye).toHaveAttribute("aria-pressed", "true");
    await expect(rows(page)).toHaveCount(3);
  });
});
