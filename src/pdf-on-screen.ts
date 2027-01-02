import type { SpokenDocument } from "./audio-export";
import type { Translations } from "./i18n";
import { CSS_UNITS } from "./models";
import type { PdfSearch } from "./pdf-search";
import type { PdfViewer } from "./pdf-viewer";
import type { ReadAloudPlayer } from "./read-aloud-player";
import type { InfoRows, PageLayout, ScreenDocument } from "./screen-document";
import type { ViewZoom } from "./view-zoom";

export interface PdfOnScreenDeps {
  readonly viewer: Pick<PdfViewer, "document" | "columnCount" | "scrollMode" | "evenSpread" | "setColumns" | "setScrollMode">;
  readonly zoom: Pick<ViewZoom, "step" | "set" | "wheelBy" | "toggleFit" | "actualSize">;
  readonly search: Pick<PdfSearch, "search" | "step">;
  readonly readAloud: ReadAloudPlayer;
  center(): { x: number; y: number };
  defaultZoom(): Promise<void>;
  name(): string;
  fonts(): Promise<string[]>;
  spoken(): SpokenDocument | null;
}

export class PdfOnScreen implements ScreenDocument {
  readonly readAloud: ReadAloudPlayer;

  constructor(private readonly deps: PdfOnScreenDeps) {
    this.readAloud = deps.readAloud;
  }

  get layout(): PageLayout {
    const { columnCount, scrollMode, evenSpread } = this.deps.viewer;
    return { columns: columnCount, scroll: scrollMode, even: evenSpread };
  }

  zoomStep(dir: 1 | -1): Promise<void> { return this.deps.zoom.step(dir); }
  fitPage(): Promise<void> { return this.deps.defaultZoom(); }
  zoomWheel(px: number): void { this.deps.zoom.wheelBy(px, this.deps.center()); }
  setZoom(scale: number): Promise<void> { return this.deps.zoom.set(scale * CSS_UNITS); }
  toggleFit(mode: "fit-width" | "fit-height"): Promise<void> { return this.deps.zoom.toggleFit(mode); }
  actualSize(): Promise<void> { return this.deps.zoom.actualSize(); }

  setColumns(n: number | null, even: boolean): void {
    const { viewer } = this.deps;
    viewer.setColumns(n, even);
    if (n !== null && viewer.scrollMode === "horizontal") viewer.setScrollMode("vertical");
  }

  setScrollMode(mode: PageLayout["scroll"]): void { this.deps.viewer.setScrollMode(mode); }

  async describe(panel: InfoRows, t: Translations, language: string): Promise<void> {
    const { document } = this.deps.viewer;
    if (document) await panel.show(document, this.deps.name(), t, language, () => this.deps.fonts());
  }

  search(query: string): void { void this.deps.search.search(query); }
  searchStep(dir: 1 | -1): void { this.deps.search.step(dir); }
  handleKey(e: KeyboardEvent): boolean { return this.readAloud.handleKey(e); }
  spoken(): SpokenDocument | null { return this.deps.spoken(); }
}
