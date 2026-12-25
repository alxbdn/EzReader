export interface DocTab<P> {
  readonly id: number;
  title: string;
  dirty: boolean;
  parked: P | null;
}

export interface ShownDocument<P> {
  isOpen(): boolean;
  title(): string | null;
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
  previewActive?(): Promise<string | null>;
}

export interface WorkspaceView<P> {
  render(
    tabs: readonly DocTab<P>[],
    activeId: number | null,
    pair: readonly [number, number] | null,
    companionId: number | null,
  ): void;
  dirtyChanged(): void;
}

export class DocWorkspace<P> {
  private readonly items: DocTab<P>[] = [];
  private activeId: number | null = null;
  private nextId = 1;
  private switching: Promise<void> | null = null;
  private pairIds: readonly [number, number] | null = null;
  private shownTabId: number | null = null;
  private previousTabId: number | null = null;
  private readonly previews = new Map<number, string>();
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
  get pair(): readonly [number, number] | null { return this.pairIds; }

  get companionId(): number | null {
    if (this.activeId === null || !this.pairIds) return null;
    const [first, second] = this.pairIds;
    if (this.activeId === first) return second;
    if (this.activeId === second) return first;
    return null;
  }

  isPaired(id: number): boolean {
    return !!this.pairIds && this.pairIds.includes(id);
  }

  companionPreview(id: number): string | null {
    return this.previews.get(id) ?? null;
  }

  titleOf(id: number): string {
    return this.findTab(id)?.title ?? "";
  }

  async settled(): Promise<void> {
    while (this.switching) await this.switching;
  }

  sync(): void {
    if (this.doc.isOpen() && !this.active) this.addTab();
    const tab = this.active;
    if (tab && this.doc.isOpen()) {
      tab.title = this.doc.title() ?? "";
      tab.dirty = this.doc.isDirty();
    }
    this.render();
  }

  render(): void {
    const activeId = this.active?.id ?? null;
    if (activeId !== this.shownTabId) {
      if (this.shownTabId !== null) this.previousTabId = this.shownTabId;
      this.shownTabId = activeId;
      if (activeId !== null) this.previews.delete(activeId);
    }
    for (const id of this.previews.keys()) {
      if (!this.items.some((t) => t.id === id)) this.previews.delete(id);
    }
    for (const id of this.identities.keys()) {
      if (!this.items.some((t) => t.id === id)) this.identities.delete(id);
    }
    if (this.pairIds && !this.pairIds.every((id) => this.items.some((t) => t.id === id))) {
      this.pairIds = null;
    }
    this.view.render(this.items, activeId, this.pairIds, this.companionId);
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

  splitPartnerFor(id: number): number | null {
    const active = this.active?.id ?? null;
    const candidate = active !== null && active !== id ? active : this.previousTabId;
    return candidate !== null && candidate !== id && this.items.some((t) => t.id === candidate) ? candidate : null;
  }

  async openSideBySide(id: number, beside: number): Promise<void> {
    if (id === beside) return;
    await this.settled();
    if (this.active?.id === id || this.findTab(id)?.dirty) {
      if (this.active?.id !== id) await this.switchTo(id);
      if (this.active?.id === id) await this.captureActivePreview();
    }
    if (this.active?.id !== beside) await this.switchTo(beside);
    if (this.active?.id !== beside) return;
    this.pairIds = [beside, id];
    const order = this.items.map((t) => t.id).filter((t) => t !== id);
    this.move(id, order.indexOf(beside) + 1);
  }

  async dropBesideOther(id: number): Promise<void> {
    const other = this.splitPartnerFor(id);
    if (other !== null) await this.openSideBySide(id, other);
  }

  async swapPanes(id: number): Promise<void> {
    await this.settled();
    if (!this.doc.canLeave()) return;
    await this.captureActivePreview();
    await this.switchTo(id);
  }

  closeSplit(): void {
    if (!this.pairIds) return;
    this.pairIds = null;
    this.render();
  }

  async toggleSideBySide(): Promise<void> {
    if (this.companionId !== null) {
      this.closeSplit();
      return;
    }
    const active = this.active?.id;
    const other = this.previousTabId ?? this.neighbour(1)?.id ?? null;
    if (active !== undefined && other !== null && other !== active && this.items.some((t) => t.id === other)) {
      await this.openSideBySide(other, active);
    }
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

  async inNewTab(open: () => Promise<void>, title = ""): Promise<void> {
    await this.settled();
    if (!this.doc.canOpen()) return;
    const before = this.doc.isOpen() ? this.active : null;
    if (before) this.park();
    const tab = this.addTab(title);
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

  private addTab(title = ""): DocTab<P> {
    const tab: DocTab<P> = { id: this.nextId++, title, dirty: false, parked: null };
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

  private async captureActivePreview(): Promise<void> {
    const id = this.active?.id;
    if (id === undefined || !this.doc.isOpen() || !this.doc.previewActive) return;
    try {
      const preview = await this.doc.previewActive();
      if (preview) this.previews.set(id, preview);
      else this.previews.delete(id);
    } catch {
      this.previews.delete(id);
    }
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
