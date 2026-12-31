import { AnnotationSession, type AnnotationSnapshot } from "./annotation-session";
import type { Feedback } from "./backend";
import { PageBookmarkStore, type BookmarkSnapshot } from "./bookmarks";
import { ReadingPlaces } from "./reading-places";
import type { ShownDocument } from "./doc-workspace";
import { errorCode } from "./errors";
import { fileNameOf, isValidFileStem, splitFileName, withFileName } from "./file-paths";
import type { Messages } from "./messages";
import { savedField } from "./flat-form";
import { isRedaction, type Annotation, type FormFieldValue, type RedactAnnotation, type StoredAnnotation } from "./models";
import { PageEditor, type HistorySnapshot, type PageTransform } from "./page-editor";
import { picturesDocument } from "./pictures";
import { Protection } from "./protection";
import { RecoveryKeeper, type RecoveredDocument, type RecoveryCopy, type RecoveryPort, type RecoveryState } from "./recovery";
import type { PageSlot, StartupArgs } from "./tauri-bridge";
import type { FitMode } from "./view-zoom";

export interface PendingEdits {
  annotations(): Annotation[];
  formFields(): FormFieldValue[];
}

export interface SessionIO {
  saveAnnotated(
    input: string,
    output: string,
    annotations: StoredAnnotation[],
    formFields: FormFieldValue[],
  ): Promise<void>;
  redact(input: string, output: string, redactions: RedactAnnotation[]): Promise<void>;
  tempPath(suffix: string): Promise<string>;
  encrypt(input: string, output: string, password: string): Promise<void>;
}

export interface SessionSnapshot {
  sourcePath: string | null;
  saveTarget: string | null;
  basePath: string | null;
  dirty: boolean;
  lock: string | null;
  unlocked: boolean;
  pending: string | null;
  pendingName: string | null;
  unsavedCopy: boolean;
  suggestedPath: string | null;
}

export class DocumentSession {
  private _sourcePath: string | null = null;
  private _saveTarget: string | null = null;
  private _basePath: string | null = null;
  private _dirty = false;
  private _lock: string | null = null;
  private _unlocked = false;
  private _pending: string | null = null;
  private _pendingName: string | null = null;
  private _unsavedCopy = false;
  private _suggestedPath: string | null = null;

  constructor(private readonly edits: PendingEdits, private readonly io: SessionIO) {}

  snapshot(): SessionSnapshot {
    return {
      sourcePath: this._sourcePath, saveTarget: this._saveTarget, basePath: this._basePath,
      dirty: this._dirty, lock: this._lock, unlocked: this._unlocked, pending: this._pending,
      pendingName: this._pendingName, unsavedCopy: this._unsavedCopy, suggestedPath: this._suggestedPath,
    };
  }

  restore(s: SessionSnapshot | null): void {
    this._sourcePath = s?.sourcePath ?? null;
    this._saveTarget = s?.saveTarget ?? null;
    this._basePath = s?.basePath ?? null;
    this._dirty = s?.dirty ?? false;
    this._lock = s?.lock ?? null;
    this._unlocked = s?.unlocked ?? false;
    this._pending = s?.pending ?? null;
    this._pendingName = s?.pendingName ?? null;
    this._unsavedCopy = s?.unsavedCopy ?? false;
    this._suggestedPath = s?.suggestedPath ?? null;
  }

  adoptSavePath(savePath: string): void {
    this._sourcePath = savePath;
    this._saveTarget = null;
  }

  get isUnsavedCopy(): boolean { return this._unsavedCopy; }
  get suggestedPath(): string | null { return this._suggestedPath; }

  get isOpen(): boolean { return this._sourcePath !== null; }
  get sourcePath(): string | null { return this._sourcePath; }
  get isDirty(): boolean { return this._dirty; }

  get basePath(): string | null { return this._basePath; }

  get saveTarget(): string | null { return this._saveTarget ?? this._sourcePath; }

  opened(sourcePath: string, workingCopy: string | null, password: string | null = null): void {
    this._sourcePath = sourcePath;
    this._saveTarget = null;
    this._basePath = workingCopy ?? sourcePath;
    this._dirty = false;
    this._lock = password;
    this._unlocked = false;
    this._pending = null;
    this.forgetName();
  }

  get pendingName(): string | null { return this._pendingName; }

  get displayName(): string | null {
    const target = this.saveTarget;
    return this._pendingName ?? (target ? fileNameOf(target) : null);
  }

  get needsSave(): boolean { return this._dirty || this._pendingName !== null; }

  rename(stem: string): boolean {
    if (!this.isOpen || !isValidFileStem(stem)) return false;
    const own = fileNameOf(this.saveTarget ?? "");
    const name = stem + splitFileName(own)[1];
    this._pendingName = name === own ? null : name;
    return true;
  }

  renameFailed(): void { this._pendingName = null; }

  markUnsavedCopy(suggested: string | null = null): void {
    this._unsavedCopy = true;
    this._suggestedPath = suggested;
  }

  forgetName(): void {
    this._pendingName = null;
    this._unsavedCopy = false;
    this._suggestedPath = null;
  }

  planSave(saveAs: boolean): { dialog: string | null; renameTo: string | null } {
    const current = this.saveTarget;
    if (!current) throw new Error("No document is open");
    const pending = this._pendingName;
    if (saveAs || this._unsavedCopy) {
      const base = (this._unsavedCopy && this._suggestedPath) || current;
      return { dialog: withFileName(base, pending ?? fileNameOf(base)), renameTo: null };
    }
    return { dialog: null, renameTo: pending && pending !== fileNameOf(current) ? withFileName(current, pending) : null };
  }

  savedAs(): void { this.forgetName(); }

  get isProtected(): boolean { return this._lock !== null; }

  get filePassword(): string | null { return this._lock; }

  get hasPendingPassword(): boolean { return this._pending !== null; }

  get pendingPassword(): string | null { return this._pending; }

  get isUnlocked(): boolean { return this._unlocked; }

  get involvesPassword(): boolean { return this.isProtected || this.isUnlocked || this.hasPendingPassword; }

  markUnlocked(): void { this._unlocked = true; }

  unlock(password: string): boolean {
    if (this._lock === null || password !== this._lock) return false;
    this._lock = null;
    this._unlocked = true;
    this._dirty = true;
    return true;
  }

  protect(password: string | null): void {
    if (this._lock !== null) throw new Error("The document is already protected");
    this._pending = password;
  }

  replacedWorkingCopy(workingCopy: string): void {
    this._basePath = workingCopy;
  }

  saved(target: string, base: string = target): void {
    this._sourcePath = target;
    this._saveTarget = target;
    this._basePath = base;
    this._dirty = false;
    this._unlocked = false;
  }

  markDirty(dirty: boolean): void { this._dirty = dirty; }

  hasPendingEdits(): boolean {
    return this.edits.annotations().length > 0
      || this.edits.formFields().length > 0;
  }

  async materialize(opts: { annotations?: boolean } = {}): Promise<string> {
    const base = this._basePath;
    if (!base) throw new Error("No document is open");
    if (this._lock !== null) throw new Error("The document is protected: remove its password first");
    const keep = opts.annotations ?? true;
    if (keep && !this.hasPendingEdits()) return base;
    const out = await this.io.tempPath("current.pdf");
    await this.writeWithEdits(base, out, keep);
    return out;
  }

  async saveTo(target: string): Promise<void> {
    const base = this._basePath;
    if (!base) throw new Error("No document is open");
    if (this._lock !== null) throw new Error("The document is protected: remove its password first");
    const password = this._pending;
    if (password) {
      const plain = await this.io.tempPath("saved.pdf");
      await this.writeWithEdits(base, plain);
      await this.io.encrypt(plain, target, password);
      this.saved(target, plain);
      this._pending = null;
      this._lock = password;
      return;
    }
    await this.writeWithEdits(base, target);
    this.saved(target);
  }

  hasRedactions(): boolean {
    return this.edits.annotations().some(isRedaction);
  }

  private async writeWithEdits(input: string, output: string, annotations = true): Promise<void> {
    const all = this.edits.annotations();
    const redactions = all.filter(isRedaction);
    const others = annotations ? all.filter((a): a is StoredAnnotation => !isRedaction(a)) : [];
    if (redactions.length > 0) {
      const redacted = await this.io.tempPath("redacted.pdf");
      await this.io.redact(input, redacted, redactions);
      input = redacted;
    }
    await this.io.saveAnnotated(
      input,
      output,
      others,
      this.edits.formFields(),
    );
  }
}

let tempCounter = 0;

export function uniqueTempName(dir: string, tag: string, suffix: string): string {
  tempCounter += 1;
  const sep = dir.endsWith("/") || dir.endsWith("\\") ? "" : "/";
  return `${dir}${sep}ezreader-${tag}-${Date.now().toString(36)}-${tempCounter}-${suffix}`;
}

export function isMicrosoftPrintToPdf(printerName: string): boolean {
  return /^microsoft print to pdf$/i.test(printerName.trim());
}

export interface ViewSnapshot {
  scale: number;
  fitMode: FitMode;
  page: number;
  scrollTop: number;
  scrollLeft: number;
}

export interface ParkedDocument {
  session: SessionSnapshot;
  annotations: AnnotationSnapshot;
  history: HistorySnapshot;
  forms: [string, string][];
  bookmarks: BookmarkSnapshot;
  shownPath: string;
  view: ViewSnapshot;
  recoveryKey: string;
}

export interface ShownPdf {
  annotations: Annotation[];
  workingCopy: boolean;
}

export interface DocumentPasswords {
  askToOpen(fileName: string, check: (password: string) => Promise<boolean>): Promise<boolean>;
  askCurrent(check: (password: string) => boolean): Promise<boolean>;
  askNew(): Promise<string | null>;
}

export interface UnsavedChoicePrompt {
  title: string;
  text: string;
  yes: string;
  no: string;
  cancel: string;
}

export interface DocumentToolbarPort {
  allowed(): boolean;
  setSaving(on: boolean): void;
  flashSave(state: "ok" | "error"): void;
  setProtected(on: boolean): void;
  setReadOnly(on: boolean): void;
  onReadOnlyRefused(cb: () => void): void;
}

export interface DocumentHost extends SessionIO, RecoveryPort {
  openForDisplay(input: string, workingCopy: string): Promise<ShownPdf>;
  decrypt(input: string, output: string, password: string): Promise<void>;
  renameFile(from: string, to: string): Promise<void>;
  savePdfDialog(defaultPath: string): Promise<string | null>;
  picturesToNewPdf(paths: string[], title: string): Promise<string>;
  rearrangePages(input: string, output: string, slots: PageSlot[]): Promise<void>;
  pageCountOf(path: string): Promise<number>;
  readPicture(path: string): Promise<{ data: string } | null>;
  askUnsaved(prompt: UnsavedChoicePrompt): Promise<"save" | "discard" | "cancel">;
  passwords: DocumentPasswords;
  messages: Messages;
  ui: Feedback;
}

export interface DocumentViewPort {
  toolbar: DocumentToolbarPort;
  isLoaded(): boolean;
  pageCount(): number;
  currentPage(): number;
  goToPage(page: number, instant: boolean): void;
  loadViewer(displayPath: string, reload: boolean): Promise<void>;
  closeViewer(): Promise<void>;
  dropSelection(): void;
  cancelPlacement(): void;
  syncOverlays(): void;
  captureView(): ViewSnapshot;
  restoreView(snapshot: ViewSnapshot): Promise<void>;
  afterOpen(): Promise<void>;
  refreshInfo(): Promise<void>;
  setPageSelection(pages: number[]): void;
  setSidebarBusy(busy: boolean): void;
  onDirtyChange(dirty: boolean, displayName: string | null): void;
  onSourceChange(path: string | null): void;
  showBookmarks(pages: number[]): void;
  confirmBreakingSignatures(): Promise<boolean>;
}

export class ActiveDocument {
  readonly annotations: AnnotationSession;
  readonly formValues = new Map<string, string>();
  private readonly bookmarks = new PageBookmarkStore();
  private readonly places = new ReadingPlaces();
  private placeReady = false;
  private readonly session: DocumentSession;
  private readonly pageEditor: PageEditor;
  private readonly protection: Protection;
  private readonly recovery: RecoveryKeeper;
  private recoveryKey: string = crypto.randomUUID();
  private shownPath: string | null = null;
  private settlingUnsaved = false;

  constructor(
    private readonly host: DocumentHost,
    private readonly view: DocumentViewPort,
  ) {
    this.annotations = new AnnotationSession({
      gateEnabled: () => false,
      isDirty: () => this.session.isDirty,
    });
    this.session = new DocumentSession(
      {
        annotations: () => this.annotations.all(),
        formFields: () => [...this.formValues.entries()].map(([name, value]) => savedField(name, value)),
      },
      host,
    );
    this.recovery = new RecoveryKeeper(host, () => this.recoveryCopy());
    this.protection = new Protection({
      session: this.session,
      toolbar: view.toolbar,
      passwords: host.passwords,
      msg: host.messages.msg,
      notify: (text, isError) => host.ui.notify(text, isError),
      setDirty: (dirty) => this.setDirty(dirty),
    });
    this.pageEditor = new PageEditor({
      ready: () => this.session.isOpen && this.view.isLoaded(),
      refused: () => this.protection.refuse() || !this.view.toolbar.allowed(),
      pageCount: () => this.view.pageCount(),
      currentPage: () => this.view.currentPage(),
      sourceName: () => (this.session.sourcePath ? fileNameOf(this.session.sourcePath) : null),
      current: async () => ({
        path: await this.session.materialize(),
        page: this.view.currentPage(),
        dirty: this.session.isDirty,
        pageOrder: this.bookmarks.pageOrder,
      }),
      pagesRearranged: (slots) => {
        this.bookmarks.follow(slots);
        this.showBookmarks();
      },
      restorePageOrder: (order) => {
        this.bookmarks.restoreOrder(order);
        this.showBookmarks();
      },
      show: async (path) => {
        const workingCopy = await this.showInViewer(path, true);
        this.session.replacedWorkingCopy(workingCopy ?? path);
        this.showBookmarks();
        this.view.dropSelection();
      },
      setDirty: (dirty) => this.setDirty(dirty),
      goToPage: (page) => {
        if (page !== this.view.currentPage()) {
          this.view.goToPage(Math.min(page, this.view.pageCount()), true);
        }
      },
      setSelection: (pages) => this.view.setPageSelection(pages),
      setBusy: (busy) => this.view.setSidebarBusy(busy),
      rearrange: async (input, slots, name) => {
        const out = await this.host.tempPath(`pages-${name}`);
        await this.host.rearrangePages(input, out, slots);
        return out;
      },
      pageCountOf: (path) => this.host.pageCountOf(path),
      readPicture: (path) => this.host.readPicture(path),
      failed: (kind, err) => {
        const { msg, errText } = this.host.messages;
        this.host.ui.notify(msg(kind === "adjust" ? "msgAdjustFailed" : "msgPagesFailed", { err: errText(err) }), true);
      },
    });
    this.annotations.onChange(() => {
      this.setDirty(true);
      this.pageEditor.clearRedo();
    });
  }

  get isOpen(): boolean { return this.session.isOpen; }
  get sourcePath(): string | null { return this.session.sourcePath; }
  get saveTarget(): string | null { return this.session.saveTarget; }
  get displayName(): string | null { return this.session.displayName; }
  get pendingName(): string | null { return this.session.pendingName; }
  get filePassword(): string | null { return this.session.filePassword; }
  get isDirty(): boolean { return this.session.isDirty; }
  get isProtected(): boolean { return this.session.isProtected; }
  get isUnsavedCopy(): boolean { return this.session.isUnsavedCopy; }
  get isUnlocked(): boolean { return this.session.isUnlocked; }
  get busy(): boolean { return this.pageEditor.busy; }
  get isSettlingUnsaved(): boolean { return this.settlingUnsaved; }

  hasPendingEdits(): boolean { return this.session.hasPendingEdits(); }

  materialize(opts?: { annotations?: boolean }): Promise<string> {
    return this.session.materialize(opts);
  }

  refuseIfProtected(): boolean { return this.protection.refuse(); }

  editPassword(): Promise<void> { return this.protection.edit(); }

  isBookmarked(page: number): boolean { return this.bookmarks.has(page); }

  toggleBookmark(page: number): void {
    this.bookmarks.toggle(page);
    this.showBookmarks();
  }

  removeBookmark(page: number): void {
    this.bookmarks.remove(page);
    this.showBookmarks();
  }

  private showBookmarks(): void {
    this.view.showBookmarks(this.bookmarks.pages());
  }

  private sourceOpened(path: string): void {
    this.bookmarks.load(path, this.view.pageCount());
    this.showBookmarks();
    this.view.onSourceChange(path);
  }

  rememberPlace(): void {
    const path = this.session.sourcePath;
    if (this.placeReady && path && !this.session.isUnsavedCopy) this.places.remember(path, this.view.currentPage());
  }

  private resumeReading(path: string): void {
    const page = Math.min(this.places.pageOf(path), this.view.pageCount());
    if (page > 1) this.view.goToPage(page, true);
    this.placeReady = true;
  }

  private forgetSource(): void {
    this.recoveryKey = crypto.randomUUID();
    this.session.restore(null);
    this.bookmarks.clear();
    this.showBookmarks();
    this.view.onSourceChange(null);
  }

  setDirty(dirty: boolean): void {
    this.session.markDirty(dirty);
    this.view.onDirtyChange(dirty, this.session.displayName);
    if (dirty && !this.session.involvesPassword) this.recovery.changed();
    else this.recovery.forget(this.recoveryKey);
  }

  secureChanges(): Promise<void> { return this.recovery.flush(); }

  forgetRecovery(): Promise<void> { return this.recovery.forgetAll(); }

  private recoveryCopy(): RecoveryCopy | "busy" | null {
    if (this.pageEditor.busy) return "busy";
    const base = this.session.basePath;
    if (!base || !this.session.isDirty || this.session.involvesPassword) return null;
    return {
      key: this.recoveryKey,
      base,
      name: this.session.displayName ?? fileNameOf(base),
      savePath: this.session.isUnsavedCopy ? null : this.session.saveTarget,
      state: structuredClone({
        page: this.view.currentPage(),
        annotations: this.annotations.all(),
        forms: [...this.formValues.entries()],
        bookmarks: this.bookmarks.snapshot(),
        pendingName: this.session.pendingName,
        suggestedPath: this.session.suggestedPath,
      }),
    };
  }

  async openRecovered(copy: RecoveredDocument): Promise<boolean> {
    const { filePath, savePath, sourceUnchanged, state } = copy;
    this.placeReady = false;
    this.annotations.apply();
    try {
      const workingCopy = await this.showInViewer(filePath, false, state);
      this.pageEditor.clear();
      this.session.opened(filePath, workingCopy);
      this.bookmarks.restore(state.bookmarks);
      if (savePath && sourceUnchanged) {
        this.session.adoptSavePath(savePath);
      } else {
        this.session.markUnsavedCopy(savePath ?? state.suggestedPath);
        this.bookmarks.detachFromFile();
      }
      if (state.pendingName) this.session.rename(splitFileName(state.pendingName)[0]);
      this.showBookmarks();
      this.view.onSourceChange(this.session.sourcePath);
      this.protection.sync();
      this.setDirty(true);
      await this.view.afterOpen();
      this.view.goToPage(Math.min(state.page, this.view.pageCount()), true);
      this.placeReady = true;
      await this.view.refreshInfo();
    } catch (err) {
      this.host.ui.notify(this.host.messages.msg("msgOpenFailed", { err: String(err) }), true);
      return false;
    }
    await this.recovery.flush();
    return !this.session.isDirty || this.recovery.holds(this.recoveryKey);
  }

  markClean(): void {
    this.session.markDirty(false);
  }

  setFormValue(name: string, val: string): void {
    if (this.protection.refuse()) return;
    this.formValues.set(name, val);
    this.setDirty(true);
  }

  rename(stem: string): boolean {
    if (!this.session.isOpen) return false;
    if (!this.session.rename(stem)) {
      this.host.ui.notify(this.host.messages.msg("msgRenameInvalid"), true);
      return false;
    }
    this.setDirty(this.session.needsSave);
    return true;
  }

  async openPdf(path: string, password?: string | null): Promise<void> {
    await this.openFile(path, password ?? null, () => {});
  }

  private async openFile(path: string, password: string | null, opened: () => void): Promise<void> {
    this.rememberPlace();
    this.placeReady = false;
    this.session.forgetName();
    this.annotations.apply();
    if (password) {
      await this.openProtected(path, password);
      if (this.session.isOpen) opened();
      return;
    }
    try {
      const workingCopy = await this.showInViewer(path);
      this.pageEditor.clear();
      this.session.opened(path, workingCopy);
      this.sourceOpened(path);
      this.protection.sync();
      this.setDirty(false);
      opened();
      this.resumeReading(path);
      await this.view.afterOpen();
      await this.view.refreshInfo();
    } catch (err: unknown) {
      const why = String(err);
      if (why.includes("PasswordException") || why.includes("password")) {
        await this.openProtected(path);
        if (this.session.isOpen) opened();
      } else {
        this.host.ui.notify(this.host.messages.msg("msgOpenFailed", { err: why }), true);
      }
    }
  }

  async openPictures(paths: string[]): Promise<void> {
    const { msg, errText } = this.host.messages;
    const { name, suggested } = picturesDocument(paths);
    let pdf: string;
    try {
      pdf = await this.host.picturesToNewPdf(paths, name);
    } catch (err) {
      this.host.ui.notify(msg("msgImageFailed", { err: errText(err) }), true);
      return;
    }
    await this.openPdf(pdf);
    if (this.session.sourcePath === pdf) {
      this.session.markUnsavedCopy(suggested);
      this.bookmarks.detachFromFile();
      this.setDirty(true);
    }
  }

  async openTransferred(t: StartupArgs): Promise<void> {
    const file = t.filePath;
    if (!file) return;
    await this.openFile(file, t.password ?? null, () => this.takeOver(t));
    if (this.session.isOpen && t.page) {
      this.view.goToPage(Math.min(t.page, this.view.pageCount()), true);
    }
  }

  private takeOver(t: StartupArgs): void {
    if (t.unsaved) {
      this.session.markUnsavedCopy();
      this.bookmarks.detachFromFile();
    } else if (t.savePath) {
      this.session.adoptSavePath(t.savePath);
      this.sourceOpened(t.savePath);
    }
    if (t.unlocked) this.session.markUnlocked();
    if (t.newPassword) {
      this.session.protect(t.newPassword);
      this.protection.sync();
    }
    this.setDirty(!!(t.dirty || t.unsaved));
  }

  async toTransfer(): Promise<{ args: StartupArgs; name: string | null }> {
    const page = this.view.currentPage();
    this.annotations.apply();
    const base = { shouldPrint: false, page };
    if (this.session.isProtected) {
      return { args: { ...base, filePath: this.session.sourcePath, password: this.session.filePassword }, name: null };
    }
    const unsaved = this.session.isUnsavedCopy;
    if (!this.session.isDirty && !unsaved) {
      return { args: { ...base, filePath: this.session.sourcePath }, name: null };
    }
    const file = await this.session.materialize();
    return {
      args: {
        ...base,
        filePath: file,
        unsaved,
        dirty: this.session.isDirty,
        savePath: unsaved ? null : this.session.saveTarget,
        unlocked: this.session.isUnlocked,
        newPassword: this.session.pendingPassword,
      },
      name: unsaved ? this.session.displayName : null,
    };
  }

  async save(forceDialog: boolean): Promise<void> {
    await this.pageEditor.whenIdle();
    const { msg, errText } = this.host.messages;
    const current = this.session.saveTarget;
    if (!current || this.protection.refuse()) return;
    let target = current;
    const { dialog, renameTo } = this.session.planSave(forceDialog);
    if (dialog !== null) {
      const picked = await this.host.savePdfDialog(dialog);
      if (!picked) return;
      target = picked;
    }
    if (target === current && !(await this.view.confirmBreakingSignatures())) return;
    const redacting = this.session.hasRedactions();
    if (redacting) {
      const ok = await this.host.ui.ask(msg("msgRedactConfirm"), msg("msgRedactTitle"));
      if (!ok) return;
    }
    this.view.toolbar.setSaving(true);
    try {
      await this.pageEditor.runWhenIdle(() => this.session.saveTo(target));
      if (dialog !== null) this.session.savedAs();
      this.bookmarks.savedTo(target);
      this.view.onSourceChange(target);
      if (renameTo) {
        const page = this.view.currentPage();
        try {
          await this.host.renameFile(target, renameTo);
        } catch (err) {
          this.session.renameFailed();
          this.setDirty(false);
          const code = errorCode(err);
          this.host.ui.notify(
            code === "exists" ? msg("msgRenameExists")
              : code === "invalid-name" ? msg("msgRenameInvalid")
              : msg("msgRenameFailed", { err: errText(err) }),
            true,
          );
          this.view.toolbar.flashSave("ok");
          return;
        }
        const password = this.session.filePassword;
        this.session.saved(renameTo);
        this.bookmarks.renamedTo(renameTo);
        await this.openPdf(renameTo, password);
        this.view.goToPage(page, true);
        this.host.ui.notify(msg("msgRenamed", { name: fileNameOf(renameTo) }));
        this.view.toolbar.flashSave("ok");
        return;
      }
      this.setDirty(false);
      if (redacting) {
        const page = this.view.currentPage();
        await this.openPdf(target, this.session.filePassword);
        this.view.goToPage(page, false);
      }
      this.protection.sync();
      this.host.ui.notify(msg(this.session.isProtected ? "msgSavedProtected" : "msgSaved"));
      this.view.toolbar.flashSave("ok");
    } catch (err: unknown) {
      this.host.ui.notify(msg("msgSaveFailed", { err: errText(err) }), true);
      this.view.toolbar.flashSave("error");
    } finally {
      this.view.toolbar.setSaving(false);
    }
  }

  async settleUnsaved(key: "msgSaveBeforeClose" | "msgSaveBeforeOpen" = "msgSaveBeforeClose"): Promise<boolean> {
    if (!this.session.isDirty) return true;
    const { msg } = this.host.messages;
    const answer = await this.host.askUnsaved({
      title: msg("msgUnsavedTitle"),
      text: msg(key, { name: this.session.displayName ?? "" }),
      yes: msg("msgYes"),
      no: msg("msgNo"),
      cancel: msg("msgCancel"),
    });
    if (answer === "cancel") return false;
    if (answer === "discard") return true;
    this.settlingUnsaved = true;
    try {
      await this.save(false);
    } finally {
      this.settlingUnsaved = false;
    }
    return !this.session.isDirty;
  }

  async undoRedo(redo: boolean): Promise<void> {
    if (redo ? this.annotations.redo() : this.annotations.undo()) {
      this.view.dropSelection();
      this.view.syncOverlays();
      this.setDirty(true);
      return;
    }
    await this.pageEditor.step(redo);
  }

  discardDraft(): void {
    const dirty = this.annotations.discard();
    if (dirty === null) return;
    this.view.dropSelection();
    this.view.syncOverlays();
    this.setDirty(dirty || this.session.pendingName !== null);
  }

  deletePages(pages: readonly number[]): Promise<"done" | "cannot-delete-all" | "skipped"> {
    return this.pageEditor.deletePages(pages);
  }

  rotatePages(pages: readonly number[], quarterTurns: number): Promise<boolean> {
    return this.pageEditor.rotatePages(pages, quarterTurns);
  }

  movePages(pages: readonly number[], insertAt: number): Promise<boolean> {
    return this.pageEditor.movePages(pages, insertAt);
  }

  insertBlank(after: number, width: number, height: number): Promise<boolean> {
    return this.pageEditor.insertBlank(after, width, height);
  }

  insertFiles(after: number, paths: readonly string[]): Promise<boolean> {
    return this.pageEditor.insertFiles(after, paths);
  }

  applyPageTransform(transform: PageTransform, opts?: { kind?: "pages" | "adjust"; guarded?: boolean }): Promise<boolean> {
    return this.pageEditor.apply(transform, opts);
  }

  runBusy<T>(body: () => Promise<T>): Promise<T | undefined> {
    return this.pageEditor.runBusy(body);
  }

  park(): ParkedDocument | null {
    if (!this.shownPath || !this.view.isLoaded()) return null;
    this.annotations.apply();
    this.rememberPlace();
    this.placeReady = false;
    void this.recovery.flush();
    this.view.dropSelection();
    this.view.cancelPlacement();
    return {
      session: this.session.snapshot(),
      annotations: this.annotations.snapshot(),
      history: this.pageEditor.snapshot(),
      forms: [...this.formValues.entries()],
      bookmarks: this.bookmarks.snapshot(),
      shownPath: this.shownPath,
      view: this.view.captureView(),
      recoveryKey: this.recoveryKey,
    };
  }

  async restoreParked(p: ParkedDocument): Promise<boolean> {
    this.recoveryKey = p.recoveryKey;
    this.session.restore(p.session);
    this.annotations.restoreParked(p.annotations);
    this.pageEditor.restore(p.history);
    this.bookmarks.restore(p.bookmarks);
    this.formValues.clear();
    for (const [name, value] of p.forms) this.formValues.set(name, value);
    this.view.dropSelection();
    this.shownPath = p.shownPath;
    try {
      await this.view.loadViewer(p.shownPath, false);
    } catch (err) {
      this.host.ui.notify(this.host.messages.msg("msgOpenFailed", { err: String(err) }), true);
      return false;
    }
    this.showBookmarks();
    this.view.onSourceChange(this.session.sourcePath);
    await this.view.restoreView(p.view);
    this.placeReady = true;
    this.protection.sync();
    this.setDirty(this.session.isDirty);
    await this.view.refreshInfo();
    return true;
  }

  async close(): Promise<void> {
    this.rememberPlace();
    this.placeReady = false;
    this.recovery.forget(this.recoveryKey);
    this.annotations.clear();
    this.pageEditor.clear();
    this.formValues.clear();
    this.forgetSource();
    this.shownPath = null;
    this.view.dropSelection();
    this.view.cancelPlacement();
    await this.view.closeViewer();
    this.protection.sync();
    this.setDirty(false);
  }

  companionSource(
    parked: ParkedDocument | null | undefined,
    preview: string | null,
  ): { path: string; password: string | null; page: number } | null {
    if (!parked) return null;
    return preview
      ? { path: preview, password: null, page: parked.view.page }
      : { path: parked.shownPath, password: parked.session.lock, page: parked.view.page };
  }

  asWorkspaceSource(): ShownDocument<ParkedDocument> {
    return {
      isOpen: () => this.session.isOpen,
      title: () => this.session.displayName,
      isDirty: () => this.session.isDirty,
      canLeave: () => !this.pageEditor.busy && this.view.toolbar.allowed(),
      canOpen: () => this.view.toolbar.allowed(),
      fileOf: (p) => {
        const s = p ? p.session : null;
        if (s) return s.unsavedCopy ? null : s.sourcePath;
        return this.session.isUnsavedCopy ? null : this.session.sourcePath;
      },
      park: () => this.park(),
      show: (p) => this.restoreParked(p),
      clear: () => this.forgetSource(),
      close: () => this.close(),
      drop: () => this.recovery.forget(this.recoveryKey),
      settleUnsaved: () => this.settleUnsaved("msgSaveBeforeClose"),
      previewActive: async () => {
        if (!this.session.isOpen) return null;
        this.annotations.apply();
        if (this.session.isProtected || !this.session.hasPendingEdits()) return null;
        return this.session.materialize();
      },
    };
  }

  private async showInViewer(
    path: string,
    reload = false,
    recovered?: Pick<RecoveryState, "annotations" | "forms">,
  ): Promise<string | null> {
    this.annotations.clear();
    this.formValues.clear();
    const working = await this.host.tempPath(`display-${fileNameOf(path)}`);
    const shown = await this.host.openForDisplay(path, working);
    this.annotations.load(recovered?.annotations ?? shown.annotations);
    for (const [name, value] of recovered?.forms ?? []) this.formValues.set(name, value);
    const workingCopy = shown.workingCopy ? working : null;
    const displayPath = workingCopy ?? path;
    await this.view.loadViewer(displayPath, reload);
    this.shownPath = displayPath;
    return workingCopy;
  }

  private async openProtected(fp: string, password?: string | null): Promise<void> {
    const { msg, errText } = this.host.messages;
    const name = fileNameOf(fp);
    let plain: string | null = null;
    let used = "";
    let failure: unknown = null;
    const tryOpen = async (pw: string): Promise<boolean> => {
      const tmp = await this.host.tempPath(`unlocked-${name}`);
      try {
        await this.host.decrypt(fp, tmp, pw);
      } catch (err) {
        if (errorCode(err) === "wrong-password") return false;
        failure = err;
        return true;
      }
      plain = tmp;
      used = pw;
      return true;
    };
    if (!(password && await tryOpen(password)) && !await this.host.passwords.askToOpen(name, tryOpen)) return;
    if (failure !== null || plain === null) {
      if (failure !== null) this.host.ui.notify(msg("msgOpenProtectedFailed", { err: errText(failure) }), true);
      return;
    }
    try {
      const workingCopy = await this.showInViewer(plain);
      this.pageEditor.clear();
      this.session.opened(fp, workingCopy ?? plain, used);
      this.sourceOpened(fp);
      this.protection.sync();
      this.setDirty(false);
      this.resumeReading(fp);
      await this.view.afterOpen();
      await this.view.refreshInfo();
    } catch (err) {
      this.host.ui.notify(msg("msgOpenProtectedFailed", { err: errText(err) }), true);
    }
  }
}
