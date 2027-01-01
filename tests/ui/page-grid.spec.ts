import type { Page } from "@playwright/test";
import { expect, start, test } from "./fixture";
import { calls } from "./helpers";

const card = (page: Page, n: number) => page.locator(`.page-sidebar-thumb[data-page="${n}"]`);
const order = (page: Page) => page.locator(".page-sidebar-thumb").evaluateAll((cards) => cards.map((c) => Number((c as HTMLElement).dataset["page"])));
const numbers = (page: Page) => page.locator(".page-sidebar-number").allTextContents();
const selected = (page: Page) => page.locator(".page-sidebar-thumb.selected").evaluateAll((cards) => cards.map((c) => Number((c as HTMLElement).dataset["page"])));
const moves = async (page: Page) => (await calls(page)).filter((c) => c === "rearrange_pages").length;

async function middle(page: Page, n: number) {
  const box = (await card(page, n).locator(".page-sidebar-frame").boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function dragOver(page: Page, from: number, to: number) {
  const a = await middle(page, from);
  const b = await middle(page, to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 6 });
}

test("the pages sit three in a row", async ({ page }) => {
  await start(page, { doc: true });
  const lefts = await page.locator(".page-sidebar-thumb").evaluateAll((cards) => cards.map((c) => Math.round(c.getBoundingClientRect().left)));
  expect(new Set(lefts).size).toBe(3);
  expect(lefts[3]).toBe(lefts[0]);
});

test("the other pages make room during a drag, Escape puts the page back, and a drop moves it once", async ({ page }) => {
  await start(page, { doc: true });
  await dragOver(page, 1, 3);
  await expect.poll(() => order(page)).toEqual([2, 3, 1, 4]);
  expect(await numbers(page)).toEqual(["1", "2", "3", "4"]);
  await page.keyboard.press("Escape");
  await expect.poll(() => order(page)).toEqual([1, 2, 3, 4]);
  await page.mouse.up();
  await expect(page.locator(".page-sidebar-ghost")).toHaveCount(0);
  expect(await moves(page)).toBe(0);

  await dragOver(page, 1, 3);
  await page.mouse.up();
  await expect.poll(() => moves(page)).toBe(1);
  await expect(card(page, 3)).toHaveClass(/selected/);
  await expect(page.locator(".page-sidebar-ghost")).toHaveCount(0);
});

test("the selected pages move together", async ({ page }) => {
  await start(page, { doc: true });
  await card(page, 2).locator(".page-sidebar-label").click();
  await card(page, 4).locator(".page-sidebar-label").click();
  await dragOver(page, 2, 1);
  await expect(page.locator(".page-sidebar-ghost-count")).toHaveText("2");
  await expect.poll(() => order(page)).toEqual([2, 4, 1, 3]);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  expect(await selected(page)).toEqual([2, 4]);
});

test("a box drawn from an empty place selects the pages that it touches", async ({ page }) => {
  await start(page, { doc: true });
  const first = (await card(page, 1).boundingBox())!;
  const second = await middle(page, 2);
  await page.mouse.move(first.x + 3, first.y + first.height / 2);
  await page.mouse.down();
  await page.mouse.move(second.x, second.y, { steps: 5 });
  await expect(page.locator(".page-sidebar-box")).toBeVisible();
  await page.mouse.up();
  await expect(page.locator(".page-sidebar-box")).toHaveCount(0);
  expect(await selected(page)).toEqual([1, 2]);
  await page.mouse.click(first.x + 3, first.y + first.height / 2);
  expect(await selected(page)).toEqual([]);
});
