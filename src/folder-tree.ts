import { ICON_FOLDER, ICON_FOLDER_OPEN } from "./icons";
import type { OpenFolder, TreeRow } from "./open-folder";

export interface FolderTreeHandlers {
  openFile(path: string): void;
  toggle(path: string): void;
}

function rowFor({ entry, branches, expanded }: TreeRow, current: boolean, dirty: boolean, on: FolderTreeHandlers): HTMLElement {
  const row = document.createElement("button");
  row.type = "button";
  row.className = `tree-row${entry.folder ? " folder" : ""}${current ? " current" : ""}${dirty ? " dirty" : ""}`;
  row.dataset["path"] = entry.path;
  row.title = entry.name;
  row.tabIndex = current ? 0 : -1;
  row.setAttribute("role", "treeitem");
  row.setAttribute("aria-level", String(branches.length));
  row.setAttribute("aria-selected", String(current));
  if (entry.folder) row.setAttribute("aria-expanded", String(expanded));
  for (const branch of branches) {
    const line = document.createElement("i");
    line.className = `tree-${branch}`;
    row.append(line);
  }
  if (entry.folder) {
    const icon = document.createElement("span");
    icon.className = "tree-icon";
    icon.innerHTML = expanded ? ICON_FOLDER_OPEN : ICON_FOLDER;
    row.append(icon);
  }
  const name = document.createElement("span");
  name.className = "tree-name";
  name.textContent = entry.name;
  row.append(name);
  row.addEventListener("click", () => (entry.folder ? on.toggle(entry.path) : on.openFile(entry.path)));
  row.addEventListener("keydown", (e) => steer(e, row, entry.folder ? expanded : null, () => on.toggle(entry.path)));
  return row;
}

function steer(e: KeyboardEvent, row: HTMLElement, expanded: boolean | null, toggle: () => void): void {
  const step = e.key === "ArrowDown" ? row.nextElementSibling : e.key === "ArrowUp" ? row.previousElementSibling : undefined;
  const folds = (e.key === "ArrowRight" && expanded === false) || (e.key === "ArrowLeft" && expanded === true);
  if (step === undefined && !folds) return;
  e.preventDefault();
  e.stopPropagation();
  if (folds) toggle();
  else if (step instanceof HTMLElement) step.focus();
}

export function folderTree(folder: OpenFolder, unsaved: readonly string[], samePath: (a: string, b: string) => boolean, on: FolderTreeHandlers): HTMLElement {
  const tree = document.createElement("div");
  tree.className = "folder-tree";
  tree.setAttribute("role", "tree");
  tree.setAttribute("aria-label", folder.name);
  const isCurrent = (path: string) => folder.current !== null && samePath(folder.current, path);
  const isDirty = (path: string) => unsaved.some((file) => samePath(file, path));
  tree.append(...folder.rows().map((row) => rowFor(row, !row.entry.folder && isCurrent(row.entry.path), isDirty(row.entry.path), on)));
  if (!tree.querySelector('[tabindex="0"]')) tree.firstElementChild?.setAttribute("tabindex", "0");
  return tree;
}
