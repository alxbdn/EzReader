import { describe, expect, it } from "vitest";
import type { RenderedChunk } from "rolldown";
import viteConfig from "../../vite.config.ts?raw";
import { exposePdfWorkerHandler, WORKER_HANDLER_EXPORT } from "../pdf-worker-build";

type RenderChunk = (code: string, chunk: Partial<RenderedChunk>) => { code: string } | null;

const renderChunk = exposePdfWorkerHandler().renderChunk as unknown as RenderChunk;

describe("PDF.js worker entry", () => {
  it("re-exports WorkerMessageHandler so the main-thread fallback can load it", async () => {
    const entry = await import("../pdf-jpeg-worker");
    expect(typeof entry.WorkerMessageHandler.setup).toBe("function");
  });

  it("bundles the worker as an ES module with the handler export plugin", () => {
    expect(viteConfig).toMatch(/worker:\s*\{\s*format:\s*"es",\s*plugins:\s*\(\)\s*=>\s*\[exposePdfWorkerHandler\(\)\]/);
  });

  it("appends the handler export to the built worker entry only", () => {
    const built = renderChunk("self.x=1;", { isEntry: true, facadeModuleId: "C:\\app\\src\\pdf-jpeg-worker.ts" });
    expect(built?.code).toBe("self.x=1;" + WORKER_HANDLER_EXPORT);
    expect(renderChunk("a", { isEntry: false, facadeModuleId: "/app/src/pdf-jpeg-worker.ts" })).toBeNull();
    expect(renderChunk("a", { isEntry: true, facadeModuleId: "/app/src/main.ts" })).toBeNull();
    expect(renderChunk("a", { isEntry: true, facadeModuleId: null })).toBeNull();
  });

  it("exposes the handler that the pdf.js worker publishes on globalThis", async () => {
    const handler = { setup() {} };
    const source = `var WorkerMessageHandler = globalThis.__testHandler;globalThis.pdfjsWorker = { WorkerMessageHandler };${WORKER_HANDLER_EXPORT}`;
    (globalThis as { __testHandler?: unknown }).__testHandler = handler;
    try {
      const mod = await import(/* @vite-ignore */ `data:text/javascript,${encodeURIComponent(source)}`);
      expect(mod.WorkerMessageHandler).toBe(handler);
    } finally {
      delete (globalThis as { __testHandler?: unknown }).__testHandler;
      delete (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker;
    }
  });
});
