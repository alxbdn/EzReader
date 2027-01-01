export interface SavedStamp {
  id: string;
  name: string;
  dataUrl: string;
  ratio: number;
}

export const STAMP_NAME_MAX = 40;

export class StampStore {
  static readonly KEY = "ezreader-stamps";
  static readonly SIZES_KEY = "ezreader-stamp-sizes";
  static readonly MAX = 8;

  private stamps: SavedStamp[] = [];
  private sizesMm: Record<string, number> = {};

  constructor(private storage: Pick<Storage, "getItem" | "setItem"> = localStorage) {
    try {
      const raw = this.storage.getItem(StampStore.KEY);
      const list = raw ? JSON.parse(raw) as unknown : [];
      if (Array.isArray(list)) this.stamps = list.filter(isStamp);
    } catch {}
    try {
      const sizes = JSON.parse(this.storage.getItem(StampStore.SIZES_KEY) ?? "{}") as Record<string, unknown>;
      for (const [id, mm] of Object.entries(sizes)) if (typeof mm === "number" && mm > 0) this.sizesMm[id] = mm;
    } catch {}
  }

  getAll(): SavedStamp[] { return this.stamps.slice(); }

  get(id: string): SavedStamp | undefined { return this.stamps.find((s) => s.id === id); }

  get full(): boolean { return this.stamps.length >= StampStore.MAX; }

  add(name: string, dataUrl: string, ratio: number): SavedStamp | null {
    if (this.full) return null;
    const stamp: SavedStamp = { id: crypto.randomUUID(), name: name.trim().slice(0, STAMP_NAME_MAX), dataUrl, ratio };
    this.stamps.unshift(stamp);
    if (!this.save()) {
      this.stamps.shift();
      return null;
    }
    return stamp;
  }

  delete(id: string): void {
    this.stamps = this.stamps.filter((s) => s.id !== id);
    this.save();
    delete this.sizesMm[id];
    this.saveSizes();
  }

  get sizes(): Readonly<Record<string, number>> { return { ...this.sizesMm }; }

  setSize(id: string, mm: number): void {
    this.sizesMm[id] = mm;
    this.saveSizes();
  }

  private saveSizes(): void {
    try { this.storage.setItem(StampStore.SIZES_KEY, JSON.stringify(this.sizesMm)); } catch {}
  }

  private save(): boolean {
    try {
      this.storage.setItem(StampStore.KEY, JSON.stringify(this.stamps));
      return true;
    } catch {
      return false;
    }
  }
}

function isStamp(s: unknown): s is SavedStamp {
  const o = s as SavedStamp;
  return !!o && typeof o.id === "string" && typeof o.name === "string" && typeof o.ratio === "number"
    && typeof o.dataUrl === "string" && o.dataUrl.startsWith("data:image/png;base64,");
}
