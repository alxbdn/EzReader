import { expect, start, test } from "./fixture";
import { pdfFile } from "./pdf-file";
import { waitForStillPage } from "./helpers";

test("a change on one page does not restyle the whole window", async ({ page, browser, browserName }) => {
  test.skip(browserName !== "chromium", "Only Chromium reports the number of restyled elements");
  const count = 60;
  const text = Array.from({ length: count }, (_, i) => [{ x: 60, y: 100, size: 24, text: `Page ${i + 1}` }]);
  await start(page, { stub: { startupFile: "/docs/long.pdf", pages: count }, files: { "long.pdf": pdfFile(text) } });
  await expect(page.locator("#viewer-scroll .page-wrapper")).toHaveCount(count);
  await expect(page.locator(".page-sidebar-thumb")).toHaveCount(count);
  await waitForStillPage(page);

  await browser.startTracing(page, { categories: ["devtools.timeline"] });
  await page.evaluate(async () => {
    const layer = document.querySelector("#viewer-scroll .page-text-layer")!;
    for (let i = 0; i < 5; i++) {
      layer.append(document.createElement("span"));
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    }
  });
  const trace = JSON.parse((await browser.stopTracing()).toString()) as { traceEvents: { name: string; args: { elementCount?: number } }[] };
  const restyled = trace.traceEvents.filter((e) => e.name === "UpdateLayoutTree").map((e) => e.args.elementCount ?? 0);
  expect(restyled.length).toBeGreaterThan(0);
  expect(Math.max(...restyled)).toBeLessThan(count);
});
