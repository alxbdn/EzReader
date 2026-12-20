import type { Plugin } from "vite";

export const PDF_WORKER_ENTRY = "pdf-jpeg-worker.ts";

export const WORKER_HANDLER_EXPORT =
  "\nconst __ezPdfWorkerHandler = globalThis.pdfjsWorker.WorkerMessageHandler;\nexport { __ezPdfWorkerHandler as WorkerMessageHandler };\n";

export function exposePdfWorkerHandler(): Plugin {
  return {
    name: "expose-pdf-worker-handler",
    apply: "build",
    renderChunk(code, chunk) {
      const entry = chunk.facadeModuleId?.replace(/\\/g, "/") ?? "";
      if (!chunk.isEntry || !entry.endsWith(`/${PDF_WORKER_ENTRY}`)) return null;
      return { code: code + WORKER_HANDLER_EXPORT, map: null };
    },
  };
}
