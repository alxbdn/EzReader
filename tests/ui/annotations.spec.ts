import type { Page } from "@playwright/test";
import { expect, start, test } from "./fixture";
import { drag, pageBox, settle } from "./helpers";
import { harbourPaper, PAGE, pdfFile } from "./pdf-file";

type Saved = { kind: string; page: number; color?: { r: number; g: number; b: number }; opacity?: number; strokeWidth?: number; content?: string; bold?: boolean; fontFamily?: string; points?: [number, number][]; x: number; y: number; width?: number; height?: number };

async function saved(page: Page): Promise<Saved[]> {
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    (window as unknown as { __EZ_SAVED__: unknown }).__EZ_SAVED__ = null;
  });
  await page.keyboard.press("Control+s");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __EZ_SAVED__: unknown }).__EZ_SAVED__)).not.toBeNull();
  return page.evaluate(() => (window as unknown as { __EZ_SAVED__: Saved[] }).__EZ_SAVED__);
}

async function selectWords(page: Page, from: number, to: number) {
  await page.locator("#viewer-scroll").evaluate((el) => { el.scrollTop = 0; });
  const spans = page.locator("#viewer-scroll .page-wrapper").first().locator(".page-text-layer span");
  const a = (await spans.nth(from).boundingBox())!;
  const b = (await spans.nth(to).boundingBox())!;
  await page.mouse.move(a.x + 1, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width - 1, b.y + b.height / 2, { steps: 6 });
  await page.mouse.up();
  await settle(page, 200);
}

async function drawRect(page: Page, from: [number, number], to: [number, number]) {
  await page.click("[data-group=shapes]");
  await drag(page, from, to);
  await page.keyboard.press("Escape");
  await settle(page, 150);
}

const options = (page: Page) => page.locator(".tb-options .opt-panel:not([hidden])");
const actions = (page: Page) => page.locator(".tb-options .opt-actions");
const rows = (page: Page) => page.locator(".sb-annotations .sb-mark");
const rowPage = (page: Page, n = 0) => rows(page).nth(n).locator(".epub-mark-page");
const slider = (page: Page, n: number) => options(page).locator(".slider-row input:visible").nth(n);

async function pickColor(page: Page, hex: string) {
  await options(page).locator(".color-drop:visible").first().click();
  await options(page).locator(`.color-menu:visible .color-swatch[data-hex='${hex}']`).click();
  await expect(options(page).locator(".color-menu:visible")).toHaveCount(0);
}

test.describe("annotation editing", () => {
  test("highlight text, recolor it and copy its words", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await start(page, { doc: true });
    await page.click("[data-mode=annotate]");
    await page.click("[data-group=highlight]");
    await selectWords(page, 0, 2);
    await expect(rows(page)).toHaveCount(1);
    const [first] = await saved(page);
    expect(first).toMatchObject({ kind: "highlight", page: 1, color: { r: 254, g: 240, b: 138 } });

    await page.keyboard.press("Escape");

    const span = (await page.locator("#viewer-scroll .page-wrapper").first().locator(".page-text-layer span").first().boundingBox())!;
    await page.mouse.click(span.x + 5, span.y + span.height / 2);
    await expect(actions(page)).toBeVisible();
    await expect(page.locator(".sel-pill")).toHaveCount(0);
    await pickColor(page, "#bbf7d0");
    expect((await saved(page))[0]!.color).toEqual({ r: 187, g: 247, b: 208 });

    await page.mouse.click(span.x + 5, span.y + span.height / 2);
    await page.click("[data-mark=copy]");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain("contrat");

    await page.mouse.click(span.x + 5, span.y + span.height / 2);
    const opacity = slider(page, 0);
    await opacity.fill(String(await opacity.getAttribute("min")));
    expect((await saved(page))[0]!.opacity).toBeLessThan(first!.opacity!);

    await page.click("[data-group=highlight]");
    await selectWords(page, 0, 2);
    await expect(rows(page)).toHaveCount(0);
  });

  test("a highlight covers the tails of the letters and leaves the ink dark", async ({ page }) => {
    const baseline = 100, size = 48;
    await start(page, { stub: { startupFile: "/docs/tails.pdf", pages: 1 }, files: { "tails.pdf": pdfFile([[{ x: 60, y: baseline, size, text: "Happy gym" }]]) } });
    await page.click("[data-mode=annotate]");
    await page.click("[data-group=highlight]");
    await selectWords(page, 0, 0);
    await expect(rows(page)).toHaveCount(1);

    const mark = (await saved(page))[0]!;
    const below = PAGE.height - baseline - mark.y;
    expect(below).toBeGreaterThan(0.2 * size);
    expect(mark.height! - below).toBeGreaterThan(0.75 * size);

    const colors = await page.evaluate(() => {
      const canvas = document.querySelector<HTMLCanvasElement>(".page-highlight-canvas")!;
      const px = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
      let ink = 0, paper = 0;
      for (let i = 0; i < px.length; i += 4) {
        if (px[i + 3]! < 255) continue;
        if (px[i]! < 10 && px[i + 1]! < 10 && px[i + 2]! < 10) ink++;
        if (px[i]! > 240 && px[i + 2]! < 200) paper++;
      }
      return { ink, paper, blend: getComputedStyle(canvas).mixBlendMode };
    });
    expect(colors.ink).toBeGreaterThan(500);
    expect(colors.paper).toBeGreaterThan(colors.ink);
    expect(colors.blend).toBe("normal");
  });

  test("a right-click on a highlight in Read mode gives any color, and one undo takes a whole drag back", async ({ page }) => {
    await start(page, { doc: true });
    await page.click("[data-mode=annotate]");
    await page.click("[data-group=highlight]");
    await selectWords(page, 0, 2);
    await expect(rows(page)).toHaveCount(1);
    const before = (await saved(page))[0]!.color;
    await page.keyboard.press("Escape");
    await page.click("[data-mode=read]");

    const span = (await page.locator("#viewer-scroll .page-wrapper").first().locator(".page-text-layer span").first().boundingBox())!;
    await page.mouse.click(span.x + 5, span.y + span.height / 2, { button: "right" });
    const menu = page.locator(".ctx-menu");
    await expect(page.locator(".sel-pill")).toBeVisible();
    await expect(menu).toHaveClass(/hidden/);
    const sheet = await pageBox(page);
    await page.mouse.click(sheet.x + 20, sheet.y + sheet.height / 2, { button: "right" });
    await expect(menu).not.toHaveClass(/hidden/);
    await page.mouse.click(span.x + 5, span.y + span.height / 2, { button: "right" });
    await expect(menu).toHaveClass(/hidden/);
    const custom = page.locator(".sel-pill-swatch.custom");
    const field = page.locator(".sel-pill .cp-sv");
    await page.click(".sel-pill-color");
    await custom.click();
    await expect(field).toBeVisible();
    await page.locator(".sel-pill .cp-hue").fill("200");
    const hued = (await saved(page))[0]!.color!;
    expect(hued.b).toBeGreaterThan(hued.r);

    const box = (await field.boundingBox())!;
    await drag(page, [box.x + 20, box.y + 60], [box.x + box.width - 2, box.y + 2]);
    await expect(field).toBeVisible();
    await expect(custom).toHaveClass(/active/);
    const vivid = (await saved(page))[0]!.color!;
    expect(vivid.b).toBeGreaterThan(240);
    expect(vivid.r).toBeLessThan(20);

    await page.keyboard.press("Control+z");
    expect((await saved(page))[0]!.color).toEqual(hued);
    await page.keyboard.press("Control+z");
    expect((await saved(page))[0]!.color).toEqual(before);
  });

  test("the bar gives any color, and one undo takes a whole drag back", async ({ page }) => {
    await start(page, { doc: true });
    await page.click("[data-mode=annotate]");
    const box = await pageBox(page);
    await drawRect(page, [box.x + 100, box.y + 200], [box.x + 250, box.y + 300]);
    await page.mouse.click(box.x + 100, box.y + 250);
    const before = (await saved(page))[0]!.color;
    const field = options(page).locator(".cp-sv:visible");
    await options(page).locator(".color-drop:visible").first().click();
    await expect(field).toBeVisible();
    await options(page).locator(".cp-hue:visible").fill("200");
    const hued = (await saved(page))[0]!.color!;
    expect(hued.b).toBeGreaterThan(hued.r);

    const area = (await field.boundingBox())!;
    await drag(page, [area.x + 20, area.y + 60], [area.x + area.width - 2, area.y + 2]);
    await expect(field).toBeVisible();
    const vivid = (await saved(page))[0]!.color!;
    expect(vivid.b).toBeGreaterThan(240);
    expect(vivid.r).toBeLessThan(20);

    await page.keyboard.press("Control+z");
    expect((await saved(page))[0]!.color).toEqual(hued);
    await page.keyboard.press("Control+z");
    expect((await saved(page))[0]!.color).toEqual(before);
  });

  test("restyle a selected shape and text box from the bar", async ({ page }) => {
    await start(page, { doc: true });
    await page.click("[data-mode=annotate]");
    const box = await pageBox(page);
    await drawRect(page, [box.x + 100, box.y + 400], [box.x + 250, box.y + 500]);
    await page.mouse.click(box.x + 100, box.y + 450);
    await pickColor(page, "#2563eb");
    const thickness = slider(page, 0);
    await thickness.fill(String(await thickness.getAttribute("max")));
    const rect = (await saved(page)).find((a) => a.kind === "rect")!;
    expect(rect.color).toEqual({ r: 37, g: 99, b: 235 });
    expect(rect.strokeWidth).toBeGreaterThan(2);

    await page.click("[data-group=text]");
    await page.mouse.click(box.x + 100, box.y + 200);
    await settle(page, 300);
    await page.keyboard.type("Styled");
    await page.mouse.click(box.x + 10, box.y + box.height - 10);
    await page.keyboard.press("Escape");
    await settle(page, 200);
    await page.mouse.click(box.x + 108, box.y + 195);
    await options(page).locator(".opt-bold").click();
    await options(page).locator("select").first().selectOption("times");
    await pickColor(page, "#e53935");
    const text = (await saved(page)).find((a) => a.kind === "text")!;
    expect(text).toMatchObject({ content: "Styled", bold: true, fontFamily: "times", color: { r: 229, g: 57, b: 53 } });
  });

  test("strike through the words of a text box and of a sticky note", async ({ page }) => {
    await start(page, { doc: true });
    await page.click("[data-mode=annotate]");
    const box = await pageBox(page);
    for (const [group, kind, y] of [["text", "text", 200], ["note", "note", 420]] as const) {
      await page.click(`[data-group=${group}]`);
      const strike = options(page).locator(".opt-strikethrough");
      await expect(strike).toHaveAttribute("aria-pressed", "false");
      await strike.click();
      await page.mouse.click(box.x + 120, box.y + y);
      await settle(page, 300);
      const editor = page.locator("[contenteditable]:focus, textarea:focus");
      await expect(editor).toHaveCount(1);
      await page.keyboard.type("Old price");
      expect(await editor.evaluate((el) => getComputedStyle(el).textDecorationLine)).toBe("line-through");
      await page.mouse.click(box.x + 20, box.y + box.height - 20);
      await expect(rows(page)).toHaveCount(kind === "text" ? 1 : 2);
      const written = (await saved(page)).find((a) => a.kind === kind) as Saved & { strikethrough?: boolean };
      expect(written).toMatchObject({ content: "Old price", strikethrough: true });
      await page.keyboard.press("Escape");
    }
  });

  test("an arrow follows the gesture, and its style goes into the file", async ({ page }) => {
    await start(page, { doc: true });
    await page.click("[data-mode=annotate]");
    await page.click("[data-group=shapes]");
    await options(page).locator("[data-style=arrow]").click();
    const box = await pageBox(page);
    await page.mouse.move(box.x + 100, box.y + 400);
    await page.mouse.down();
    for (let i = 1; i <= 30; i++) await page.mouse.move(box.x + 100 + 6 * i, box.y + 400 - 90 * Math.sin((i / 30) * (Math.PI / 2)));
    await page.mouse.up();
    await drag(page, [box.x + 100, box.y + 450], [box.x + 280, box.y + 430]);
    const [curved, straight] = (await saved(page)) as (Saved & { arrow?: boolean; look?: string; drawing?: unknown[] })[];
    expect(curved).toMatchObject({ kind: "ink", arrow: true });
    expect(curved!.points!.length).toBeGreaterThan(10);
    expect(straight!.points).toHaveLength(2);

    await page.keyboard.press("Escape");
    await page.mouse.click(box.x + 190, box.y + 440);
    await options(page).locator(".sample-open").click();
    await options(page).locator("[data-sample=cartoon]").click();
    await expect(options(page).locator(".sample-grid")).toBeHidden();
    const restyled = ((await saved(page)) as (Saved & { look?: string; drawing?: { fill?: object; stroke?: object }[] })[])[1]!;
    expect(restyled.look).toBe("cartoon");
    expect(restyled.drawing).toHaveLength(1);
    expect(restyled.drawing![0]).toMatchObject({ fill: { r: 229, g: 57, b: 53 }, stroke: { r: 24, g: 24, b: 27 } });
    await page.keyboard.press("Control+z");
    expect(((await saved(page)) as { look?: string }[])[1]!.look).toBeUndefined();
  });

  test("a brush draws what the file gets, and the pen is ready at the start", async ({ page }) => {
    await start(page, { doc: true });
    await page.click("[data-mode=annotate]");
    await page.click("[data-group=pencil]");
    const box = await pageBox(page);
    await drag(page, [box.x + 100, box.y + 300], [box.x + 260, box.y + 340]);
    for (const brush of ["fountain", "marker", "brush", "pencil", "airbrush"]) {
      await options(page).locator(".sample-open").click();
      await options(page).locator(`[data-sample=${brush}]`).click();
      await drag(page, [box.x + 100, box.y + 360], [box.x + 260, box.y + 400]);
    }
    const all = (await saved(page)) as (Saved & { brush?: string; drawing?: { lines: unknown[] }[] })[];
    expect(all.map((a) => a.brush)).toEqual([undefined, "fountain", "marker", "brush", "pencil", "airbrush"]);
    expect(all.map((a) => a.drawing?.length)).toEqual([undefined, 1, 1, 1, 1, 9]);
  });

  test("drag a shape onto the next page", async ({ page }) => {
    await start(page, { doc: true });
    await page.click("[data-mode=annotate]");
    await expect(async () => {
      await page.locator("#viewer-scroll").evaluate((el) => { el.scrollTop = 400; });
      await settle(page, 200);
      expect((await pageBox(page, 1)).y).toBeLessThan(500);
    }).toPass();
    const one = await pageBox(page, 0);
    const two = await pageBox(page, 1);
    const top = one.y + one.height - 120;
    await drawRect(page, [one.x + 100, top], [one.x + 200, top + 60]);
    await expect(rowPage(page)).toHaveText("1");
    await page.mouse.click(one.x + 125, top);
    await drag(page, [one.x + 125, top], [two.x + 120, two.y + 100]);
    await expect(rows(page)).toHaveCount(1);
    await expect(rowPage(page)).toHaveText("2");
    expect((await saved(page))[0]!.page).toBe(2);
    await page.keyboard.press("Control+z");
    await expect(rowPage(page)).toHaveText("1");
  });

  test("a click on a handle changes nothing, and a drag of it is one undo step", async ({ page }) => {
    await start(page, { doc: true });
    await page.click("[data-mode=annotate]");
    const box = await pageBox(page);
    await drawRect(page, [box.x + 100, box.y + 200], [box.x + 250, box.y + 300]);
    await expect(page).toHaveTitle(/^•/);
    const before = (await saved(page))[0]!;
    await expect(page).not.toHaveTitle(/^•/);

    await page.mouse.click(box.x + 100, box.y + 250);
    await expect(actions(page)).toBeVisible();
    const corner: [number, number] = [box.x + 255, box.y + 305];
    await page.mouse.click(...corner);
    await settle(page, 200);
    await expect(page).not.toHaveTitle(/^•/);

    await drag(page, corner, [corner[0] + 60, corner[1] + 40]);
    await expect(page).toHaveTitle(/^•/);
    expect((await saved(page))[0]!.width).toBeGreaterThan(before.width! + 10);
    await page.keyboard.press("Control+z");
    expect((await saved(page))[0]!.width).toBeCloseTo(before.width!, 2);
  });

  test("move a corner of a freeform redaction", async ({ page }) => {
    await start(page, { doc: true });
    await page.click("[data-mode=edit]");
    await page.click("[data-group=redact]");
    await page.click("[data-redact=area]");
    await page.click("[data-shape=lasso]");
    const box = await pageBox(page);
    const corners: [number, number][] = [[100, 300], [260, 300], [260, 420], [100, 420]];
    await page.mouse.move(box.x + corners[0]![0], box.y + corners[0]![1]);
    await page.mouse.down();
    for (const [x, y] of [...corners.slice(1), corners[0]!]) await page.mouse.move(box.x + x, box.y + y, { steps: 4 });
    await page.mouse.up();
    await expect(rows(page)).toHaveCount(1);
    await page.keyboard.press("Escape");
    const marked = actions(page);
    const outside: [number, number] = [box.x + 320, box.y + 470];
    const away: [number, number] = [box.x + 400, box.y + 150];
    await page.mouse.click(...outside);
    await expect(marked).toBeHidden();
    await page.mouse.click(box.x + 180, box.y + 360);
    await expect(marked).toBeVisible();
    await drag(page, [box.x + 260, box.y + 420], [box.x + 340, box.y + 490]);
    await page.mouse.click(...away);
    await expect(marked).toBeHidden();
    await page.mouse.click(...outside);
    await expect(marked).toBeVisible();
    await page.mouse.click(...away);
    await page.keyboard.press("Control+z");
    await page.mouse.click(...outside);
    await expect(marked).toBeHidden();
  });

  test("save while the cursor is still in the text", async ({ page }) => {
    await start(page, { doc: true });
    await page.click("[data-mode=annotate]");
    const click = async (x: number, y: number, clickCount = 1) => {
      await settle(page, 400);
      const box = await pageBox(page);
      await page.mouse.click(box.x + x, box.y + y, { clickCount });
    };
    const cursorIn = (css: string) => expect(page.locator(`${css}:focus`)).toHaveCount(1);
    const written = async (kind: string) => {
      await page.evaluate(() => { (window as unknown as { __EZ_SAVED__: unknown }).__EZ_SAVED__ = null; });
      await page.keyboard.press("Control+s");
      await expect.poll(() => page.evaluate(() => (window as unknown as { __EZ_SAVED__: unknown }).__EZ_SAVED__)).not.toBeNull();
      const all = await page.evaluate(() => (window as unknown as { __EZ_SAVED__: Saved[] }).__EZ_SAVED__);
      return all.filter((a) => a.kind === kind).map((a) => a.content);
    };

    await page.click("[data-group=text]");
    await click(100, 200);
    await cursorIn("[contenteditable]");
    await page.keyboard.type("Draft");
    expect(await written("text")).toEqual(["Draft"]);
    await expect(page.locator("[contenteditable]:focus")).toHaveCount(0);

    await page.keyboard.press("Escape");
    await click(108, 195, 2);
    await cursorIn("[contenteditable]");
    await page.keyboard.type("Final wording");
    expect(await written("text")).toEqual(["Final wording"]);

    await page.click("[data-group=note]");
    await click(120, 420);
    await cursorIn(".note-editor");
    await page.keyboard.type("Call the bank");
    expect(await written("note")).toEqual(["Call the bank"]);

    await page.click("[data-mode=edit]");
    await page.click("[data-group=etext]");
    const word = page.locator("#viewer-scroll .page-wrapper").first().locator(".page-text-layer span").first();
    await settle(page, 400);
    const at = (await word.boundingBox())!;
    await page.mouse.click(at.x + 5, at.y + at.height / 2);
    await cursorIn(".etext-input");
    await page.keyboard.type("New title");
    expect(await written("text")).toContain("New title");
  });

  test("edit the words of a text box after placing it", async ({ page }) => {
    await start(page, { doc: true });
    await page.click("[data-mode=annotate]");
    const box = await pageBox(page);
    await page.click("[data-group=text]");
    await page.mouse.click(box.x + 100, box.y + 200);
    await settle(page, 300);
    await page.keyboard.type("Draft");
    await page.mouse.click(box.x + 10, box.y + box.height - 10);
    await page.keyboard.press("Escape");
    await settle(page, 400);
    await expect(page.locator(".tb-options")).toBeHidden();
    expect((await pageBox(page)).y).toBe(box.y);
    await page.mouse.dblclick(box.x + 108, box.y + 195);
    await settle(page, 200);
    await page.keyboard.type("Final wording");
    await page.keyboard.press("Enter");
    expect((await saved(page)).find((a) => a.kind === "text")!.content).toBe("Final wording");
    await page.keyboard.press("Control+z");
    expect((await saved(page)).find((a) => a.kind === "text")!.content).toBe("Draft");
  });

  test("make a text box longer on a turned page", async ({ page }) => {
    await start(page, { doc: true });
    await page.click("[data-mode=annotate]");
    await settle(page, 500);
    await page.locator("#viewer-scroll .page-wrapper").nth(2).evaluate((el) => el.scrollIntoView({ block: "start" }));
    await settle(page, 500);
    const box = await pageBox(page, 2);
    await page.click("[data-group=text]");
    await page.mouse.click(box.x + 200, box.y + 120);
    await settle(page, 300);
    await page.keyboard.type("Turned page");
    await page.mouse.click(box.x + 400, box.y + 300);
    await page.keyboard.press("Escape");
    const text = async () => (await saved(page)).find((a) => a.kind === "text")!;
    const before = await text();
    const scale = box.height / 419.5276;
    const at = (a: Saved): [number, number] => [box.x + (a.y + 2) * scale, box.y + (a.x + a.width! / 2) * scale];
    await page.mouse.click(...at(before));
    await settle(page, 200);
    const end: [number, number] = [at(before)[0], box.y + (before.x + before.width!) * scale + 3];
    await drag(page, end, [end[0], end[1] + 40]);
    const after = await text();
    expect(after.x).toBeCloseTo(before.x, 1);
    expect(after.width! - before.width!).toBeGreaterThan(20);
  });

  test("pick and delete annotations from the list", async ({ page }) => {
    await start(page, { doc: true });
    await page.click("[data-mode=annotate]");
    const one = await pageBox(page);
    await drawRect(page, [one.x + 100, one.y + 100], [one.x + 200, one.y + 160]);
    await page.locator("#viewer-scroll .page-wrapper").nth(3).scrollIntoViewIfNeeded();
    await settle(page, 400);
    const four = await pageBox(page, 3);
    await drawRect(page, [four.x + 100, four.y + 100], [four.x + 200, four.y + 160]);
    await expect(rows(page)).toHaveCount(2);

    const scroll = page.locator("#viewer-scroll");
    await expect(rowPage(page, 0)).toHaveText("1");
    await expect(rowPage(page, 1)).toHaveText("4");
    await rows(page).nth(0).click();
    await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBeLessThan(200);
    await expect(actions(page)).toBeVisible();
    await rows(page).nth(1).focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(1000);

    await rows(page).nth(1).hover();
    await rows(page).nth(1).locator(".epub-mark-remove").click();
    await expect(rows(page)).toHaveCount(1);
    await rows(page).nth(0).focus();
    await page.keyboard.press("Delete");
    await expect(rows(page)).toHaveCount(0);
    await page.keyboard.press("Control+z");
    await expect(rows(page)).toHaveCount(1);
  });

  test("make a cross small enough for a printed check box", async ({ page }) => {
    await start(page, { stub: { startupFile: "/docs/form.pdf" }, files: { "form.pdf": harbourPaper() } });
    await expect(page.locator("#viewer-scroll .page-wrapper")).toHaveCount(2);
    await page.click("[data-mode=edit]");
    await page.click(".edit-tools [data-group=stamp]");
    await page.click("[data-mark=cross]");
    const size = slider(page, 0);
    await expect(size).toHaveAttribute("min", "1");
    const box = await pageBox(page);
    const scale = box.width / PAGE.width;
    const at = (b: { x: number; y: number }, dx: number): [number, number] => [b.x + dx, b.y + 300];
    await size.fill("1");
    await page.mouse.click(...at(box, 200));
    await size.fill("8");
    await page.mouse.click(...at(box, 300));
    await expect(rows(page)).toHaveCount(2);
    const smallest = 72 / 25.4;
    const placed = await saved(page);
    expect(placed[0]!.width).toBeCloseTo(smallest, 2);
    expect(placed[1]!.width).toBeCloseTo(8 * smallest, 2);

    await page.keyboard.press("Escape");
    await settle(page, 300);
    const now = await pageBox(page);
    const small = at(now, 200), large = at(now, 300);
    await page.mouse.click(...large);
    const reach = 4 * smallest * scale + 5;
    await drag(page, [large[0] + reach, large[1] + reach], [large[0] - reach, large[1] - reach]);
    const resized = (await saved(page))[1]!;
    expect(resized.width).toBeCloseTo(smallest, 2);
    expect(resized.height).toBeCloseTo(smallest, 2);

    await page.mouse.click(...small);
    await drag(page, small, [small[0] + 60, small[1] + 40]);
    const moved = (await saved(page))[0]!;
    expect(moved.width).toBeCloseTo(smallest, 2);
    expect(Math.abs(moved.x - (placed[0]!.x + 60 / scale))).toBeLessThan(1.5);
    expect(Math.abs(moved.y - (placed[0]!.y - 40 / scale))).toBeLessThan(1.5);
  });

  test("finish a shape released past the page edge", async ({ page }) => {
    await start(page, { doc: true });
    await page.click("[data-mode=annotate]");
    await expect(async () => {
      await page.locator("#viewer-scroll").evaluate((el) => { el.scrollTop = 400; });
      await settle(page, 200);
      expect((await pageBox(page, 1)).y).toBeLessThan(500);
    }).toPass();
    const one = await pageBox(page, 0);
    await drawRect(page, [one.x + 100, one.y + one.height - 60], [one.x + 220, one.y + one.height + 40]);
    await expect(rows(page)).toHaveCount(1);
    const [rect] = await saved(page);
    expect(rect).toMatchObject({ kind: "rect", page: 1 });
  });
});
