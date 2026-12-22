import type { OcrResult } from "./ocr-modal";
import type { OcrPageLayer } from "./tauri-bridge";

export interface PageReader {
  picture(page: number): Promise<string>;
  recognize(picture: string): Promise<OcrResult>;
}

export interface ReadPages {
  layers: OcrPageLayer[];
  failure: unknown;
}

export async function readPages(pages: readonly number[], reader: PageReader): Promise<ReadPages> {
  const out: ReadPages = { layers: [], failure: null };
  for (const page of pages) {
    try {
      const found = await reader.recognize(await reader.picture(page));
      const words = found.lines.flatMap((line) => line.words);
      if (words.length > 0) out.layers.push({ page, words });
    } catch (err) {
      out.failure ??= err;
    }
  }
  return out;
}
