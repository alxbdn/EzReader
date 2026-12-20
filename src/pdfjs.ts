import type * as Pdfjs from "pdfjs-dist";
import workerUrl from "./pdf-jpeg-worker?worker&url";
import { warmPdfWorker } from "./pdf-worker";

export type PdfjsLib = typeof Pdfjs;

let loading: Promise<PdfjsLib> | null = null;

export function pdfjsLib(): Promise<PdfjsLib> {
  loading ??= import("pdfjs-dist").then((lib) => {
    lib.GlobalWorkerOptions.workerSrc = workerUrl;
    warmPdfWorker(lib);
    return lib;
  });
  return loading;
}
