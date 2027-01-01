import type { Page } from "@playwright/test";
import { expect, start, test } from "./fixture";
import { drag, pageBox, settle } from "./helpers";

type Note = { kind: string; x: number; y: number; width: number; height: number; content: string; title?: string; folded?: boolean; bold?: boolean; fontSize?: number; color: { r: number; g: number; b: number }; textColor?: { r: number; g: number; b: number } };

const fold = (page: Page) => page.locator(".note-fold:visible");
const body = (page: Page) => page.locator(".note-editor-body");
const title = (page: Page) => page.locator(".note-editor-title");
const pill = (page: Page) => page.locator(".sel-pill");
const rows = (page: Page) => page.locator(".sb-annotations .sb-mark");

async function notes(page: Page): Promise<Note[]> {
  await page.evaluate(() => { (window as unknown as { __EZ_SAVED__: unknown }).__EZ_SAVED__ = null; });
  await page.keyboard.press("Control+s");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __EZ_SAVED__: unknown }).__EZ_SAVED__)).not.toBeNull();
  return page.evaluate(() => (window as unknown as { __EZ_SAVED__: Note[] }).__EZ_SAVED__.filter((a) => a.kind === "note"));
}

async function bar(page: Page, n = 0): Promise<[number, number]> {
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const box = (await fold(page).nth(n).boundingBox())!;
  return [box.x - box.width, box.y + box.height / 2];
}

async function away(page: Page) {
  const box = await pageBox(page);
  await page.mouse.click(box.x + 20, box.y + box.height - 20);
}

async function place(page: Page, words = "") {
  await start(page, { doc: true });
  await page.click("[data-mode=annotate]");
  await page.click("[data-group=note]");
  const box = await pageBox(page);
  await page.mouse.click(box.x + 120, box.y + 140);
  await expect(body(page)).toBeFocused();
  if (words) await page.keyboard.type(words);
}

test.describe("sticky note", () => {
  test("a click gives an open note of the usual size, ready for the text", async ({ page }) => {
    await place(page, "Call Paul");
    const [note] = await notes(page);
    expect(note).toMatchObject({ content: "Call Paul", width: 170, height: 110 });
    expect(note!.folded).toBeFalsy();
    await expect(page.locator(".tb-options .opt-panel:visible .opt-pick select")).toHaveCount(2);
  });

  test("the title goes in the bar, and the chevron folds and opens the note", async ({ page }) => {
    await place(page, "Call Paul");
    await away(page);
    await page.mouse.dblclick(...await bar(page));
    await expect(title(page)).toBeFocused();
    await page.keyboard.type("Bank");
    await page.keyboard.press("Enter");
    await expect(title(page)).toHaveCount(0);

    await expect(fold(page)).toHaveAttribute("aria-expanded", "true");
    const before = (await fold(page).boundingBox())!;
    await fold(page).click();
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
    await settle(page, 300);
    expect((await fold(page).boundingBox())!).toEqual(before);
    expect((await notes(page))[0]).toMatchObject({ title: "Bank", content: "Call Paul", folded: true, height: 110 });

    await fold(page).click();
    await expect(fold(page)).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Control+z");
    await expect(fold(page)).toHaveAttribute("aria-expanded", "false");
  });

  test("the bar moves the note, a click on the text writes in it", async ({ page }) => {
    await place(page, "Call Paul");
    await away(page);
    const [x, y] = await bar(page);
    await drag(page, [x, y], [x + 60, y + 90]);
    const [movedX, movedY] = await bar(page);
    expect(Math.abs(movedX - x - 60)).toBeLessThan(2);
    expect(Math.abs(movedY - y - 90)).toBeLessThan(2);
    await expect(body(page)).toHaveCount(0);

    await page.mouse.click(movedX, movedY + 50);
    await expect(body(page)).toBeFocused();
    await page.keyboard.press("Control+End");
    await page.keyboard.type(" at noon");
    expect((await notes(page))[0]!.content).toBe("Call Paul at noon");
  });

  test("a folded note is no larger than its bar", async ({ page }) => {
    await place(page, "Call Paul");
    await away(page);
    await fold(page).click();
    await settle(page, 300);
    const [x, y] = await bar(page);
    await page.keyboard.press("Escape");
    await page.mouse.click(x, y + 60);
    await expect(body(page)).toHaveCount(0);
    await page.keyboard.press("Delete");
    await expect(rows(page)).toHaveCount(1);
  });

  test("a right-click changes the color, copies and deletes", async ({ page }) => {
    await place(page, "Call Paul");
    await away(page);
    const at = await bar(page);
    await page.mouse.click(...at);
    await expect(pill(page)).toBeHidden();
    await page.mouse.click(...at, { button: "right" });
    await expect(pill(page)).toBeVisible();
    const first = (await notes(page))[0]!.color;
    await pill(page).locator(".sel-pill-swatch:not(.custom)").last().click();
    await expect.poll(async () => (await notes(page))[0]!.color).not.toEqual(first);

    await page.keyboard.press("Escape");
    await expect(pill(page)).toBeHidden();
    await page.mouse.click(...at, { button: "right" });
    await pill(page).locator(".sel-pill-copy").click();
    await expect(rows(page)).toHaveCount(2);

    await page.mouse.click(...at, { button: "right" });
    await pill(page).locator(".sel-pill-del").click();
    await expect(rows(page)).toHaveCount(1);
    await page.keyboard.press("Control+z");
    await expect(rows(page)).toHaveCount(2);
  });

  test("the chevron stays untouched when the page is only drawn again", async ({ page }) => {
    await place(page, "Call Paul");
    await away(page);
    const at = await bar(page);
    await fold(page).evaluate((button) => {
      const seen = window as unknown as { __EZ_TOUCHED__: number };
      seen.__EZ_TOUCHED__ = 0;
      new MutationObserver((all) => { seen.__EZ_TOUCHED__ += all.length; }).observe(button, { attributes: true });
    });
    await page.mouse.click(...at);
    await away(page);
    await settle(page, 200);
    expect(await page.evaluate(() => (window as unknown as { __EZ_TOUCHED__: number }).__EZ_TOUCHED__)).toBe(0);
  });

  test("the options bar changes the letters of the note", async ({ page }) => {
    await place(page, "Call Paul");
    const panel = page.locator(".tb-options .opt-panel:visible");
    await panel.locator(".opt-bold").click();
    await panel.locator(".opt-size").selectOption("14");
    expect((await notes(page))[0]).toMatchObject({ content: "Call Paul", bold: true, fontSize: 14 });
  });
});
