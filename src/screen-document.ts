import type { SpokenDocument } from "./audio-export";
import { getTranslations, type Translations } from "./i18n";
import type { InfoPanel } from "./info-panel";
import { CSS_UNITS } from "./models";
import type { ReadAloudPlayer } from "./read-aloud-player";
import type { Toolbar, ToolbarEvent } from "./toolbar";

export interface PageLayout {
  readonly columns: number;
  readonly scroll: "vertical" | "horizontal";
  readonly even: boolean;
}

export type InfoRows = Pick<InfoPanel, "show" | "showRows">;

export interface ScreenDocument {
  readonly layout: PageLayout;
  readonly readAloud: ReadAloudPlayer;
  zoomStep(dir: 1 | -1): void | Promise<void>;
  fitPage(): void | Promise<void>;
  zoomWheel(px: number): void;
  setZoom(scale: number): void | Promise<void>;
  toggleFit?(mode: "fit-width" | "fit-height"): Promise<void>;
  actualSize?(): Promise<void>;
  setColumns?(n: number | null, even: boolean): void;
  setScrollMode?(mode: PageLayout["scroll"]): void;
  describe?(panel: InfoRows, t: Translations, language: string): void | Promise<void>;
  search(query: string): void;
  searchStep(dir: 1 | -1): void;
  handleKey(e: KeyboardEvent): boolean;
  spoken(): SpokenDocument | null;
}

export type ScreenCommand = Extract<ToolbarEvent, {
  type: "zoom-in" | "zoom-out" | "zoom-reset" | "zoom-wheel" | "zoom-set" | "zoom-real" | "fit-width" | "fit-height"
    | "columns" | "scroll-mode" | "info" | "read-aloud";
}>;

export interface ScreenWindow {
  readonly toolbar: Pick<Toolbar, "updateLayout" | "setInfoOpen">;
  readonly info: InfoRows & Pick<InfoPanel, "isOpen" | "close">;
  language(): string;
}

export function showLayout({ layout }: ScreenDocument, toolbar: ScreenWindow["toolbar"]): void {
  toolbar.updateLayout(layout.columns, layout.scroll, layout.even);
}

export async function showInfo(doc: ScreenDocument, { toolbar, info, language }: ScreenWindow): Promise<void> {
  const lang = language();
  const described = doc.describe?.(info, getTranslations(lang), lang);
  toolbar.setInfoOpen(info.isOpen);
  await described;
}

export async function runOnScreen(e: ScreenCommand, doc: ScreenDocument, window: ScreenWindow): Promise<void> {
  const { toolbar, info } = window;
  switch (e.type) {
    case "zoom-in": return doc.zoomStep(1);
    case "zoom-out": return doc.zoomStep(-1);
    case "zoom-reset": return doc.fitPage();
    case "zoom-wheel": return doc.zoomWheel(e.px);
    case "zoom-set": return doc.setZoom(e.scale / CSS_UNITS);
    case "zoom-real": return doc.actualSize?.();
    case "fit-width":
    case "fit-height": return doc.toggleFit?.(e.type);
    case "columns":
      if (!doc.setColumns) return;
      doc.setColumns(e.n, e.even ?? false);
      return showLayout(doc, toolbar);
    case "scroll-mode":
      if (!doc.setScrollMode) return;
      doc.setScrollMode(e.mode);
      return showLayout(doc, toolbar);
    case "info":
      if (!info.isOpen) return showInfo(doc, window);
      info.close();
      return toolbar.setInfoOpen(false);
    case "read-aloud": return doc.readAloud.toggle();
  }
}
