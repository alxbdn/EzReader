import type { OpenFolder } from "./open-folder";

export type DocKind = "pdf" | "book" | "page";

export interface DocTab<P> {
  readonly id: number;
  title: string;
  kind: DocKind;
  dirty: boolean;
  parked: P | null;
  loose: boolean;
  folder: OpenFolder | null;
}

export type Place = OpenFolder | null;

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

export interface WorkspaceView {
  render(): void;
  dirtyChanged(): void;
}

export class DocWorkspace<P> {
  private items: DocTab<P>[] = [];
  private readonly opened: OpenFolder[] = [];
  private activeId: number | null = null;
  private at: Place = null;
  private nextId = 1;
  private switching: Promise<void> | null = null;
  private readonly identities = new Map<number, string>();

  constructor(
    private readonly doc: ShownDocument<P>,
    private readonly view: WorkspaceView,
    private readonly samePath: (a: string, b: string) => boolean,
  ) {}

  get active(): DocTab<P> | null { return this.findTab(this.activeId); }
  get place(): Place { return this.at; }
  get files(): readonly DocTab<P>[] { return this.items.filter((t) => t.loose); }
  get folders(): readonly OpenFolder[] { return this.opened; }
  get count(): number { return this.files.length + this.opened.length; }
  get anyDirty(): boolean { return this.items.some((t) => t.dirty); }

  async settled(): Promise<void> {
    while (this.switching) await this.switching;
  }

  sync(): void {
    if (this.doc.isOpen() && !this.active) this.addTab("", this.doc.kind(), this.at);
    const tab = this.active;
    if (tab && this.doc.isOpen()) {
      tab.title = this.doc.title() ?? "";
      tab.kind = this.doc.kind();
      tab.dirty = this.doc.isDirty();
      if (this.at) this.at.current = this.doc.fileOf(null);
    }
    this.render();
  }

  render(): void {
    for (const id of this.identities.keys()) {
      if (!this.items.some((t) => t.id === id)) this.identities.delete(id);
    }
    this.view.render();
  }

  move(id: number, index: number): void {
    const files = this.items.filter((t) => t.loose);
    const at = files.findIndex((t) => t.id === id);
    if (at === -1) return;
    const [tab] = files.splice(at, 1);
    files.splice(Math.max(0, Math.min(index, files.length)), 0, tab!);
    this.items = [...files, ...this.items.filter((t) => !t.loose)];
    this.render();
  }

  async step(dir: 1 | -1): Promise<void> {
    const { files } = this;
    const stops = [...files, ...this.opened];
    const now = this.at ?? this.active;
    const from = stops.findIndex((stop) => stop === now);
    const next = stops[((from === -1 && dir === -1 ? 0 : from) + dir + stops.length) % stops.length];
    if (!next || next === now) return;
    if ("id" in next) await this.switchTo(next.id, null);
    else await this.goTo(next);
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

  folderAt(path: string): OpenFolder | null {
    return this.opened.find((f) => this.samePath(f.path, path)) ?? null;
  }

  unsavedIn(folder: OpenFolder): string[] {
    return this.items.filter((t) => t.dirty && t.folder === folder).flatMap((t) => this.doc.fileOf(t.parked) ?? []);
  }

  async switchTo(id: number, place: Place = this.homeOf(id)): Promise<void> {
    do await this.settled(); while (this.switching);
    const tab = this.findTab(id);
    if (!tab) { this.render(); return; }
    if (tab !== this.active && !this.doc.canLeave()) { this.render(); return; }
    await this.run(async () => {
      if (tab !== this.active) {
        this.park();
        this.at = place;
        if (!await this.show(tab)) return;
      }
      this.at = place;
      this.hold(tab);
    });
  }

  async goTo(place: Place): Promise<void> {
    do await this.settled(); while (this.switching);
    if (place && !this.opened.includes(place)) this.opened.push(place);
    const tab = place?.current ? this.showing(place.current) : null;
    if (tab) { await this.switchTo(tab.id, place); return; }
    if ((place === this.at && !this.active) || (this.active && !this.doc.canLeave())) { this.render(); return; }
    await this.run(async () => {
      this.park();
      await this.rest(place);
    });
  }

  async openFile(open: () => Promise<void>, title = "", kind: DocKind = "pdf"): Promise<void> {
    await this.open(null, open, title, kind);
  }

  async openIn(folder: OpenFolder, open: () => Promise<void>, title: string, kind: DocKind): Promise<void> {
    await this.open(folder, open, title, kind);
  }

  async close(id: number): Promise<void> {
    await this.settled();
    const tab = this.findTab(id);
    if (!tab) return;
    if (tab.folder && tab.loose) {
      await this.letGo(tab);
      return;
    }
    if (tab !== this.active) {
      if (!tab.dirty) { this.removeTab(tab); this.render(); this.view.dirtyChanged(); return; }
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
    const next = this.at ? null : this.after(tab);
    this.removeTab(tab);
    if (next) await this.show(next);
    else await this.rest(this.at);
    this.render();
  }

  async putAway(): Promise<void> {
    const folder = this.at;
    do await this.settled(); while (this.switching);
    if (!folder || this.at !== folder || !this.active || !this.doc.canLeave()) return;
    await this.run(async () => {
      this.park();
      await this.rest(folder);
      this.hold(null, folder);
    });
  }

  async closeFolder(folder: OpenFolder): Promise<void> {
    await this.settled();
    if (!this.opened.includes(folder)) return;
    const from = { place: this.at, tab: this.active };
    for (const tab of this.items.filter((t) => t.folder === folder && !t.loose && t.dirty)) {
      await this.switchTo(tab.id, folder);
      if (this.active !== tab || !await this.doc.settleUnsaved()) return;
      await this.dropActive();
    }
    const tab = this.active;
    if (this.at === folder && tab && !this.doc.canLeave()) return;
    this.opened.splice(this.opened.indexOf(folder), 1);
    const held = this.items.filter((t) => t.folder === folder);
    for (const t of held) t.folder = null;
    const gone = held.filter((t) => !t.loose);
    if (this.at === folder) {
      this.at = null;
      if (!tab || gone.includes(tab)) await this.run(() => this.rest(null));
    }
    for (const t of gone) this.removeTab(t);
    this.render();
    this.view.dirtyChanged();
    if (from.place === folder) return;
    if (from.tab) await this.switchTo(from.tab.id, from.place);
    else await this.goTo(from.place);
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

  private async open(place: Place, open: () => Promise<void>, title: string, kind: DocKind): Promise<void> {
    do await this.settled(); while (this.switching);
    if ((place && place !== this.at) || !this.doc.canOpen()) return;
    const before = this.doc.isOpen() ? this.active : null;
    const from = this.at;
    this.park();
    const tab = this.addTab(title, kind, place);
    this.at = place;
    this.doc.clear();
    this.render();
    await this.run(async () => {
      try {
        await open();
      } finally {
        if (this.doc.isOpen()) this.hold(tab);
        else {
          this.removeTab(tab);
          this.at = from;
          if (before) await this.show(before);
          else await this.rest(from);
        }
      }
    });
  }

  private async letGo(tab: DocTab<P>): Promise<void> {
    const shown = tab === this.active && this.at === null;
    if (shown && !this.doc.canLeave()) return;
    tab.loose = false;
    if (shown) {
      const next = this.after(tab);
      if (next) { await this.switchTo(next.id, null); return; }
      await this.run(async () => {
        this.park();
        await this.rest(null);
      });
      return;
    }
    this.render();
  }

  private hold(shown: DocTab<P> | null, folder = this.at): void {
    if (shown && !folder) shown.loose = true;
    if (!folder) return;
    if (shown) {
      shown.folder = folder;
      folder.current = this.doc.fileOf(shown === this.active ? null : shown.parked);
    }
    for (const tab of this.items.filter((t) => t.folder === folder && t !== shown)) {
      if (tab.loose) tab.folder = null;
      else if (!tab.dirty) this.removeTab(tab);
    }
  }

  private async run(job: () => Promise<void>): Promise<void> {
    const running = job();
    this.switching = running;
    try { await running; } finally {
      if (this.switching === running) this.switching = null;
      this.render();
    }
  }

  private async rest(place: Place): Promise<void> {
    this.doc.clear();
    this.activeId = null;
    this.at = place;
    if (place) place.current = null;
    await this.doc.close();
  }

  private after(tab: DocTab<P>): DocTab<P> | null {
    const at = this.items.indexOf(tab);
    return this.items.slice(at + 1).find((t) => t.loose) ?? this.items.slice(0, at).reverse().find((t) => t.loose) ?? null;
  }

  private homeOf(id: number): Place {
    const tab = this.findTab(id);
    return tab && !tab.loose ? tab.folder : null;
  }

  private findTab(id: number | null): DocTab<P> | null {
    return id === null ? null : this.items.find((t) => t.id === id) ?? null;
  }

  private addTab(title: string, kind: DocKind, folder: Place): DocTab<P> {
    const tab: DocTab<P> = { id: this.nextId++, title, kind, dirty: false, parked: null, loose: folder === null, folder };
    const at = this.items.findIndex((t) => t.id === this.activeId);
    this.items.splice(at === -1 ? this.items.length : at + 1, 0, tab);
    this.activeId = tab.id;
    return tab;
  }

  private removeTab(tab: DocTab<P>): void {
    this.items = this.items.filter((t) => t !== tab);
    if (this.activeId === tab.id) this.activeId = null;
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

  private async show(tab: DocTab<P>): Promise<boolean> {
    this.activeId = tab.id;
    const { parked } = tab;
    if (!parked) return true;
    tab.parked = null;
    if (await this.doc.show(parked)) return true;
    const next = this.at ? null : this.after(tab);
    this.removeTab(tab);
    if (next) await this.show(next);
    else await this.rest(this.at);
    return false;
  }
}
