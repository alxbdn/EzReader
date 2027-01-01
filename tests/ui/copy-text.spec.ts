import { expect, start, test } from "./fixture";
import { settle } from "./helpers";
import { pdfFile } from "./pdf-file";

test("text copied from a page keeps its spaces and its paragraphs", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const paragraphs = [
    ["Sometimes a client comes into therapy telling stories of chronic and systematic", "abuse. They recount how their caregivers criticized and humiliated them, and", "derided them."],
    ["What has made this suffering most destructive is the conviction that it was what", "the child deserved."],
  ];
  const lines = paragraphs.flat().map((text, i) => ({ x: 54, y: 140 + i * 15, size: 11, text }));
  await start(page, { stub: { startupFile: "/docs/copy.pdf", pages: 1 }, files: { "copy.pdf": pdfFile([lines]) } });
  const layer = page.locator("#viewer-scroll .page-text-layer").first();
  await expect(layer.locator("span")).toHaveCount(5);
  const first = (await layer.locator("span").first().boundingBox())!, last = (await layer.locator("span").last().boundingBox())!;
  await page.mouse.move(first.x + 1, first.y + first.height / 2);
  await page.mouse.down();
  await page.mouse.move(last.x + last.width + 4, last.y + last.height / 2, { steps: 6 });
  await page.mouse.up();
  await settle(page, 100);
  await page.keyboard.press("Control+c");
  const copied = () => page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    return { types: item!.types, text: (await navigator.clipboard.readText()).replaceAll("\r\n", "\n") };
  });
  await expect.poll(async () => (await copied()).text).toBe(paragraphs.map((text) => text.join(" ")).join("\n"));
  expect((await copied()).types).toEqual(["text/plain"]);
});
