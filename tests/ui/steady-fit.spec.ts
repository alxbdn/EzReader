import { expect, start, test } from "./fixture";
import { PAGE, pdfFile } from "./pdf-file";

test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });

test("the fitted page keeps its size when only the wider fit needs a scrollbar", async ({ page }) => {
  const words = (text: string) => [{ x: 60, y: 100, size: 48, text }];
  await start(page, { stub: { startupFile: "/docs/two.pdf", pages: 2 }, files: { "two.pdf": pdfFile([words("Alpha"), words("Beta")]) } });
  await expect(page.locator("#viewer-scroll .page-wrapper")).toHaveCount(2);
  await page.addStyleTag({ content: "#viewer-scroll { scrollbar-gutter: auto !important; }" });
  await page.setViewportSize({ width: 780, height: 900 });
  await page.click("[data-menu-id=view]");
  await page.locator(".menu-entry", { hasText: "Fit to width" }).click();

  const box = await page.locator("#viewer-scroll").evaluate((el) => ({ width: el.offsetWidth, height: el.offsetHeight }));
  const twoPages = (room: number) => 2 * (room - 40) * PAGE.height / PAGE.width + 60;
  const height = Math.round((twoPages(box.width) + twoPages(box.width - 14)) / 2);
  await page.setViewportSize({ width: 780, height: 900 + height - box.height });
  await page.waitForTimeout(500);

  const sizes = await page.evaluate(async () => {
    const seen = new Set<string>();
    const end = performance.now() + 1500;
    while (performance.now() < end) {
      seen.add(document.querySelector<HTMLElement>("#viewer-scroll .page-wrapper")!.style.width);
      await new Promise(requestAnimationFrame);
    }
    return [...seen];
  });
  expect(sizes).toEqual([`${Math.round(box.width - 14 - 40)}px`]);
});
