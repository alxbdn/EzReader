import { copyScore, watermarkSeed, type DotReading } from "./watermark";
import type { CopyRecord } from "./watermark-registry";

export const MATCH_THRESHOLD = 7;

export interface CopyMatch {
  record: CopyRecord;
  page: number;
  score: number;
}

export function distinctCopies(records: CopyRecord[]): CopyRecord[] {
  const byCopy = new Map<string, CopyRecord>();
  for (const r of records) {
    const key = `${r.fingerprint}\u0000${r.code ?? ""}`;
    const known = byCopy.get(key);
    byCopy.set(key, known ? { ...r, pages: [...new Set([...known.pages, ...r.pages])].sort((a, b) => a - b) } : r);
  }
  return [...byCopy.values()].reverse();
}

export async function identifyCopy(
  readings: DotReading[],
  records: CopyRecord[],
  key: Uint8Array,
  onProgress?: (done: number, total: number) => void,
): Promise<CopyMatch | null> {
  const copies = distinctCopies(records);
  let best: CopyMatch | null = null;
  const consider = async (record: CopyRecord, page: number, reading: DotReading) => {
    const seed = await watermarkSeed(key, record.fingerprint, page, record.code);
    const score = copyScore(reading, seed.copy);
    if (!best || score > best.score) best = { record, page, score };
    return score >= MATCH_THRESHOLD;
  };

  for (const record of copies) {
    for (const [i, reading] of readings.entries()) {
      const page = record.pages[i];
      if (page !== undefined && await consider(record, page, reading)) return best;
    }
  }

  const total = copies.reduce((n, r) => n + r.pages.length, 0);
  let done = 0;
  for (const record of copies) {
    for (const page of record.pages) {
      for (const reading of readings) {
        if (await consider(record, page, reading)) return best;
      }
      onProgress?.(++done, total);
    }
  }
  const found = best as CopyMatch | null;
  return found && found.score >= MATCH_THRESHOLD ? found : null;
}
