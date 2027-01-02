import type { Page } from "@playwright/test";
import { expect, start, test } from "./fixture";

const corner = (page: Page, n: number) => page.locator(`#viewer-scroll .page-wrapper[data-page="${n}"] .page-mark`);
const thumb = (page: Page, n: number) => page.locator(`.page-sidebar-thumb[data-page="${n}"]`);
const row = (page: Page, n: number) => page.locator(`.sb-marks [data-mark="${n}"]`);
const opacity = (page: Page) => corner(page, 1).evaluate((el) => Number(getComputedStyle(el).opacity));

test("click the corner of a page to add and remove a bookmark", async ({ page }) => {
  await start(page, { doc: true });
  const tip = page.locator(".sb-bookmarks .sb-marks-empty");
  await expect(tip).toHaveText("Click the top right corner of a page to bookmark it.");
  expect(await opacity(page)).toBe(0);

  await corner(page, 1).hover();
  await expect.poll(() => opacity(page)).toBeCloseTo(0.4);
  await corner(page, 1).click();
  await expect.poll(() => opacity(page)).toBe(1);
  await expect(thumb(page, 1).locator(".page-mark")).toHaveClass(/\bon\b/);
  await expect(row(page, 1)).toBeVisible();
  await expect(tip).toBeHidden();
  await expect(corner(page, 1)).toHaveAttribute("title", "Remove the bookmark (Ctrl+B)");

  await page.click(".sb-outline");
  await expect(row(page, 1)).toBeVisible();

  await corner(page, 1).click();
  await expect(corner(page, 1)).not.toHaveClass(/\bon\b/);
  await expect(row(page, 1)).toHaveCount(0);
  await expect(tip).toBeHidden();
  await page.locator(".sb-bookmarks .sb-title").click();
  await expect(tip).toBeVisible();
});

test("click the corner of a thumbnail to bookmark that page", async ({ page }) => {
  await start(page, { doc: true });
  await thumb(page, 2).locator(".page-mark").click();
  await expect(thumb(page, 2).locator(".page-mark")).toHaveClass(/\bon\b/);
  await expect(corner(page, 2)).toHaveClass(/\bon\b/);
  await expect(row(page, 2)).toBeVisible();
  await expect(thumb(page, 2)).not.toHaveClass(/selected/);
});

test("the bookmark of the page on screen looks like the open document", async ({ page }) => {
  await start(page, { doc: true });
  await corner(page, 1).click();
  await page.mouse.move(600, 600);
  await expect(row(page, 1)).toHaveClass(/current/);
  const look = (selector: string) => page.locator(selector).evaluate((el) => {
    const style = getComputedStyle(el);
    const bar = getComputedStyle(el, "::before");
    const box = el.getBoundingClientRect();
    return [style.backgroundColor, style.border, style.borderRadius, style.fontSize, style.fontWeight, style.color,
      bar.left, bar.width, bar.backgroundColor, box.left, box.right, box.height];
  });
  expect(await look(".sb-mark.current")).toEqual(await look(".side-tab.active"));
  const shape = (selector: string) => page.locator(`${selector} svg`).first().innerHTML();
  expect(await shape(".sb-mark.current")).not.toBe(await shape(".side-tab.active"));
});

test("double-click a bookmark to rename it, also when it is not the page on screen", async ({ page }) => {
  await start(page, { doc: true });
  for (const n of [1, 2]) await thumb(page, n).locator(".page-mark").click();
  const zones = (n: number, name: string) => row(page, n).evaluate((el, name) =>
    [name, ".epub-mark-remove"].flatMap((part) => {
      const box = el.querySelector(part)!.getBoundingClientRect();
      return [box.left, box.right];
    }), name);
  const free = await zones(1, ".epub-mark-label");
  await row(page, 2).dblclick();
  const field = page.locator(".sb-marks input");
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("Page 2");
  const box = async (selector: string) => (await page.locator(`.sb-mark.renaming ${selector}`).boundingBox())!;
  const [edit, number] = [await box(".side-tab-field"), await box(".epub-mark-page")];
  expect(edit.x + edit.width).toBeLessThan(number.x);
  expect(await zones(2, ".side-tab-field")).toEqual(free);
  await page.keyboard.type("My results");
  await page.keyboard.press("Enter");
  await expect(row(page, 2).locator(".epub-mark-label")).toHaveText("My results");
  await expect(row(page, 2).locator(".epub-mark-page")).toHaveText("2");
  expect((await row(page, 2).locator(".epub-mark-page").boundingBox())!.x).toBe(number.x);
  expect(await zones(2, ".epub-mark-label")).toEqual(free);
  await expect(row(page, 2)).toBeFocused();

  await page.reload();
  await expect(row(page, 2).locator(".epub-mark-label")).toHaveText("My results");
  await expect(row(page, 1).locator(".epub-mark-label")).toHaveText("Page 1");

  const visibleTrash = page.locator(".sb-mark .epub-mark-remove:visible");
  await page.locator(".sb-bookmarks .sb-title").hover();
  await expect(visibleTrash).toHaveCount(0);
  await row(page, 1).hover();
  await expect(visibleTrash).toHaveCount(1);
  await expect(row(page, 1).locator(".epub-mark-remove")).toBeVisible();
  await row(page, 2).focus();
  await page.keyboard.press("F2");
  await field.fill("");
  await page.keyboard.press("Enter");
  await expect(row(page, 2).locator(".epub-mark-label")).toHaveText("Page 2");

  await row(page, 2).dblclick();
  await page.keyboard.type("Dropped");
  await row(page, 2).locator(".epub-mark-remove").click();
  await expect(row(page, 2)).toHaveCount(0);
  await expect(field).toHaveCount(0);
  await expect(row(page, 1)).toBeVisible();
});

test("the ribbon keeps its share of the page at every zoom", async ({ page }) => {
  await start(page, { doc: true });
  await corner(page, 1).click();
  const sizes = () => corner(page, 1).evaluate((el) => {
    const host = el.parentElement!.getBoundingClientRect();
    return { page: host.width, share: el.getBoundingClientRect().width / host.width };
  });
  const before = await sizes();
  for (let i = 0; i < 3; i++) await page.keyboard.press("Control+=");
  await expect.poll(async () => (await sizes()).page).toBeGreaterThan(before.page * 1.2);
  expect((await sizes()).share).toBeCloseTo(before.share, 3);
});

test("the corner works with the hand tool and leaves the page to a drawing tool", async ({ page }) => {
  await start(page, { doc: true });
  await page.locator("#viewer-scroll .page-wrapper").first().click({ button: "right" });
  await page.getByText("Hand tool", { exact: true }).click();
  await corner(page, 1).click();
  await expect(corner(page, 1)).toHaveClass(/\bon\b/);

  await page.click("[data-mode=annotate]");
  await page.click("[data-group=shapes]");
  await expect(corner(page, 1)).toHaveCSS("pointer-events", "none");
});

test("Ctrl+B adds and removes the bookmark of the page on screen", async ({ page }) => {
  await start(page, { doc: true });
  await page.keyboard.press("Control+b");
  await expect(corner(page, 1)).toHaveClass(/\bon\b/);
  await page.keyboard.press("Control+b");
  await expect(corner(page, 1)).not.toHaveClass(/\bon\b/);
});
