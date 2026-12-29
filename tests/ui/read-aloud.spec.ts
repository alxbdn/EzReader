import type { Page } from "@playwright/test";
import { storyBook, testBook } from "./epub-file";
import { expect, start, test } from "./fixture";

interface Spoken { language: string; voice: string; text: string }

const reader = (page: Page) => page.locator("#epub-reader");
const frame = (page: Page) => page.frameLocator("#epub-reader .epub-frame");
const bar = (page: Page) => reader(page).getByRole("toolbar", { name: "Read aloud" });
const speaker = (page: Page) => reader(page).locator(".epub-actions").getByRole("button", { name: "Read aloud" });
const position = (page: Page) => reader(page).locator(".epub-position");
const spoken = (page: Page) => page.evaluate(() => (window as unknown as { __EZ_SPOKEN__: Spoken[] }).__EZ_SPOKEN__);
const marked = (page: Page) => page.evaluate(() => {
  const view = document.querySelector<HTMLIFrameElement>("#epub-reader .epub-frame")!.contentWindow as Window & typeof globalThis;
  const highlight = view.CSS.highlights.get("ez-read-aloud");
  return highlight ? String([...highlight][0]).replace(/\s+/g, " ") : null;
});

async function openBook(page: Page, stub: Record<string, unknown> = {}, book = storyBook()) {
  await start(page, { stub: { startupFile: "/books/story.epub", readAloud: true, secondsPerSentence: 60, ...stub }, files: { "story.epub": book } });
  await expect(position(page)).toHaveText(/^\d+ \/ \d+$/);
}

test.describe("Read aloud in a book", () => {
  test("has no button without the voices", async ({ page }) => {
    await openBook(page, { readAloud: false });
    await expect(speaker(page)).toBeHidden();
    await expect(bar(page)).toBeHidden();
  });

  test("reads from the page on screen and marks the sentence", async ({ page }) => {
    await openBook(page);
    await speaker(page).click();
    await expect(bar(page)).toBeVisible();
    await expect.poll(() => marked(page)).toBe("The pier");
    expect((await spoken(page))[0]).toEqual({ language: "en", voice: "ashley", text: "The pier" });
    await bar(page).getByRole("button", { name: "Next sentence" }).click();
    await expect.poll(() => marked(page)).toBe("The old lighthouse stood at the end of the pier, white and silent.");
    await bar(page).getByRole("button", { name: "Previous sentence" }).click();
    await expect.poll(() => marked(page)).toBe("The pier");
    await bar(page).getByRole("button", { name: "Stop reading (Esc)" }).click();
    await expect(bar(page)).toBeHidden();
    expect(await marked(page)).toBeNull();
  });

  test("starts from the sentence that is clicked", async ({ page }) => {
    await openBook(page);
    await speaker(page).click();
    await expect.poll(() => marked(page)).toBe("The pier");
    await frame(page).getByText("That evening, however, one ship was missing.").first().click({ position: { x: 40, y: 12 } });
    await expect.poll(() => marked(page)).toBe("That evening, however, one ship was missing.");
    await expect(position(page)).toHaveText(/^1 \//);
  });

  test("turns the pages with the voice to the end of the book", async ({ page }) => {
    await openBook(page, { secondsPerSentence: 0.1 });
    await speaker(page).click();
    await expect(position(page)).toHaveText("2 / 2", { timeout: 20_000 });
    await expect(bar(page)).toBeHidden({ timeout: 20_000 });
    expect((await spoken(page)).map((s) => s.text).slice(-1)).toEqual(["Marianne counted the flashes, as her father had taught her."]);
  });

  test("Space pauses and Escape stops", async ({ page }) => {
    await openBook(page, {}, testBook());
    await speaker(page).click();
    await expect(bar(page).getByRole("button", { name: "Pause (Space)" })).toBeVisible();
    await page.keyboard.press(" ");
    await expect(bar(page).getByRole("button", { name: "Play (Space)" })).toBeVisible();
    await expect(position(page)).toHaveText(/^1 \//);
    await page.keyboard.press("Escape");
    await expect(bar(page)).toBeHidden();
    await expect(reader(page)).toBeVisible();
    await page.keyboard.press(" ");
    await expect(position(page)).toHaveText(/^2 \//);
  });

  test("changes the speed and the voice", async ({ page }) => {
    await openBook(page);
    await speaker(page).click();
    const speed = bar(page).getByRole("button", { name: /^Reading speed/ });
    await expect(speed).toHaveText("1×");
    await speed.click();
    await expect(speed).toHaveText("1.25×");

    const voice = bar(page).locator("[aria-haspopup]");
    await expect(voice).toHaveText("Ashley");
    await voice.click();
    await expect(bar(page).getByRole("menuitemradio", { checked: true })).toHaveText("English · Ashley");
    await page.keyboard.press("Escape");
    await expect(bar(page).getByRole("menu")).toBeHidden();
    await voice.click();
    await bar(page).getByRole("menuitemradio", { name: "French · Alex" }).click();
    await expect(voice).toHaveText("Alex");
    await expect.poll(async () => (await spoken(page)).slice(-1)[0]).toMatchObject({ language: "fr", voice: "alex" });
    await voice.click();
    await bar(page).getByRole("menuitemradio", { name: "English · Brad" }).click();
    await bar(page).getByRole("button", { name: "Stop reading (Esc)" }).click();
    await speaker(page).click();
    await expect(voice).toHaveText("Brad");
  });

  test("stops when the book closes", async ({ page }) => {
    await openBook(page);
    await speaker(page).click();
    await expect(bar(page)).toBeVisible();
    await page.keyboard.press("Control+w");
    await expect(reader(page)).toBeHidden();
    const calls = await page.evaluate(() => (window as unknown as { __EZ_CALLS__: string[] }).__EZ_CALLS__);
    expect(calls).toContain("stop_voice");
  });
});
