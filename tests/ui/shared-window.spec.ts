import type { Page } from "@playwright/test";
import { expect, start, test } from "./fixture";
import { testBook } from "./epub-file";
import { calls, emit, settle, toolBar } from "./helpers";

const tabs = (page: Page) => page.locator(".side-tab[data-tab]");
const pdf = (page: Page) => page.locator("#viewer-scroll .page-wrapper");
const book = (page: Page) => page.locator("#epub-reader");
const inert = (page: Page) => toolBar(page).locator(".read-tools").evaluate((el) => (el as HTMLElement).inert);
const text = (page: Page) => page.locator("#web-page-reader");
const textFrame = (page: Page) => page.frameLocator("#web-page-reader .web-page-frame");
const NOTES = `# Notes\n\n${Array.from({ length: 80 }, (_, i) => `## Part ${i}\n\nSome words.\n`).join("\n")}`;

async function drop(page: Page, ...paths: string[]) {
  await emit(page, "tauri://drag-drop", { paths, position: { x: 640, y: 400 } });
}

async function openThree(page: Page) {
  await start(page, { doc: true });
  for (const [name, body] of Object.entries({ "novel.epub": testBook(), "notes.md": Buffer.from(NOTES) })) {
    await page.route(`**/__fixtures__/${name}`, (route) => route.fulfill({ body, contentType: "application/octet-stream" }));
  }
  await drop(page, "/work/novel.epub");
  await expect(toolBar(page).locator(".epub-position")).toHaveText(/^1 \/ \d+$/);
  await drop(page, "/work/notes.md");
  await expect(textFrame(page).locator("h1")).toHaveText("Notes");
}

test.describe("one window for every kind of document", () => {
  test("a PDF, a book and a Markdown file share the list of documents", async ({ page }) => {
    await openThree(page);
    await expect(tabs(page)).toHaveCount(3);
    await expect(tabs(page)).toContainText(["pdf14-mixed-sizes-rotated.pdf", "Test Book", "notes.md"]);
    await expect(tabs(page).nth(2)).toHaveClass(/active/);
    await expect(text(page).locator(".side-tabs")).toBeVisible();
    const bar = (await toolBar(page).boundingBox())!;
    expect(await inert(page)).toBe(true);
    expect(await calls(page)).not.toContain("open_file_in_new_window");

    await tabs(page).nth(1).click();
    await expect(book(page).locator(".side-tabs")).toBeVisible();
    await expect(text(page)).toBeHidden();
    expect(await toolBar(page).boundingBox()).toEqual(bar);
    await expect(page).toHaveTitle(/^Test Book/);

    await tabs(page).first().click();
    await expect(pdf(page)).toHaveCount(4);
    await expect(book(page)).toBeHidden();
    await expect(page.locator("#page-sidebar .side-tabs")).toBeVisible();
    expect(await toolBar(page).boundingBox()).toEqual(bar);
    expect(await inert(page)).toBe(false);
    await expect(page).toHaveTitle(/^pdf14-mixed-sizes-rotated/);
  });

  test("Ctrl+Tab goes round and comes back to the same place, and Ctrl+W closes one document", async ({ page }) => {
    await openThree(page);
    const top = () => textFrame(page).locator("html").evaluate((el) => el.scrollTop);
    await page.keyboard.press("End");
    await expect.poll(() => textFrame(page).locator("html").evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThan(1);
    const before = await top();
    await page.keyboard.press("Control+Tab");
    await expect(pdf(page)).toHaveCount(4);
    await page.keyboard.press("Control+Shift+Tab");
    await expect(textFrame(page).locator("h1")).toHaveText("Notes");
    await expect.poll(top).toBe(before);

    await page.keyboard.press("Control+w");
    await expect(tabs(page)).toHaveCount(2);
    await expect(book(page)).toBeVisible();
    await page.keyboard.press("Control+w");
    await expect(pdf(page)).toHaveCount(4);
    await page.keyboard.press("Control+w");
    await expect(page.locator("#welcome-screen")).toBeVisible();
  });

  test("the left panel stays closed from one document to the next", async ({ page }) => {
    await openThree(page);
    await toolBar(page).locator(".panel-toggle").click();
    await expect(text(page).locator(".epub-toc")).toBeHidden();
    await page.keyboard.press("Control+Tab");
    await expect(pdf(page)).toHaveCount(4);
    await expect(page.locator("#page-sidebar")).toBeHidden();
    await page.locator(".panel-toggle").first().click();
    await expect(page.locator("#page-sidebar")).toBeVisible();
    await tabs(page).nth(1).click();
    await expect(book(page).locator(".epub-toc")).toBeVisible();
  });

  test("the same file opens once", async ({ page }) => {
    await openThree(page);
    await tabs(page).first().click();
    await expect(pdf(page)).toHaveCount(4);
    await drop(page, "/work/notes.md");
    await expect(tabs(page)).toHaveCount(3);
    await expect(tabs(page).nth(2)).toHaveClass(/active/);
    await settle(page);
    await expect(textFrame(page).locator("h1")).toHaveText("Notes");
  });

  test("a book opens on its own in a new window when people chose windows", async ({ page }) => {
    await start(page, { doc: true });
    await emit(page, "open-files", ["/work/novel.epub"]);
    await page.locator(".choice-box").getByRole("button", { name: "In a new window" }).click();
    await expect.poll(async () => (await calls(page)).includes("open_file_in_new_window")).toBe(true);
    await expect(tabs(page)).toHaveCount(1);
  });
});
