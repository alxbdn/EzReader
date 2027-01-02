import type { Page } from "@playwright/test";
import { expect, start, test } from "./fixture";

const reader = (page: Page) => page.locator("#web-page-reader");
const frame = (page: Page) => page.frameLocator("#web-page-reader .web-page-frame");
const scrolled = (page: Page) => frame(page).locator("html").evaluate((el) => el.ownerDocument.defaultView!.scrollY);

const PARTS = Array.from({ length: 6 }, (_, i) =>
  `<h1 id="part-${i + 1}">Part ${i + 1}</h1>${"<p>Lorem ipsum dolor sit amet, consectetur adipiscing elit.</p>".repeat(30)}`).join("");

const PAGE = `<!doctype html><html lang="en" class="site"><head><title>Web page</title>
<style>.site body.home { display: flex; flex-direction: column; background: rgb(250, 240, 230) }</style></head>
<body class="home" onload="document.title='hacked'"><script>document.body.id = "ran"</script>
<p><a href="#part-5">Go to part 5</a> <a href="https://example.org/">Outside</a></p>
${PARTS}<p>A needle at the end of the web page.</p></body></html>`;

async function openPage(page: Page, html = PAGE, storage: Record<string, string> = {}) {
  await page.addInitScript((entries) => { for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v); }, storage);
  await start(page, { stub: { startupFile: "/books/page.html" }, files: { "page.html": Buffer.from(html) } });
  await expect(reader(page)).toBeVisible();
  await expect(frame(page).locator("p").first()).toBeVisible();
}

test.describe("web page reader", () => {
  test("shows a web page in its own style, in one piece, and scrolls it", async ({ page }) => {
    await openPage(page);
    await expect(page).toHaveTitle(/^Web page/);
    await expect(page.locator("#epub-reader")).toBeHidden();
    await expect(frame(page).locator("body")).toHaveCSS("background-color", "rgb(250, 240, 230)");
    await expect(frame(page).locator("body")).toHaveCSS("display", "flex");
    await expect(frame(page).locator("body")).not.toHaveAttribute("id", "ran");

    await page.keyboard.press("End");
    await expect(frame(page).getByText("A needle at the end")).toBeInViewport();
    await page.keyboard.press("Home");
    await expect.poll(() => scrolled(page)).toBe(0);

    await reader(page).locator(".epub-bar").click({ position: { x: 600, y: 10 } });
    await page.keyboard.press("PageDown");
    await expect.poll(() => scrolled(page)).toBeGreaterThan(100);
  });

  test("follows links inside the page and opens the others in the browser", async ({ page }) => {
    await openPage(page);
    await frame(page).getByText("Go to part 5").click();
    await expect(frame(page).locator("#part-5")).toBeInViewport();
    await page.keyboard.press("Home");
    await frame(page).getByText("Outside").click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __EZ_CALLS__: string[] }).__EZ_CALLS__)).toContain("open_url");
  });

  test("searches the page and zooms the text", async ({ page }) => {
    await openPage(page);
    await page.keyboard.press("Control+f");
    await reader(page).locator(".search-pill-input").fill("needle");
    await expect(reader(page).locator(".search-pill-status")).toHaveText("1 / 1");
    await expect(frame(page).getByText("A needle at the end")).toBeInViewport();
    await reader(page).locator(".search-pill-input").fill("nowhere");
    await expect(reader(page).locator(".search-pill-status")).toHaveText("No results");
    await reader(page).locator(".search-pill-input").press("Escape");

    const height = () => frame(page).locator("#part-1").evaluate((el) => el.getBoundingClientRect().height);
    const before = await height();
    await page.keyboard.press("Control+=");
    await expect(reader(page).locator(".zoom-label")).toHaveText("110 %");
    expect(await height()).toBeGreaterThan(before);
    await page.keyboard.press("Control+0");
    await expect(reader(page).locator(".zoom-label")).toHaveText("100 %");
  });

  test("keeps the zoom, offers no page layout and closes", async ({ page }) => {
    await openPage(page, "<p>No style here.</p>", { "ezreader.web.zoom": "1.5" });
    await expect(reader(page).locator(".zoom-label")).toHaveText("150 %");
    await expect(frame(page).locator("body")).toHaveCSS("max-width", "768px");
    await expect(reader(page).locator(".sb-contents")).toBeHidden();
    await page.click("[data-menu-id=view]");
    const menu = page.locator("[data-menu-id=view] + .menu-dropdown");
    await expect(menu.getByText("Zoom in")).toBeEnabled();
    await expect(menu.getByRole("menuitem").or(menu.locator("button")).filter({ hasText: /two pages/i }).first()).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(reader(page).locator(".epub-bar").getByTitle(/Close/)).toHaveCount(0);
    await page.keyboard.press("Control+w");
    await expect(reader(page)).toBeHidden();
    await expect(page.locator("#welcome-screen")).toBeVisible();
  });
});
