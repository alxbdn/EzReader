import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { STAMP_PHOTO_SCRIPT } from "../ui/stamp-photo";

const root = join(import.meta.dirname, "..", "..");
const stub = readFileSync(join(import.meta.dirname, "tauri-stub.js"), "utf8");
const DOC = "pdf14-mixed-sizes-rotated.pdf";

async function start(page: Page, { doc = false, readAloud = false, extra = "", annotations = [] as object[] } = {}) {
  await page.route("**/__fixtures__/*", (route) =>
    route.fulfill({ body: readFileSync(join(root, "src-tauri", "tests", "corpus", DOC)), contentType: "application/pdf" }));
  await page.addInitScript(`window.__EZ_STUB__ = ${JSON.stringify(doc ? { startupFile: `/docs/${DOC}`, pages: 4, readAloud, annotations } : { readAloud })};`);
  await page.addInitScript(stub);
  if (extra) await page.addInitScript(extra);
  await page.goto("/");
  await expect(page.locator(".menubar-item").first()).toBeVisible();
  if (doc) {
    await expect(page.locator("#welcome-screen")).toHaveClass(/hidden/);
    await expect(page.locator("#viewer-scroll .page-wrapper")).toHaveCount(4);
    await page.waitForFunction(() => {
      const shown = [...document.querySelectorAll<HTMLCanvasElement>("#viewer-scroll .page-canvas, #page-sidebar canvas")]
        .filter((c) => { const r = c.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && r.width > 0; });
      return shown.length > 0 && shown.every((c) => c.width > 0 && c.dataset["rendered"] !== "false");
    });
    await page.waitForTimeout(500);
  }
  await page.evaluate(() => document.fonts.ready);
}

test("every card of the opening screen moves", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await start(page);
  const cards = await page.locator(".welcome-art").all();
  expect(cards).toHaveLength(6);
  for (const card of cards) {
    const first = await card.screenshot({ animations: "allow" });
    await expect.poll(async () => first.equals(await card.screenshot({ animations: "allow" })), { timeout: 8000 }).toBe(false);
  }
});

for (const scheme of ["light", "dark"] as const) {
  test.describe(`${scheme} theme`, () => {
    test.use({ colorScheme: scheme });

    test("opening screen", async ({ page }) => {
      await start(page, { readAloud: true });
      await expect(page.locator(".welcome-feature")).toHaveCount(6);
      await expect(page).toHaveScreenshot(`home-${scheme}.png`);
    });

    test("viewer with a document", async ({ page }) => {
      await start(page, { doc: true });
      await expect(page).toHaveScreenshot(`viewer-${scheme}.png`);
    });

    test("bookmark from the corner of a page", async ({ page }) => {
      await start(page, { doc: true });
      await page.locator("#viewer-scroll .page-mark").first().click();
      const row = page.locator(".sb-marks [data-mark]");
      await expect(row).toHaveCount(1);
      await row.dblclick();
      const name = page.locator(".sb-marks input");
      await name.fill("My results");
      await name.blur();
      await expect(row.locator(".epub-mark-label")).toHaveText("My results");
      await page.locator(".page-sidebar-mark").nth(1).hover();
      await expect(page).toHaveScreenshot(`bookmarks-${scheme}.png`);
      await row.hover();
      await row.locator(".epub-mark-remove").hover();
      await expect(page.locator(".sb-bookmarks")).toHaveScreenshot(`bookmark-trash-${scheme}.png`);
    });

    test("annotations in the left panel", async ({ page }) => {
      const color = { r: 254, g: 240, b: 138 };
      const annotations = ["Check the date", "Ask for a copy"].map((content, i) => ({ kind: "note", page: i + 1, x: 300, y: 300, width: 90, height: 60, content, color }));
      await start(page, { doc: true, annotations });
      await page.locator(".sb-annotations .sb-mark").first().hover();
      await expect(page.locator(".sb-annotations")).toHaveScreenshot(`annotations-${scheme}.png`);
    });

    test("read aloud button and player", async ({ page }) => {
      await start(page, { doc: true, readAloud: true });
      const toolbar = page.locator("#context-toolbar");
      await expect(toolbar).toHaveScreenshot(`read-aloud-silent-${scheme}.png`);
      const button = toolbar.getByRole("button", { name: "Read aloud" });
      await button.click();
      await page.mouse.move(0, 0);
      await expect(button).toHaveClass(/speaking/);
      await expect(toolbar).toHaveScreenshot(`read-aloud-speaking-${scheme}.png`);
      const player = page.locator("#viewer-area .read-aloud-player");
      await page.keyboard.press("Space");
      await player.getByRole("button", { name: "Language, voice and speed" }).click();
      await player.locator(".read-aloud-cover").hover();
      await expect(player).toHaveScreenshot(`read-aloud-player-${scheme}.png`);
    });

    test("annotate tools", async ({ page }) => {
      await start(page, { doc: true });
      await page.click("[data-mode=annotate]");
      await page.click("[data-group=shapes]");
      await page.mouse.move(0, 0);
      await expect(page).toHaveScreenshot(`annotate-shapes-${scheme}.png`);
    });

    test("selection and drag in the grid of pages", async ({ page }) => {
      await start(page, { doc: true });
      const part = (n: number, name: string) => page.locator(`.page-sidebar-thumb[data-page="${n}"] .page-sidebar-${name}`);
      await part(1, "label").click();
      await part(3, "label").click();
      await page.mouse.move(0, 0);
      await expect(page.locator(".sb-pages")).toHaveScreenshot(`pages-selected-${scheme}.png`);
      const from = (await part(3, "frame").boundingBox())!;
      const to = (await part(2, "frame").boundingBox())!;
      await page.mouse.move(from.x + 20, from.y + 20);
      await page.mouse.down();
      await page.mouse.move(to.x + 30, to.y + 30, { steps: 5 });
      await expect(page.locator(".sb-pages")).toHaveScreenshot(`pages-drag-${scheme}.png`);
      await page.keyboard.press("Escape");
      await page.mouse.up();
    });

    test("sticky notes on a page", async ({ page }) => {
      const note = { kind: "note", page: 1, x: 60, width: 170, height: 110, color: { r: 254, g: 240, b: 138 } };
      await start(page, { doc: true, annotations: [
        { ...note, y: 560, title: "To check", content: "Ask the bank for the date of the last payment." },
        { ...note, y: 420, content: "Call Paul before noon", folded: true, color: { r: 187, g: 222, b: 251 } },
        { ...note, y: 340, content: "Signed twice", bold: true, fontSize: 14, textColor: { r: 198, g: 40, b: 40 } },
      ] });
      await page.click("[data-mode=annotate]");
      await page.locator(".sb-annotations .sb-mark").first().click();
      await page.mouse.move(0, 0);
      await expect(page).toHaveScreenshot(`sticky-note-${scheme}.png`);
      const fold = (await page.locator(".note-fold").first().boundingBox())!;
      await page.mouse.click(fold.x - 40, fold.y + fold.height / 2, { button: "right" });
      await expect(page.locator(".sel-pill")).toBeVisible();
      await page.mouse.move(0, 0);
      await expect(page).toHaveScreenshot(`sticky-note-colors-${scheme}.png`);
    });

    for (const [mode, group] of [["annotate", "note"], ["edit", "rotate"]]) {
      test(`${mode} tool icons`, async ({ page }) => {
        await start(page, { doc: true });
        await page.click(`[data-mode=${mode}]`);
        await page.click(`[data-group=${group}]`);
        await page.mouse.move(0, 0);
        await expect(page.locator("#context-toolbar")).toHaveScreenshot(`tools-${mode}-${scheme}.png`);
      });
    }

    for (const [mode, group] of [["annotate", "text"], ["annotate", "pencil"], ["edit", "redact"]]) {
      test(`${group} options`, async ({ page }) => {
        await start(page, { doc: true });
        await page.click(`[data-mode=${mode}]`);
        await page.click(`[data-group=${group}]`);
        await page.mouse.move(0, 0);
        await expect(page.locator(".tb-options")).toHaveScreenshot(`options-${group}-${scheme}.png`);
      });
    }

    test("color menu of a selected shape", async ({ page }) => {
      const annotations = [100, 160].map((x) => ({ kind: "rect", page: 1, x, y: 300, width: 120, height: 80, color: { r: 229, g: 57, b: 53 }, strokeWidth: 3 }));
      await start(page, { doc: true, annotations });
      await page.click("[data-mode=annotate]");
      await page.locator(".sb-annotations .sb-mark").first().click();
      await page.locator(".color-drop:visible").first().click();
      await page.mouse.move(0, 0);
      await expect(page).toHaveScreenshot(`options-color-${scheme}.png`);
    });

    test("watermark", async ({ page }) => {
      await start(page, { doc: true });
      await page.click("[data-mode=edit]");
      await page.click("[data-tool=watermark]");
      await page.fill(".wm-text", "Bank 2026");
      await page.fill(".wm-recipient", "contact@bank.example");
      await expect(page.locator(".watermark-box .btn-primary")).toBeEnabled();
      await page.mouse.move(0, 0);
      const box = page.locator(".watermark-box");
      await expect(box).toHaveScreenshot(`watermark-${scheme}.png`, { mask: [box.locator(".wm-stage"), box.locator(".wm-code"), box.locator(".settings-hint").first()] });
    });

    test("identify a copy", async ({ page }) => {
      await start(page, { doc: true });
      await page.click("[data-mode=edit]");
      await page.click("[data-tool=watermark]");
      await page.click(".wm-identify");
      await page.mouse.move(0, 0);
      const box = page.locator(".identify-box");
      await expect(box.locator(".id-title")).toBeVisible();
      await expect(box).toHaveScreenshot(`identify-${scheme}.png`);
    });

    test("toolbox in a narrow window", async ({ page }) => {
      await page.setViewportSize({ width: 740, height: 480 });
      await start(page, { doc: true, readAloud: true });
      await page.click(".toolbox-btn");
      await page.mouse.move(0, 0);
      await expect(page).toHaveScreenshot(`toolbox-${scheme}.png`);
      await expect(page.locator(".toolbox-panel")).toHaveScreenshot(`toolbox-panel-${scheme}.png`);
    });

    for (const menu of ["file", "edit", "view", "tools"]) {
      test(`${menu} menu`, async ({ page }) => {
        await start(page, { doc: true });
        await page.click(`[data-menu-id=${menu}]`);
        await page.mouse.move(1000, 800);
        await expect(page.locator(`[data-menu-id=${menu}] + .menu-dropdown`)).toBeVisible();
        await expect(page).toHaveScreenshot(`menu-${menu}-${scheme}.png`);
      });
    }

    test("stamp from a photo", async ({ page }) => {
      await start(page, { doc: true, extra: STAMP_PHOTO_SCRIPT });
      await page.click("[data-mode=edit]");
      await page.click(".edit-tools [data-group=stamp]");
      await page.click(".stamp-new");
      const dialog = page.locator(".stamp-maker-box");
      await expect(dialog.locator("canvas[data-ready=true]")).toBeVisible();
      await page.mouse.move(0, 0);
      await expect(dialog).toHaveScreenshot(`stamp-maker-${scheme}.png`);
      const stage = (await dialog.locator(".stm-stage").boundingBox())!;
      await page.mouse.move(stage.x + stage.width * 0.32, stage.y + stage.height * 0.31);
      await page.mouse.down();
      await page.mouse.move(stage.x + stage.width * 0.69, stage.y + stage.height * 0.53, { steps: 5 });
      await page.mouse.up();
      await page.mouse.move(0, 0);
      await expect(dialog).toHaveScreenshot(`stamp-crop-${scheme}.png`);
      await dialog.locator("[data-crop=straighten]").click();
      await page.mouse.move(0, 0);
      await expect(dialog).toHaveScreenshot(`stamp-straighten-${scheme}.png`);
    });

    for (const [name, entry] of [["split", /^Split/], ["compress", /^Compress/]] as const) {
      test(`${name} dialog`, async ({ page }) => {
        await start(page, { doc: true });
        await page.click(`[data-menu-id=${name === "split" ? "edit" : "tools"}]`);
        await page.locator(".menu-dropdown .menu-entry:visible", { hasText: entry }).click();
        await page.mouse.move(0, 0);
        const dialog = page.locator(`.${name}-box`);
        await expect(dialog).toBeVisible();
        if (name === "compress") await expect(dialog.locator(".ez-gain.good").first()).toBeVisible();
        await expect(dialog).toHaveScreenshot(`${name}-${scheme}.png`);
      });
    }

    test("print dialog", async ({ page }) => {
      await start(page, { doc: true, extra: `{
        const internals = window.__TAURI_INTERNALS__, invoke = internals.invoke.bind(internals);
        internals.invoke = async (cmd, args) => cmd === "list_printers" ? { printers: ["Office printer"], defaultPrinter: "Office printer" } : invoke(cmd, args);
      }` });
      await page.keyboard.press("Control+p");
      const dialog = page.locator(".print-box");
      await expect(dialog.locator(".print-preview-paper canvas")).toBeVisible();
      await page.mouse.move(0, 0);
      await expect(dialog).toHaveScreenshot(`print-${scheme}.png`);
      await dialog.locator("label:has(input[value=custom])").click();
      await page.mouse.move(0, 0);
      await expect(dialog.locator("#print-range-input")).toBeFocused();
      await expect(dialog).toHaveScreenshot(`print-choose-${scheme}.png`, { caret: "hide" });
    });

    test("settings", async ({ page }) => {
      await page.clock.setFixedTime(new Date("2026-01-05T12:00:00Z"));
      await start(page);
      await page.keyboard.press("Control+,");
      await expect(page.locator("#settings-modal")).not.toHaveClass(/hidden/);
      await expect(page).toHaveScreenshot(`settings-${scheme}.png`);
    });
  });
}
