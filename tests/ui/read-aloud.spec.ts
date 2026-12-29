import type { Page } from "@playwright/test";
import { storyBook, testBook } from "./epub-file";
import { expect, start, test } from "./fixture";
import { overflowing } from "./helpers";

interface Spoken { language: string; voice: string; text: string }

const reader = (page: Page) => page.locator("#epub-reader");
const frame = (page: Page) => page.frameLocator("#epub-reader .epub-frame");
const bar = (page: Page) => reader(page).getByRole("complementary", { name: "Read aloud" });
const speaker = (page: Page) => reader(page).locator(".epub-bar").getByRole("button", { name: "Read aloud" });
const controls = (page: Page) => bar(page).getByRole("slider");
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
    await expect(controls(page)).toBeHidden();
  });

  test("reads from the page on screen and marks the sentence", async ({ page }) => {
    await openBook(page);
    await speaker(page).click();
    await expect(controls(page)).toBeVisible();
    await expect.poll(() => marked(page)).toBe("The pier");
    expect((await spoken(page))[0]).toEqual({ language: "en", voice: "ashley", text: "The pier" });
    await bar(page).getByRole("button", { name: "Next sentence" }).click();
    await expect.poll(() => marked(page)).toBe("The old lighthouse stood at the end of the pier, white and silent.");
    await bar(page).getByRole("button", { name: "Previous sentence" }).click();
    await expect.poll(() => marked(page)).toBe("The pier");
    await bar(page).getByRole("button", { name: "Stop reading (Esc)" }).click();
    await expect(controls(page)).toBeHidden();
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
    await expect(controls(page)).toBeHidden({ timeout: 20_000 });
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
    await expect(controls(page)).toBeHidden();
    await expect(reader(page)).toBeVisible();
    await page.keyboard.press(" ");
    await expect(position(page)).toHaveText(/^2 \//);
  });

  test("follows the voice word by word", async ({ page }) => {
    await openBook(page, { secondsPerSentence: 2 });
    await speaker(page).click();
    await expect.poll(() => word(page)).toBe("The");
    await expect.poll(() => word(page)).toBe("pier");
    await bar(page).getByRole("button", { name: "Next sentence" }).click();
    const seen = new Set<string | null>();
    await expect.poll(async () => { seen.add(await word(page)); return seen.has("silent."); }, { intervals: [30], timeout: 10_000 }).toBe(true);
    const order = "The old lighthouse stood at the end of the pier, white and silent.".split(" ");
    expect([...seen].filter((w) => w && order.includes(w)).length).toBeGreaterThan(8);
    await bar(page).getByRole("button", { name: "Pause (Space)" }).click();
    const held = await word(page);
    await page.waitForTimeout(400);
    expect(await word(page)).toBe(held);
    await page.keyboard.press("Escape");
    expect(await word(page)).toBeNull();
  });

  test("changes the speed, the language and the voice in the panel", async ({ page }) => {
    await openBook(page);
    await speaker(page).click();
    const panel = bar(page);
    const speed = panel.getByRole("slider", { name: "Reading speed" });
    await expect(speed).toHaveAttribute("aria-valuetext", "1×");
    await speed.focus();
    await page.keyboard.press("ArrowRight");
    await expect(speed).toHaveAttribute("aria-valuetext", "1.25×");
    await expect(position(page)).toHaveText(/^1 \//);

    await expect(panel.getByRole("radio", { checked: true })).toHaveText("Ashley");
    await panel.getByRole("combobox", { name: "Language" }).selectOption({ label: "French" });
    await expect(panel.getByRole("radio")).toHaveText(["Amélie", "Alex"]);
    await panel.getByRole("radio", { name: "Alex" }).click();
    await expect.poll(async () => (await spoken(page)).slice(-1)[0]).toMatchObject({ language: "fr", voice: "alex" });
    await panel.getByRole("combobox", { name: "Language" }).selectOption({ label: "English" });
    await panel.getByRole("radio", { name: "Brad" }).click();
    await panel.getByRole("button", { name: "Stop reading (Esc)" }).click();
    await speaker(page).click();
    await expect(panel.getByRole("radio", { checked: true })).toHaveText("Brad");
    await expect(speed).toHaveAttribute("aria-valuetext", "1.25×");
  });

  test("never covers the page, open or folded", async ({ page }) => {
    await openBook(page);
    await speaker(page).click();
    const right = async () => { const box = (await reader(page).locator(".epub-stage").boundingBox())!; return box.x + box.width; };
    await expect.poll(async () => Math.abs((await bar(page).boundingBox())!.x - await right())).toBeLessThan(2);
    await bar(page).getByRole("button", { name: "Hide the panel" }).click();
    await expect.poll(async () => (await bar(page).boundingBox())!.width).toBeLessThan(60);
    expect(Math.abs((await bar(page).boundingBox())!.x - await right())).toBeLessThan(2);
    await speaker(page).click();
    await expect(controls(page)).toBeVisible();
  });

  test("has a square button beside the contents button that pulses with the voice, and no strip while it is silent", async ({ page }) => {
    await openBook(page, { voiceLevel: 0.3 });
    await expect(bar(page)).toBeHidden();
    const [contents, box] = [await reader(page).getByRole("button", { name: "Contents" }).first().boundingBox(), await speaker(page).boundingBox()];
    expect(box!.x - contents!.x - contents!.width).toBeLessThan(10);
    expect(box!.width).toBe(box!.height);
    expect(await speaker(page).evaluate((el) => parseFloat(getComputedStyle(el).borderRadius))).toBeLessThan(box!.width / 3);
    await expect(speaker(page)).toHaveAttribute("title", "Read aloud (Ctrl+Shift+U)");
    await expect(speaker(page)).toHaveAttribute("aria-expanded", "false");
    await speaker(page).click();
    await expect.poll(() => marked(page)).toBe("The pier");
    await expect(speaker(page)).toHaveAttribute("aria-expanded", "true");
    const said = (await spoken(page)).length;
    await speaker(page).click();
    await expect(controls(page)).toBeHidden();
    await expect(bar(page).getByRole("button", { name: "Show the panel" })).toBeVisible();
    const pulse = () => speaker(page).evaluate((el) => Number((el as HTMLElement).style.getPropertyValue("--pulse")));
    await expect(speaker(page)).toHaveClass(/speaking/);
    await expect.poll(pulse).toBeGreaterThan(0.8);
    await page.keyboard.press("Space");
    await expect(speaker(page)).not.toHaveClass(/speaking/);
    await speaker(page).click();
    await expect(bar(page).getByRole("button", { name: "Play (Space)" })).toBeVisible();
    expect((await spoken(page)).length).toBe(said);
    expect(await speaker(page).boundingBox()).toEqual(box);
  });

  test("starts with Space on its focused button and gives the focus back", async ({ page }) => {
    await openBook(page);
    await reader(page).getByRole("button", { name: "Contents" }).first().focus();
    await page.keyboard.press("Tab");
    await expect(speaker(page)).toBeFocused();
    await page.keyboard.press("Space");
    await expect(controls(page)).toBeVisible();
    await expect(position(page)).toHaveText(/^1 \//);
    await bar(page).getByRole("button", { name: "Stop reading (Esc)" }).focus();
    await page.keyboard.press("Enter");
    await expect(bar(page)).toBeHidden();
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
    await expect(controls(page)).toBeVisible();
    await page.keyboard.press("Control+w");
    await expect(reader(page)).toBeHidden();
    const calls = await page.evaluate(() => (window as unknown as { __EZ_CALLS__: string[] }).__EZ_CALLS__);
    expect(calls).toContain("stop_voice");
  });
});
