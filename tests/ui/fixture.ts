import { test as base, expect, type Page } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { IpcStubAnswers } from "../../src/tauri-bridge";

const root = join(import.meta.dirname, "..", "..");
const stub = readFileSync(join(root, "tests", "visual", "tauri-stub.js"), "utf8");
export const DOC = "pdf14-mixed-sizes-rotated.pdf";
const RAW = join(import.meta.dirname, "raw");
const CORPUS = join(root, "src-tauri", "tests", "corpus");

export const test = base.extend<{ coverage: void }>({
  coverage: [
    async ({ page, browserName }, use, info) => {
      if (browserName !== "chromium") return use();
      await page.coverage.startJSCoverage({ resetOnNavigation: false });
      await use();
      const entries = (await page.coverage.stopJSCoverage()).filter((e) => new URL(e.url).pathname.startsWith("/src/"));
      mkdirSync(RAW, { recursive: true });
      writeFileSync(join(RAW, `${info.testId}.json`), JSON.stringify(entries));
    },
    { auto: true },
  ],
});
export { expect };

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAEklEQVR4nGP4z8DwHxkzkC4AADxAH+HggXe0AAAAAElFTkSuQmCC";

function answers(png: string) {
  const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
  const base = internals.invoke.bind(internals);
  let opened = 0;
  const docs = ["unicode-links-outlines.pdf", "form-acroform.pdf", "encrypted-aes-256.pdf", "foreign-annotations.pdf", "scanned-jpeg.pdf"];
  const next = () => `/docs/${docs[opened++ % docs.length]}`;
  const extra: IpcStubAnswers = {
    open_pages_dialog: () => [next()],
    open_document_dialog: next,
    open_documents_dialog: () => [next()],
    open_image_dialog: () => "/pics/stamp.png",
    open_stamp_dialog: () => "/pics/recu.svg",
    load_svg: () => btoa('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><circle cx="100" cy="100" r="80" fill="none" stroke="#1d4ed8" stroke-width="12"/></svg>'),
    open_images_dialog: () => ["/pics/a.png", "/pics/b.png"],
    load_picture: () => ({ data: png, width: 4, height: 4 }),
    save_pdf_dialog: () => "/docs/saved.pdf",
    save_as_dialog: ({ suggested, format }) => (format === "mp3" ? `/docs/${suggested}` : "/docs/saved.pdf"),
    pick_directory_dialog: () => "/out",
    list_printers: () => ({ printers: ["Office printer"], defaultPrinter: "Office printer" }),
    estimate_compression: () => ({ originalBytes: 1500000, losslessBytes: 900000, balancedBytes: 600000, maximumBytes: 300000 }),
    compress_pdf: () => ({ originalBytes: 1500000, compressedBytes: 500000, reachedTarget: true }),
    ocr_image: () => (window as unknown as { __EZ_STUB__?: { recognized?: unknown } }).__EZ_STUB__?.recognized ?? ({ text: "Hello", lines: [{ text: "Hello", words: [{ text: "Hello", x: 0, y: 0, w: 10, h: 2 }] }], language: "en-US" }),
    convert_text: () => undefined,
    extract_pages_to_temp: () => "/tmp/doc (page 1).pdf",
    move_tab: () => "window",
    split_pdf: () => ["/out/a.pdf", "/out/b.pdf"],
  };
  internals.invoke = async (cmd, args) => {
    if (cmd === "plugin:event|listen") {
      const { event, handler } = args as { event: string; handler: number };
      const all = ((window as unknown as { __EZ_LISTENERS__?: Record<string, number[]> }).__EZ_LISTENERS__ ??= {});
      (all[event] ??= []).push(handler);
    }
    if (cmd === "save_annotated_pdf") (window as unknown as { __EZ_SAVED__: unknown }).__EZ_SAVED__ = (args as { annotations: unknown }).annotations;
    if (cmd === "save_annotated_pdf") (window as unknown as { __EZ_SAVED_FIELDS__: unknown }).__EZ_SAVED_FIELDS__ = (args as { formFields: unknown }).formFields;
    const handler = (extra as Record<string, (a?: unknown) => unknown>)[cmd];
    if (!handler) return base(cmd, args);
    (window as unknown as { __EZ_CALLS__: string[] }).__EZ_CALLS__.push(cmd);
    return handler(args);
  };
}

export async function start(page: Page, { doc = false, stub: extra = {}, files = {} }: { doc?: boolean; stub?: object; files?: Record<string, Buffer> } = {}) {
  await page.route("**/__fixtures__/*", (route) => {
    const name = decodeURIComponent(new URL(route.request().url()).pathname.split("/").pop() ?? "");
    const given = files[name] ?? (name.endsWith("current.pdf") ? Object.values(files)[0] : undefined);
    if (given) return route.fulfill({ body: given, contentType: "application/octet-stream" });
    const file = existsSync(join(CORPUS, name)) ? name : DOC;
    return route.fulfill({ body: readFileSync(join(CORPUS, file)), contentType: "application/pdf" });
  });
  const opts = { ...(doc ? { startupFile: `/docs/${DOC}`, pages: 4 } : {}), ...extra };
  await page.addInitScript(`window.__EZ_STUB__ = ${JSON.stringify(opts)};`);
  await page.addInitScript(stub);
  await page.addInitScript(`(${answers.toString()})(${JSON.stringify(PNG)})`);
  await page.goto("/");
  await expect(page.locator(".menubar-item").first()).toBeVisible();
  if (doc) await expect(page.locator("#viewer-scroll .page-wrapper")).toHaveCount(4);
}
