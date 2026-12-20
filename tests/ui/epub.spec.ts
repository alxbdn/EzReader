import type { Page } from "@playwright/test";
import { expect, start, test } from "./fixture";
import { settle } from "./helpers";
import { bigBook, layoutBook, testBook } from "./epub-file";
import { CHAPTER_DROP } from "../../src/epub-pages";

const calls = (page: Page) => page.evaluate(() => (window as unknown as { __EZ_CALLS__: string[] }).__EZ_CALLS__);
const BOOK = "/books/test.epub";
const reader = (page: Page) => page.locator("#epub-reader");
const frame = (page: Page) => page.frameLocator("#epub-reader .epub-frame");
const position = (page: Page) => reader(page).locator(".epub-position");
const zoomLabel = (page: Page) => reader(page).locator(".zoom-label");
const pageNumbers = async (page: Page) => {
  const m = /^(\d+)(?:–(\d+))? \/ (\d+)$/.exec((await position(page).textContent()) ?? "");
  if (!m) throw new Error("no position");
  return { first: Number(m[1]), last: Number(m[2] ?? m[1]), total: Number(m[3]) };
};

async function openBook(page: Page, storage: Record<string, string> = {}) {
  await page.addInitScript((entries) => { for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v); }, storage);
  await start(page, { stub: { startupFile: BOOK }, files: { "test.epub": testBook() } });
  await expect(reader(page)).toBeVisible();
  await expect(position(page)).toHaveText(/^\d+(–\d+)? \/ \d+$/);
}

test.describe("EPUB reader", () => {
  test("lays the book out as A4 pages and turns them", async ({ page }) => {
    await openBook(page);
    await expect(page).toHaveTitle(/Test Book/);
    const { total } = await pageNumbers(page);
    expect(total).toBeGreaterThan(3);
    await expect(position(page)).toHaveText(`1 / ${total}`);
    await expect(reader(page).locator(".page-nav-step").first()).toBeDisabled();
    const ratio = await reader(page).locator(".epub-sheet").evaluate((el) => el.clientHeight / el.clientWidth);
    expect(ratio).toBeCloseTo(297 / 210, 2);

    const next = reader(page).locator(".page-nav-step").last();
    await expect(next).toBeEnabled();
    await next.click({ timeout: 10_000 });
    await expect(position(page)).toHaveText(`2 / ${total}`);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("PageDown");
    await expect(position(page)).toHaveText(`4 / ${total}`);
    await page.keyboard.press("ArrowLeft");
    await expect(position(page)).toHaveText(`3 / ${total}`);
    await page.keyboard.press("End");
    await expect(position(page)).toHaveText(`${total} / ${total}`);
    await expect(reader(page).locator(".page-nav-step").last()).toBeDisabled();
    await expect(frame(page).getByText("End of chapter 3.")).toBeInViewport();
    await page.keyboard.press("Home");
    await expect(position(page)).toHaveText(`1 / ${total}`);
    await expect(frame(page).locator("h1").first()).toBeInViewport();

    await reader(page).locator(".epub-stage").hover();
    await page.mouse.wheel(0, 200);
    await expect(position(page)).toHaveText(`2 / ${total}`);
  });

  test("starts each main chapter on a new page", async ({ page }) => {
    await openBook(page);
    const tops = await frame(page).locator("h1").evaluateAll((hs) => hs.map((h) => {
      const r = h.getBoundingClientRect();
      return { x: (r.left + h.ownerDocument.defaultView!.scrollX) % 794, y: r.top };
    }));
    expect(tops).toHaveLength(3);
    for (const t of tops) expect(t.x).toBeCloseTo(76, 0);
  });

  test("jump from the table of contents and from links", async ({ page }) => {
    await openBook(page);
    const toc = reader(page).locator(".epub-toc");
    await expect(toc).toBeHidden();
    await reader(page).locator(".epub-bar-side .tb-square").click();
    await expect(toc).toBeVisible();
    await expect(toc.locator(".epub-toc-entry")).toHaveText(["One", "Two", "Two, later", "Three"]);
    await expect(toc.locator(".epub-toc-entry.current")).toHaveText("One");

    await toc.locator(".epub-toc-entry", { hasText: "Two, later" }).click();
    await expect(frame(page).locator("#later").nth(1)).toBeInViewport();
    await expect(toc.locator(".epub-toc-entry.current")).toHaveText("Two, later");

    await toc.locator(".epub-toc-entry", { hasText: "One" }).click();
    await expect(position(page)).toHaveText(/^1 \//);
    await frame(page).getByText("Jump to three").click();
    await expect(frame(page).getByText("Later in chapter 3")).toBeInViewport();
    await expect(toc.locator(".epub-toc-entry.current")).toHaveText("Three");

    await reader(page).locator(".epub-bar-side .tb-square").click();
    await expect(toc).toBeHidden();
    expect(await page.evaluate(() => localStorage.getItem("ezreader.epub.toc"))).toBe("0");
  });

  test("open outside links in the browser", async ({ page }) => {
    await openBook(page);
    await frame(page).getByText("Site").click();
    await expect.poll(async () => (await calls(page)).some((c) => c === "open_url")).toBe(true);
    await expect(position(page)).toHaveText(/^1 \//);
  });

  test("zoom the page: fit by default, 1:1 is a real A4 sheet", async ({ page }) => {
    await openBook(page);
    const fit = await zoomLabel(page).textContent();
    expect(Number.parseInt(fit ?? "", 10)).toBeLessThan(100);
    await reader(page).locator(".tb-real").click();
    await expect(zoomLabel(page)).toHaveText("100 %");
    await expect.poll(() => reader(page).locator(".epub-sheet").evaluate((el) => el.clientWidth)).toBe(794);
    await page.keyboard.press("Control+=");
    await expect(zoomLabel(page)).toHaveText("110 %");
    await page.keyboard.press("Control+-");
    await page.keyboard.press("Control+-");
    await expect(zoomLabel(page)).toHaveText("90 %");
    expect(await page.evaluate(() => localStorage.getItem("ezreader.epub.zoom"))).toBe("0.9");
    await page.keyboard.press("Control+0");
    await expect(zoomLabel(page)).toHaveText(fit!);
    expect(await page.evaluate(() => localStorage.getItem("ezreader.epub.zoom"))).toBe("fit");
  });

  test("show two pages side by side, from the bar and the View menu", async ({ page }) => {
    await openBook(page);
    const pages = reader(page).locator(".tb-pages");
    await pages.click();
    await expect(pages).toHaveAttribute("data-cols", "2-odd");
    await expect(position(page)).toHaveText(/^1–2 \//);
    await page.keyboard.press("ArrowRight");
    await expect(position(page)).toHaveText(/^3–4 \//);
    await pages.click();
    await expect(pages).toHaveAttribute("data-cols", "2-even");
    await expect(position(page)).toHaveText(/^(2–3|4–5) \//);
    expect(await page.evaluate(() => localStorage.getItem("ezreader.epub.spread"))).toBe("2-even");

    await page.locator('.menubar-item[data-menu-id="view"]').click();
    const onePage = page.locator(".menu-entry", { hasText: "One page per row" });
    await expect(onePage).toBeEnabled();
    await onePage.click();
    await expect(pages).toHaveAttribute("data-cols", "1");
    await page.locator('.menubar-item[data-menu-id="view"]').click();
    await expect(page.locator(".menu-entry", { hasText: "Fit to width" })).toBeDisabled();
    await page.locator(".menu-entry", { hasText: "Dark theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  });

  test("bookmark a page, find it again and remove it", async ({ page }) => {
    await openBook(page);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    const mark = reader(page).locator(".epub-mark");
    await expect(mark).toHaveAttribute("aria-pressed", "false");
    await mark.click();
    await expect(mark).toHaveAttribute("aria-pressed", "true");
    await expect(reader(page).locator(".epub-ribbon")).toHaveCount(1);
    await expect(page.locator(".toast")).toHaveText("Page 3 bookmarked.");
    await expect.poll(() => page.evaluate((k) => localStorage.getItem(k), `ezreader.epub.marks:${BOOK}`)).toMatch(/^\["\d+:/);

    await page.keyboard.press("Home");
    await expect(reader(page).locator(".epub-ribbon")).toHaveCount(0);
    await reader(page).locator(".epub-bar-side .tb-square").click();
    const row = reader(page).locator(".epub-mark-row");
    await expect(row).toHaveCount(1);
    await expect(row.locator(".epub-mark-page")).toHaveText("3");
    await row.click();
    await expect(position(page)).toHaveText(/^3 \//);
    await expect(row).toHaveClass(/current/);

    await page.keyboard.press("Control+b");
    await expect(page.locator(".toast")).toHaveText("Bookmark removed.");
    await expect(reader(page).locator(".epub-ribbon")).toHaveCount(0);
    await expect(row).toHaveCount(0);
  });

  test("search the whole book", async ({ page }) => {
    await openBook(page);
    await page.keyboard.press("Control+f");
    const input = reader(page).locator(".search-pill-input");
    await expect(input).toBeFocused();
    await expect(input).toHaveAttribute("placeholder", "Search in the book…");
    await input.fill("later in chapter");
    await expect(reader(page).locator(".search-pill-status")).toHaveText("1 / 3");
    await expect(frame(page).getByText("Later in chapter 1")).toBeInViewport();
    await input.press("Enter");
    await expect(reader(page).locator(".search-pill-status")).toHaveText("2 / 3");
    await expect(frame(page).getByText("Later in chapter 2")).toBeInViewport();
    await input.fill("nothing like this");
    await expect(reader(page).locator(".search-pill-status")).toHaveText("No results");
  });

  test("clean formatting justifies the text, and pages stay white in the dark theme", async ({ page }) => {
    await openBook(page);
    const clean = reader(page).locator(".epub-clean");
    await expect(clean).toHaveText("Aa");
    await clean.click();
    await expect(clean).toHaveAttribute("aria-pressed", "true");
    expect(await page.evaluate(() => localStorage.getItem("ezreader.epub.clean"))).toBe("1");
    await expect.poll(() => frame(page).locator("p").first().evaluate((p) => getComputedStyle(p).textAlign)).toBe("justify");

    await reader(page).locator(".theme-switch").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    expect(await frame(page).locator("html").evaluate((h) => getComputedStyle(h).backgroundColor)).toBe("rgb(255, 255, 255)");
  });

  test("dim the page with the same brightness as PDFs", async ({ page }) => {
    await openBook(page);
    await reader(page).locator(".brightness-wrap .icon-btn").click();
    const range = reader(page).locator(".brightness-pop .settings-range");
    await range.fill("70");
    await range.dispatchEvent("change");
    await expect(page.locator("html")).toHaveClass(/dim-pages/);
    await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue("--page-brightness"))).toBe("0.7");
  });

  test("show the book info", async ({ page }) => {
    await openBook(page);
    await reader(page).locator(".epub-actions .icon-btn").last().click();
    const info = page.locator(".info-panel");
    await expect(info).toBeVisible();
    await expect(info.locator("dd").first()).toHaveText("test.epub");
    await expect(info).toContainText("Test Book");
  });

  test("stress: a book of 600 tiny files and one huge file", async ({ page }) => {
    test.setTimeout(180_000);
    await page.addInitScript(() => { localStorage.setItem("ezreader.epub.toc", "1"); });
    const began = Date.now();
    await start(page, { stub: { startupFile: "/books/big.epub" }, files: { "big.epub": bigBook() } });
    await expect(position(page)).toHaveText(/^1 \/ \d+$/, { timeout: 90_000 });
    const opened = Date.now() - began;
    const { total } = await pageNumbers(page);
    expect(total).toBeGreaterThan(100);
    expect(total).toBeLessThan(600);
    expect(opened).toBeLessThan(90_000);

    for (let i = 0; i < 60; i++) await page.keyboard.press("ArrowRight");
    await expect(position(page)).toHaveText(`61 / ${total}`);
    await page.keyboard.press("End");
    await expect(frame(page).getByText("Last line of the book.")).toBeInViewport();
    await page.keyboard.press("Home");
    await expect(position(page)).toHaveText(`1 / ${total}`);

    await reader(page).locator(".epub-toc-entry", { hasText: "Huge" }).click();
    const huge = (await pageNumbers(page)).first;
    expect(huge).toBeGreaterThan(5);
    await reader(page).locator(".tb-pages").click();
    await expect(position(page)).toHaveText(new RegExp(`(^|\u2013)${huge}( |\u2013)|^${huge - 1}\u2013${huge} `));
    const pillRect = await position(page).evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { height: r.height, lines: el.getClientRects().length };
    });
    expect(pillRect.lines).toBe(1);
    expect(pillRect.height).toBeLessThanOrEqual(28);

    await page.keyboard.press("Control+f");
    await reader(page).locator(".search-pill-input").fill("needle");
    const status = reader(page).locator(".search-pill-status");
    await expect(status).toHaveText("601 / 1000", { timeout: 30_000 });
    await expect(frame(page).getByText("Line 0 of the huge chapter, needle.")).toBeInViewport();
    await page.keyboard.press("Home");
    await reader(page).locator(".search-pill-input").fill("needle word");
    await expect(status).toHaveText("1 / 600");
    await reader(page).locator(".search-pill-input").press("Shift+Enter");
    await expect(status).toHaveText("600 / 600");
    await expect(frame(page).getByText("Short section 599 with a common needle word.")).toBeInViewport();

    for (let i = 0; i < 20; i++) await page.keyboard.press("Control+b");
    await expect(reader(page).locator(".epub-mark-row")).toHaveCount(0);
  });

  test("pages a web page whose own style lays the body out as a flex box", async ({ page }) => {
    const parts = Array.from({ length: 6 }, (_, c) => `<h1>Part ${c + 1}</h1>${"<p>Lorem ipsum dolor sit amet, consectetur adipiscing elit. </p>".repeat(40)}`).join("");
    const html = `<!doctype html><html lang="en"><head><title>Web page</title><style>body{display:flex;flex-direction:column}</style></head><body>${parts}<p>The end of the web page.</p></body></html>`;
    await start(page, { stub: { startupFile: "/books/page.html" }, files: { "page.html": Buffer.from(html) } });
    await expect(position(page)).toHaveText(/^\d+ \/ \d+$/);
    expect((await pageNumbers(page)).total).toBeGreaterThan(3);
    await page.keyboard.press("End");
    await expect(frame(page).getByText("The end of the web page.")).toBeInViewport();
  });

  test("start chapters at the top, move low headings and fit recipes on their page", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("ezreader.epub.spread", "2-odd"));
    await start(page, { stub: { startupFile: "/books/layout.epub" }, files: { "layout.epub": layoutBook() } });
    await expect(position(page)).toHaveText(/^\d+–\d+ \/ \d+$/);
    const at = (sel: string) => frame(page).locator(sel).evaluate((el) => {
      const rects = el.getClientRects();
      const first = rects[0]!, last = rects[rects.length - 1]!;
      const slot = (r: DOMRect) => Math.floor((r.left + el.ownerDocument.defaultView!.scrollX + 1) / 794);
      return { slot: slot(first), lastSlot: slot(last), top: Math.round(first.top - 76), cls: el.className };
    });
    await expect.poll(async () => (await at("#title")).top).toBe(CHAPTER_DROP);
    const low = await at("#low");
    expect(low.cls).toContain("ez-push");
    expect(low.top).toBe(0);
    expect(low.slot).toBe((await at("#title")).slot + 1);
    const kept = await at("#kept");
    expect(kept.cls).not.toContain("ez-push");
    expect(kept.top).toBeGreaterThan(700);

    const fits = await at("#fits");
    expect(fits.cls).toContain("ez-fit");
    expect((await at("#fits-end")).lastSlot).toBe(fits.slot);
    const spills = await at("#spills");
    expect(spills.cls).not.toContain("ez-fit");
    expect((await at("#spills-end")).lastSlot).toBeGreaterThan(spills.slot);
    const rows = await frame(page).locator(".ez-row").evaluateAll((rs) => rs.map((r) => {
      const tops = Array.from(r.children).map((t) => Math.round(t.getBoundingClientRect().top));
      return { id: r.parentElement!.id, perRow: (r as HTMLElement).dataset["perRow"] ?? "", lines: new Set(tops).size, zoom: (r.firstElementChild as HTMLElement).style.getPropertyValue("--ez-cell") };
    }));
    expect(rows).toEqual([
      { id: "w30", perRow: "3", lines: 1, zoom: "" },
      { id: "w45", perRow: "2", lines: 2, zoom: "" },
      { id: "w53", perRow: "2", lines: 2, zoom: "0.92" },
      { id: "w70", perRow: "", lines: 3, zoom: "" },
    ]);
    for (const photo of await frame(page).locator(".ez-leadpic").evaluateAll((ps) => ps.map((p) => Math.floor((p.getClientRects()[0]!.left + p.ownerDocument.defaultView!.scrollX + 1) / 794)))) {
      expect(photo % 2).toBe(0);
    }

    const floated = await frame(page).locator("#narrow-table").evaluate((t) => {
      const p = t.ownerDocument.querySelector("#ing-first")!;
      const tr = t.getBoundingClientRect();
      const pr = p.getBoundingClientRect();
      return { cls: t.className, tableLeft: tr.left, tableTop: tr.top, textLeft: pr.left, textTop: pr.top };
    });
    expect(floated.cls).toContain("ez-float");
    expect(floated.tableLeft).toBeGreaterThan(floated.textLeft + 200);
    expect(Math.abs(floated.tableTop - floated.textTop)).toBeLessThan(20);

    const wrapped = await frame(page).locator("#wrapped-box").evaluate((b) => {
      const p = b.ownerDocument.querySelector("#wrapped-ing")!;
      const br = b.getBoundingClientRect();
      const pr = p.getBoundingClientRect();
      return { cls: b.className, boxLeft: br.left, boxTop: br.top, textLeft: pr.left, textTop: pr.top };
    });
    expect(wrapped.cls).toContain("ez-float");
    expect(wrapped.cls).toContain("ez-float-wrap");
    expect(wrapped.boxLeft).toBeGreaterThan(wrapped.textLeft + 200);
    expect(Math.abs(wrapped.boxTop - wrapped.textTop)).toBeLessThan(20);

    const wide = await frame(page).locator("#wide-table").evaluate((t) => {
      const p = t.ownerDocument.querySelector("#wide-after")!;
      return { cls: t.className, tableBottom: t.getBoundingClientRect().bottom, textTop: p.getBoundingClientRect().top };
    });
    expect(wide.cls).not.toContain("ez-float");
    expect(wide.textTop).toBeGreaterThanOrEqual(wide.tableBottom - 1);

    const bars = await frame(page).locator("#bar-split").evaluate((split) => {
      const d = split.ownerDocument;
      const gapOf = (barSel: string, textSel: string) => {
        const bar = d.querySelector(barSel)!;
        const txt = d.querySelector(textSel)!;
        const bcs = d.defaultView!.getComputedStyle(bar);
        const tcs = d.defaultView!.getComputedStyle(txt);
        const edge = bar.getBoundingClientRect().left + (parseFloat(bcs.borderLeftWidth) || 0);
        return Math.round(txt.getBoundingClientRect().left + (parseFloat(tcs.borderLeftWidth) || 0) + (parseFloat(tcs.paddingLeft) || 0) - edge);
      };
      return {
        splitHeading: gapOf("#bar-split", "#bar-heading"),
        splitBody: gapOf("#bar-split", "#bar-body"),
        nestedHeading: gapOf("#bar-nested", "#nested-heading"),
        nestedBody: gapOf("#bar-nested", "#nested-body"),
        nestedInnerBorder: d.defaultView!.getComputedStyle(d.querySelector("#nested-body")!).borderLeftWidth,
        sibHeading: gapOf("#sib-heading", "#sib-heading"),
        sibBody: gapOf("#sib-body", "#sib-body"),
        plain: gapOf("#bar-plain", "#bar-plain-p"),
      };
    });
    expect(bars.splitHeading).toBe(bars.splitBody);
    expect(bars.splitHeading).toBeGreaterThanOrEqual(16);
    expect(bars.nestedHeading).toBe(bars.nestedBody);
    expect(bars.nestedInnerBorder).toBe("0px");
    expect(bars.sibHeading).toBe(bars.sibBody);
    expect(bars.sibHeading).toBeGreaterThanOrEqual(18);
    expect(bars.plain).toBeGreaterThanOrEqual(12);
  });

  test("reopen the book where reading stopped", async ({ page }) => {
    await openBook(page, { [`ezreader.epub.pos:${BOOK}`]: "2:0.0000", "ezreader.epub.zoom": "1.25", "ezreader.epub.toc": "1" });
    await expect(frame(page).locator("h1", { hasText: "Chapter 3" })).toBeInViewport();
    await expect(zoomLabel(page)).toHaveText("125 %");
    await expect(reader(page).locator(".epub-toc")).toBeVisible();
    await page.keyboard.press("Home");
    await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), `ezreader.epub.pos:${BOOK}`)).toBe("0:0.0000");

    await page.keyboard.press("Control+w");
    await expect(reader(page)).toBeHidden();
    await expect(page.locator("#welcome-screen")).toBeVisible();
    await settle(page, 200);
  });
});
