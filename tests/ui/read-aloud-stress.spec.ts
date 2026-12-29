import type { Locator, Page } from "@playwright/test";
import { expect, start, test } from "./fixture";
import { pdfFile } from "./pdf-file";

const PAGES = 40;
const SENTENCES_PER_PAGE = 12;
const player = (page: Page) => page.locator("#viewer-area .read-aloud-player");
const speaker = (page: Page) => page.locator("#context-toolbar").getByRole("button", { name: "Read aloud" });
const named = (page: Page, name: string) => player(page).getByRole("button", { name });
const WHO = ["The keeper", "A sailor", "One fisherman", "The mayor", "Her brother"];
const DID = ["painted", "counted", "forgot", "repaired", "sold", "admired", "drew"];
const WHAT = ["the lamp", "two boats", "a red door", "the long pier", "every bell", "some maps", "the stairs", "old ropes", "his nets", "a clock", "the flags"];
const sentence = (n: number) => `${WHO[n % 5]} ${DID[n % 7]} ${WHAT[n % 11]} before dawn.`;
const spoken = (page: Page) => page.evaluate(() => (window as unknown as { __EZ_SPOKEN__: { voice: string; text: string }[] }).__EZ_SPOKEN__);
const calls = (page: Page, name: string) => page.evaluate((name) => (window as unknown as { __EZ_CALLS__: string[] }).__EZ_CALLS__.filter((call) => call === name).length, name);
const press = (button: Locator, times: number) => button.evaluate((el, times) => { for (let i = 0; i < times; i++) (el as HTMLElement).click(); }, times);

function longReport(): Buffer {
  return pdfFile(Array.from({ length: PAGES }, (_, p) =>
    Array.from({ length: SENTENCES_PER_PAGE }, (_, i) => ({ x: 60, y: 90 + i * 40, size: 12, text: sentence(p * SENTENCES_PER_PAGE + i + 1) }))));
}

async function openReport(page: Page, secondsPerSentence: number): Promise<Error[]> {
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  await start(page, {
    stub: { startupFile: "/docs/report.pdf", pages: PAGES, readAloud: true, secondsPerSentence, voiceLevel: 0.2 },
    files: { "report.pdf": longReport() },
  });
  await expect(page.locator("#viewer-scroll .page-text-layer span").first()).toBeAttached();
  await speaker(page).click();
  await expect(named(page, "Next sentence")).toBeEnabled();
  await named(page, "Language, voice and speed").click();
  return errors;
}

test.describe("Read aloud under stress", () => {
  test("reads many pages at top speed without a lost or repeated sentence", async ({ page }) => {
    const errors = await openReport(page, 0.12);
    await press(named(page, "Faster"), 4);
    const wanted = 5 * SENTENCES_PER_PAGE;
    await expect.poll(async () => (await spoken(page)).length, { timeout: 60_000 }).toBeGreaterThan(wanted);
    expect((await spoken(page)).slice(0, wanted).map((s) => s.text)).toEqual(Array.from({ length: wanted }, (_, i) => sentence(i + 1)));
    expect(await page.locator("#viewer-scroll .spoken-word").count()).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
  });

  test("follows a burst of steps, pauses, voices and speeds", async ({ page }) => {
    const errors = await openReport(page, 8);
    const marks = page.locator("#viewer-scroll .spoken-mark:not(.spoken-word)");
    const [next, previous] = [named(page, "Next sentence"), named(page, "Previous sentence")];
    for (let i = 0; i < 60; i++) {
      await next.click();
      if (i % 5 === 0) await page.keyboard.press("Space");
      if (i % 7 === 0) await player(page).getByRole("radio", { checked: false }).click();
      if (i % 9 === 0) await press(named(page, i % 2 ? "Faster" : "Slower"), 1 + i % 3);
      if (i % 11 === 0) await press(named(page, "Language, voice and speed"), 2);
      if (i % 4 === 0) await previous.click();
    }
    await press(next, 200);
    await press(previous, 200);
    await expect(marks).toHaveCount(1);
    await expect.poll(async () => {
      const box = (await marks.boundingBox())!;
      const lines = await page.locator("#viewer-scroll .page-text-layer span", { hasText: "before dawn." }).evaluateAll((all, y) =>
        all.filter((el) => { const r = el.getBoundingClientRect(); return r.top <= y && r.bottom >= y; }).map((el) => el.textContent), box.y + box.height / 2);
      return (await spoken(page)).slice(-3).some((s) => lines.includes(s.text));
    }).toBe(true);
    expect(errors).toEqual([]);
  });

  test("starts and stops forty times and leaves nothing behind", async ({ page }) => {
    const errors = await openReport(page, 8);
    const before = await page.locator("*").count();
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press("Escape");
      if (i % 3 === 0) await page.keyboard.press("Control+Shift+U");
      await page.keyboard.press("Control+Shift+U");
      if (i % 3 === 0) await page.keyboard.press("Control+Shift+U");
    }
    await expect(page.locator("#viewer-scroll .spoken-mark:not(.spoken-word)")).toHaveCount(1);
    expect(Math.abs(await page.locator("*").count() - before)).toBeLessThan(20);
    await page.keyboard.press("Escape");
    await expect(page.locator("#viewer-scroll .spoken-mark")).toHaveCount(0);
    await expect(speaker(page)).toHaveAttribute("aria-pressed", "false");
    await expect.poll(async () => await calls(page, "stop_voice") - await calls(page, "start_voice")).toBeGreaterThanOrEqual(0);
    expect(errors).toEqual([]);
  });
});
