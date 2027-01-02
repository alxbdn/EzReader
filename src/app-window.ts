import { LogicalSize, PhysicalPosition, PhysicalSize } from "@tauri-apps/api/dpi";
import type { CloseChoice } from "./close-choice";
import { CSS_UNITS } from "./models";
import { a4WelcomeWindow, keepCentred, pageFitScale, planWindowFit, type Size } from "./window-fit";

interface Point { x: number; y: number }

export interface CloseRequest { preventDefault(): void }

export interface SystemWindow {
  isMaximized(): Promise<boolean>;
  maximize(): Promise<void>;
  unmaximize(): Promise<void>;
  isFullscreen(): Promise<boolean>;
  setFullscreen(on: boolean): Promise<void>;
  outerPosition(): Promise<Point>;
  outerSize(): Promise<Size>;
  innerSize(): Promise<Size>;
  setSize(size: LogicalSize | PhysicalSize): Promise<void>;
  setPosition(position: PhysicalPosition): Promise<void>;
  setFocus(): Promise<void>;
  onCloseRequested(handler: (event: CloseRequest) => void | Promise<void>): Promise<() => void>;
  destroy(): Promise<void>;
}

export interface SystemMonitor {
  scaleFactor: number;
  position: Point;
  size: Size;
  workArea: { position: Point; size: Size };
}

export interface DocumentView {
  page(): Size;
  viewer(): Size;
  scrollbars(): Size;
  room(): Size;
  preferredZoom(): number;
}

export interface OpenDocuments {
  readonly count: number;
  readonly active: unknown;
  readonly place: unknown;
  readonly anyDirty: boolean;
  settleAll(): Promise<boolean>;
}

export interface DocumentOnScreen {
  readonly isSettlingUnsaved: boolean;
  setDirty(dirty: boolean): void;
  forgetRecovery(): Promise<void>;
}

export interface AppWindowDeps {
  system: SystemWindow;
  currentMonitor(): Promise<SystemMonitor | null>;
  setResizeBorder(visible: boolean): Promise<void>;
  openingScreen(): { size: Size; panelWidth: number } | null;
  view: DocumentView;
  docs: OpenDocuments;
  activeDoc: DocumentOnScreen;
  audio: { readonly busy: boolean };
  askWhatToClose(): Promise<CloseChoice>;
  askToStopAudio(): Promise<boolean>;
  closeActiveTab(): Promise<void>;
}

const nextFrames = () => new Promise<void>((resolve) => setTimeout(resolve, 150));

export class AppWindow {
  private isFull = false;
  private maximizedBefore = false;
  private boundsBefore: (Point & Size) | null = null;
  private unlistenClose: (() => void) | null = null;
  private guardRegistering = false;
  private closing = false;

  constructor(private readonly deps: AppWindowDeps) {}

  get fullscreen(): boolean { return this.isFull; }

  async fitToOpeningScreen(): Promise<void> {
    if (!("__TAURI_INTERNALS__" in window)) return;
    try {
      if (this.isFull || await this.deps.system.isMaximized()) return;
      const monitor = await this.deps.currentMonitor();
      const opening = this.deps.openingScreen();
      if (!monitor || !opening) return;
      await this.resizeCentred(a4WelcomeWindow(
        { width: window.innerWidth, height: window.innerHeight },
        opening.size,
        this.logicalArea(monitor),
        opening.panelWidth,
      ), monitor);
    } catch (err) {
      console.warn("fit window to welcome:", err);
    }
  }

  async fitToDocument(): Promise<boolean> {
    if (!("__TAURI_INTERNALS__" in window)) return true;
    const { system, docs, view } = this.deps;
    const zoom = view.preferredZoom();
    try {
      if (this.isFull || docs.count > 1 || docs.place || await system.isMaximized()) return this.zoomShowsPage(zoom);
      const monitor = await this.deps.currentMonitor();
      if (!monitor) return this.zoomShowsPage(zoom);
      const plan = planWindowFit({
        page: view.page(),
        preferredScale: Number.isFinite(zoom) ? zoom / 100 * CSS_UNITS : null,
        window: { width: window.innerWidth, height: window.innerHeight },
        viewer: view.viewer(),
        scrollbars: view.scrollbars(),
        area: this.logicalArea(monitor),
      });
      if (await this.resizeCentred(plan.window, monitor)) await this.sizeSettles(plan.window);
      return plan.preferredFits && this.zoomShowsPage(zoom);
    } catch (err) {
      console.warn("fit window:", err);
      return this.zoomShowsPage(zoom);
    }
  }

  async toggleFullscreen(on = !this.isFull): Promise<void> {
    try {
      if (on) await this.enterFullscreen();
      else await this.exitFullscreen();
    } catch (err) {
      console.warn("full screen:", err);
    }
    this.isFull = on;
    document.body.classList.toggle("fullscreen", on);
  }

  async guardClose(): Promise<void> {
    if (this.unlistenClose || this.guardRegistering) return;
    this.guardRegistering = true;
    try {
      this.unlistenClose = await this.deps.system.onCloseRequested((event) => this.closeRequested(event));
    } finally {
      this.guardRegistering = false;
    }
  }

  async leaveWithoutAsking(): Promise<void> {
    this.unlistenClose?.();
    this.unlistenClose = null;
    await this.leave();
  }

  private async closeRequested(event: CloseRequest): Promise<void> {
    event.preventDefault();
    if (this.deps.activeDoc.isSettlingUnsaved || this.closing) return;
    this.closing = true;
    try {
      if (await this.mayLeave()) await this.leave();
    } finally {
      this.closing = false;
    }
  }

  private async mayLeave(): Promise<boolean> {
    const { docs, activeDoc, audio } = this.deps;
    if (docs.count > 1 && (docs.active || docs.place)) {
      const answer = await this.deps.askWhatToClose();
      if (answer === "cancel") return false;
      if (answer === "tab") {
        await this.deps.closeActiveTab();
        return false;
      }
    }
    if (audio.busy && !await this.deps.askToStopAudio()) return false;
    if (!docs.anyDirty) return true;
    if (!await docs.settleAll()) return false;
    activeDoc.setDirty(false);
    return true;
  }

  private async leave(): Promise<void> {
    await this.deps.activeDoc.forgetRecovery();
    await this.deps.system.destroy();
  }

  private async enterFullscreen(): Promise<void> {
    const { system } = this.deps;
    this.maximizedBefore = await system.isMaximized();
    if (this.maximizedBefore) await system.unmaximize();
    const pos = await system.outerPosition();
    const size = await system.outerSize();
    const before = { x: pos.x, y: pos.y, width: size.width, height: size.height };
    await this.deps.setResizeBorder(false).catch(() => {});
    await system.setFullscreen(true);
    await nextFrames();
    if (await system.isFullscreen() && await this.coversMonitor()) return;
    const monitor = await this.deps.currentMonitor();
    if (!monitor) return;
    this.boundsBefore = before;
    await system.setPosition(new PhysicalPosition(monitor.position.x, monitor.position.y));
    await system.setSize(new PhysicalSize(monitor.size.width, monitor.size.height));
    await system.setFocus();
  }

  private async exitFullscreen(): Promise<void> {
    const { system } = this.deps;
    await system.setFullscreen(false);
    const bounds = this.boundsBefore;
    this.boundsBefore = null;
    if (bounds) {
      await system.setSize(new PhysicalSize(bounds.width, bounds.height));
      await system.setPosition(new PhysicalPosition(bounds.x, bounds.y));
    }
    if (this.maximizedBefore) {
      this.maximizedBefore = false;
      await system.maximize();
    }
    await this.deps.setResizeBorder(true).catch(() => {});
  }

  private async coversMonitor(): Promise<boolean> {
    const monitor = await this.deps.currentMonitor();
    if (!monitor) return true;
    const pos = await this.deps.system.outerPosition();
    const size = await this.deps.system.outerSize();
    const m = monitor.position, ms = monitor.size;
    if (pos.x === 0 && pos.y === 0 && size.width >= ms.width && size.height >= ms.height) {
      return true;
    }
    return pos.x <= m.x && pos.y <= m.y
      && pos.x + size.width >= m.x + ms.width
      && pos.y + size.height >= m.y + ms.height;
  }

  private logicalArea({ workArea, scaleFactor }: SystemMonitor): Size {
    const sf = scaleFactor || 1;
    return { width: workArea.size.width / sf, height: workArea.size.height / sf };
  }

  private async resizeCentred(target: Size, { workArea, scaleFactor }: SystemMonitor): Promise<boolean> {
    if (Math.abs(target.width - window.innerWidth) <= 1 && Math.abs(target.height - window.innerHeight) <= 1) return false;
    const { system } = this.deps;
    const sf = scaleFactor || 1;
    const pos = await system.outerPosition();
    const outer = await system.outerSize();
    const inner = await system.innerSize();
    const next = {
      width: Math.round(target.width * sf) + outer.width - inner.width,
      height: Math.round(target.height * sf) + outer.height - inner.height,
    };
    const at = keepCentred(pos, outer, next, {
      x: workArea.position.x, y: workArea.position.y,
      width: workArea.size.width, height: workArea.size.height,
    });
    await system.setSize(new LogicalSize(target.width, target.height));
    await system.setPosition(new PhysicalPosition(at.x, at.y));
    return true;
  }

  private zoomShowsPage(zoom: number): boolean {
    if (!Number.isFinite(zoom)) return true;
    const room = this.deps.view.room();
    const biggest = pageFitScale(this.deps.view.page(), { width: room.width + 2, height: room.height + 2 });
    return zoom / 100 * CSS_UNITS <= biggest + 1e-6;
  }

  private async sizeSettles(target: Size): Promise<void> {
    for (let i = 0; i < 30; i++) {
      if (Math.abs(window.innerWidth - target.width) <= 2 && Math.abs(window.innerHeight - target.height) <= 2) break;
      await new Promise((r) => setTimeout(r, 16));
    }
    await new Promise((r) => requestAnimationFrame(() => r(null)));
  }
}
