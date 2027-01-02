import type { DocTab, DocWorkspace, Place } from "./doc-workspace";
import type { Book } from "./epub-book";
import { fileNameOf } from "./file-paths";
import type { Messages } from "./messages";
import { OpenFolder, type FolderEntry, type SavedFolder } from "./open-folder";
import { isImagePath, openKind } from "./pictures";
import type { RecoveredDocument } from "./recovery";
import type { OpeningMode } from "./settings";
import type { ParkedTab, SharedDocument } from "./shared-document";
import type { StartupArgs } from "./tauri-bridge";

export interface DropSpot {
  readonly gap: number | null;
  readonly placePicture: ((path: string) => Promise<void>) | null;
}

export type Origin =
  | { readonly from: "picked" }
  | { readonly from: "outside" }
  | { readonly from: "workspace"; readonly folder: OpenFolder }
  | ({ readonly from: "dropped" } & DropSpot);

export interface OpeningFiles {
  identity(path: string): Promise<string | null>;
  firstBytes(path: string): Promise<Uint8Array>;
  readBook(path: string): Promise<Book>;
  saveFolder(path: string): Promise<SavedFolder | null>;
  listFolder(path: string): Promise<FolderEntry[]>;
  allowFolderFile(path: string): Promise<void>;
  openInNewWindow(path: string): Promise<void>;
}

export interface OpeningPdf {
  isShown(): boolean;
  open(path: string): Promise<void>;
  openPictures(paths: string[]): Promise<void>;
  openTransferred(args: StartupArgs): Promise<void>;
  openRecovered(copy: RecoveredDocument): Promise<boolean>;
  insert(gap: number, paths: string[]): Promise<boolean>;
}

export interface OpeningDeps<P> {
  readonly docs: DocWorkspace<ParkedTab<P>>;
  readonly shown: Pick<SharedDocument<P>, "isOpen" | "fileOf" | "openReading">;
  readonly files: OpeningFiles;
  readonly pdf: OpeningPdf;
  readonly messages: Messages;
  modeFor(paths: readonly string[]): Promise<OpeningMode>;
  samePath(a: string, b: string): boolean;
  notify(text: string, isError?: boolean): void;
  failed(path: string, err: unknown): void;
}

export class Opening<P> {
  private folderRequest = 0;

  constructor(private readonly d: OpeningDeps<P>) {}

  async open(paths: readonly string[], origin: Origin): Promise<void> {
    switch (origin.from) {
      case "picked": return this.openTogether(paths);
      case "outside": return this.openFromOutside(paths);
      case "dropped": return this.openDropped(paths, origin);
      case "workspace":
        for (const path of paths) await this.openInFolder(origin.folder, path);
    }
  }

  async receive(args: StartupArgs): Promise<void> {
    const { docs, pdf } = this.d;
    const { filePath, savePath } = args;
    if (!filePath) return;
    if (args.unsaved || args.dirty || savePath) {
      await docs.openFile(() => pdf.openTransferred(args), fileNameOf(savePath ?? filePath));
      if (savePath && !args.unsaved) await this.recordIdentity(savePath);
      return;
    }
    if (isImagePath(filePath)) await this.openPictures([filePath]);
    else await this.openPath(filePath, () => pdf.openTransferred(args));
  }

  async recover(copy: RecoveredDocument): Promise<boolean> {
    const { docs, pdf } = this.d;
    const { savePath } = copy;
    const twin = savePath ? docs.showing(savePath) ?? await this.tabWith(await this.identityOf(savePath)) : null;
    let secured = false;
    await docs.openFile(async () => { secured = await pdf.openRecovered(copy); }, copy.name);
    if (secured && twin && !twin.dirty) await docs.close(twin.id);
    if (savePath && copy.sourceUnchanged) await this.recordIdentity(savePath);
    return secured;
  }

  async openWorkspace(saved: SavedFolder): Promise<void> {
    const { docs, shown, files, samePath } = this.d;
    const open = docs.folderAt(saved.path);
    if (open) { await docs.goTo(open); return; }
    try {
      const folder = await OpenFolder.open(saved, files.listFolder);
      await docs.settled();
      const file = shown.isOpen() ? shown.fileOf(null) : null;
      folder.current = file && await folder.reveal(file, samePath).catch(() => null);
      await docs.goTo(folder);
      if (docs.place === folder && !docs.active && folder.readme) await this.openInFolder(folder, folder.readme);
    } catch (err) {
      const { msg, errText } = this.d.messages;
      this.d.notify(msg("msgOpenFailed", { err: errText(err) }), true);
    }
  }

  private async openTogether(paths: readonly string[]): Promise<void> {
    const pictures = paths.filter(isImagePath);
    for (const path of paths) if (!isImagePath(path)) await this.openPath(path);
    if (pictures.length > 0) await this.openPictures(pictures);
  }

  private async openFromOutside(paths: readonly string[]): Promise<void> {
    const mode = await this.d.modeFor(paths);
    for (const path of paths) {
      if (mode === "tabs") {
        await this.openTogether([path]);
        continue;
      }
      try {
        await this.d.files.openInNewWindow(path);
      } catch (err) {
        const { msg, errText } = this.d.messages;
        this.d.notify(msg("msgNewWindowFailed", { err: errText(err) }), true);
      }
    }
  }

  private async openDropped(paths: readonly string[], { gap, placePicture }: DropSpot): Promise<void> {
    const { pdf, notify, messages } = this.d;
    if (gap !== null) {
      const hasPages = (path: string) => isImagePath(path) || openKind(path) === "pdf";
      const inserted = paths.filter(hasPages);
      if (inserted.length > 0 && await pdf.insert(gap, inserted)) notify(messages.msg("msgPagesUpdated"));
      await this.openTogether(paths.filter((path) => !hasPages(path)));
      return;
    }
    if (paths.length === 1 && isImagePath(paths[0]) && pdf.isShown()) {
      if (placePicture) await placePicture(paths[0]);
      else notify(messages.msg("msgDropImageOnPage"));
      return;
    }
    await this.openTogether(paths);
  }

  private async openPictures(paths: string[]): Promise<void> {
    await this.d.docs.openFile(() => this.d.pdf.openPictures(paths));
  }

  private async openPath(path: string, openPdf = () => this.d.pdf.open(path)): Promise<void> {
    const folder = await this.folderOf(path);
    if (folder) { await this.openWorkspace(folder); return; }
    try {
      await this.openOnce(path, null, () => this.openFile(path, null, openPdf));
    } catch (err) {
      this.d.failed(path, err);
    }
  }

  private async openInFolder(folder: OpenFolder, path: string): Promise<void> {
    const request = ++this.folderRequest;
    try {
      await this.d.files.allowFolderFile(path);
      if (this.d.docs.place !== folder) return;
      await this.openOnce(path, folder, () =>
        this.openFile(path, folder, () => this.d.pdf.open(path), () => request === this.folderRequest));
    } catch (err) {
      this.d.failed(path, err);
    }
  }

  private async openFile(path: string, place: Place, openPdf: () => Promise<void>, stillWanted = () => true): Promise<void> {
    const { docs, shown, files } = this.d;
    const name = fileNameOf(path);
    if (!await this.opensInReader(path)) {
      await (place ? docs.openIn(place, openPdf, name, "pdf") : docs.openFile(openPdf, name));
      return;
    }
    const book = await files.readBook(path);
    if (!stillWanted()) return;
    const read = () => shown.openReading(path, book);
    const kind = book.scrolls ? "page" : "book";
    await (place ? docs.openIn(place, read, name, kind) : docs.openFile(read, name, kind));
  }

  private async openOnce(path: string, place: Place, openIt: () => Promise<void>): Promise<void> {
    const { docs } = this.d;
    const open = docs.showing(path);
    if (open) { await docs.switchTo(open.id, place); return; }
    const identity = await this.identityOf(path);
    const same = await this.tabWith(identity);
    if (same) { await docs.switchTo(same.id, place); return; }
    await openIt();
    this.setIdentity(path, identity);
  }

  private async tabWith(identity: string | null): Promise<DocTab<ParkedTab<P>> | null> {
    if (!identity) return null;
    const { docs, shown } = this.d;
    for (let tab = docs.showingIdentity(identity); tab; tab = docs.showingIdentity(identity)) {
      await docs.settled();
      const file = shown.fileOf(tab.parked);
      const current = file ? await this.identityOf(file) : null;
      if (current === identity) return tab;
      docs.setIdentity(tab.id, current);
    }
    return null;
  }

  private async recordIdentity(path: string): Promise<void> {
    this.setIdentity(path, await this.identityOf(path));
  }

  private setIdentity(path: string, identity: string | null): void {
    const tab = this.d.docs.showing(path);
    if (identity && tab) this.d.docs.setIdentity(tab.id, identity);
  }

  private async identityOf(path: string): Promise<string | null> {
    return this.d.files.identity(path).catch(() => null);
  }

  private async folderOf(path: string): Promise<SavedFolder | null> {
    if (/\.(pdf|epub|cbz)$/i.test(path)) return null;
    return this.d.files.saveFolder(path).catch(() => null);
  }

  private async opensInReader(path: string): Promise<boolean> {
    const kind = openKind(path);
    return kind === "epub" || (kind === null && !await this.startsLikePdf(path));
  }

  private async startsLikePdf(path: string): Promise<boolean> {
    try {
      const head = (await this.d.files.firstBytes(path)).subarray(0, 1024);
      return new TextDecoder("latin1").decode(head).includes("%PDF-");
    } catch {
      return true;
    }
  }
}
