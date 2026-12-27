import { isImagePath } from "./pictures";
import type { PageSlot } from "./tauri-bridge";

export interface DocState {
  path: string;
  page: number;
  dirty: boolean;
  pageOrder: readonly number[];
}

export interface HistorySnapshot {
  undo: DocState[];
  redo: DocState[];
}

export interface PageEditPort {
  ready(): boolean;
  refused(): boolean;
  pageCount(): number;
  currentPage(): number;
  sourceName(): string | null;
  current(): Promise<DocState>;
  show(path: string): Promise<void>;
  pagesRearranged(slots: readonly PageSlot[]): void;
  restorePageOrder(order: readonly number[]): void;
  setDirty(dirty: boolean): void;
  goToPage(page: number): void;
  setSelection(pages: number[]): void;
  setBusy(busy: boolean): void;
  rearrange(input: string, slots: PageSlot[], name: string): Promise<string>;
  pageCountOf(path: string): Promise<number>;
  readPicture(path: string): Promise<{ data: string } | null>;
  failed(kind: "pages" | "adjust", err: unknown): void;
}

export type PageTransform = (input: string) => Promise<string>;

interface PagePlan {
  slots: PageSlot[];
  keepPage: number | null;
  select: number[];
}

const MAX_HISTORY = 20;

function moveItems<T>(list: readonly T[], indices: readonly number[], insertAt: number): T[] {
  const moving = new Set(indices.filter((i) => i >= 0 && i < list.length));
  if (moving.size === 0) return [...list];
  const picked = list.filter((_, i) => moving.has(i));
  const rest = list.filter((_, i) => !moving.has(i));
  let at = insertAt;
  for (const i of moving) if (i < insertAt) at--;
  at = Math.max(0, Math.min(rest.length, at));
  return [...rest.slice(0, at), ...picked, ...rest.slice(at)];
}

function currentSlots(pageCount: number): PageSlot[] {
  return Array.from({ length: pageCount }, (_, i): PageSlot => ({ kind: "original", page: i + 1, rotation: 0 }));
}

function planDelete(pageCount: number, pages: readonly number[], current: number): PagePlan | null {
  const doomed = new Set(pages);
  if (doomed.size >= pageCount) return null;
  const slots = currentSlots(pageCount).filter((s) => s.kind === "original" && !doomed.has(s.page));
  const before = pages.filter((p) => p < current).length;
  return { slots, keepPage: Math.max(1, Math.min(current - before, slots.length)), select: [] };
}

function planRotate(pageCount: number, pages: readonly number[], quarterTurns: number): PagePlan {
  const turn = new Set(pages);
  const rotation = (((quarterTurns * 90) % 360) + 360) % 360;
  const slots = currentSlots(pageCount).map((s) => (s.kind === "original" && turn.has(s.page) ? { ...s, rotation } : s));
  return { slots, keepPage: null, select: [...pages] };
}

function planMove(pageCount: number, pages: readonly number[], insertAt: number, current: number): PagePlan {
  const order = moveItems(
    Array.from({ length: pageCount }, (_, i) => i + 1),
    pages.map((p) => p - 1),
    insertAt,
  );
  const moved = new Set(pages);
  return {
    slots: order.map((page): PageSlot => ({ kind: "original", page, rotation: 0 })),
    keepPage: order.indexOf(current) + 1,
    select: order.flatMap((p, i) => (moved.has(p) ? [i + 1] : [])),
  };
}

function planInsert(pageCount: number, after: number, inserted: readonly PageSlot[]): PagePlan {
  const slots = currentSlots(pageCount);
  slots.splice(after, 0, ...inserted);
  const first = after + 1;
  return { slots, keepPage: first, select: inserted.map((_, i) => first + i) };
}

export class PageEditor {
  private undoStack: DocState[] = [];
  private redoStack: DocState[] = [];
  private running = false;
  private idle: Promise<void> = Promise.resolve();
  private becomeIdle: () => void = () => {};

  constructor(private readonly port: PageEditPort) {}

  get busy(): boolean { return this.running; }
  get canUndo(): boolean { return this.undoStack.length > 0; }
  get canRedo(): boolean { return this.redoStack.length > 0; }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
  }

  clearRedo(): void {
    this.redoStack = [];
  }

  snapshot(): HistorySnapshot {
    return { undo: [...this.undoStack], redo: [...this.redoStack] };
  }

  restore(s: HistorySnapshot): void {
    this.undoStack = [...s.undo];
    this.redoStack = [...s.redo];
  }

  async deletePages(pages: readonly number[]): Promise<"done" | "cannot-delete-all" | "skipped"> {
    if (!this.port.ready()) return "skipped";
    const plan = planDelete(this.port.pageCount(), pages, this.port.currentPage());
    if (!plan) return "cannot-delete-all";
    return (await this.applyPlan(plan)) ? "done" : "skipped";
  }

  async rotatePages(pages: readonly number[], quarterTurns: number): Promise<boolean> {
    if (!this.port.ready()) return false;
    return this.applyPlan(planRotate(this.port.pageCount(), pages, quarterTurns));
  }

  async movePages(pages: readonly number[], insertAt: number): Promise<boolean> {
    if (!this.port.ready()) return false;
    return this.applyPlan(planMove(this.port.pageCount(), pages, insertAt, this.port.currentPage()));
  }

  async insertBlank(after: number, width: number, height: number): Promise<boolean> {
    if (!this.port.ready()) return false;
    return this.applyPlan(planInsert(this.port.pageCount(), after, [{ kind: "blank", width, height, rotation: 0 }]));
  }

  async insertFiles(after: number, paths: readonly string[]): Promise<boolean> {
    if (!this.port.ready() || paths.length === 0) return false;
    const slots: PageSlot[] = [];
    for (const path of paths) {
      if (isImagePath(path)) {
        const pic = await this.port.readPicture(path);
        if (pic) slots.push({ kind: "image", data: pic.data, rotation: 0 });
      } else if (path.toLowerCase().endsWith(".pdf")) {
        let count: number;
        try {
          count = await this.port.pageCountOf(path);
        } catch (err) {
          this.port.failed("pages", err);
          return false;
        }
        for (let i = 1; i <= count; i++) slots.push({ kind: "imported", path, page: i, rotation: 0 });
      }
    }
    if (slots.length === 0) return false;
    return this.applyPlan(planInsert(this.port.pageCount(), after, slots));
  }

  async apply(transform: PageTransform, opts: { kind?: "pages" | "adjust"; guarded?: boolean } = {}): Promise<boolean> {
    const { kind = "pages", guarded = true } = opts;
    if (this.running || !this.port.ready()) return false;
    if (guarded && this.port.refused()) return false;
    return this.run(kind, async () => {
      const before = await this.port.current();
      const out = await transform(before.path);
      await this.port.show(out);
      this.recordHistory(before);
      this.port.setDirty(true);
      return true;
    });
  }

  async step(redo: boolean): Promise<boolean> {
    if (this.running || !(redo ? this.canRedo : this.canUndo)) return false;
    return this.run("pages", async () => {
      const current = await this.port.current();
      const target = redo ? this.popRedo(current) : this.popUndo(current);
      if (!target) return false;
      await this.port.show(target.path);
      this.port.restorePageOrder(target.pageOrder);
      this.port.setDirty(target.dirty);
      this.port.goToPage(target.page);
      return true;
    });
  }

  async runBusy<T>(body: () => Promise<T>): Promise<T | undefined> {
    if (this.running) return undefined;
    this.begin();
    try {
      return await body();
    } finally {
      this.end();
    }
  }

  async whenIdle(): Promise<void> {
    while (this.running) await this.idle;
  }

  async runWhenIdle<T>(body: () => Promise<T>): Promise<T> {
    while (this.running) await this.idle;
    return await this.runBusy(body) as T;
  }

  private begin(): void {
    this.running = true;
    this.idle = new Promise((done) => { this.becomeIdle = done; });
    this.port.setBusy(true);
  }

  private end(): void {
    this.running = false;
    this.port.setBusy(false);
    this.becomeIdle();
  }

  private async applyPlan({ slots, keepPage, select }: PagePlan): Promise<boolean> {
    const name = this.port.sourceName();
    if (!name) return false;
    const done = await this.apply((input) => this.port.rearrange(input, slots, name));
    if (!done) return false;
    this.port.pagesRearranged(slots);
    if (keepPage !== null && keepPage !== this.port.currentPage()) this.port.goToPage(keepPage);
    this.port.setSelection(select);
    return true;
  }

  private recordHistory(before: DocState): void {
    this.undoStack.push(before);
    if (this.undoStack.length > MAX_HISTORY) this.undoStack.shift();
    this.redoStack = [];
  }

  private popUndo(current: DocState): DocState | null {
    const target = this.undoStack.pop();
    if (!target) return null;
    this.redoStack.push(current);
    return target;
  }

  private popRedo(current: DocState): DocState | null {
    const target = this.redoStack.pop();
    if (!target) return null;
    this.undoStack.push(current);
    return target;
  }

  private async run(kind: "pages" | "adjust", body: () => Promise<boolean>): Promise<boolean> {
    this.begin();
    try {
      return await body();
    } catch (err) {
      this.port.failed(kind, err);
      return false;
    } finally {
      this.end();
    }
  }
}
