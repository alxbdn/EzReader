export interface SavedFolder {
  readonly path: string;
  readonly name: string;
}

export interface FolderEntry {
  readonly name: string;
  readonly path: string;
  readonly folder: boolean;
}

export type Branch = "through" | "fork" | "end" | "none";

export interface TreeRow {
  readonly entry: FolderEntry;
  readonly branches: readonly Branch[];
  readonly expanded: boolean;
}

const byName = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

function parentOf(path: string): string | null {
  const at = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return at > 0 ? path.slice(0, at) : null;
}

function sorted(entries: readonly FolderEntry[]): FolderEntry[] {
  return [...entries].sort((a, b) => Number(b.folder) - Number(a.folder) || byName.compare(a.name, b.name));
}

export class OpenFolder {
  current: string | null = null;
  private readonly expanded = new Set<string>();
  private readonly children = new Map<string, readonly FolderEntry[]>();

  private constructor(readonly saved: SavedFolder, private readonly list: (path: string) => Promise<FolderEntry[]>) {}

  static async open(saved: SavedFolder, list: (path: string) => Promise<FolderEntry[]>): Promise<OpenFolder> {
    const folder = new OpenFolder(saved, list);
    await folder.read(saved.path);
    return folder;
  }

  get path(): string { return this.saved.path; }
  get name(): string { return this.saved.name; }
  get isEmpty(): boolean { return (this.children.get(this.path)?.length ?? 0) === 0; }

  get readme(): string | null {
    const entries = this.children.get(this.path) ?? [];
    return entries.find((e) => !e.folder && /^readme\.(md|markdown|txt)$/i.test(e.name))?.path ?? null;
  }

  async toggle(path: string): Promise<void> {
    if (this.expanded.delete(path)) return;
    await this.read(path);
    this.expanded.add(path);
  }

  async reveal(file: string, samePath: (a: string, b: string) => boolean): Promise<string | null> {
    const above: string[] = [];
    let parent = parentOf(file);
    while (parent && !samePath(parent, this.path)) {
      above.unshift(parent);
      parent = parentOf(parent);
    }
    if (!parent) return null;
    let here = this.path;
    for (const step of above) {
      const entry = this.children.get(here)?.find((e) => e.folder && samePath(e.path, step));
      if (!entry) return null;
      if (!this.expanded.has(entry.path)) await this.toggle(entry.path);
      here = entry.path;
    }
    return this.children.get(here)?.find((e) => !e.folder && samePath(e.path, file))?.path ?? null;
  }

  async refresh(): Promise<boolean> {
    const before = JSON.stringify(this.rows());
    await this.read(this.path);
    for (const path of this.expanded) {
      try { await this.read(path); } catch { this.expanded.delete(path); }
    }
    return JSON.stringify(this.rows()) !== before;
  }

  rows(): TreeRow[] {
    return this.under(this.path, []);
  }

  private async read(path: string): Promise<void> {
    this.children.set(path, sorted(await this.list(path)));
  }

  private under(path: string, above: readonly Branch[]): TreeRow[] {
    const entries = this.children.get(path) ?? [];
    return entries.flatMap((entry, i) => {
      const last = i === entries.length - 1;
      const expanded = entry.folder && this.expanded.has(entry.path);
      const row: TreeRow = { entry, branches: [...above, last ? "end" : "fork"], expanded };
      return expanded ? [row, ...this.under(entry.path, [...above, last ? "none" : "through"])] : [row];
    });
  }
}
