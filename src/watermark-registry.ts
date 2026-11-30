const REGISTRY_STORAGE = "ezreader.watermarkCopies";
const REGISTRY_LIMIT = 2000;

export interface CopyRecord {
  fingerprint: string;
  code: string | null;
  text: string;
  date: string | null;
  pages: number[];
  file: string;
  madeAt: string;
}

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;

function isRecord(r: unknown): r is CopyRecord {
  const o = r as CopyRecord;
  return !!o && typeof o.fingerprint === "string" && typeof o.text === "string" && Array.isArray(o.pages) && typeof o.file === "string";
}

export class CopyRegistry {
  constructor(private storage: Storage = localStorage) {}

  list(): CopyRecord[] {
    try {
      const raw = JSON.parse(this.storage.getItem(REGISTRY_STORAGE) ?? "[]") as unknown;
      return Array.isArray(raw) ? raw.filter(isRecord) : [];
    } catch {
      return [];
    }
  }

  add(record: CopyRecord): void {
    const all = [...this.list(), record].slice(-REGISTRY_LIMIT);
    try { this.storage.setItem(REGISTRY_STORAGE, JSON.stringify(all)); } catch {}
  }
}
