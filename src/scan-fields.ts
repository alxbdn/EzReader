import type { PDFPageProxy } from "pdfjs-dist";
import { type Found, placesOn } from "./flat-form";
import { hasRealText } from "./live-text";
import type { FlatPlace } from "./models";
import type { OcrResult } from "./ocr-modal";
import { drawingsOn } from "./page-drawings";
import { SCAN_LONG_SIDE, readFrom } from "./scan-form";
import type { Picture } from "./scan-rules";

interface Pixels extends Picture {
  data: Uint8ClampedArray;
}

const DOTS_PER_POINT = 2;
const OVERSAMPLING = 2;
const COVERS_PAGE = 0.7;

export interface ScanJob {
  picture: Pixels;
  read: OcrResult;
}

async function isPicture(page: PDFPageProxy): Promise<boolean> {
  const { width, height, transform } = page.getViewport({ scale: 1, rotation: page.rotate });
  const covered = (await drawingsOn(page, transform)).filter((d) => d.picture)
    .reduce((sum, d) => sum + Math.max(0, Math.min(width, d.right) - Math.max(0, d.x)) * Math.max(0, Math.min(height, d.bottom) - Math.max(0, d.y)), 0);
  return covered >= width * height * COVERS_PAGE;
}

function blankCanvas(width: number, height: number): CanvasRenderingContext2D {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.fillStyle = "#fff";
  context.fillRect(0, 0, width, height);
  return context;
}

async function pictureOf(page: PDFPageProxy): Promise<Pixels> {
  const unit = page.getViewport({ scale: 1, rotation: page.rotate });
  const scale = (SCAN_LONG_SIDE * DOTS_PER_POINT) / Math.max(unit.width, unit.height);
  const viewport = page.getViewport({ scale: scale * OVERSAMPLING, rotation: page.rotate });
  const width = Math.round(unit.width * scale), height = Math.round(unit.height * scale);
  const large = blankCanvas(width * OVERSAMPLING, height * OVERSAMPLING).canvas, small = blankCanvas(width, height);
  await page.render({ canvas: large, viewport, annotationMode: 0 }).promise;
  small.drawImage(large, 0, 0, width, height);
  const { data } = small.getImageData(0, 0, width, height);
  for (const canvas of [large, small.canvas]) canvas.width = canvas.height = 0;
  return { data, width, height };
}

function inWorker(job: ScanJob): Promise<Found[]> {
  const worker = new Worker(new URL("./scan-worker.ts", import.meta.url), { type: "module" });
  return new Promise<Found[]>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<Found[]>) => resolve(data);
    worker.onerror = (event) => reject(new Error(event.message));
    worker.postMessage(job, [job.picture.data.buffer as ArrayBuffer]);
  }).finally(() => worker.terminate());
}

export async function findScanFields(page: PDFPageProxy, items: readonly unknown[], recognize: () => Promise<OcrResult | null>): Promise<FlatPlace[] | null> {
  if (items.length > 0 && !await isPicture(page)) return [];
  const viewport = page.getViewport({ scale: 1, rotation: page.rotate });
  const read = hasRealText(items) ? readFrom(items, viewport) : await recognize();
  if (!read) return null;
  if (read.lines.length === 0) return [];
  const { width, height } = viewport, long = Math.max(width, height);
  const found = await inWorker({ picture: await pictureOf(page), read });
  return placesOn(page, found.map((field) => ({
    ...field,
    box: { x: field.box.x * width, right: field.box.right * width, y: field.box.y * height, bottom: field.box.bottom * height },
    size: field.size * long,
  })));
}
