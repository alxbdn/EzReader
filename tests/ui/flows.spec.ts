import type { Locator, Page } from "@playwright/test";
import { expect, start, test } from "./fixture";
import { dismiss, drag, pageBox, settle, tryClick } from "./helpers";
import { STAMP_PHOTO_SCRIPT } from "./stamp-photo";

const SKIP = /wc-close|wc-min|wc-max/;

async function visible(page: Page, selector: string): Promise<Locator[]> {
  const all = await page.locator(selector).all();
  const out: Locator[] = [];
  for (const l of all) if (await l.isVisible().catch(() => false)) out.push(l);
  return out;
}

async function poke(page: Page, scope: string) {
  await page.evaluate((scope) => {
    const shown = (e: Element) => (e as HTMLElement).offsetParent !== null;
    for (const root of document.querySelectorAll(scope)) {
      if (!shown(root)) continue;
      for (const el of root.querySelectorAll<HTMLElement>("input, select, textarea")) {
        if (!shown(el)) continue;
        if (el instanceof HTMLSelectElement) { if (el.options.length > 1) el.selectedIndex = 1; }
        else if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) el.click();
        else if (el instanceof HTMLInputElement && el.type === "range") el.value = String((Number(el.min) + Number(el.max)) / 2);
        else (el as HTMLInputElement).value = "2";
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }
      for (const b of root.querySelectorAll<HTMLButtonElement>("button")) {
        if (!shown(b) || b.disabled || /close|cancel|primary|wc-/.test(b.className) || /close|cancel/i.test(b.id)) continue;
        b.click();
      }
    }
  }, scope);
  await settle(page, 200);
}

async function everyMenuEntry(page: Page) {
  const menus = await page.locator(".menubar-item").all();
  for (let m = 0; m < menus.length; m++) {
    const entries = page.locator(".menu-dropdown").nth(m).locator(".menu-entry");
    await menus[m]!.click({ timeout: 2000 });
    const count = await entries.count();
    await dismiss(page);
    for (let i = 0; i < count; i++) {
      await menus[m]!.evaluate((e) => (e as HTMLButtonElement).click());
      await entries.nth(i).evaluate((e) => (e as HTMLButtonElement).click()).catch(() => {});
      await settle(page, 400);
      await poke(page, ".modal-backdrop:not(.hidden)");
      await poke(page, ".modal-backdrop:not(.hidden)");
      await dismiss(page);
    }
  }
}

test.describe("opening screen", () => {
  test("menus and settings without a document", async ({ page }) => {
    await start(page);
    await everyMenuEntry(page);
    await page.keyboard.press("Control+,");
    await settle(page);
    await poke(page, "#settings-modal");
    await dismiss(page);
    await page.mouse.move(400, 400);
    await page.mouse.move(600, 500);
    for (const b of await visible(page, "#welcome-screen button")) {
      await tryClick(b);
      await dismiss(page);
    }
  });

  test("no scrollbar after the window grows then shrinks", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await start(page);
    const welcome = page.locator("#welcome-screen");
    await page.setViewportSize({ width: 1700, height: 1600 });
    await settle(page, 150);
    await page.setViewportSize({ width: 1280, height: 860 });
    await settle(page, 150);
    const fits = () => welcome.evaluate((el) => {
      const dots = el.querySelector(".welcome-dots")!;
      const canvas = { height: dots.scrollHeight, width: dots.scrollWidth };
      const box = el.getBoundingClientRect();
      return canvas.height <= box.height && canvas.width <= box.width;
    });
    expect(await fits()).toBe(true);
    await page.locator("#welcome-open-btn").click();
    await expect(page.locator("#viewer-scroll .page-wrapper").first()).toBeVisible();
    await page.setViewportSize({ width: 1100, height: 760 });
    await settle(page, 150);
    await page.locator(".side-tab-close").first().click({ force: true });
    await expect(welcome).toBeVisible();
    await settle(page, 150);
    expect(await fits()).toBe(true);
  });

  test("the opening screen shrinks to fit a short window", async ({ page }) => {
    await start(page);
    const welcome = page.locator("#welcome-screen");
    await expect(page.locator("#page-sidebar")).toBeHidden();
    for (const height of [480, 600, 760]) {
      await page.setViewportSize({ width: 900, height });
      await settle(page, 150);
      const fit = await welcome.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const inner = el.querySelector(".welcome-inner")!.getBoundingClientRect();
        return { scrolls: getComputedStyle(el).overflowY !== "hidden", top: inner.top >= box.top, bottom: inner.bottom <= box.bottom };
      });
      expect(fit).toEqual({ scrolls: false, top: true, bottom: true });
    }
  });
});

test.describe("document", () => {
  test("every menu entry", async ({ page }) => {
    await start(page, { doc: true });
    await everyMenuEntry(page);
  });

  test("toolbar buttons and keyboard", async ({ page }) => {
    await start(page, { doc: true });
    for (const b of await visible(page, ".icon-btn, .zoom-label, .doc-title-name")) {
      if (SKIP.test((await b.getAttribute("class")) ?? "")) continue;
      await tryClick(b);
      await settle(page);
      await poke(page, ".popover, .modal-backdrop:not(.hidden), [class*=popover]");
      await dismiss(page);
    }
    const box = await pageBox(page);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    for (const key of ["Control+=", "Control+=", "Control+-", "Control+0", "PageDown", "PageDown", "End", "Home", "ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft"]) {
      await page.keyboard.press(key);
      await settle(page, 120);
    }
    await page.keyboard.press("Control+f");
    await page.keyboard.type("a");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Shift+Enter");
    await settle(page, 500);
    await dismiss(page);
    await page.keyboard.press("F5");
    await settle(page, 500);
    for (const key of ["ArrowRight", "ArrowRight", "ArrowLeft", "End", "Home", "Space"]) await page.keyboard.press(key);
    await page.mouse.click(300, 300);
    await page.mouse.wheel(0, 300);
    await dismiss(page);
    await page.locator("#viewer-scroll").hover();
    await page.mouse.wheel(0, 1500);
    await settle(page);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -200);
    await page.keyboard.up("Control");
  });

  test("the toolbar fits the window at every width", async ({ page }) => {
    await start(page, { doc: true });
    const cut: string[] = [];
    for (let width = 1200; width >= 720; width -= 8) {
      await page.setViewportSize({ width, height: 860 });
      await settle(page, 30);
      const over = await page.evaluate(() => Math.max(...[...document.querySelectorAll(".tb-left > *, .tb-right > *")]
        .map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0).map((r) => r.right)) - (innerWidth - 10));
      if (over > 1) cut.push(`${width}: ${over}`);
    }
    expect(cut).toEqual([]);
  });

  test("export stays beside save, and the tools go into the toolbox all at once", async ({ page }) => {
    await start(page, { doc: true });
    const seen = new Set<string>();
    for (let width = 1200; width >= 720; width -= 8) {
      await page.setViewportSize({ width, height: 860 });
      await settle(page, 30);
      const state = await page.evaluate(() => {
        const shown = (selector: string) => document.querySelector<HTMLElement>(selector)!.offsetWidth > 0;
        const save = document.querySelector(".tb-save")!;
        return { exportBesideSave: save.nextElementSibling!.classList.contains("tb-export") && shown(".tb-export"), tools: [...document.querySelectorAll<HTMLElement>(".tb-actions .icon-btn")].filter((b) => b.offsetWidth > 0).length, box: shown(".toolbox") };
      });
      expect(state.exportBesideSave, `${width}`).toBe(true);
      seen.add(`${state.tools}-${state.box}`);
    }
    expect([...seen]).toEqual(["6-false", "0-true"]);
  });

  test("one button switches between text selection and the hand", async ({ page }) => {
    await start(page, { doc: true });
    const pointer = page.locator(".tb-pointer");
    await expect(pointer).toHaveAttribute("data-pointer", "select");
    await pointer.click();
    await expect(pointer).toHaveAttribute("data-pointer", "hand");
    await expect(pointer).toHaveAttribute("title", /^Hand mode/);
    await pointer.click();
    await expect(pointer).toHaveAttribute("data-pointer", "select");
  });

  test("the zoom level follows the wheel, resets on click and takes a typed value", async ({ page }) => {
    await start(page, { doc: true });
    const label = page.locator("#context-toolbar .zoom-label");
    const level = async () => Number.parseInt((await label.textContent())!, 10);
    await label.click();
    await expect(label).toHaveText("100 %");
    await page.mouse.wheel(0, -100);
    await expect.poll(level).toBeGreaterThan(100);
    await settle(page, 400);
    await page.mouse.wheel(0, 300);
    await expect.poll(level).toBeLessThan(100);
    await settle(page, 400);
    await label.click();
    await expect(label).toHaveText("100 %");
    await label.dblclick();
    await page.locator("#context-toolbar .zoom-input").fill("150");
    await page.keyboard.press("Enter");
    await expect(label).toHaveText("150 %");
  });

  test("the toolbox shows the tools of the top bar, with the same buttons, when the window is narrow", async ({ page }) => {
    await start(page, { doc: true });
    const button = page.locator(".toolbox-btn");
    const panel = page.locator(".toolbox-panel");
    const inline = page.locator(".tb-actions .icon-btn");
    await expect(inline).toHaveCount(6);
    await expect(inline.first()).toBeVisible();
    await expect(button).toBeHidden();
    const size = await inline.first().boundingBox();
    for (let i = 0; i < 6; i++) {
      await inline.nth(i).click();
      await settle(page, 300);
      await dismiss(page);
    }
    await page.setViewportSize({ width: 720, height: 860 });
    await expect(button).toBeVisible();
    await expect(inline.first()).toBeHidden();
    await button.click();
    await expect(panel).toBeVisible();
    await expect(button).toHaveAttribute("aria-expanded", "true");
    const tiles = panel.locator(".toolbox-tile");
    await expect(tiles).toHaveCount(5);
    const lefts = new Set(await tiles.evaluateAll((all) => all.map((t) => Math.round(t.getBoundingClientRect().left))));
    expect(lefts.size).toBe(5);
    for (const tile of await tiles.all()) {
      expect(await tile.boundingBox()).toMatchObject({ width: size!.width, height: size!.height });
      await expect(tile).toHaveAttribute("title", /\S/);
    }
    await page.keyboard.press("ArrowDown");
    await expect(tiles.nth(1)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(button).toBeFocused();
    await button.click();
    await page.mouse.click(300, 400);
    await expect(panel).toBeHidden();

    await button.click();
    const pages = panel.locator("[data-tool=pages]");
    const before = await pages.getAttribute("title");
    await pages.click();
    await expect(pages).not.toHaveAttribute("title", before!);
    await expect(panel).toBeVisible();
    await panel.locator("input[type=range]").fill("60");
    await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue("--page-brightness"))).toBe("0.6");
    await page.keyboard.press("Escape");

    for (const id of ["compress", "real-size", "info"]) {
      await button.click();
      await panel.locator(`[data-tool=${id}]`).click();
      await expect(panel).toBeHidden();
      await settle(page, 300);
      await dismiss(page);
    }
    await button.click();
    await panel.locator("[data-tool=settings]").click();
    await expect(panel).toBeHidden();
    await expect(page.locator("#settings-modal")).not.toHaveClass(/hidden/);
  });

  test("page sidebar", async ({ page }) => {
    await start(page, { doc: true });
    const frames = await visible(page, ".page-sidebar-frame");
    await tryClick(frames[1]!);
    await tryClick(frames[2]!, {});
    await page.keyboard.down("Shift");
    await tryClick(frames[3]!);
    await page.keyboard.up("Shift");
    await tryClick(frames[0]!, { button: "right" });
    await settle(page);
    for (const item of await visible(page, ".context-menu button, .ctx-menu button, [role=menu] button")) {
      await tryClick(frames[0]!, { button: "right" });
      await tryClick(item);
      await settle(page);
      await dismiss(page);
    }
    for (const b of await visible(page, ".sb-pill")) {
      await tryClick(b);
      await settle(page);
      await dismiss(page);
    }
    const a = await frames[0]!.boundingBox({ timeout: 1000 }).catch(() => null);
    const c = await frames[2]!.boundingBox({ timeout: 1000 }).catch(() => null);
    if (a && c) await drag(page, [a.x + a.width / 2, a.y + a.height / 2], [c.x + c.width / 2, c.y + c.height - 2]);
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+y");
    await page.keyboard.press("Delete");
    await page.keyboard.press("Control+z");
  });

  for (const mode of ["annotate", "edit"]) {
    test(`${mode} tools`, async ({ page }) => {
      await start(page, { doc: true });
      await page.click(`[data-mode=${mode}]`);
      const groups = await visible(page, ".tool-btn[data-group], .tool-btn[data-adjust]");
      for (let g = 0; g < groups.length; g++) {
        const group = (await visible(page, ".tool-btn[data-group], .tool-btn[data-adjust]"))[g];
        if (!group) continue;
        await tryClick(group);
        await settle(page);
        if (await page.locator("#adjust-view").isVisible()) {
          for (const s of await visible(page, ".adj-scope button")) await tryClick(s);
          await page.keyboard.press("Escape");
          await settle(page);
          continue;
        }
        const subs = await visible(page, ".tool-row button, .studio-panel button");
        for (const s of subs.slice(0, 12)) {
          await tryClick(s);
          await settle(page, 80);
          await dismiss(page);
        }
        await tryClick(group);
        const box = await pageBox(page);
        const x = box.x + box.width * (0.2 + 0.1 * (g % 5));
        const y = box.y + box.height * (0.2 + 0.08 * (g % 6));
        await drag(page, [x, y], [x + 80, y + 50]);
        await settle(page);
        await page.keyboard.type("Hi");
        await page.mouse.click(box.x + 5, box.y + box.height - 5);
        await settle(page);
        await page.mouse.click(x + 40, y + 25);
        await settle(page, 100);
        await drag(page, [x + 40, y + 25], [x + 60, y + 45]);
        await drag(page, [x + 100, y + 70], [x + 140, y + 110]);
        await drag(page, [x + 20, y + 20], [x + 5, y + 5]);
        await page.keyboard.press("ArrowRight");
        await page.keyboard.press("Shift+ArrowDown");
        await page.mouse.dblclick(x + 50, y + 35);
        await settle(page, 100);
        await dismiss(page);
        await page.mouse.click(x + 50, y + 35, { button: "right" });
        await settle(page, 100);
        await dismiss(page);
        await page.keyboard.press("Control+z");
        await page.keyboard.press("Control+y");
        await page.keyboard.press("Delete");
        await page.keyboard.press("Control+z");
      }
      await expect(page.locator("#viewer-scroll")).toBeVisible();
    });
  }
});

test.describe("more", () => {
  test("tabs", async ({ page }) => {
    await start(page, { doc: true });
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press("Control+o");
      await settle(page, 800);
    }
    for (const t of await visible(page, ".side-tab[data-tab]")) {
      await tryClick(t);
      await settle(page, 300);
    }
    const tabs = await visible(page, ".side-tab[data-tab]");
    if (tabs.length > 1) {
      const a = await tabs[0]!.boundingBox({ timeout: 1000 }).catch(() => null);
      const b = await tabs[tabs.length - 1]!.boundingBox({ timeout: 1000 }).catch(() => null);
      if (a && b) await drag(page, [a.x + 20, a.y + a.height / 2], [b.x + b.width - 10, b.y + b.height / 2]);
      if (b) await drag(page, [b.x + 20, b.y + b.height / 2], [b.x + 20, b.y + 300]);
      await settle(page, 300);
    }
    await tryClick(page.locator(".side-tab[data-tab]").first(), { button: "right" });
    await dismiss(page);
    await page.keyboard.press("Control+Tab");
    await page.keyboard.press("Control+Shift+Tab");
    await page.keyboard.press("Control+w");
    await settle(page, 300);
    for (const c of await visible(page, ".side-tab-close")) {
      await tryClick(c);
      await settle(page, 300);
      for (const b of await visible(page, ".modal-backdrop:not(.hidden) button")) if (!(await tryClick(b))) break;
    }
  });

  for (const kind of ["crop", "straighten"]) {
    test(`${kind} pages`, async ({ page }) => {
      await start(page, { doc: true });
      await page.click("[data-mode=edit]");
      for (const n of [1, 2]) await tryClick(page.locator(`[data-page="${n}"] .page-sidebar-label`));
      await tryClick(page.locator(`[data-adjust=${kind}]`));
      await settle(page, 1200);
      for (let round = 0; round < 2; round++) {
        const box = await page.locator(".adj-cropbox").boundingBox({ timeout: 1000 }).catch(() => null);
        if (box) {
          await drag(page, [box.x + 2, box.y + 2], [box.x + 30, box.y + 40]);
          await drag(page, [box.x + box.width - 2, box.y + box.height - 2], [box.x + box.width - 40, box.y + box.height - 30]);
          await drag(page, [box.x + box.width / 2, box.y + 2], [box.x + box.width / 2, box.y + 20]);
          await drag(page, [box.x + 2, box.y + box.height / 2], [box.x + 20, box.y + box.height / 2]);
          await drag(page, [box.x + box.width / 2, box.y + box.height / 2], [box.x + box.width / 2 + 10, box.y + box.height / 2 + 10]);
        }
        for (const c of await visible(page, ".adj-corner")) {
          const cb = await c.boundingBox({ timeout: 1000 }).catch(() => null);
          if (!cb) continue;
          await drag(page, [cb.x + cb.width / 2, cb.y + cb.height / 2], [cb.x + cb.width / 2 + 15, cb.y + cb.height / 2 + 10]);
          for (const key of ["ArrowLeft", "ArrowRight", "Shift+ArrowUp", "ArrowDown"]) await page.keyboard.press(key);
          await settle(page, 800);
          await page.keyboard.press("Escape");
        }
        await page.keyboard.press("Control+s");
        for (const b of await page.locator(".adj-tools button").all()) {
          await b.dispatchEvent("click").catch(() => {});
          await settle(page, 600);
        }
        const thumbs = await visible(page, ".adj-thumb");
        if (thumbs[1]) await tryClick(thumbs[round === 0 ? 1 : 0]!);
        await settle(page, 800);
      }
      await page.locator(".adj-seg button").nth(kind === "crop" ? 1 : 0).dispatchEvent("click").catch(() => {});
      await settle(page, 800);
      await page.keyboard.press("Enter");
      await settle(page, 1500);
      await poke(page, ".modal-backdrop:not(.hidden)");
      await page.keyboard.press("Control+z");
      await page.keyboard.press("Control+y");
    });
  }

  test("signature", async ({ page }) => {
    await start(page, { doc: true });
    await page.click("[data-mode=annotate]");
    for (let round = 0; round < 2; round++) {
      await tryClick(page.locator("[data-group=sign]"));
      await settle(page, 400);
      if (!(await tryClick(page.locator(".sig-new").first()))) await page.locator(".sig-new").first().dispatchEvent("click").catch(() => {});
      await settle(page, 300);
      const canvas = await page.locator("#signature-canvas").boundingBox({ timeout: 1000 }).catch(() => null);
      if (canvas) {
        await drag(page, [canvas.x + 40, canvas.y + 100], [canvas.x + 200, canvas.y + 60]);
        await drag(page, [canvas.x + 200, canvas.y + 60], [canvas.x + 300, canvas.y + 140]);
        if (round === 0) await tryClick(page.locator("#sig-clear-btn"));
        if (round === 0) await drag(page, [canvas.x + 50, canvas.y + 50], [canvas.x + 250, canvas.y + 150]);
        if (round === 1) await tryClick(page.locator("#sig-image-btn"));
        await settle(page, 300);
        await tryClick(page.locator("#sig-place-btn"));
      }
      for (const c of await visible(page, ".sig-saved-card, .sig-chips > *")) await tryClick(c);
      await settle(page, 300);
      const box = await pageBox(page);
      await page.mouse.move(box.x + 150, box.y + 200);
      await page.mouse.click(box.x + 150, box.y + 200);
      await settle(page, 300);
      await drag(page, [box.x + 160, box.y + 205], [box.x + 220, box.y + 260]);
      await page.keyboard.press("Delete");
      await page.keyboard.press("Control+z");
    }
    await tryClick(page.locator("[data-group=sign]"));
    for (const d of await visible(page, ".sig-saved-delete")) await tryClick(d);
    await dismiss(page);
  });
});

test.describe("documents", () => {
  test("outlines, links, forms and passwords", async ({ page }) => {
    await start(page, { doc: true });
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press("Control+o");
      await settle(page, 1200);
      const pw = page.locator(".modal-backdrop:not(.hidden) input[type=password]");
      if (await pw.count()) {
        await pw.first().fill("wrong");
        await page.keyboard.press("Enter");
        await settle(page, 400);
        await pw.first().fill("corpus").catch(() => {});
        await page.keyboard.press("Enter");
        await settle(page, 800);
        await dismiss(page);
      }
      await tryClick(page.locator(".sb-outline"));
      await settle(page, 300);
      for (const o of (await visible(page, ".outline-item, .page-sidebar-outline button, [class*=outline] li, [class*=outline-row]")).slice(0, 5)) {
        await tryClick(o);
        await settle(page, 200);
      }
      await tryClick(page.locator(".sb-outline"));
      for (const a of (await visible(page, ".annotationLayer a, .linkAnnotation a")).slice(0, 4)) {
        await tryClick(a);
        await settle(page, 300);
      }
      for (const f of (await visible(page, ".annotationLayer input, .annotationLayer select, .annotationLayer textarea")).slice(0, 8)) {
        const type = await f.getAttribute("type");
        if (type === "checkbox" || type === "radio") await tryClick(f);
        else if ((await f.evaluate((e) => e.tagName)) === "SELECT") await f.selectOption({ index: 1 }).catch(() => {});
        else await f.fill("Ada").catch(() => {});
      }
      await page.keyboard.press("Tab");
    }
    await page.keyboard.press("Control+s");
    await settle(page, 800);
    await poke(page, ".modal-backdrop:not(.hidden)");
    for (let i = 0; i < 7; i++) {
      await page.keyboard.press("Control+w");
      await settle(page, 300);
      for (const b of await visible(page, ".modal-backdrop:not(.hidden) .btn")) if (await tryClick(b)) break;
      await settle(page, 200);
    }
  });

  test("redact and save", async ({ page }) => {
    await start(page, { doc: true });
    await page.click("[data-mode=edit]");
    await tryClick(page.locator("[data-group=redact]"));
    await expect(page.locator("[data-redact=text]")).toHaveClass(/active/);
    await tryClick(page.locator("[data-redact=area]"));
    const box = await pageBox(page);
    await drag(page, [box.x + 60, box.y + 60], [box.x + 200, box.y + 120]);
    await tryClick(page.locator("[data-redact=text]"));
    await drag(page, [box.x + 40, box.y + 200], [box.x + 300, box.y + 220]);
    await page.keyboard.press("Control+s");
    await settle(page, 1500);
    await poke(page, ".modal-backdrop:not(.hidden)");
    await page.locator(".modal-backdrop:not(.hidden) .btn-primary").first().click({ timeout: 1000 }).catch(() => {});
    await settle(page, 1500);
  });

  test("watermark a copy", async ({ page }) => {
    await start(page, { doc: true });
    await page.click("[data-mode=edit]");
    await page.locator(".edit-tools .tool-btn", { hasText: "Watermark" }).click();
    const dialog = page.locator(".watermark-box");
    await expect(dialog).toBeVisible();
    await expect(dialog.locator(".wm-text")).toBeFocused();
    await expect(dialog.locator(".btn-primary")).toBeDisabled();
    await dialog.locator(".wm-text").pressSequentially("Flat rental, spring 2026 and more");
    await expect(dialog.locator(".wm-text")).toHaveValue("Flat rental, spring 2026");
    await expect(dialog.locator(".wm-count")).toHaveText("24/24");
    const code = dialog.locator(".wm-code");
    const own = (await code.textContent())!;
    await dialog.locator(".wm-recipient").fill("agency@flats.example");
    await expect(code).not.toHaveText(own);
    const given = (await code.textContent())!;
    await dialog.locator(".wm-recipient").fill("");
    await expect(code).toHaveText(own);
    await dialog.locator(".wm-recipient").fill("Agency@Flats.example");
    await expect(code).toHaveText(given);
    const preview = dialog.locator(".wm-page");
    await expect(preview).toHaveAttribute("data-ready", "true", { timeout: 10_000 });
    const b = (await preview.boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 3);
    await page.mouse.move(b.x + b.width / 2 + 5, b.y + b.height / 3 + 5, { steps: 3 });
    await expect(dialog.locator(".wm-loupe")).toHaveClass(/on/);
    await expect(dialog.locator(".wm-stage")).toHaveCSS("cursor", "none");
    await page.mouse.move(b.x + b.width - 2, b.y + b.height - 2, { steps: 3 });
    const overflowing = await dialog.evaluate((box) =>
      [box, ...box.querySelectorAll("*")].some((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== "hidden" && getComputedStyle(el).overflowX !== "visible"),
    );
    expect(overflowing).toBe(false);
    await dialog.locator(".btn-primary").click();
    await expect(dialog).toBeHidden({ timeout: 20_000 });
    expect(await page.evaluate(() => (window as unknown as { __EZ_CALLS__: string[] }).__EZ_CALLS__)).toContain("watermark_pages");

    await page.locator(".edit-tools .tool-btn", { hasText: "Watermark" }).click();
    await dialog.locator(".wm-identify").click();
    await expect(dialog).toBeHidden();
    await expect(page.locator(".identify-box")).toBeVisible();
    await expect(page.locator(".identify-box .id-title")).toContainText("None of the copies", { timeout: 20_000 });
  });

  test("a copy with long names stays inside the identify window", async ({ page }) => {
    await start(page, { doc: true });
    await page.evaluate(async () => {
      const source = "/src/identify-modal.ts";
      const { IdentifyModal } = await import(source);
      const modal = new IdentifyModal();
      modal.open();
      modal.set({
        kind: "found",
        madeAt: "January 1, 2027",
        match: { page: 1, score: 20, record: { fingerprint: "f", code: "SZE2MM", recipient: `${"long-name-".repeat(8)}@bank.example`, text: "Bank 2026", date: null, pages: [1], file: `${"lease_".repeat(20)}.pdf`, madeAt: "" } },
      });
    });
    const box = page.locator(".identify-box").last();
    await expect(box.locator(".wm-code")).toHaveText("SZE2MM");
    const edge = (await box.boundingBox())!;
    for (const part of await box.locator(".settings-card:visible, .wm-code, .id-title, .id-value").all()) {
      const b = (await part.boundingBox())!;
      expect(b.x).toBeGreaterThan(edge.x);
      expect(b.x + b.width).toBeLessThan(edge.x + edge.width);
    }
    const widths = await box.locator(".id-cell").evaluateAll((cells) => cells.map((cell) => Math.round(cell.getBoundingClientRect().width)));
    expect(widths[2]).toBeGreaterThan(widths[0]! * 2);
  });

  test("create a stamp from a picture and place it", async ({ page }) => {
    await start(page, { doc: true });
    await page.click("[data-mode=edit]");
    await page.click(".edit-tools [data-group=stamp]");
    const size = page.locator(".studio-options .slider-row input[type=range]").last();
    await expect(size).toBeVisible();
    await expect(size).toHaveValue("3");
    await page.click(".stamp-new");
    const dialog = page.locator(".stamp-maker-box");
    await expect(dialog).toBeVisible();
    await expect(dialog.locator(".stm-file-name")).toHaveText("recu.svg");
    await expect(dialog.locator("input.ez-input")).toHaveValue("recu");
    await expect(dialog.locator(".stm-checker canvas")).toHaveAttribute("data-ready", "true");
    await dialog.locator(".stm-seg .opt-btn").nth(1).click();
    await dialog.locator(".stm-swatches .color-swatch").nth(3).click();
    await dialog.locator(".btn-primary").click();
    await expect(dialog).toBeHidden();
    await expect(page.locator(".stamp-chip")).toHaveCount(1);
    await expect(page.locator(".stamp-chip")).toHaveClass(/active/);
    const box = await pageBox(page);
    await page.mouse.click(box.x + 200, box.y + 300);
    await expect(page.locator(".studio-ann")).toHaveCount(1);

    await page.keyboard.press("Control+.");
    await expect(page.locator(".studio-panel")).toHaveClass(/collapsed/);
    await expect(page.locator(".tb-summary")).toHaveText("recu · Original · 35 mm");
    await page.click(".tb-summary");
    await expect(page.locator(".studio-panel")).not.toHaveClass(/collapsed/);

    await page.locator(".stamp-chip").hover();
    await page.locator(".stamp-chip .sig-chip-del").click();
    await expect(page.locator(".stamp-chip")).toHaveCount(0);
  });

  test("crop and straighten the photo of a stamp", async ({ page }) => {
    await start(page, { doc: true });
    await page.evaluate(STAMP_PHOTO_SCRIPT);
    await page.click("[data-mode=edit]");
    await page.click(".edit-tools [data-group=stamp]");
    await page.click(".stamp-new");
    const dialog = page.locator(".stamp-maker-box");
    const size = dialog.locator(".stm-file-meta");
    const undo = dialog.locator(".stm-undo");
    await expect(size).toHaveText("JPEG · 1134 × 2016");
    await expect(undo).toBeDisabled();
    const pixels = async () => (await size.textContent())!.match(/\d+/g)!.map(Number);
    const slant = () => dialog.locator(".stm-checker canvas").evaluate((el) => {
      const c = el as HTMLCanvasElement;
      const { data } = c.getContext("2d")!.getImageData(0, 0, c.width, c.height);
      const first = (x: number) => {
        for (let y = 0; y < c.height; y++) if (data[(y * c.width + Math.round(x)) * 4 + 3]! > 128) return y;
        return c.height;
      };
      return Math.abs(first(c.width * 0.25) - first(c.width * 0.75)) / c.height;
    });

    const stage = (await dialog.locator(".stm-stage").boundingBox())!;
    const k = (stage.height - 26) / 2016;
    const at = (x: number, y: number) => [stage.x + stage.width / 2 + (x - 567) * k, stage.y + stage.height / 2 + (y - 1008) * k] as const;
    await page.mouse.move(...at(160, 590));
    await page.mouse.down();
    await page.mouse.move(...at(600, 800), { steps: 4 });
    await page.mouse.move(...at(985, 1075), { steps: 4 });
    await page.mouse.up();
    const cropped = await pixels();
    expect(cropped[0]).toBeGreaterThan(780);
    expect(cropped[0]).toBeLessThan(870);
    expect(await slant()).toBeGreaterThan(0.08);

    await dialog.locator("[data-crop=straighten]").click();
    await expect(dialog.locator(".adj-corner")).toHaveCount(4);
    expect(await slant()).toBeLessThan(0.03);
    const straight = await pixels();
    expect(straight[0]! / straight[1]!).toBeGreaterThan(2.1);
    expect(straight[0]! / straight[1]!).toBeLessThan(2.7);

    await dialog.locator("[data-crop=crop]").click();
    await expect(dialog.locator(".adj-cropbox")).toBeVisible();
    expect(await slant()).toBeLessThan(0.03);
    await dialog.locator("[data-crop=straighten]").click();
    const corner = dialog.locator(".adj-corner").first();
    await corner.focus();
    const placed = await corner.getAttribute("style");
    await page.keyboard.press("Shift+ArrowRight");
    expect(await corner.getAttribute("style")).not.toBe(placed);

    for (let i = 0; i < 4; i++) await page.keyboard.press("Control+z");
    expect(await pixels()).toEqual(cropped);
    await undo.click();
    await expect(size).toHaveText("JPEG · 1134 × 2016");
    await expect(undo).toBeDisabled();

    await dialog.locator("[data-crop=straighten]").click();
    expect(await slant()).toBeLessThan(0.03);
    await dialog.locator(".btn-primary").click();
    await expect(dialog).toBeHidden();
    await expect(page.locator(".stamp-chip")).toHaveCount(1);
  });

  test("crop this page, the selection or all pages", async ({ page }) => {
    await start(page, { doc: true });
    await page.click("[data-mode=edit]");
    await page.click(".edit-tools [data-adjust=crop]");
    const title = page.locator(".adj-title");
    await expect(title).toHaveText("Adjust 1 page");
    await page.click(".adj-scope [data-scope=all]");
    await expect(title).toHaveText("Adjust 4 pages");
    await expect(page.locator(".adj-thumb")).toHaveCount(4);
    await page.click(".adj-scope [data-scope=this]");
    await expect(title).toHaveText("Adjust 1 page");
    await page.keyboard.press("Escape");
  });

  test("reorder pages by dragging", async ({ page }) => {
    await start(page, { doc: true });
    const frames = await visible(page, ".page-sidebar-frame");
    const a = await frames[0]!.boundingBox({ timeout: 1000 }).catch(() => null);
    const c = await frames[3]!.boundingBox({ timeout: 1000 }).catch(() => null);
    if (!a || !c) return;
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await settle(page, 600);
    for (let i = 1; i <= 15; i++) await page.mouse.move(a.x + a.width / 2, a.y + ((c.y + c.height + 40 - a.y) * i) / 15, { steps: 2 });
    await settle(page, 400);
    await page.mouse.move(a.x + a.width / 2, 2000, { steps: 5 });
    await settle(page, 400);
    await page.mouse.move(c.x + c.width / 2, c.y + c.height - 4, { steps: 5 });
    await page.mouse.up();
    await settle(page, 400);
    const input = page.locator("#page-sidebar .page-nav-input");
    await input.fill("3").catch(() => {});
    await input.press("Enter").catch(() => {});
    await input.press("ArrowUp").catch(() => {});
    await input.press("ArrowDown").catch(() => {});
    await page.keyboard.press("Control+z");
  });

  test("drag pages onto the document to open them in a new tab", async ({ page }) => {
    await start(page, { doc: true });
    const frame = page.locator('[data-page="1"] .page-sidebar-frame');
    const a = await frame.boundingBox();
    const viewer = await page.locator("#viewer-scroll").boundingBox();
    if (!a || !viewer) throw new Error("no layout");
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(viewer.x + viewer.width / 2, viewer.y + viewer.height / 2, { steps: 8 });
    await expect(page.locator(".page-sidebar-ghost")).toHaveText("Release to open in a new tab");
    await expect(page.locator("#menubar-row")).toHaveClass(/tab-drop-target/);
    await page.mouse.up();
    await expect(page.locator(".side-tab[data-tab]")).toHaveCount(2);
    await expect(page.locator("#menubar-row")).not.toHaveClass(/tab-drop-target/);
    await expect(page.locator(".side-tab.active")).toContainText("(page 1)");
  });
});

test.describe("motion", () => {
  test.use({ reducedMotion: "no-preference" });
  test("opening screen dots follow the mouse", async ({ page }) => {
    await start(page);
    for (let i = 0; i < 20; i++) {
      await page.mouse.move(200 + i * 30, 300 + (i % 5) * 40);
      await settle(page, 60);
    }
    await page.mouse.click(640, 430);
    await settle(page, 1500);
    await page.setViewportSize({ width: 900, height: 700 });
    await settle(page, 500);
  });
});

test.describe("annotations", () => {
  test("notes, highlights, stamps and text boxes", async ({ page }) => {
    await start(page, { doc: true });
    await page.click("[data-mode=annotate]");
    const box = await pageBox(page);

    await tryClick(page.locator("[data-group=note]"));
    await page.mouse.click(box.x + 120, box.y + 140);
    await settle(page, 300);
    await page.keyboard.type("A sticky note");
    await page.mouse.click(box.x + 10, box.y + box.height - 10);
    await settle(page, 300);
    await page.mouse.dblclick(box.x + 125, box.y + 145);
    await settle(page, 300);
    await page.keyboard.type(" edited");
    await page.keyboard.press("Escape");
    await drag(page, [box.x + 125, box.y + 145], [box.x + 180, box.y + 200]);

    await tryClick(page.locator("[data-group=text]"));
    await page.mouse.click(box.x + 100, box.y + 300);
    await settle(page, 300);
    await page.keyboard.type("Some longer text that wraps");
    await page.keyboard.press("Enter");
    await page.keyboard.type("second line");
    await page.mouse.click(box.x + 10, box.y + box.height - 10);
    await settle(page, 300);
    await page.mouse.click(box.x + 110, box.y + 305);
    await settle(page, 200);
    await poke(page, ".studio-panel");
    await page.mouse.dblclick(box.x + 110, box.y + 305);
    await page.keyboard.type("!");
    await page.keyboard.press("Escape");

    await tryClick(page.locator("[data-group=highlight]"));
    const spans = await visible(page, "#viewer-scroll .page-text-layer span");
    for (const span of spans.slice(0, 3)) {
      const b = await span.boundingBox({ timeout: 1000 }).catch(() => null);
      if (b) await drag(page, [b.x + 1, b.y + b.height / 2], [b.x + b.width - 1, b.y + b.height / 2]);
      await settle(page, 200);
    }
    await drag(page, [box.x + 50, box.y + 450], [box.x + 300, box.y + 470]);
    await settle(page, 200);
    await page.mouse.click(box.x + 150, box.y + 460);
    await poke(page, ".studio-panel, [class*=popover]");
    await page.keyboard.press("Delete");

    await page.click("[data-mode=edit]");
    await tryClick(page.locator("[data-group=stamp]"));
    for (const [g, dx] of [["check", 60], ["cross", 120]] as const) {
      await tryClick(page.locator(`[data-mark=${g}]`));
      await page.mouse.click(box.x + dx, box.y + 560);
      await settle(page, 200);
      await page.mouse.click(box.x + dx, box.y + 560);
      await drag(page, [box.x + dx, box.y + 560], [box.x + dx + 30, box.y + 600]);
      await poke(page, ".studio-panel");
    }
    await tryClick(page.locator("[data-group=image]"));
    await settle(page, 500);
    await page.mouse.click(box.x + 250, box.y + 250);
    await settle(page, 500);
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Control+c");
    await page.keyboard.press("Control+v");
    await settle(page, 300);
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+y");
  });
  test("copy, paste and duplicate annotations", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await start(page, { doc: true });
    await page.click("[data-mode=annotate]");
    const rows = page.locator(".studio-ann");

    await tryClick(page.locator("[data-group=note]"));
    await settle(page, 250);
    const box = await pageBox(page);
    await page.mouse.click(box.x + 120, box.y + 140);
    await settle(page, 300);
    await page.keyboard.type("Copy me");
    await page.mouse.click(box.x + 10, box.y + box.height - 10);
    await settle(page, 300);
    await expect(rows).toHaveCount(1);

    const placed = await pageBox(page);
    await page.mouse.click(placed.x + 125, placed.y + 145);
    await settle(page, 200);
    await page.keyboard.press("Control+d");
    await expect(rows).toHaveCount(2);

    await page.keyboard.press("Control+c");
    await settle(page, 200);
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("Copy me");
    await page.keyboard.press("Control+v");
    await expect(rows).toHaveCount(3);
    await page.keyboard.press("Control+v");
    await expect(rows).toHaveCount(4);

    await page.keyboard.press("Control+z");
    await expect(rows).toHaveCount(3);

    await page.evaluate(() => navigator.clipboard.writeText("copied elsewhere"));
    await page.keyboard.press("Control+v");
    await settle(page, 300);
    await expect(rows).toHaveCount(3);
  });
});

test.describe("going to a page", () => {
  test("a window that changes size on the way still ends at the page", async ({ page }) => {
    await start(page, { doc: true });
    await settle(page, 1000);
    const scroller = page.locator("#viewer-scroll");
    const distanceTo = (n: number) => scroller.evaluate((el, n) => {
      const target = el.querySelectorAll(".page-wrapper")[n - 1]!;
      const left = el.scrollHeight - el.clientHeight - el.scrollTop;
      return Math.min(Math.abs(target.getBoundingClientRect().top - el.getBoundingClientRect().top), Math.abs(left));
    }, n);
    expect(await distanceTo(4)).toBeGreaterThan(500);
    await scroller.evaluate((el) => {
      const from = el.scrollTop;
      const shrink = () => {
        if (el.scrollTop === from) return;
        el.removeEventListener("scroll", shrink);
        el.style.maxWidth = `${el.clientWidth - 200}px`;
      };
      el.addEventListener("scroll", shrink);
    });
    await page.locator("#page-sidebar .page-nav-input").fill("4");
    await page.keyboard.press("Enter");
    await expect.poll(() => scroller.evaluate((el) => el.style.maxWidth)).not.toBe("");
    await settle(page, 1500);
    expect(await distanceTo(4)).toBeLessThan(2);
  });
});
