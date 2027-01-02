// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { folderTree } from "../folder-tree";
import { OpenFolder, type FolderEntry } from "../open-folder";
import { WorkspaceTabs } from "../workspace-tabs";

const ROOT = "/work/Project";

function disk(files: Record<string, string[]>) {
  return vi.fn(async (path: string): Promise<FolderEntry[]> => {
    const names = files[path];
    if (!names) throw new Error("gone");
    return names.map((n) => ({ name: n.replace("/", ""), path: `${path}/${n.replace("/", "")}`, folder: n.endsWith("/") }));
  });
}

const files = () => ({
  [ROOT]: ["README.md", "chapter 10.md", "src/", "chapter 2.md"],
  [`${ROOT}/src`]: ["web/", "main.rs"],
  [`${ROOT}/src/web`]: ["index.ts"],
});
const open = (list: ReturnType<typeof disk>) => OpenFolder.open({ path: ROOT, name: "Project" }, list);
const shape = (folder: OpenFolder) => folder.rows().map((r) => [r.entry.name, r.branches.join(" ")]);
const same = (a: string, b: string) => a === b;

describe("an open folder", () => {
  it("lists folders first, then files in the order of their numbers, and reads one level at a time", async () => {
    const list = disk(files());
    const folder = await open(list);
    expect(shape(folder)).toEqual([["src", "fork"], ["chapter 2.md", "fork"], ["chapter 10.md", "fork"], ["README.md", "end"]]);
    expect(folder.readme).toBe(`${ROOT}/README.md`);
    expect(list).toHaveBeenCalledTimes(1);
    await folder.toggle(`${ROOT}/src`);
    await folder.toggle(`${ROOT}/src/web`);
    expect(shape(folder).slice(0, 4)).toEqual([["src", "fork"], ["web", "through fork"], ["index.ts", "through through end"], ["main.rs", "through end"]]);
    await folder.toggle(`${ROOT}/src`);
    expect(folder.rows()).toHaveLength(4);
  });

  it("unfolds the folders above a file, and knows the files of other folders", async () => {
    const folder = await open(disk(files()));
    expect(await folder.reveal(`${ROOT}/src/web/index.ts`, same)).toBe(`${ROOT}/src/web/index.ts`);
    expect(shape(folder).slice(0, 3)).toEqual([["src", "fork"], ["web", "through fork"], ["index.ts", "through through end"]]);
    for (const other of [`${ROOT}/gone/a.md`, `${ROOT}/src/gone.rs`, "/work/Project 2/a.md", "a.md"]) expect(await folder.reveal(other, same)).toBeNull();
  });

  it("follows the disk, and closes a folder that is gone", async () => {
    const on = files() as Record<string, string[]>;
    const folder = await open(disk(on));
    await folder.toggle(`${ROOT}/src`);
    expect(await folder.refresh()).toBe(false);
    on[ROOT] = ["src/", "new.md"];
    delete on[`${ROOT}/src`];
    expect(await folder.refresh()).toBe(true);
    expect(shape(folder)).toEqual([["src", "fork"], ["new.md", "end"]]);
  });
});

describe("the tree of a folder", () => {
  it("marks the file on screen and the files with changes, opens files and unfolds folders", async () => {
    const folder = await open(disk(files()));
    folder.current = `${ROOT}/README.md`;
    const on = { openFile: vi.fn(), toggle: vi.fn() };
    const tree = folderTree(folder, [`${ROOT}/chapter 10.md`], same, on);
    document.body.append(tree);
    const rows = [...tree.querySelectorAll<HTMLButtonElement>(".tree-row")];
    expect(rows.filter((r) => r.classList.contains("current")).map((r) => r.textContent)).toEqual(["README.md"]);
    expect(rows.filter((r) => r.classList.contains("dirty")).map((r) => r.textContent)).toEqual(["chapter 10.md"]);
    expect(rows[1]!.title).toBe("chapter 2.md");
    rows[1]!.click();
    expect(on.openFile).toHaveBeenCalledWith(`${ROOT}/chapter 2.md`);
    rows[0]!.click();
    rows[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(on.toggle).toHaveBeenCalledTimes(2);
    rows[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(document.activeElement).toBe(rows[1]);
    tree.remove();
  });
});

describe("the tabs of the workspaces", () => {
  it("shows the house, the list and one tab per workspace, with a cross on the one on screen", async () => {
    const on = { home: vi.fn(), menu: vi.fn(), show: vi.fn(), close: vi.fn() };
    const tabs = new WorkspaceTabs(on);
    const project = await open(disk(files()));
    const courses = await OpenFolder.open({ path: "/work/Courses", name: "Courses" }, async () => []);
    const [house, list] = [...tabs.el.querySelectorAll<HTMLButtonElement>(".ws-square")];
    tabs.render([], null, () => false);
    expect(house!.classList.contains("active")).toBe(false);
    tabs.render([project], null, () => false);
    expect(house!.classList.contains("active")).toBe(true);
    tabs.render([project, courses], project, (folder) => folder === courses);
    expect(house!.classList.contains("active")).toBe(false);
    const shown = () => [...tabs.el.querySelectorAll<HTMLElement>(".ws-tab")];
    expect(shown().map((t) => [t.textContent, t.className, !!t.querySelector(".ws-close")])).toEqual([["Project", "ws-tab active", true], ["Courses", "ws-tab dirty", false]]);
    house!.click();
    list!.click();
    shown()[1]!.querySelector<HTMLButtonElement>(".ws-open")!.click();
    shown()[0]!.querySelector<HTMLButtonElement>(".ws-close")!.click();
    shown()[1]!.dispatchEvent(new MouseEvent("auxclick", { button: 1 }));
    expect(on.home).toHaveBeenCalledTimes(1);
    expect(on.menu).toHaveBeenCalledWith(list);
    expect(on.show).toHaveBeenCalledWith(courses);
    expect(on.close.mock.calls).toEqual([[project], [courses]]);
    tabs.applyTranslations({ home: "Accueil", workspaces: "Espaces de travail" });
    expect([house!.title, list!.title, shown().length]).toEqual(["Accueil", "Espaces de travail", 2]);
  });
});
