import type { OpenFolder } from "./open-folder";

export type DocKind = "pdf" | "book" | "page";

export interface DocTab<P> {
  readonly id: number;
  title: string;
  kind: DocKind;
  dirty: boolean;
  parked: P | null;
  folder: OpenFolder | null;
}

export interface ShownDocument<P> {
  isOpen(): boolean;
  title(): string | null;
  kind(): DocKind;
  isDirty(): boolean;
  canLeave(): boolean;
  canOpen(): boolean;
  fileOf(parked: P | null): string | null;
  park(): P | null;
  show(parked: P): Promise<boolean>;
  clear(): void;
  close(): Promise<void>;
  drop(): void;
  settleUnsaved(): Promise<boolean>;
}

export interface WorkspaceView<P> {
  render(tabs: readonly DocTab<P>[], activeId: number | null): void;
  dirtyChanged(): void;
}

export class DocWorkspace<P> {
  private readonly items: DocTab<P>[] = [];
  private activeId: number | null = null;
  private nextId = 1;
  private switching: Promise<void> | null = null;
  private readonly identities = new Map<number, string>();

  constructor(
    private readonly doc: ShownDocument<P>,
    private readonly view: WorkspaceView<P>,
    private readonly samePath: (a: string, b: string) => boolean,
  ) {}

  get active(): DocTab<P> | null { return this.findTab(this.activeId); }
  get count(): number { return this.items.length; }
  get anyDirty(): boolean { return this.items.some((t) => t.dirty); }
  get list(): readonly DocTab<P>[] { return this.items; }

  async settled(): Promise<void> {
    while (this.switching) await this.switching;
  }

  sync(): void {
    if (this.doc.isOpen() && !this.active) this.addTab();
    const tab = this.active;
    if (tab && this.doc.isOpen()) {
      tab.title = this.doc.title() ?? "";
      tab.kind = this.doc.kind();
      tab.dirty = this.doc.isDirty();
    }
    this.render();
  }

  render(): void {
    for (const id of this.identities.keys()) {
      if (!this.items.some((t) => t.id === id)) this.identities.delete(id);
    }
    this.view.render(this.items, this.active?.id ?? null);
  }

  move(id: number, index: number): void {
    const at = this.items.findIndex((t) => t.id === id);
    if (at === -1) return;
    const [tab] = this.items.splice(at, 1);
    this.items.splice(Math.max(0, Math.min(index, this.items.length)), 0, tab);
    this.render();
  }

  neighbour(step: number): DocTab<P> | null {
    if (this.items.length < 2) return null;
    const at = this.items.findIndex((t) => t.id === this.activeId);
    const n = this.items.length;
    return this.items[(((at + step) % n) + n) % n];
  }

  showing(path: string): DocTab<P> | null {
    return this.items.find((t) => {
      const file = this.doc.fileOf(t.parked);
      return !!file && this.samePath(file, path);
    }) ?? null;
  }

  setIdentity(id: number, identity: string | null): void {
    if (identity) this.identities.set(id, identity);
    else this.identities.delete(id);
  }

  showingIdentity(identity: string): DocTab<P> | null {
    for (const tab of this.items) {
      if (this.identities.get(tab.id) === identity) return tab;
    }
    return null;
  }

  async switchTo(id: number): Promise<void> {
    do await this.settled(); while (this.switching);
    const tab = this.findTab(id);
    if (!tab || tab === this.active || !this.doc.canLeave()) { this.render(); return; }
    const run = (async () => {
      this.park();
      await this.show(tab);
    })();
    this.switching = run;
    try { await run; } finally { this.switching = null; this.render(); }
  }

  showingFolder(path: string): DocTab<P> | null {
    return this.items.find((t) => t.folder !== null && this.samePath(t.folder.path, path)) ?? null;
  }

  async inNewTab(open: () => Promise<void>, title = "", kind: DocKind = "pdf", folder: OpenFolder | null = null): Promise<void> {
    await this.settled();
    if (!this.doc.canOpen()) return;
    const before = this.doc.isOpen() ? this.active : null;
    if (before) this.park();
    const tab = this.addTab(title, kind, folder);
    this.doc.clear();
    this.render();
    const run = (async () => {
      try {
        await open();
      } finally {
        if (!this.doc.isOpen()) {
          this.removeTab(tab.id);
          if (before) await this.show(before);
          else this.render();
        }
      }
    })();
    this.switching = run;
    try { await run; } finally { if (this.switching === run) this.switching = null; }
  }

  async inFolderTab(folder: OpenFolder, open: () => Promise<void>, title: string, kind: DocKind): Promise<void> {
    await this.settled();
    const tab = this.active;
    if (!tab || tab.folder !== folder || !this.doc.isOpen() || !this.doc.canOpen()) return;
    if (this.doc.isDirty()) {
      tab.folder = null;
      await this.inNewTab(open, title, kind, folder);
      if (!this.items.some((t) => t.folder === folder)) tab.folder = folder;
      this.render();
      return;
    }
    const before = this.doc.park();
    this.identities.delete(tab.id);
    this.doc.clear();
    const run = (async () => {
      try {
        await open();
      } finally {
        if (!this.doc.isOpen()) {
          tab.parked = before;
          await this.show(tab);
        }
      }
    })();
    this.switching = run;
    try { await run; } finally { if (this.switching === run) this.switching = null; this.render(); }
  }

  async close(id: number): Promise<void> {
    await this.settled();
    const tab = this.findTab(id);
    if (!tab) return;
    if (tab !== this.active) {
      if (!tab.dirty) { this.removeTab(id); this.render(); this.view.dirtyChanged(); return; }
      await this.switchTo(id);
      if (this.active !== tab) return;
    }
    if (!await this.doc.settleUnsaved()) return;
    await this.dropActive();
  }

  async dropActive(): Promise<void> {
    const tab = this.active;
    if (!tab) return;
    this.doc.drop();
    const next = this.removeTab(tab.id);
    if (next) await this.show(next);
    else await this.doc.close();
  }

  async settleAll(): Promise<boolean> {
    await this.settled();
    for (const tab of [...this.items]) {
      if (!tab.dirty) continue;
      if (tab !== this.active) {
        await this.switchTo(tab.id);
        if (this.active !== tab) return false;
      }
      if (!await this.doc.settleUnsaved()) return false;
      tab.dirty = false;
    }
    return true;
  }

  private findTab(id: number | null): DocTab<P> | null {
    return id === null ? null : this.items.find((t) => t.id === id) ?? null;
  }

  private addTab(title = "", kind: DocKind = this.doc.kind(), folder: OpenFolder | null = null): DocTab<P> {
    const tab: DocTab<P> = { id: this.nextId++, title, kind, dirty: false, parked: null, folder };
    const at = this.items.findIndex((t) => t.id === this.activeId);
    this.items.splice(at === -1 ? this.items.length : at + 1, 0, tab);
    this.activeId = tab.id;
    return tab;
  }

  private removeTab(id: number): DocTab<P> | null {
    const at = this.items.findIndex((t) => t.id === id);
    if (at === -1) return null;
    this.items.splice(at, 1);
    if (this.activeId !== id) return null;
    const next = this.items[Math.min(at, this.items.length - 1)] ?? null;
    this.activeId = next?.id ?? null;
    return next;
  }

  private park(): void {
    const tab = this.active;
    if (!tab || !this.doc.isOpen()) return;
    const parked = this.doc.park();
    if (!parked) return;
    tab.title = this.doc.title() ?? tab.title;
    tab.dirty = this.doc.isDirty();
    tab.parked = parked;
  }

  private async show(tab: DocTab<P>): Promise<void> {
    this.activeId = tab.id;
    const parked = tab.parked;
    if (!parked) return;
    tab.parked = null;
    if (await this.doc.show(parked)) return;
    const next = this.removeTab(tab.id);
    if (next) await this.show(next);
    else await this.doc.close();
  }
}
