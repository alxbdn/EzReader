import type { Locator, Page } from "@playwright/test";

export const toolBar = (page: Page) => page.locator("#context-toolbar");

export async function settle(page: Page, ms = 250) {
  await page.waitForTimeout(ms);
}

export async function dismiss(page: Page) {
  for (let i = 0; i < 3; i++) await page.keyboard.press("Escape");
  await page.evaluate(() => {
    for (const step of [".tour-choice", ".tour-next", ".tour-skip"]) document.querySelector<HTMLButtonElement>(step)?.click();
    for (const m of document.querySelectorAll(".modal-backdrop:not(.hidden)")) {
      const close = m.querySelector<HTMLButtonElement>("[id$=close-btn], [id$=cancel-btn], .modal-header .icon-btn, .btn:not(.btn-primary)");
      close?.click();
    }
  });
  await settle(page, 100);
}

export async function tryClick(target: Locator, opts: { button?: "left" | "right" } = {}) {
  try {
    await target.click({ timeout: 600, ...opts });
    return true;
  } catch {
    return false;
  }
}

export async function waitForStillPage(page: Page) {
  await page.evaluate(() => new Promise<void>((done) => {
    const look = () => [...document.querySelectorAll("#viewer-scroll .page-wrapper")].map((el) => {
      const r = el.getBoundingClientRect();
      return [r.x, r.y, r.width, r.height, el.querySelectorAll("canvas").length].join();
    }).join(";");
    let last = look(), since = performance.now(), frames = 0;
    const frame = () => {
      const now = look();
      if (now !== last) { last = now; since = performance.now(); frames = 0; }
      if (++frames > 20 && performance.now() - since >= 400) done();
      else requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }));
}

export async function pageBox(page: Page, n = 0) {
  await waitForStillPage(page);
  const box = await page.locator("#viewer-scroll .page-wrapper").nth(n).boundingBox({ timeout: 2000 });
  if (!box) throw new Error("page not visible");
  return box;
}

export async function drag(page: Page, from: [number, number], to: [number, number]) {
  await page.mouse.move(...from);
  await page.mouse.down();
  for (let i = 1; i <= 5; i++) await page.mouse.move(from[0] + ((to[0] - from[0]) * i) / 5, from[1] + ((to[1] - from[1]) * i) / 5);
  await page.mouse.up();
}

export async function emit(page: Page, event: string, payload: unknown) {
  await page.evaluate(({ event, payload }) => {
    const w = window as unknown as { __EZ_LISTENERS__?: Record<string, number[]>; __TAURI_INTERNALS__: { runCallback: (id: number, data: unknown) => void } };
    for (const id of w.__EZ_LISTENERS__?.[event] ?? []) w.__TAURI_INTERNALS__.runCallback(id, { event, id, payload });
  }, { event, payload });
}

export async function calls(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __EZ_CALLS__: string[] }).__EZ_CALLS__);
}

export async function overflowing(page: Page, items: string): Promise<string[]> {
  await page.addStyleTag({ content: "* { transition: none !important; }" });
  const cut: string[] = [];
  for (let width = 1200; width >= 720; width -= 8) {
    await page.setViewportSize({ width, height: 860 });
    await settle(page, 30);
    const over = await page.evaluate((items) => {
      const boxes = [...document.querySelectorAll(items)].map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0).sort((a, b) => a.left - b.left);
      const overlaps = boxes.slice(1).map((r, i) => boxes[i]!.right - r.left);
      return Math.max(boxes[boxes.length - 1]!.right - (innerWidth - 10), ...overlaps);
    }, items);
    if (over > 1) cut.push(`${width}: ${over}`);
  }
  return cut;
}

export async function textUnderMark(page: Page, frame: string, mark: "sentence" | "word"): Promise<string | null> {
  return page.evaluate(({ frame, mark }) => {
    const doc = document.querySelector<HTMLIFrameElement>(frame)!.contentDocument!;
    const marks = [...doc.querySelectorAll(mark === "word" ? "ez-spoken > .word" : "ez-spoken > :not(.word)")].map((el) => el.getBoundingClientRect());
    if (marks.length === 0) return null;
    const under = (r: DOMRect) => marks.some((m) => r.width > 0 && (r.left + r.right) / 2 > m.left && (r.left + r.right) / 2 < m.right && (r.top + r.bottom) / 2 > m.top && (r.top + r.bottom) / 2 < m.bottom);
    const crosses = (r: DOMRect) => marks.some((m) => r.left < m.right && r.right > m.left && r.top < m.bottom && r.bottom > m.top);
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    const range = doc.createRange();
    let found = "";
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      range.selectNodeContents(node);
      if (!node.data.trim()) found += " ";
      if (![...range.getClientRects()].some(crosses)) continue;
      for (let i = 0; i < node.length; i++) {
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        if (/\s/.test(node.data[i]!) || under(range.getBoundingClientRect())) found += node.data[i];
      }
    }
    return found.replace(/\s+/g, " ").trim();
  }, { frame, mark });
}
