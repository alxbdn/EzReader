import type { Page } from "@playwright/test";
import { storyBook } from "./epub-file";
import { expect, start, test } from "./fixture";
import { overflowing } from "./helpers";
import { garbledPaper, harbourPaper } from "./pdf-file";

interface Spoken { language: string; voice: string; text: string }

const viewer = (page: Page) => page.locator("#viewer-area");
const player = (page: Page) => viewer(page).getByRole("region", { name: "Read aloud" });
const toolbar = (page: Page) => page.locator("#context-toolbar");
const speaker = (page: Page) => toolbar(page).getByRole("button", { name: "Read aloud" });
const marks = (page: Page) => page.locator("#viewer-scroll .spoken-mark:not(.spoken-word)");
const word = (page: Page) => page.locator("#viewer-scroll .spoken-word");
const spoken = (page: Page) => page.evaluate(() => (window as unknown as { __EZ_SPOKEN__?: Spoken[] }).__EZ_SPOKEN__ ?? []);
const next = (page: Page) => player(page).getByRole("button", { name: "Next sentence" }).click();
const lastSpoken = async (page: Page, back: number) => (await spoken(page)).at(back)?.text;

async function openPaper(page: Page, stub: Record<string, unknown> = {}) {
  await start(page, {
    stub: { startupFile: "/docs/harbour.pdf", pages: 2, readAloud: true, secondsPerSentence: 60, ...stub },
    files: { "harbour.pdf": harbourPaper() },
  });
  await expect(page.locator("#viewer-scroll .page-wrapper")).toHaveCount(2);
  await expect(page.locator("#viewer-scroll .page-text-layer span").first()).toBeAttached();
}

test.describe("Read aloud in a PDF", () => {
  test("has no button and no menu item without the voices", async ({ page }) => {
    await openPaper(page, { readAloud: false });
    await expect(speaker(page)).toBeHidden();
    await page.locator(".menubar-item", { hasText: "Tools" }).click();
    await expect(page.locator(".menu-entry", { hasText: "Compress" }).first()).toBeVisible();
    await expect(page.locator(".menu-dropdown .menu-entry", { hasText: "Read aloud" })).toBeHidden();
  });

  test("lets the arrow keys go over the hidden menu items", async ({ page }) => {
    await openPaper(page, { readAloud: false });
    await page.setViewportSize({ width: 720, height: 860 });
    await page.locator(".tb-more").click();
    const last = page.locator(".tb-more-menu .menu-entry").last();
    for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowDown");
    await expect(last).toBeFocused();
    await page.keyboard.press("Escape");
    await page.locator(".menubar-item", { hasText: "Tools" }).click();
    const tour = page.locator(".menu-entry", { hasText: "Welcome tour" });
    for (let i = 0; i < 9 && !(await tour.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("ArrowDown");
    await expect(tour).toBeFocused();
  });

  test("reads the columns in order, without the header, the page numbers and the notes", async ({ page }) => {
    await openPaper(page, { secondsPerSentence: 0.05 });
    await speaker(page).click();
    await expect.poll(async () => (await spoken(page)).length, { timeout: 20_000 }).toBeGreaterThanOrEqual(11);
    await expect(player(page)).toBeHidden({ timeout: 20_000 });
    expect((await spoken(page)).map((s) => s.text)).toEqual([
      "The lights of the harbour",
      "The old lighthouse stood at the end of the pier, white and silent.",
      "Every ship knew its lamp and every sailor trusted its steady turning light.",
      "The keeper climbed the stairs at dusk.",
      "He counted the steps to stay awake and wrote the number down in a small red book that nobody else could read.",
      "On stormy nights the bell rang as well.",
      "Its sound went further than the lamp when the fog covered the whole bay.",
      "Fishermen used it to find the entrance of the channel between the two rocks.",
      "One evening the lamp went dark because the oil had not been delivered to the island for more than three weeks and nobody had thought to warn the keeper.",
      "The ships waited outside until morning.",
      "The town never forgot that long night.",
    ]);
    await expect(marks(page)).toHaveCount(0);
  });

  test("marks the sentence line by line and across two pages", async ({ page }) => {
    await openPaper(page);
    await speaker(page).click();
    await expect(marks(page)).toHaveCount(1);
    await next(page);
    await expect(marks(page)).toHaveCount(2);
    const line = page.locator("#viewer-scroll .page-text-layer span", { hasText: "The old lighthouse stood" });
    const [mark, text] = [await marks(page).first().boundingBox(), await line.boundingBox()];
    expect(Math.abs(mark!.x - text!.x)).toBeLessThan(4);
    expect(Math.abs(mark!.width - text!.width)).toBeLessThan(8);
    expect(Math.abs(mark!.y + mark!.height / 2 - (text!.y + text!.height / 2))).toBeLessThan(6);
    for (let i = 0; i < 7; i++) await next(page);
    await expect(page.locator('.page-wrapper[data-page="1"] .spoken-mark:not(.spoken-word)')).toHaveCount(3);
    await expect(page.locator('.page-wrapper[data-page="2"] .spoken-mark:not(.spoken-word)')).toHaveCount(1);
  });

  test("puts the mark on the word that is said", async ({ page }) => {
    await openPaper(page, { secondsPerSentence: 3 });
    await speaker(page).click();
    await next(page);
    const line = page.locator("#viewer-scroll .page-text-layer span", { hasText: "The old lighthouse stood" });
    const wordBox = (n: number) => line.evaluate((el, n) => {
      const text = el.firstChild as Text;
      const words = [...text.data.matchAll(/\S+/g)];
      const range = document.createRange();
      range.setStart(text, words[n]!.index);
      range.setEnd(text, words[n]!.index + words[n]![0].length);
      const { x, width } = range.getBoundingClientRect();
      return { x, width };
    }, n);
    for (const n of [0, 2, 4]) {
      const wanted = await wordBox(n);
      await expect.poll(async () => {
        const box = await word(page).first().boundingBox({ timeout: 500 }).catch(() => null);
        return box ? Math.max(Math.abs(box.x - wanted.x), Math.abs(box.width - wanted.width)) : 99;
      }, { intervals: [20], timeout: 6000 }).toBeLessThan(4);
      if (n < 4) continue;
      await page.keyboard.press("Escape");
      await expect(word(page)).toHaveCount(0);
    }
  });

  test("starts from the sentence that is clicked", async ({ page }) => {
    await openPaper(page);
    await speaker(page).click();
    await expect(marks(page)).toHaveCount(1);
    await page.locator("#viewer-scroll .page-text-layer span", { hasText: "The keeper climbed" }).click();
    await expect.poll(async () => (await spoken(page)).map((s) => s.text)).toContain("The keeper climbed the stairs at dusk.");
    await expect(marks(page)).toHaveCount(1);
  });

  test("brings the sentence into view, clear of the player", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openPaper(page);
    await speaker(page).click();
    await expect(marks(page)).toHaveCount(1);
    for (let i = 0; i < 10; i++) await next(page);
    await expect.poll(async () => lastSpoken(page, -1)).toBe("The town never forgot that long night.");
    const mark = page.locator('.page-wrapper[data-page="2"] .spoken-mark:not(.spoken-word)');
    await expect(mark).toHaveCount(1);
    await expect(mark).toBeInViewport({ ratio: 1 });
    const [box, playerBox] = [await mark.boundingBox(), await player(page).boundingBox()];
    expect(box!.y + box!.height).toBeLessThan(playerBox!.y);
  });

  test("keeps the mark on the text after a zoom", async ({ page }) => {
    await openPaper(page);
    await speaker(page).click();
    await expect(marks(page)).toHaveCount(1);
    const before = await marks(page).first().boundingBox();
    await page.keyboard.press("Control++");
    await expect.poll(async () => (await marks(page).first().boundingBox())!.width).toBeGreaterThan(before!.width);
  });

  test("reads the picture of a page whose text is garbled", async ({ page }) => {
    const word = (text: string, i: number, y: number) => ({ text, x: 0.1 + i * 0.09, y, w: 0.08, h: 0.012 });
    const lines = ["The old lighthouse stood", "at the end."].map((text, n) => ({ text, words: text.split(" ").map((w, i) => word(w, i, 0.165 + n * 0.02)) }));
    await start(page, {
      stub: { startupFile: "/docs/old.pdf", pages: 1, readAloud: true, secondsPerSentence: 60, recognized: { text: "The old lighthouse stood at the end.", lines, language: "en-US" } },
      files: { "old.pdf": garbledPaper() },
    });
    const layer = page.locator("#viewer-scroll .page-text-layer");
    await expect(layer.locator(".ocr-line")).toHaveCount(2);
    await expect(layer).toHaveText(/^\s*The old lighthouse stood\s*at the end\.\s*$/);
    await speaker(page).click();
    await expect.poll(() => lastSpoken(page, 0)).toBe("The old lighthouse stood at the end.");
    await expect(marks(page)).toHaveCount(2);
  });

  test("starts with Ctrl+Shift+U, pauses with Space and stops with Escape", async ({ page }) => {
    await openPaper(page);
    await page.keyboard.press("Control+Shift+U");
    await expect(player(page)).toBeVisible();
    await expect(marks(page)).toHaveCount(1);
    await page.keyboard.press("Space");
    await expect(player(page).getByRole("button", { name: "Play (Space)" })).toBeVisible();
    await page.keyboard.press("Space");
    await expect(player(page).getByRole("button", { name: "Pause (Space)" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(player(page)).toBeHidden();
    await expect(marks(page)).toHaveCount(0);
  });

  test("starts from the Tools menu and stops when the document closes", async ({ page }) => {
    await openPaper(page);
    await page.locator(".menubar-item", { hasText: "Tools" }).click();
    await page.locator(".menu-dropdown .menu-entry", { hasText: "Read aloud" }).click();
    await expect(player(page)).toBeVisible();
    await page.keyboard.press("Control+w");
    await expect(page.locator("#welcome-screen")).toBeVisible();
    await expect(player(page)).toBeHidden();
  });

  test("has a button beside the modes that reads without a change of mode", async ({ page }) => {
    await openPaper(page);
    await expect(player(page)).toBeHidden();
    const [box, modes] = [await speaker(page).boundingBox(), await page.locator(".mode-segment").boundingBox()];
    expect(box!.width).toBe(box!.height);
    expect(modes!.x - box!.x - box!.width).toBeGreaterThan(0);
    expect(modes!.x - box!.x - box!.width).toBeLessThan(10);
    for (const mode of ["read", "annotate", "edit"]) {
      await page.click(`[data-mode=${mode}]`);
      await expect(speaker(page)).toBeVisible();
      await speaker(page).click();
      await expect(marks(page)).toHaveCount(1);
      await expect(page.locator(".mode-segment .mode-btn.active")).toHaveAttribute("data-mode", mode);
      expect(await speaker(page).boundingBox()).toEqual(box);
      await page.keyboard.press("Escape");
      await expect(player(page)).toBeHidden();
    }
  });

  test("has its button at the same place as in a book", async ({ page, context }) => {
    await openPaper(page);
    const inPdf = (await speaker(page).boundingBox())!;
    const other = await context.newPage();
    await start(other, { stub: { startupFile: "/books/story.epub", readAloud: true }, files: { "story.epub": storyBook() } });
    const inBook = (await other.locator(".epub-bar .read-aloud-opener").boundingBox())!;
    expect(Math.abs(inPdf.x - inBook.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(inPdf.y - inBook.y)).toBeLessThanOrEqual(2);
    expect([inPdf.width, inPdf.height]).toEqual([inBook.width, inBook.height]);
  });

  for (const readAloud of [true, false]) {
    test(`keeps the toolbar inside the window at every width, ${readAloud ? "with" : "without"} the button`, async ({ page }) => {
      await openPaper(page, { readAloud });
      await expect(speaker(page)).toBeVisible({ visible: readAloud });
      expect(await overflowing(page, ".tb-left > *, .tb-right > *")).toEqual([]);
    });
  }

  test("floats over the pages and leaves their width alone in every mode", async ({ page }) => {
    await openPaper(page);
    const pages = page.locator("#viewer-scroll");
    for (const mode of ["read", "annotate", "edit"]) {
      await page.click(`[data-mode=${mode}]`);
      const before = await pages.boundingBox();
      await speaker(page).click();
      await expect(player(page)).toBeVisible();
      expect(await pages.boundingBox()).toEqual(before);
      const box = (await player(page).boundingBox())!;
      expect(box.x).toBeGreaterThan(before!.x);
      expect(box.x + box.width).toBeLessThan(before!.x + before!.width);
      expect(box.y + box.height).toBeLessThan(before!.y + before!.height);
      await speaker(page).click();
      await expect(player(page)).toBeHidden();
    }
  });

  test("goes where it is dragged, over the pages and in the next document", async ({ page }) => {
    await openPaper(page);
    await speaker(page).click();
    const cover = player(page).locator(".read-aloud-cover");
    const from = (await cover.boundingBox())!;
    const start = (await player(page).boundingBox())!;
    await page.mouse.move(from.x + 10, from.y + 10);
    await page.mouse.down();
    await page.mouse.move(from.x - 290, from.y - 390, { steps: 5 });
    await page.mouse.up();
    const there = (await player(page).boundingBox())!;
    expect([Math.round(start.x - there.x), Math.round(start.y - there.y)]).toEqual([300, 400]);
    await page.keyboard.press("Escape");
    await page.reload();
    await speaker(page).click();
    const again = (await player(page).boundingBox())!;
    expect(Math.abs(again.x - there.x) + Math.abs(again.y - there.y)).toBeLessThan(2);
  });

  test("stays whole in a narrow window with both panels", async ({ page }) => {
    await openPaper(page);
    await page.click("[data-mode=annotate]");
    await speaker(page).click();
    await player(page).getByRole("button", { name: "Language, voice and speed" }).click();
    for (const width of [1280, 900, 720]) {
      await page.setViewportSize({ width, height: 700 });
      await expect.poll(async () => {
        const [room, box] = [(await page.locator("#viewer-scroll").boundingBox())!, (await player(page).boundingBox())!];
        return box.x >= room.x && box.x + box.width <= room.x + room.width && box.y + box.height <= room.y + room.height;
      }).toBe(true);
      expect(await player(page).evaluate((el) => {
        const edge = el.getBoundingClientRect().right;
        return [...el.querySelectorAll("button")].filter((b) => b.getClientRects().length && b.getBoundingClientRect().right > edge).map((b) => b.title);
      })).toEqual([]);
    }
  });

  test("leaves the message above it", async ({ page }) => {
    await openPaper(page);
    await speaker(page).click();
    const [toast, box] = await page.evaluate(() => {
      const el = document.createElement("div");
      el.className = "toast";
      el.textContent = "Saved";
      document.body.append(el);
      return [el, document.querySelector("#viewer-area .read-aloud-player")!].map((one) => one.getBoundingClientRect().toJSON() as DOMRect);
    });
    expect(toast!.bottom).toBeLessThan(box!.top);
  });
});
