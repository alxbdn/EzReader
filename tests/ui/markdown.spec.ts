import type { Page } from "@playwright/test";
import { expect, start, test } from "./fixture";
import { toolBar } from "./helpers";

const reader = (page: Page) => page.locator("#web-page-reader");
const frame = (page: Page) => page.frameLocator("#web-page-reader .web-page-frame");
const current = (page: Page) => reader(page).locator(".contents-row.current");

const NOTES = `# Release notes

EzReader opens **Markdown** files. See [the last part](#part-4).

- [x] Open a file
- [ ] Edit a file

| Action | Keys |
| --- | --- |
| Find | \`Ctrl+F\` |

\`\`\`python
# Average of the marks
def average(marks):
    return sum(marks) / 20
\`\`\`

${[1, 2, 3, 4].map((n) => `## Part ${n}\n\n### Detail ${n}\n\n${"Lorem ipsum dolor sit amet.\n\n".repeat(20)}`).join("")}
A needle at the end.
`;

async function openNotes(page: Page) {
  await start(page, { stub: { startupFile: "/books/notes.md", canPrintHtml: true }, files: { "notes.md": Buffer.from(NOTES) } });
  await expect(frame(page).locator("h1")).toBeVisible();
}

test.describe("Markdown files", () => {
  test("show formatted text, colored code and follow the app theme", async ({ page }) => {
    await openNotes(page);
    await expect(page).toHaveTitle(/^notes\.md/);
    await expect(frame(page).locator("td").first()).toHaveText("Find");
    const boxes = frame(page).getByRole("checkbox");
    await expect(boxes).toHaveCount(2);
    const offsets = await boxes.evaluateAll((all) => all.map((b) => b.getBoundingClientRect().top - b.closest("li")!.getBoundingClientRect().top));
    expect(offsets[0]).toBeCloseTo(offsets[1]!, 0);
    const keyword = frame(page).locator(".hljs-keyword").first();
    const html = page.locator("html");
    await html.evaluate((el) => { el.dataset["theme"] = "light"; });
    await expect(frame(page).locator("body")).toHaveCSS("background-color", "rgb(255, 255, 255)");
    await expect(keyword).toHaveCSS("color", "rgb(124, 58, 237)");
    await html.evaluate((el) => { el.dataset["theme"] = "dark"; });
    await expect(frame(page).locator("body")).toHaveCSS("background-color", "rgb(9, 9, 11)");
    await expect(keyword).toHaveCSS("color", "rgb(196, 181, 253)");
  });

  test("have a contents tree that follows the reading position", async ({ page }) => {
    await openNotes(page);
    await expect(current(page)).toHaveText("Release notes");
    const entry = (name: string) => reader(page).locator(".contents-entry", { hasText: name });
    await entry("Part 3").click();
    await expect(frame(page).locator("#part-3")).toBeInViewport();
    await expect(current(page)).toHaveText("Part 3");

    await expect(entry("Detail 2")).toBeHidden();
    await expect(entry("Detail 3")).toBeHidden();
    await reader(page).locator(".contents-toggle").nth(3).click();
    await expect(entry("Detail 3")).toBeVisible();

    await page.keyboard.press("Home");
    await expect(current(page)).toHaveText("Release notes");
    await frame(page).getByText("the last part").click();
    await expect(current(page)).toHaveText("Part 4");
    await page.keyboard.press("End");
    await expect(current(page)).toHaveText("Part 4");
    await reader(page).locator(".contents-toggle").nth(4).click();
    await expect(current(page)).toHaveText("Detail 4");
  });

  test("copy a block of code with its button", async ({ page, context, browserName }) => {
    const real = browserName === "chromium";
    if (real) await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    else await page.addInitScript(() => {
      let copied = "";
      const clipboard = { writeText: async (text: string) => { copied = text; }, readText: async () => copied };
      Object.defineProperty(navigator, "clipboard", { value: clipboard });
    });
    await openNotes(page);
    const copy = frame(page).getByRole("button", { name: "Copy text" });
    await expect(copy).toHaveCount(1);
    await copy.click();
    await expect(copy).toHaveClass(/done/);
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied.replaceAll("\r\n", "\n")).toBe("# Average of the marks\ndef average(marks):\n    return sum(marks) / 20");
    await expect(copy).not.toHaveClass(/done/);
  });

  test("keep the tools in place, with the export greyed out, and close with Ctrl+W", async ({ page }) => {
    await openNotes(page);
    for (const tool of [".tb-export", ".mode-segment", ".read-tools"]) {
      await expect(toolBar(page).locator(tool)).toBeVisible();
      await expect(toolBar(page).locator(tool)).toHaveJSProperty("inert", true);
    }
    for (const tool of [".panel-toggle", ".search-pill", ".tb-main .zoom-control"]) await expect(toolBar(page).locator(tool)).toHaveJSProperty("inert", false);
    await page.keyboard.press("Control+w");
    await expect(reader(page)).toBeHidden();
    await expect(page.locator("#welcome-screen")).toBeVisible();
  });

  test("keep the contents closed for the next file and stay searchable", async ({ page }) => {
    await openNotes(page);
    await toolBar(page).locator(".panel-toggle").click();
    await expect(reader(page).locator(".epub-toc")).toBeHidden();
    await page.reload();
    await expect(frame(page).locator("h1")).toBeVisible();
    await expect(reader(page).locator(".epub-toc")).toBeHidden();
    await page.keyboard.press("Control+f");
    await toolBar(page).locator(".search-pill-input").fill("needle");
    await expect(toolBar(page).locator(".search-pill-status")).toHaveText("1 / 1");
    await expect(frame(page).getByText("A needle at the end")).toBeInViewport();
  });
});
