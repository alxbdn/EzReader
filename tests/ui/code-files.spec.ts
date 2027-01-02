import type { Page } from "@playwright/test";
import { expect, start, test } from "./fixture";

const reader = (page: Page) => page.locator("#web-page-reader");
const frame = (page: Page) => page.frameLocator("#web-page-reader .web-page-frame");

const SOURCE = `import json

# Read the marks
def average(marks):
    return sum(marks) / 20
${Array.from({ length: 300 }, (_, i) => `row_${i} = ${i}`).join("\n")}
wide = "${"x".repeat(400)}" + needle
`;

async function openFile(page: Page, name: string, content: string | Buffer) {
  await start(page, { stub: { startupFile: `/work/${name}`, canPrintHtml: true }, files: { [name]: Buffer.from(content) } });
}

test.describe("Code files", () => {
  test("show colors, line numbers and a button that copies the file", async ({ page, context, browserName }) => {
    if (browserName === "chromium") await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await openFile(page, "marks.py", SOURCE);
    await expect(page).toHaveTitle(/^marks\.py/);
    await expect(frame(page).locator(".hljs-keyword").first()).toHaveText("import");
    const numbers = await frame(page).locator("pre").evaluate((el) => getComputedStyle(el, "::before").content);
    expect(numbers).toContain("306");
    await expect(reader(page).locator(".epub-actions")).toBeHidden();
    await expect(reader(page).locator(".sb-contents")).toBeHidden();

    const copy = frame(page).getByRole("button", { name: "Copy text" });
    await page.keyboard.press("End");
    await expect(copy).toBeInViewport();
    if (browserName !== "chromium") return;
    await copy.click();
    await expect(copy).toHaveClass(/done/);
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied.replaceAll("\r\n", "\n")).toBe(SOURCE.trimEnd());
  });

  test("find words across colors and far to the right", async ({ page }) => {
    await openFile(page, "marks.py", SOURCE);
    await expect(frame(page).locator("pre")).toBeVisible();
    await page.keyboard.press("Control+f");
    const search = reader(page).locator(".search-pill input");
    const status = reader(page).locator(".search-pill");
    await search.fill("return sum(marks)");
    await expect(status).toContainText("1 / 1");
    await search.fill("needle");
    await expect(status).toContainText("1 / 1");
    const scrolled = () => frame(page).locator("html").evaluate((el) => [el.scrollLeft > 0, el.scrollTop > 0]);
    await expect.poll(scrolled).toEqual([true, true]);
  });

  test("keep and number the lines of a text file without chapters", async ({ page }) => {
    const long = "word ".repeat(400).trim();
    await openFile(page, "notes.txt", `first\n\n${long}\nlast\n`);
    await expect(frame(page).locator("pre")).toHaveText(`first\n\n${long}\nlast\n`);
    const lines = frame(page).locator(".ez-line");
    await expect(lines).toHaveCount(4);
    const heights = await lines.evaluateAll((all) => all.map((line) => line.getBoundingClientRect().height));
    expect(heights[0]).toBeGreaterThan(10);
    expect(heights[1]).toBeCloseTo(heights[0]!, 0);
    expect(heights[2]).toBeGreaterThan(heights[0]! * 2);
    const overflow = await frame(page).locator("html").evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBe(0);
    expect(await lines.last().evaluate((line) => getComputedStyle(line, "::before").content)).toBe("counter(line)");
  });

  test("refuse a file that is not text", async ({ page }) => {
    await openFile(page, "tool.bin", Buffer.from([77, 90, 0, 1, 2, 3]));
    await expect(page.locator("#toast")).toHaveText("EzReader can't open this type of file.");
  });
});
