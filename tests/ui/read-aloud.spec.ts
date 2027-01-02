import type { Page } from "@playwright/test";
import { storyBook, testBook } from "./epub-file";
import { expect, start, test } from "./fixture";
import { overflowing } from "./helpers";

interface Spoken { language: string; voice: string; text: string }

const reader = (page: Page) => page.locator("#epub-reader");
const frame = (page: Page) => page.frameLocator("#epub-reader .epub-frame");
const player = (page: Page) => reader(page).getByRole("region", { name: "Read aloud" });
const speaker = (page: Page) => reader(page).locator(".epub-bar").getByRole("button", { name: "Read aloud" });
const unfold = (page: Page) => player(page).getByRole("button", { name: "Language, voice and speed" }).click();
const opacity = (page: Page) => player(page).evaluate((el) => getComputedStyle(el).opacity);
const position = (page: Page) => reader(page).locator(".epub-position");
const spoken = (page: Page) => page.evaluate(() => (window as unknown as { __EZ_SPOKEN__: Spoken[] }).__EZ_SPOKEN__);
const highlighted = (page: Page, name: string) => page.evaluate((name) => {
  const view = document.querySelector<HTMLIFrameElement>("#epub-reader .epub-frame")!.contentWindow as Window & typeof globalThis;
  const highlight = view.CSS.highlights.get(name);
  return highlight ? String([...highlight][0]).replace(/\s+/g, " ") : null;
}, name);
const marked = (page: Page) => highlighted(page, "ez-read-aloud");
const word = (page: Page) => highlighted(page, "ez-read-aloud-word");

async function openBook(page: Page, stub: Record<string, unknown> = {}, book = storyBook()) {
  await start(page, { stub: { startupFile: "/books/story.epub", readAloud: true, secondsPerSentence: 60, ...stub }, files: { "story.epub": book } });
  await expect(position(page)).toHaveText(/^\d+ \/ \d+$/);
}

test.describe("Read aloud in a book", () => {
  test("has no button without the voices", async ({ page }) => {
    await openBook(page, { readAloud: false });
    await expect(speaker(page)).toBeHidden();
    await expect(player(page)).toBeHidden();
  });

  test("reads from the page on screen and marks the sentence", async ({ page }) => {
    await openBook(page);
    await speaker(page).click();
    await expect(player(page)).toBeVisible();
    await expect.poll(() => marked(page)).toBe("The pier");
    expect((await spoken(page))[0]).toEqual({ language: "en", voice: "violet", text: "The pier" });
    await player(page).getByRole("button", { name: "Next sentence" }).click();
    await expect.poll(() => marked(page)).toBe("The old lighthouse stood at the end of the pier, white and silent.");
    await player(page).getByRole("button", { name: "Previous sentence" }).click();
    await expect.poll(() => marked(page)).toBe("The pier");
    await speaker(page).click();
    await expect(player(page)).toBeHidden();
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
    await expect(player(page)).toBeHidden({ timeout: 20_000 });
    expect((await spoken(page)).map((s) => s.text).slice(-1)).toEqual(["Marianne counted the flashes, as her father had taught her."]);
  });

  test("Space pauses and Escape stops", async ({ page }) => {
    await openBook(page, {}, testBook());
    await speaker(page).click();
    await expect(player(page).getByRole("button", { name: "Pause (Space)" })).toBeVisible();
    await page.keyboard.press(" ");
    await expect(player(page).getByRole("button", { name: "Play (Space)" })).toBeVisible();
    await expect(position(page)).toHaveText(/^1 \//);
    await page.keyboard.press("Escape");
    await expect(player(page)).toBeHidden();
    await expect(reader(page)).toBeVisible();
    await page.keyboard.press(" ");
    await expect(position(page)).toHaveText(/^2 \//);
  });

  test("follows the voice word by word", async ({ page }) => {
    await openBook(page, { secondsPerSentence: 2 });
    await speaker(page).click();
    await expect.poll(() => word(page)).toBe("The");
    await expect.poll(() => word(page)).toBe("pier");
    await player(page).getByRole("button", { name: "Next sentence" }).click();
    const seen = new Set<string | null>();
    await expect.poll(async () => { seen.add(await word(page)); return seen.has("silent."); }, { intervals: [30], timeout: 10_000 }).toBe(true);
    const order = "The old lighthouse stood at the end of the pier, white and silent.".split(" ");
    expect([...seen].filter((w) => w && order.includes(w)).length).toBeGreaterThan(8);
    await player(page).getByRole("button", { name: "Pause (Space)" }).click();
    const held = await word(page);
    await page.waitForTimeout(400);
    expect(await word(page)).toBe(held);
    await page.keyboard.press("Escape");
    expect(await word(page)).toBeNull();
  });

  test("changes the speed, the language and the voice in the player", async ({ page }) => {
    await openBook(page);
    await speaker(page).click();
    await unfold(page);
    const box = player(page);
    const speed = box.locator("output");
    await expect(speed).toHaveText("1×");
    await box.getByRole("button", { name: "Faster" }).click();
    await expect(speed).toHaveText("1.25×");
    await page.keyboard.press("ArrowUp");
    await expect(position(page)).toHaveText(/^1 \//);

    const pick = async (from: string, to: string) => {
      await box.getByRole("button", { name: `Language: ${from}` }).click();
      await expect(box.getByRole("menuitemradio")).toHaveText(["English", "Deutsch", "Español", "Français", "Italiano", "Nederlands", "Português"]);
      await expect(box.locator(".lang-menu .lang-flag")).toHaveCount(7);
      await box.getByRole("menuitemradio", { name: to }).click();
      await expect(box.getByRole("menuitemradio")).toHaveCount(0);
    };
    await expect(box.getByRole("radio", { checked: true })).toHaveText("Violet");
    await pick("English", "Français");
    await expect(box.getByRole("radio")).toHaveText(["Victoire", "Arthur"]);
    await box.getByRole("radio", { name: "Arthur" }).click();
    await expect.poll(async () => (await spoken(page)).slice(-1)[0]).toMatchObject({ language: "fr", voice: "arthur" });
    await pick("Français", "English");
    await box.getByRole("radio", { name: "Oliver" }).click();
    await speaker(page).click();
    await speaker(page).click();
    await expect(box.getByRole("radio", { checked: true })).toHaveText("Oliver");
    await expect(speed).toHaveText("1.25×");
  });

  test("lets the page show through when the pointer leaves", async ({ page }) => {
    await openBook(page);
    await speaker(page).click();
    await expect.poll(() => opacity(page)).toBe("1");
    await expect.poll(() => opacity(page), { timeout: 8000 }).toBe("0.3");
    await player(page).hover();
    await expect.poll(() => opacity(page)).toBe("1");
    await page.mouse.move(300, 300);
    await expect.poll(() => opacity(page)).toBe("0.3");
    await player(page).getByRole("button", { name: "Next sentence" }).focus();
    await page.keyboard.press("Tab");
    await expect.poll(() => opacity(page)).toBe("1");
  });

  test("goes where it is dragged, over the text of the book, and the page keeps its size", async ({ page }) => {
    await openBook(page);
    const stage = reader(page).locator(".epub-stage");
    const before = await stage.boundingBox();
    await speaker(page).click();
    expect(await stage.boundingBox()).toEqual(before);
    const [cover, from] = [(await player(page).locator(".read-aloud-cover").boundingBox())!, (await player(page).boundingBox())!];
    await page.mouse.move(cover.x + 20, cover.y + 20);
    await page.mouse.down();
    await page.mouse.move(cover.x - 380, cover.y - 280, { steps: 8 });
    await page.mouse.up();
    const to = (await player(page).boundingBox())!;
    expect([Math.round(from.x - to.x), Math.round(from.y - to.y)]).toEqual([400, 300]);
    await page.mouse.move(300, 300);
    expect(await player(page).boundingBox()).toEqual(to);
    await unfold(page);
    const open = (await player(page).boundingBox())!;
    expect([open.x, open.y]).toEqual([to.x, to.y]);
    expect(open.height).toBeGreaterThan(to.height + 100);
  });

  test("tells the page of the voice, not the page on screen", async ({ page }) => {
    await openBook(page, {}, testBook());
    await speaker(page).click();
    await unfold(page);
    const progress = player(page).locator(".read-aloud-progress");
    await expect(progress).toHaveText(/^1 \/ \d+/);
    await reader(page).getByRole("button", { name: "Next page" }).click();
    await expect(position(page)).toHaveText(/^2 \//);
    await expect(progress).toHaveText(/^1 \/ \d+/);
  });

  test("has a square button beside the panel button that pulses with the voice, and nothing over the page while it is silent", async ({ page }) => {
    await openBook(page, { voiceLevel: 0.3 });
    await expect(player(page)).toBeHidden();
    const [contents, box] = [await reader(page).getByRole("button", { name: "Show or hide the left panel" }).boundingBox(), await speaker(page).boundingBox()];
    expect(box!.x - contents!.x - contents!.width).toBeLessThan(10);
    expect(box!.width).toBe(box!.height);
    expect(await speaker(page).evaluate((el) => parseFloat(getComputedStyle(el).borderRadius))).toBeLessThan(box!.width / 3);
    await expect(speaker(page)).toHaveAttribute("title", "Read aloud (Ctrl+Shift+U)");
    await expect(speaker(page)).toHaveAttribute("aria-pressed", "false");
    await speaker(page).click();
    await expect.poll(() => marked(page)).toBe("The pier");
    await expect(speaker(page)).toHaveAttribute("aria-pressed", "true");
    await expect(speaker(page)).toHaveAttribute("title", "Stop reading (Esc)");
    const pulse = () => speaker(page).evaluate((el) => Number((el as HTMLElement).style.getPropertyValue("--pulse")));
    await expect(speaker(page)).toHaveClass(/speaking/);
    await expect.poll(pulse).toBeGreaterThan(0.8);
    await expect(speaker(page)).toHaveCSS("color", "rgb(255, 255, 255)");
    await expect(speaker(page)).toHaveCSS("background-color", "rgb(229, 57, 53)");
    await page.keyboard.press("Space");
    await expect(speaker(page)).not.toHaveClass(/speaking/);
    await expect(player(page).getByRole("button", { name: "Play (Space)" })).toBeVisible();
    expect(await speaker(page).boundingBox()).toEqual(box);
  });

  test("starts with Space on its focused button and gives the focus back", async ({ page }) => {
    await openBook(page);
    await reader(page).getByRole("button", { name: "Show or hide the left panel" }).focus();
    await page.keyboard.press("Tab");
    await expect(speaker(page)).toBeFocused();
    await page.keyboard.press("Space");
    await expect(player(page)).toBeVisible();
    await expect(position(page)).toHaveText(/^1 \//);
    await player(page).getByRole("button", { name: "Next sentence" }).focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    await expect(player(page)).toBeHidden();
    await expect(speaker(page)).toBeFocused();
  });

  for (const readAloud of [true, false]) {
    test(`keeps the bar inside the window at every width, ${readAloud ? "with" : "without"} the button`, async ({ page }) => {
      await openBook(page, { readAloud, canPrintHtml: true });
      await expect(speaker(page)).toBeVisible({ visible: readAloud });
      const items = ".epub-bar-side > *, .epub-nav";
      expect(await overflowing(page, items)).toEqual([]);
      await page.keyboard.press("Control+f");
      await expect(reader(page).locator(".search-pill")).toHaveClass(/open/);
      expect(await overflowing(page, items)).toEqual([]);
    });
  }

  test("stops when the book closes", async ({ page }) => {
    await openBook(page);
    await speaker(page).click();
    await expect(player(page)).toBeVisible();
    await page.keyboard.press("Control+w");
    await expect(reader(page)).toBeHidden();
    const calls = await page.evaluate(() => (window as unknown as { __EZ_CALLS__: string[] }).__EZ_CALLS__);
    expect(calls).toContain("stop_voice");
  });
});
