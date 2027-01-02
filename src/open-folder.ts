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

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function sorted(entries: readonly FolderEntry[]): FolderEntry[] {
  return [...entries].sort((a, b) => Number(b.folder) - Number(a.folder) || byName.compare(a.name, b.name));
}

export class OpenFolder {
  current: string | null = null;
  folded = false;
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

  async refresh(): Promise<boolean> {
    const before = JSON.stringify(this.rows());
    await this.read(this.path);
    for (const path of this.expanded) {
      try { await this.read(path); } catch { this.expanded.delete(path); }
    }
    return JSON.stringify(this.rows()) !== before;
  }

  rows(): TreeRow[] {
    return this.folded ? [] : this.under(this.path, []);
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
