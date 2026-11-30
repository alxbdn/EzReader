import { getCurrentWindow } from "@tauri-apps/api/window";
import { isMac } from "./platform";

const ICON_MIN = `<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M0 5h10" stroke="currentColor" stroke-width="1"/></svg>`;
const ICON_MAX = `<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><rect x="0.5" y="0.5" width="9" height="9" fill="none" stroke="currentColor" stroke-width="1"/></svg>`;
const ICON_RESTORE = `<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><rect x="0.5" y="2.5" width="7" height="7" fill="none" stroke="currentColor" stroke-width="1"/><path d="M2.5 2.5V0.5h7v7h-2" fill="none" stroke="currentColor" stroke-width="1"/></svg>`;
const ICON_CLOSE = `<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M0 0l10 10M10 0L0 10" stroke="currentColor" stroke-width="1"/></svg>`;

export interface WindowControlLabels {
  minimize: string;
  maximize: string;
  restore: string;
  close: string;
}

export function mountWindowControls(row: HTMLElement, getLabels: () => WindowControlLabels): () => void {
  if (!("__TAURI_INTERNALS__" in window)) return () => {};

  const win = getCurrentWindow();
  row.setAttribute("data-tauri-drag-region", "");
  document.body.classList.add("custom-titlebar");

  if (isMac) {
    const syncFullscreen = async () => {
      try { document.body.classList.toggle("mac-fullscreen", await win.isFullscreen()); } catch {}
    };
    void syncFullscreen();
    void win.onResized(() => { void syncFullscreen(); }).catch(() => {});
    return () => {};
  }

  const group = document.createElement("div");
  group.className = "window-controls";

  const labels = getLabels();
  const make = (cls: string, icon: string, title: string, onClick: () => void) => {
    const btn = document.createElement("button");
    btn.className = `window-control ${cls}`;
    btn.innerHTML = icon;
    label(btn, title);
    btn.tabIndex = -1;
    btn.addEventListener("click", onClick);
    btn.addEventListener("dblclick", (e) => e.stopPropagation());
    group.append(btn);
    return btn;
  };

  const minBtn = make("wc-min", ICON_MIN, labels.minimize, () => { void win.minimize(); });
  const maxBtn = make("wc-max", ICON_MAX, labels.maximize, () => { void win.toggleMaximize(); });
  const closeBtn = make("wc-close", ICON_CLOSE, labels.close, () => { void win.close(); });

  row.append(group);

  let maximized = false;
  const relabel = () => {
    const l = getLabels();
    label(minBtn, l.minimize);
    label(maxBtn, maximized ? l.restore : l.maximize);
    label(closeBtn, l.close);
  };
  const syncMax = async () => {
    try {
      maximized = await win.isMaximized();
      maxBtn.innerHTML = maximized ? ICON_RESTORE : ICON_MAX;
      relabel();
      document.body.classList.toggle("window-maximized", maximized);
    } catch {}
  };
  void syncMax();
  void win.onResized(() => { void syncMax(); }).catch(() => {});
  return relabel;
}

function label(btn: HTMLElement, text: string): void {
  btn.title = text;
  btn.setAttribute("aria-label", text);
}
