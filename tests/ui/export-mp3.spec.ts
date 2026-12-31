import type { Page } from "@playwright/test";
import { expect, start, test } from "./fixture";
import { emit } from "./helpers";
import { garbledPaper, harbourPaper, pdfFile } from "./pdf-file";

interface Job { language: string; voice: string; speed: number; output: string; sentences: { text: string; pause: number }[] }

const box = (page: Page) => page.getByRole("dialog").filter({ hasText: "Export & convert" });
const summary = (page: Page) => box(page).locator(".ez-summary");
const mp3 = (page: Page) => box(page).getByRole("button", { name: /^MP3/ });
const ok = (page: Page) => box(page).getByRole("button", { name: "Export", exact: true });
const listen = (page: Page) => box(page).getByRole("button", { name: "Listen to a sample" });
const card = (page: Page) => page.locator(".audio-card");
const toast = (page: Page) => page.locator("#toast");
const jobs = (page: Page) => page.evaluate(() => (window as unknown as { __EZ_AUDIO__: Job[] }).__EZ_AUDIO__);
const spoken = (page: Page) => page.evaluate(() => (window as unknown as { __EZ_SPOKEN__: { voice: string; text: string }[] }).__EZ_SPOKEN__);
const calls = (page: Page, name: string) => page.evaluate((name) => (window as unknown as { __EZ_CALLS__: string[] }).__EZ_CALLS__.filter((call) => call === name).length, name);

async function openPaper(page: Page, stub: Record<string, unknown> = {}, file = harbourPaper(), pages = 2) {
  await start(page, {
    stub: { startupFile: "/docs/harbour.pdf", pages, readAloud: true, secondsPerSentence: 0.3, ...stub },
    files: { "harbour.pdf": file },
  });
  await expect(page.locator("#viewer-scroll .page-wrapper")).toHaveCount(pages);
}

async function openDialog(page: Page) {
  await page.locator(".menubar-item", { hasText: "File" }).click();
  await page.locator(".menu-dropdown .menu-entry", { hasText: "Export" }).click();
  await expect(box(page)).toBeVisible();
}

async function openExport(page: Page) {
  await openDialog(page);
  await mp3(page).click();
}

test.describe("Export as MP3", () => {
  test("is not offered without the voices", async ({ page }) => {
    await openPaper(page, { readAloud: false });
    await openDialog(page);
    await expect(mp3(page)).toBeHidden();
    await expect(listen(page)).toBeHidden();
  });

  test("offers a sample for MP3 only", async ({ page }) => {
    await openPaper(page);
    await openDialog(page);
    await expect(listen(page)).toBeHidden();
    await mp3(page).click();
    await expect(listen(page)).toBeVisible();
    await box(page).getByRole("button", { name: /^PDF/ }).click();
    await expect(listen(page)).toBeHidden();
  });

  test("writes the whole document with the voice of its language", async ({ page }) => {
    await openPaper(page);
    await openExport(page);
    await expect(summary(page)).toHaveText(/^1 MP3 file \(harbour\.mp3\), about .+ of listening\. Ready in about .+\.$/);
    await expect(box(page).getByRole("combobox", { name: "Language" })).toHaveValue("en");
    await expect(box(page).getByRole("radio", { name: "Violet" })).toBeChecked();
    await ok(page).click();
    await expect(box(page)).toBeHidden();
    await expect(toast(page)).toHaveText("Saved as harbour.mp3");
    await expect(card(page)).toHaveCount(0);
    const [job] = await jobs(page);
    expect(job).toMatchObject({ language: "en", voice: "violet", speed: 1, output: "/docs/harbour.mp3" });
    expect(job!.sentences).toHaveLength(11);
    expect(job!.sentences[0]).toEqual({ text: "The lights of the harbour", pause: 0.35 });
    expect(job!.sentences[1]).toEqual({ text: "The old lighthouse stood at the end of the pier, white and silent.", pause: 0.05 });
    expect(job!.sentences.map((s) => s.text).join(" ")).not.toMatch(/Harbour Studies|town museum/);
  });

  test("uses the chosen pages, language, voice and speed", async ({ page }) => {
    await openPaper(page);
    await openExport(page);
    await expect(summary(page)).toContainText("listening");
    const before = await summary(page).textContent();
    await box(page).getByRole("slider").fill("0");
    await expect(summary(page)).not.toHaveText(before!);
    await box(page).getByRole("combobox", { name: "Language" }).selectOption("fr");
    await box(page).getByRole("radio", { name: "Arthur" }).click();
    await box(page).getByRole("textbox").fill("2");
    await expect(summary(page)).toContainText("listening");
    await expect(box(page).getByRole("combobox", { name: "Language" })).toHaveValue("fr");
    await ok(page).click();
    await expect.poll(() => jobs(page)).toHaveLength(1);
    const [job] = await jobs(page);
    expect(job).toMatchObject({ language: "fr", voice: "arthur", speed: 0.75 });
    expect(job!.sentences.map((s) => s.text)).toEqual(["The ships waited outside until morning.", "The town never forgot that long night."]);
    await openExport(page);
    await box(page).getByRole("combobox", { name: "Language" }).selectOption("fr");
    await expect(box(page).getByRole("radio", { name: "Arthur" })).toBeChecked();
  });

  test("plays a sample, changes its voice and stops it with the dialog", async ({ page }) => {
    await openPaper(page, { secondsPerSentence: 20 });
    await page.locator("#context-toolbar").getByRole("button", { name: "Read aloud" }).click();
    await expect.poll(async () => (await spoken(page)).length).toBeGreaterThan(0);
    await openExport(page);
    await expect(summary(page)).toContainText("listening");
    await box(page).getByRole("button", { name: "Listen to a sample" }).click();
    await expect(box(page).getByRole("button", { name: "Stop" })).toBeVisible();
    await expect(page.locator("#viewer-area .read-aloud-player")).toBeHidden();
    await expect.poll(async () => (await spoken(page)).at(-1)?.voice).toBe("violet");
    await box(page).getByRole("radio", { name: "Oliver" }).click();
    await expect.poll(async () => (await spoken(page)).at(-1)?.voice).toBe("oliver");
    await expect(box(page).getByRole("radio", { name: "Oliver" })).toBeFocused();
    const stops = await calls(page, "stop_voice");
    await page.keyboard.press("Escape");
    await expect(box(page)).toBeHidden();
    await expect.poll(() => calls(page, "stop_voice")).toBeGreaterThan(stops);
    expect(await jobs(page)).toEqual([]);
  });

  test("lets the person read on, refuses a second file and stops", async ({ page }) => {
    await openPaper(page, { exportStopsAt: 5 });
    await openExport(page);
    await ok(page).click();
    await expect(card(page)).toContainText("harbour.mp3");
    await expect(card(page)).toContainText(/\d+%/);
    await expect(card(page)).toContainText(/About .+ left/);
    await page.locator("#context-toolbar").getByRole("button", { name: "Read aloud" }).click();
    await expect.poll(async () => (await spoken(page)).length).toBeGreaterThan(0);
    await openExport(page);
    await expect(summary(page)).toHaveText("An MP3 file is already being made.");
    await expect(ok(page)).toBeDisabled();
    await page.keyboard.press("Escape");
    await card(page).getByRole("button", { name: "Stop" }).click();
    await expect(card(page)).toHaveCount(0);
    await expect(toast(page)).toBeHidden();
    await openExport(page);
    await expect(ok(page)).toBeEnabled();
  });

  test("goes on when the document closes", async ({ page }) => {
    await openPaper(page, { exportDelay: 120 });
    await openExport(page);
    await ok(page).click();
    await expect(card(page)).toContainText("%");
    await page.keyboard.press("Control+w");
    await expect(page.locator("#welcome-screen")).toBeVisible();
    await expect(toast(page)).toHaveText("Saved as harbour.mp3");
  });

  test("asks before the window closes on an unfinished file", async ({ page }) => {
    await openPaper(page, { exportStopsAt: 5, systemAnswers: ["No", "Yes"] });
    await openExport(page);
    await ok(page).click();
    await expect(card(page)).toContainText("%");
    const questions = () => page.evaluate(() => (window as unknown as { __EZ_QUESTIONS__: string[] }).__EZ_QUESTIONS__);
    await emit(page, "tauri://close-requested", null);
    await expect.poll(questions).toEqual([expect.stringContaining("The MP3 file is not finished.")]);
    await expect(card(page)).toBeVisible();
    expect(await calls(page, "plugin:window|destroy")).toBe(0);
    await emit(page, "tauri://close-requested", null);
    await expect.poll(() => calls(page, "plugin:window|destroy")).toBeGreaterThan(0);
  });

  test("tells what went wrong", async ({ page }) => {
    await openPaper(page, { exportFails: "the disk is full" });
    await openExport(page);
    await ok(page).click();
    await expect(toast(page)).toContainText("Export failed:");
    await expect(toast(page)).toContainText("the disk is full");
    await expect(card(page)).toHaveCount(0);
  });

  test("tells how many sentences were not read", async ({ page }) => {
    await openPaper(page, { exportSkips: 2 });
    await openExport(page);
    await ok(page).click();
    await expect(toast(page)).toHaveText("Saved as harbour.mp3. 2 sentence(s) could not be read.");
  });

  test("asks for the language when no voice speaks it", async ({ page }) => {
    const polish = ["Każdy człowiek ma prawo do życia i wolności oraz nie jest to tylko", "prawo na papierze, ale także w codziennym życiu ludzi, którzy są"].map((text) => text.normalize("NFD").replace(/[^\x20-\x7e]/g, "").replace(/\u0142/g, "l"));
    await openPaper(page, {}, pdfFile([polish.map((text, i) => ({ x: 60, y: 90 + i * 20, size: 12, text }))]), 1);
    await openExport(page);
    await expect(summary(page)).toContainText("Read aloud speaks these languages:");
    await expect(ok(page)).toBeDisabled();
    await box(page).getByRole("combobox", { name: "Language" }).selectOption("en");
    await expect(ok(page)).toBeEnabled();
  });

  test("reads the picture of a page whose text is garbled", async ({ page }) => {
    const words = "The old lighthouse stood at the end.".split(" ").map((text, i) => ({ text, x: 0.1 + i * 0.09, y: 0.165, w: 0.08, h: 0.012 }));
    await openPaper(page, { recognized: { text: "", lines: [{ text: "", words }], language: "en-US" } }, garbledPaper(), 1);
    await openExport(page);
    await expect(summary(page)).toHaveText("1 MP3 file (harbour.mp3) with the text of 1 page(s).");
    await ok(page).click();
    await expect.poll(async () => (await jobs(page))[0]?.sentences.map((s) => s.text)).toEqual(["The old lighthouse stood at the end."]);
  });

  test("makes a file from a long document without losing a sentence", async ({ page }) => {
    test.setTimeout(120_000);
    const [who, did] = [["The keeper", "A sailor", "One fisherman", "The mayor", "Her brother"], ["painted", "counted", "forgot", "repaired", "sold", "admired", "drew"]];
    const what = ["the lamp", "two boats", "a red door", "the long pier", "every bell", "some maps", "the stairs", "old ropes", "his nets", "a clock", "the flags"];
    const sentence = (n: number) => `${who[n % 5]} ${did[n % 7]} ${what[n % 11]} before dawn.`;
    const long = pdfFile(Array.from({ length: 120 }, (_, p) => Array.from({ length: 12 }, (_, i) => ({ x: 60, y: 90 + i * 40, size: 12, text: sentence(p * 12 + i) }))));
    await openPaper(page, { exportDelay: 0 }, long, 120);
    await openExport(page);
    await expect(summary(page)).toContainText("listening");
    await ok(page).click();
    await expect(toast(page)).toHaveText("Saved as harbour.mp3", { timeout: 60_000 });
    const [job] = await jobs(page);
    expect(job!.sentences.map((s) => s.text)).toEqual(Array.from({ length: 120 * 12 }, (_, i) => sentence(i)));
  });
});
