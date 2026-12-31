import type { Page } from "@playwright/test";
import { expect, start, test } from "./fixture";

const wrapper = (page: Page, n: number) => page.locator(`#viewer-scroll .page-wrapper[data-page="${n}"]`);
const thumb = (page: Page, n: number) => page.locator(`.page-sidebar-thumb[data-page="${n}"]`);
const row = (page: Page, n: number) => page.locator(`.sb-marks [data-mark="${n}"]`);
const ghost = (page: Page) =>
  wrapper(page, 1).locator(".page-mark").evaluate((el) => Number(getComputedStyle(el, "::before").opacity));

test("click the corner of a page to add and remove a bookmark", async ({ page }) => {
  await start(page, { doc: true });
  const corner = wrapper(page, 1).locator(".page-mark");
  const tip = page.locator(".sb-marks-empty");
  await expect(tip).toHaveText("Click the top right corner of a page to bookmark it.");
  expect(await ghost(page)).toBe(0);

  await corner.hover();
  await expect.poll(() => ghost(page)).toBeGreaterThan(0.3);
  await corner.click();
  await expect(wrapper(page, 1).locator(".pdf-ribbon")).toHaveCount(1);
  await expect(thumb(page, 1).locator(".pdf-thumb-ribbon")).toHaveCount(1);
  await expect(row(page, 1)).toBeVisible();
  await expect(tip).toBeHidden();
  await expect(corner).toHaveAttribute("title", "Remove the bookmark (Ctrl+B)");

  await page.click(".sb-outline");
  await expect(row(page, 1)).toBeVisible();

  await corner.click();
  await expect(wrapper(page, 1).locator(".pdf-ribbon")).toHaveCount(0);
  await expect(tip).toBeVisible();
});

test("click the corner of a thumbnail to bookmark that page", async ({ page }) => {
  await start(page, { doc: true });
  await thumb(page, 2).locator(".page-mark").click();
  await expect(thumb(page, 2).locator(".pdf-thumb-ribbon")).toHaveCount(1);
  await expect(wrapper(page, 2).locator(".pdf-ribbon")).toHaveCount(1);
  await expect(row(page, 2)).toBeVisible();
  await expect(thumb(page, 2)).not.toHaveClass(/selected/);
});

test("the corner works with the hand tool and leaves the page to a drawing tool", async ({ page }) => {
  await start(page, { doc: true });
  const corner = wrapper(page, 1).locator(".page-mark");
  await page.locator("#viewer-scroll .page-wrapper").first().click({ button: "right" });
  await page.getByText("Hand tool", { exact: true }).click();
  await corner.click();
  await expect(wrapper(page, 1).locator(".pdf-ribbon")).toHaveCount(1);

  await page.click("[data-mode=annotate]");
  await page.click("[data-group=shapes]");
  await expect(corner).toBeHidden();
});
