import type { Page } from "@playwright/test";
import { bigBook, storyBook, testBook } from "./epub-file";
import { expect, start, test } from "./fixture";

interface Job { language: string; voice: string; speed: number; output: string; sentences: { text: string; pause: number }[] }

const reader = (page: Page) => page.locator("#epub-reader");
const position = (page: Page) => reader(page).locator(".epub-position");
const box = (page: Page) => page.getByRole("dialog").filter({ hasText: "Export & convert" });
const summary = (page: Page) => box(page).locator(".ez-summary");
const pages = (page: Page) => box(page).getByRole("textbox", { name: "Pages" });
const format = (page: Page, name: "PDF" | "MP3") => box(page).getByRole("button", { name: new RegExp(`^${name}`) });
const ok = (page: Page) => box(page).getByRole("button", { name: "Export", exact: true });
const card = (page: Page) => page.locator(".audio-card");
const toast = (page: Page) => page.locator("#toast");
const texts = (job: Job | undefined) => job!.sentences.map((s) => s.text);
const jobs = (page: Page) => page.evaluate(() => (window as unknown as { __EZ_AUDIO__: Job[] }).__EZ_AUDIO__);
const spoken = (page: Page) => page.evaluate(() => (window as unknown as { __EZ_SPOKEN__: { voice: string; text: string }[] }).__EZ_SPOKEN__);
const calls = (page: Page, name: string) => page.evaluate((name) => (window as unknown as { __EZ_CALLS__: string[] }).__EZ_CALLS__.filter((call) => call === name).length, name);

async function openBook(page: Page, stub: Record<string, unknown> = {}, book = testBook(), path = "/books/test.epub") {
  await start(page, { stub: { startupFile: path, readAloud: true, canPrintHtml: true, secondsPerSentence: 0.3, ...stub }, files: { [path.split("/").pop()!]: book } });
  await expect(position(page)).toHaveText(/^\d+ \/ \d+$/, { timeout: 60_000 });
}

async function openExport(page: Page) {
  await reader(page).getByRole("button", { name: "Export…" }).click();
  await expect(box(page)).toBeVisible();
}

test.describe("Export a book as MP3", () => {
  test("offers PDF and MP3, from the button and from the menu", async ({ page }) => {
    await openBook(page);
    await openExport(page);
    await expect(box(page).locator(".ez-card:visible .ez-card-label")).toHaveText(["PDF", "MP3"]);
    await format(page, "PDF").click();
    await expect(summary(page)).toHaveText("1 PDF file (Test Book.pdf) with the whole book.");
    await expect(pages(page)).toBeHidden();
    await ok(page).click();
    await expect.poll(() => calls(page, "export_book_pdf")).toBeGreaterThan(0);
    expect(await calls(page, "save_pdf_dialog")).toBe(1);
    expect(await jobs(page)).toEqual([]);
    await page.locator(".menubar-item", { hasText: "File" }).click();
    await page.locator(".menu-dropdown .menu-entry", { hasText: "Export" }).click();
    await expect(box(page)).toBeVisible();
  });

  test("saves as PDF at once without the voices", async ({ page }) => {
    await openBook(page, { readAloud: false });
    await reader(page).getByRole("button", { name: "Save as PDF…" }).click();
    await expect.poll(() => calls(page, "export_book_pdf")).toBeGreaterThan(0);
    expect(await calls(page, "save_pdf_dialog")).toBe(1);
    await expect(box(page)).toBeHidden();
  });

  test("writes the whole book, chapter after chapter", async ({ page }) => {
    await openBook(page);
    await openExport(page);
    await format(page, "MP3").click();
    await expect(summary(page)).toHaveText(/^1 MP3 file \(Test Book\.mp3\), about .+ of listening\. Ready in about .+\.$/);
    await expect(box(page).getByRole("combobox", { name: "Language" })).toHaveValue("en");
    await ok(page).click();
    await expect(toast(page)).toHaveText("Saved as Test Book.mp3", { timeout: 20_000 });
    await expect(card(page)).toHaveCount(0);
    const [job] = await jobs(page);
    expect(job).toMatchObject({ language: "en", voice: "ashley", speed: 1, output: "/docs/Test Book.mp3" });
    const chapter = (n: number, link: string[] = []) => [
      `Chapter ${n}`,
      ...Array.from({ length: 60 }, (_, i) => `Paragraph ${i + 1} of chapter ${n}, with enough words to fill a line of the reader.`),
      `Later in chapter ${n}`, ...link, `End of chapter ${n}.`,
    ];
    expect(texts(job).filter((text) => !/Jump|Site/.test(text))).toEqual([...chapter(1), ...chapter(2), ...chapter(3)]);
  });

  test("writes the chosen pages, as the reader numbers them", async ({ page }) => {
    await openBook(page);
    const total = Number((await position(page).textContent())!.split("/")[1]);
    await openExport(page);
    await format(page, "MP3").click();
    await expect(pages(page)).toHaveAttribute("placeholder", `All (${total})`);
    await pages(page).fill("2");
    await ok(page).click();
    await expect.poll(() => jobs(page)).toHaveLength(1);
    await expect(card(page)).toHaveCount(0);
    await openExport(page);
    await pages(page).fill(`1, 3-${total}`);
    await ok(page).click();
    await expect.poll(() => jobs(page)).toHaveLength(2);
    await expect(card(page)).toHaveCount(0);
    await openExport(page);
    await ok(page).click();
    await expect.poll(() => jobs(page)).toHaveLength(3);
    const [second, others, all] = (await jobs(page)).map(texts);
    expect(second!.length).toBeGreaterThan(5);
    expect(second![0]).toMatch(/^Paragraph \d+ of chapter 1/);
    const at = all!.indexOf(second![0]!);
    expect(all!.slice(at, at + second!.length)).toEqual(second);
    expect([...all!.slice(0, at), ...all!.slice(at + second!.length)]).toEqual(others);
  });

  test("takes the language of the book, and its sample silences the reader", async ({ page }) => {
    await openBook(page, { secondsPerSentence: 20 }, storyBook());
    const panel = reader(page).getByRole("complementary", { name: "Read aloud" });
    await reader(page).getByRole("button", { name: "Read aloud" }).click();
    await expect.poll(async () => (await spoken(page)).length).toBeGreaterThan(0);
    await openExport(page);
    await format(page, "MP3").click();
    await expect(summary(page)).toContainText("listening");
    const before = (await spoken(page)).length;
    await box(page).getByRole("radio", { name: "Brad" }).click();
    await box(page).getByRole("button", { name: "Listen to a sample" }).click();
    await expect(panel.getByRole("slider")).toBeHidden();
    await expect.poll(async () => (await spoken(page)).slice(before).find((s) => s.voice === "brad")?.text).toBe("The pier");
    await page.keyboard.press("Escape");
    await expect(box(page)).toBeHidden();
    await expect(position(page)).toHaveText(/^1 \//);
  });

  test("goes on when the book closes", async ({ page }) => {
    await openBook(page, { exportDelay: 20 });
    await openExport(page);
    await format(page, "MP3").click();
    await ok(page).click();
    await expect(card(page)).toContainText("%");
    await page.keyboard.press("Control+w");
    await expect(page.locator("#welcome-screen")).toBeVisible();
    await expect(toast(page)).toHaveText("Saved as Test Book.mp3", { timeout: 20_000 });
  });

  test("leaves the progress card beside the open voice panel", async ({ page }) => {
    await openBook(page, { exportStopsAt: 5, secondsPerSentence: 60 });
    await openExport(page);
    await format(page, "MP3").click();
    await ok(page).click();
    await expect(card(page)).toContainText("%");
    const panel = reader(page).getByRole("complementary", { name: "Read aloud" });
    const beside = async () => {
      const [a, b] = [await card(page).boundingBox(), await panel.boundingBox()];
      return { left: a!.x + a!.width <= b!.x, inside: a!.x >= b!.x && a!.x + a!.width <= b!.x + b!.width };
    };
    await expect(panel).toBeHidden();
    await reader(page).getByRole("button", { name: "Read aloud" }).click();
    await expect(panel.getByRole("slider")).toBeVisible();
    await expect.poll(beside).toMatchObject({ inside: true });
    await panel.getByRole("button", { name: "Hide the panel" }).click();
    await expect.poll(beside).toMatchObject({ left: true });
  });

  test("reads a very long book without losing a sentence or freezing", async ({ page }) => {
    test.setTimeout(240_000);
    await openBook(page, { exportDelay: 0 }, bigBook(), "/books/big.epub");
    await page.evaluate(() => {
      const w = window as unknown as { __EZ_LONGEST__: number };
      w.__EZ_LONGEST__ = 0;
      new PerformanceObserver((list) => {
        for (const task of list.getEntries()) w.__EZ_LONGEST__ = Math.max(w.__EZ_LONGEST__, task.duration);
      }).observe({ entryTypes: ["longtask"] });
    });
    await openExport(page);
    await format(page, "MP3").click();
    await expect(summary(page)).toContainText("listening", { timeout: 30_000 });
    await ok(page).click();
    await expect.poll(async () => (await jobs(page)).length, { timeout: 60_000 }).toBe(1);
    const longest = await page.evaluate(() => (window as unknown as { __EZ_LONGEST__: number }).__EZ_LONGEST__);
    expect(longest).toBeLessThan(5000);
    const read = texts((await jobs(page))[0]);
    expect(read).toEqual([
      ...Array.from({ length: 600 }, (_, i) => [`Section ${i}`, `Short section ${i} with a common needle word.`]).flat(),
      "Huge", ...Array.from({ length: 6000 }, (_, i) => `Line ${i} of the huge chapter, needle.`), "Last line of the book.",
    ]);
  });
});
