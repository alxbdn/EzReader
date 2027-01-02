import type { Locator, Page } from "@playwright/test";
import { DOC, expect, start, test } from "./fixture";
import { calls, drag, emit, pageBox, settle } from "./helpers";

const toast = (page: Page) => page.locator("#toast");
const tabs = (page: Page) => page.locator(".side-tab[data-tab]");

async function called(page: Page, cmd: string) {
  return (await calls(page)).filter((c) => c === cmd).length;
}

async function drop(page: Page, paths: string[], at: { x: number; y: number }) {
  await emit(page, "tauri://drag-enter", { paths, position: at });
  await emit(page, "tauri://drag-over", { position: at });
  await emit(page, "tauri://drag-drop", { paths, position: at });
}

async function savedKinds(page: Page): Promise<string[]> {
  await page.evaluate(() => { (window as unknown as { __EZ_SAVED__: unknown }).__EZ_SAVED__ = null; });
  await page.keyboard.press("Control+s");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __EZ_SAVED__: unknown }).__EZ_SAVED__)).not.toBeNull();
  return page.evaluate(() => (window as unknown as { __EZ_SAVED__: { kind: string }[] }).__EZ_SAVED__.map((a) => a.kind));
}

async function addNote(page: Page) {
  await page.click("[data-mode=annotate]");
  await page.click("[data-group=note]");
  const box = await pageBox(page);
  await page.mouse.click(box.x + 120, box.y + 140);
  await settle(page, 300);
  await page.keyboard.type("Unsaved");
  await page.mouse.click(box.x + 10, box.y + box.height - 10);
  await page.keyboard.press("Escape");
  await settle(page, 200);
}

async function menuEntry(page: Page, menu: number, name: RegExp) {
  await page.locator(".menubar-item").nth(menu).click();
  await page.locator(".menu-dropdown").nth(menu).locator(".menu-entry", { hasText: name }).click();
}

test.describe("windows and files", () => {
  test("the bar at the bottom has a sharp version icon and an arrow that turns", async ({ page }) => {
    await start(page);
    const icon = page.locator(".update-badge-icon svg");
    await expect(icon).toHaveCSS("width", "16px");
    const arrow = page.locator(".lang-btn-chevron svg");
    await expect(arrow).toHaveCSS("transform", "none");
    await page.locator(".lang-btn").click();
    await expect(arrow).toHaveCSS("transform", "matrix(-1, 0, 0, -1, 0, 0)");
    await page.keyboard.press("Escape");
    await expect(arrow).toHaveCSS("transform", "none");
  });

  test("the opening screen leaves room for an A4 page beside the left panel", async ({ page }) => {
    await page.setViewportSize({ width: 1062, height: 1260 });
    await start(page);
    await page.addInitScript(() => {
      const w = window as unknown as { __EZ_SIZES__: unknown[]; __TAURI_INTERNALS__: { invoke: (cmd: string, args?: { value?: unknown }) => Promise<unknown> } };
      const invoke = w.__TAURI_INTERNALS__.invoke;
      w.__EZ_SIZES__ = [];
      w.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
        if (cmd === "plugin:window|current_monitor") {
          const size = { width: 2560, height: 1400 };
          const position = { x: 0, y: 0 };
          return { name: "screen", scaleFactor: 1, position, size, workArea: { position, size } };
        }
        if (cmd === "plugin:window|outer_position") return { x: 700, y: 70 };
        if (cmd === "plugin:window|set_size") w.__EZ_SIZES__.push(args?.value);
        return invoke(cmd, args);
      };
    });
    await page.reload();
    await expect(page.locator("#app")).not.toHaveClass(/booting/);
    const { asked, bars } = await page.evaluate(() => ({
      asked: JSON.parse(JSON.stringify((window as unknown as { __EZ_SIZES__: unknown[] }).__EZ_SIZES__)) as unknown[],
      bars: innerHeight - document.getElementById("welcome-screen")!.offsetHeight,
    }));
    expect(Math.abs((1260 - bars) / Math.SQRT2 + 290 - 1062)).toBeLessThan(2);
    expect(asked).toEqual([]);
  });

  test("drop pictures, documents and other files onto the window", async ({ page }) => {
    await start(page, { doc: true });
    const box = await pageBox(page);
    const onPage = { x: box.x + 200, y: box.y + 200 };

    await drop(page, ["/pics/a.png"], onPage);
    expect(await savedKinds(page)).toEqual(["image"]);

    await page.route("**/__fixtures__/archive.zip", (route) => route.fulfill({ body: Buffer.from([80, 75, 3, 4, 0, 0]), contentType: "application/zip" }));
    await drop(page, ["/x/archive.zip"], onPage);
    await expect(toast(page)).toHaveClass(/error/);
    await expect(tabs(page)).toHaveCount(1);

    await drop(page, ["/docs/form-acroform.pdf"], onPage);
    await expect(tabs(page)).toHaveCount(2);
    await expect(tabs(page).nth(1)).toHaveClass(/active/);

    await drop(page, ["/docs/pdf14-mixed-sizes-rotated.pdf"], onPage);
    await expect(tabs(page)).toHaveCount(2);
    await expect(tabs(page).first()).toHaveClass(/active/);

    await emit(page, "tauri://drag-enter", { paths: ["/docs/linearized.pdf"], position: onPage });
    await expect(page.locator("body")).toHaveClass(/drag-over/);
    await emit(page, "tauri://drag-leave", {});
    await expect(page.locator("body")).not.toHaveClass(/drag-over/);

    await settle(page, 500);
    const tab = (await tabs(page).first().boundingBox())!;
    await drop(page, ["/docs/linearized.pdf"], { x: tab.x + tab.width / 2, y: tab.y + tab.height / 2 });
    await expect(tabs(page)).toHaveCount(3);
    await expect(tabs(page).filter({ has: page.locator(":scope[title*=linearized]") })).toHaveCount(1);
  });

  test("one document fills the window: no side by side view in the tab menu or on the keyboard", async ({ page }) => {
    await start(page, { doc: true });
    const box = await pageBox(page);
    await drop(page, ["/docs/form-acroform.pdf"], { x: box.x + 200, y: box.y + 200 });
    await expect(tabs(page)).toHaveCount(2);
    await settle(page, 500);
    await tabs(page).first().click({ button: "right" });
    await expect(page.locator(".ctx-menu .menu-entry")).toContainText(["Open in a new window", "Rename", "Close", "Close the others"]);
    await expect(page.locator(".ctx-menu .menu-entry", { hasText: "side by side" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+Shift+Backslash");
    await settle(page, 300);
    const widths = await page.evaluate(() => {
      const width = (id: string) => document.getElementById(id)!.getBoundingClientRect().width;
      return { area: width("viewer-area"), sidebar: width("page-sidebar"), viewer: width("viewer-scroll") };
    });
    expect(Math.abs(widths.area - widths.sidebar - widths.viewer)).toBeLessThan(2);
  });

  test("drop a document on the page grid to insert its pages", async ({ page }) => {
    await start(page, { doc: true });
    const thumbs = page.locator(".page-sidebar-thumb");
    await expect(thumbs.first()).toBeVisible();
    const second = async () => {
      const box = (await thumbs.nth(1).boundingBox())!;
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    await drop(page, ["/docs/form-acroform.pdf"], await second());
    await expect.poll(() => called(page, "rearrange_pages")).toBeGreaterThan(0);
    const inserted = await called(page, "rearrange_pages");
    await settle(page, 1000);
    await expect(page.locator(".page-sidebar-gap")).toHaveCount(0);
    await drop(page, ["/pics/a.png"], await second());
    await expect.poll(() => called(page, "rearrange_pages")).toBeGreaterThan(inserted);
  });

  test("a mixed drop loses no file, on a page or in the page grid", async ({ page }) => {
    await start(page, { doc: true, files: { "notes.md": Buffer.from("# Notes\n") } });
    await page.evaluate(() => {
      const w = window as unknown as { __EZ_MIXED__: { inserted: string[]; pictures: string[][] }; __TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> } };
      const invoke = w.__TAURI_INTERNALS__.invoke;
      const mixed = w.__EZ_MIXED__ = { inserted: [] as string[], pictures: [] as string[][] };
      w.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
        if (cmd === "rearrange_pages") {
          const { slots } = args as { slots: { kind: string; path?: string }[] };
          mixed.inserted = [...new Set(slots.filter((s) => s.kind !== "original").map((s) => s.path ?? s.kind))];
        }
        if (cmd === "pictures_to_new_pdf") {
          const { imagePaths, name } = args as { imagePaths: string[]; name: string };
          mixed.pictures.push(imagePaths);
          return `/docs/${name}`;
        }
        return invoke(cmd, args);
      };
    });
    const mixed = () => page.evaluate(() => (window as unknown as { __EZ_MIXED__: unknown }).__EZ_MIXED__);

    const second = page.locator(".page-sidebar-thumb").nth(1);
    await expect(second).toBeVisible();
    const thumb = (await second.boundingBox())!;
    await drop(page, ["/docs/form-acroform.pdf", "/pics/a.png", "/docs/linearized.pdf"], { x: thumb.x + thumb.width / 2, y: thumb.y + thumb.height / 2 });
    await expect.poll(mixed).toEqual({ inserted: ["/docs/form-acroform.pdf", "image", "/docs/linearized.pdf"], pictures: [] });
    await expect(toast(page)).toHaveText(/pages/i);
    await expect(tabs(page)).toHaveCount(1);

    const box = await pageBox(page);
    await drop(page, ["/pics/a.png", "/work/notes.md", "/docs/form-acroform.pdf", "/pics/b.png"], { x: box.x + 200, y: box.y + 200 });
    await expect(tabs(page)).toHaveCount(4);
    await expect(tabs(page)).toContainText([DOC, "notes.md", "form-acroform.pdf", "a.pdf"]);
    expect(await mixed()).toMatchObject({ pictures: [["/pics/a.png", "/pics/b.png"]] });
  });

  test("the first file and a tab from another window open once, also through another path", async ({ page }) => {
    await start(page, { doc: true });
    await page.addInitScript(() => {
      const w = window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: { path?: string }) => Promise<unknown> } };
      const invoke = w.__TAURI_INTERNALS__.invoke;
      w.__TAURI_INTERNALS__.invoke = async (cmd, args) => (cmd === "file_identity" ? `disk:${args?.path?.split("/").pop()}` : invoke(cmd, args));
    });
    await page.reload();
    await expect(page.locator("#viewer-scroll .page-wrapper")).toHaveCount(4);
    await emit(page, "tab-received", { filePath: "/docs/form-acroform.pdf", shouldPrint: false });
    await expect(tabs(page)).toHaveCount(2);
    await expect(page).toHaveTitle(/^form-acroform/);

    await drop(page, [`/link/${DOC}`], { x: 640, y: 400 });
    await expect(page).toHaveTitle(/^pdf14-mixed-sizes-rotated/);
    await expect(tabs(page)).toHaveCount(2);
    await drop(page, ["/link/form-acroform.pdf"], { x: 640, y: 400 });
    await expect(page).toHaveTitle(/^form-acroform/);
    await expect(tabs(page)).toHaveCount(2);
  });

  test("paste a picture from the clipboard", async ({ page }) => {
    await start(page, { doc: true });
    await page.evaluate(async () => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 8;
      canvas.getContext("2d")!.fillRect(0, 0, 8, 8);
      const blob = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!), "image/png"));
      const data = new DataTransfer();
      data.items.add(new File([blob], "shot.png", { type: "image/png" }));
      document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await expect(page.locator(".side-tab.dirty")).toHaveCount(1);
    expect(await savedKinds(page)).toEqual(["image"]);

    await page.evaluate(() => {
      const data = new DataTransfer();
      data.items.add(new File([new Uint8Array([1, 2, 3])], "broken.png", { type: "image/png" }));
      document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await expect(toast(page)).toHaveClass(/error/);
  });

  test("the page follows the interface language, and so do the file sizes", async ({ page }) => {
    await start(page, { doc: true });
    const html = page.locator("html");
    await expect(html).toHaveAttribute("lang", "en");
    await page.locator(".lang-btn").click();
    await page.locator('.lang-menu-item[data-lang="fr"]').click();
    await expect(html).toHaveAttribute("lang", "fr");
    await menuEntry(page, 3, /Compresser/);
    await expect(page.locator(".compress-box")).toContainText(/1,4\sMo/);
    await page.locator(".compress-box .btn-primary").click();
    await expect(toast(page)).toContainText("1,4 Mo → 0,5 Mo");
  });

  test("unsaved changes left by a crash come back at the next start", async ({ page }) => {
    const rect = { kind: "rect", page: 2, x: 60, y: 60, width: 120, height: 80, color: { r: 200, g: 0, b: 0 }, strokeWidth: 2, opacity: 1 };
    const pages = [1, 2, 3, 4];
    await start(page, {
      doc: true,
      stub: {
        recoveries: [{ id: "1-1/a", name: DOC }],
        recovered: {
          filePath: `/tmp/ezreader-window-new-1/${DOC}`,
          name: DOC,
          savePath: `/docs/${DOC}`,
          sourceUnchanged: true,
          state: {
            page: 2, annotations: [rect], forms: [], pendingName: null, suggestedPath: null,
            bookmarks: { docKey: `/docs/${DOC}`, order: pages, savedOrder: pages, marks: [] },
          },
        },
      },
    });
    const dialog = page.locator(".confirm-dialog");
    await expect(dialog).toContainText(DOC);
    await dialog.getByRole("button", { name: "Restore" }).click();
    await expect.poll(() => called(page, "discard_recovery")).toBeGreaterThan(0);
    expect(await called(page, "save_recovery")).toBeGreaterThan(0);
    await expect(tabs(page)).toHaveCount(1);
    expect(await savedKinds(page)).toEqual(["rect"]);
    await expect.poll(() => called(page, "clear_recovery")).toBeGreaterThan(0);
  });

  test("closing the window asks about unsaved changes", async ({ page }) => {
    await start(page, { doc: true });
    await addNote(page);
    const destroyed = await called(page, "plugin:window|destroy");
    const dialog = page.locator(".modal-backdrop:not(.hidden)").filter({ hasText: /save/i });
    await emit(page, "tauri://close-requested", null);
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await settle(page, 200);
    expect(await called(page, "plugin:window|destroy")).toBe(destroyed);

    await emit(page, "tauri://close-requested", null);
    await expect(dialog.locator(".modal-footer button")).toHaveText(["Save", "Don't save", "Cancel"]);
    await dialog.getByRole("button", { name: "Don't save" }).click();
    await expect.poll(() => called(page, "plugin:window|destroy")).toBeGreaterThan(destroyed);
  });

  test("switch back to a tab while another one is still opening", async ({ page }) => {
    await start(page, { doc: true });
    await addNote(page);
    await drop(page, ["/docs/form-acroform.pdf"], { x: 640, y: 400 });
    await tabs(page).nth(1).waitFor();
    await tabs(page).first().click();
    await expect(page).toHaveTitle(/pdf14-mixed-sizes-rotated/);
    await expect(tabs(page).first()).toHaveAttribute("title", /pdf14-mixed-sizes-rotated/);
    await expect(tabs(page).nth(1)).toHaveAttribute("title", /form-acroform/);
    await expect(page.locator("#viewer-scroll .page-wrapper")).toHaveCount(4);
  });

  test("drag a tab out of the window", async ({ page }) => {
    await start(page, { doc: true });
    await addNote(page);
    await drop(page, ["/docs/form-acroform.pdf"], { x: 640, y: 400 });
    await expect(tabs(page).nth(1)).toHaveClass(/active/);
    await expect(page).toHaveTitle(/form-acroform/);
    await tabs(page).first().click();
    await expect(page).toHaveTitle(/pdf14-mixed-sizes-rotated/);
    const tab = (await tabs(page).first().boundingBox())!;
    await page.evaluate(({ x, y }) => {
      const el = document.querySelectorAll(".side-tab[data-tab]")[0]!;
      const fire = (target: EventTarget, type: string, cx: number, cy: number) =>
        target.dispatchEvent(new PointerEvent(type, { pointerId: 7, button: 0, buttons: 1, clientX: cx, clientY: cy, screenX: cx, screenY: cy, bubbles: true }));
      fire(el, "pointerdown", x, y);
      fire(window, "pointermove", x, y + 30);
      fire(window, "pointermove", -40, y + 60);
      fire(window, "pointerup", -40, y + 60);
    }, { x: tab.x + 20, y: tab.y + tab.height / 2 });
    await expect.poll(() => called(page, "move_tab")).toBeGreaterThan(0);
    await expect(tabs(page)).toHaveCount(1);
    await expect(page).toHaveTitle(/form-acroform/);
  });

  test("asks once whether another file opens in a tab or a window", async ({ page }) => {
    await start(page, { doc: true });
    const question = page.locator(".choice-box");
    await emit(page, "open-files", ["/docs/form-acroform.pdf"]);
    await expect(question).toContainText("form-acroform.pdf");
    await page.keyboard.press("Escape");
    await expect(page).toHaveTitle(/form-acroform/);
    await expect(tabs(page)).toHaveCount(2);

    await emit(page, "open-files", ["/docs/unicode-links-outlines.pdf"]);
    await question.getByRole("button", { name: "In a new window" }).click();
    await expect.poll(() => called(page, "open_file_in_new_window")).toBeGreaterThan(0);
    await expect(tabs(page)).toHaveCount(2);

    const opened = await called(page, "open_file_in_new_window");
    await emit(page, "open-files", ["/docs/scanned-jpeg.pdf"]);
    await expect.poll(() => called(page, "open_file_in_new_window")).toBeGreaterThan(opened);
    await expect(question).toHaveCount(0);

    await page.keyboard.press("Control+,");
    await expect(page.locator("#settings-opening")).toHaveValue("windows");
  });

  test("keyboard shortcuts work while the cursor is in a form field", async ({ page }) => {
    await start(page, { doc: true });
    await page.keyboard.press("Control+o");
    await page.keyboard.press("Control+o");
    await expect(page).toHaveTitle(/form-acroform/);
    const field = page.locator(".page-form-layer input[type=text]").first();
    await field.fill("Ada");
    const before = await called(page, "save_annotated_pdf");
    await field.press("Control+s");
    await expect.poll(() => called(page, "save_annotated_pdf")).toBeGreaterThan(before);
    await expect(field).toHaveValue("Ada");

    await field.press("Control+z");
    await expect(field).not.toHaveValue("Ada");
    await field.press("Control+p");
    await expect(page.locator("#print-copies")).toBeVisible();
  });

  test("Ctrl+S saves while the cursor is in a field of the options bar", async ({ page }) => {
    await start(page, { doc: true });
    await page.click("[data-mode=edit]");
    await page.click("[data-group=redact]");
    const field = page.locator(".opt-find input");
    await field.fill("contrat");
    const before = await called(page, "save_annotated_pdf");
    await field.press("Control+s");
    await expect.poll(() => called(page, "save_annotated_pdf")).toBeGreaterThan(before);
    await expect(field).toHaveValue("contrat");
  });

  test("print, with and without edits waiting to be saved", async ({ page }) => {
    await start(page, { doc: true });
    await page.keyboard.press("Control+p");
    await page.locator("#print-copies").fill("2");
    await page.click("#print-confirm-btn");
    await expect(toast(page)).toHaveText(/printer/i);
    const first = await called(page, "print_pages");
    expect(first).toBeGreaterThan(0);

    await page.click("[data-mode=edit]");
    await page.click("[data-group=redact]");
    await page.click("[data-redact=area]");
    await settle(page, 500);
    const box = await pageBox(page);
    await drag(page, [box.x + 60, box.y + 60], [box.x + 200, box.y + 120]);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+p");
    await page.click("#print-confirm-btn");
    await expect.poll(() => called(page, "print_pages")).toBeGreaterThan(first);

    await page.keyboard.press("Control+s");
    await expect.poll(() => called(page, "redact_pages")).toBeGreaterThan(0);
  });

  test("print at a percentage, as the preview shows it", async ({ page }) => {
    await start(page, { doc: true });
    await page.evaluate(() => {
      const w = window as unknown as { __EZ_PRINTED__?: unknown; __TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> } };
      const invoke = w.__TAURI_INTERNALS__.invoke;
      w.__TAURI_INTERNALS__.invoke = (cmd, args) => {
        if (cmd === "print_pages") w.__EZ_PRINTED__ = (args as { pages: object[] }).pages.map(({ jpeg: _jpeg, ...place }: Record<string, unknown>) => place);
        return invoke(cmd, args);
      };
    });
    await page.keyboard.press("Control+p");
    const preview = page.locator("#print-preview");
    await expect(preview.locator("canvas")).toBeVisible();
    await expect(preview.locator(".print-preview-frame")).toBeHidden();
    await expect(preview.locator(".page-nav-total")).toHaveText("of 4");
    await preview.locator(".page-nav-step").last().click();
    await expect(preview.locator("#print-preview-page")).toHaveValue("2");

    await expect(page.locator("#print-scale-input")).toBeHidden();
    await page.selectOption("#print-scale-select", "custom");
    await expect(page.locator("#print-scale-input")).toBeFocused();
    await page.keyboard.type("800");
    await expect(preview.locator(".print-preview-frame")).toBeVisible();

    await page.locator("#print-modal label:has(input[value='current'])").click();
    await page.click("#print-confirm-btn");
    await expect.poll(() => page.evaluate(() => (window as unknown as { __EZ_PRINTED__?: unknown }).__EZ_PRINTED__)).toEqual([{ x: 0, y: 0, width: 595, height: 842 }]);
  });

  test("split into files in a chosen folder", async ({ page }) => {
    await start(page, { doc: true });
    await menuEntry(page, 1, /Split/);
    await expect(page.locator("#split-modal")).not.toHaveClass(/hidden/);
    await page.click("#split-apply-btn");
    await expect(toast(page)).toHaveText(/2 file/);
    expect(await called(page, "split_pdf")).toBeGreaterThan(0);
  });

  test("the formats of Export fit on their cards in every language", async ({ page }) => {
    await start(page);
    const tooLong = await page.evaluate(async () => {
      const load = (path: string) => import(path) as Promise<Record<string, unknown>>;
      const { TRANSLATIONS } = await load("/src/i18n.ts") as { TRANSLATIONS: Record<string, unknown> };
      const { ExportModal } = await load("/src/export-modal.ts") as { ExportModal: new () => { box: HTMLElement; applyTranslations(t: unknown): void; open(pages: number): void; close(): void } };
      const modal = new ExportModal();
      modal.open(4);
      const found = Object.entries(TRANSLATIONS).flatMap(([lang, t]) => {
        modal.applyTranslations(t);
        return [...modal.box.querySelectorAll<HTMLElement>(".ez-card-center .ez-card-sub")].filter((e) => e.offsetHeight > 24).map((e) => `${lang}: ${e.textContent}`);
      });
      modal.close();
      return found;
    });
    expect(tooLong).toEqual([]);
  });

  test("the chosen format has the colours of the main button", async ({ page }) => {
    await start(page, { doc: true });
    await menuEntry(page, 0, /Export/);
    const dialog = page.locator(".export-box");
    await dialog.getByRole("button", { name: /^JPEG/ }).click();
    const fill = await dialog.locator(".btn-primary").evaluate((b) => getComputedStyle(b).backgroundColor);
    await expect(dialog.locator(".ez-card.active")).toHaveCSS("background-color", fill);
    await expect(dialog.locator(".ez-card.active")).toHaveText(/^JPEG/);
  });

  test("no field takes a page that the document does not have", async ({ page }) => {
    await start(page, { doc: true });
    const count = await page.locator("#page-sidebar [data-page]").count();
    const missing = String(count + 1);
    const refuses = async (field: Locator) => {
      await field.fill("");
      await field.pressSequentially(`1, ${missing}`);
      await expect(field).toHaveValue(`1, ${missing.slice(0, -1)}`);
      await field.evaluate((e: HTMLInputElement, text) => { e.value = text; e.select(); }, missing);
      await field.press("Control+x");
      await expect(field).toHaveValue("");
      await field.press("Control+v");
      await expect(field).toHaveValue("");
      await field.pressSequentially(String(count));
      await expect(field).toHaveValue(String(count));
    };

    await menuEntry(page, 0, /Export/);
    await refuses(page.locator(".export-box input[type=text]").first());
    await page.keyboard.press("Escape");
    await menuEntry(page, 1, /Split/);
    await refuses(page.locator("#split-custom-input"));
    const groups = page.locator("#split-every-n");
    await groups.press("Control+a");
    await groups.pressSequentially(missing);
    await expect(groups).toHaveValue("2");
    await page.keyboard.press("Escape");
    await settle(page, 200);
    await page.keyboard.press("Control+p");
    await page.locator(".print-box label:has(input[value=custom])").click();
    await refuses(page.locator("#print-range-input"));
  });

  test("every slider of a setting has the same handle", async ({ page }) => {
    await start(page, { doc: true });
    const others = await page.evaluate(() => [...document.querySelectorAll("input[type=range]")]
      .filter((e) => !e.matches(".settings-range, .slider-row input, .cp-hue"))
      .map((e) => e.className || e.id));
    expect(others).toEqual([]);
  });

  test("export the text to Word", async ({ page }) => {
    await start(page, { doc: true });
    await menuEntry(page, 0, /Export/);
    const modal = page.locator(".modal-backdrop:not(.hidden)");
    await expect(modal.locator("select.ez-input").first()).toHaveCSS("appearance", "none");
    await modal.getByRole("button", { name: /Word/ }).click();
    await modal.locator(".btn-primary").click();
    await expect.poll(() => called(page, "convert_text")).toBeGreaterThan(0);
  });
});
