// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { FolderBar } from "../folder-bar";
import { FolderPage } from "../folder-page";
import { folderTree } from "../folder-tree";
import { OpenFolder, type FolderEntry } from "../open-folder";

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
    folder.folded = true;
    expect(folder.rows()).toEqual([]);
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
  it("marks the file on screen, opens files and unfolds folders", async () => {
    const folder = await open(disk(files()));
    folder.current = `${ROOT}/README.md`;
    const on = { openFile: vi.fn(), toggle: vi.fn() };
    const tree = folderTree(folder, same, on);
    document.body.append(tree);
    const rows = [...tree.querySelectorAll<HTMLButtonElement>(".tree-row")];
    expect(rows.filter((r) => r.classList.contains("current")).map((r) => r.textContent)).toEqual(["README.md"]);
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

describe("the bar of the folders", () => {
  it("opens a folder, removes only the one on screen, and adds one", () => {
    const on = { open: vi.fn(), forget: vi.fn(), add: vi.fn() };
    const bar = new FolderBar(on);
    const [project, courses] = [{ path: ROOT, name: "Project" }, { path: "/work/Courses", name: "Courses" }];
    bar.show([project, courses], ROOT);
    const items = [...bar.el.querySelectorAll<HTMLElement>(".folder-item")];
    expect(items.map((i) => [i.textContent, i.classList.contains("active"), !!i.querySelector(".folder-forget")])).toEqual([["Project", true, true], ["Courses", false, false]]);
    items[1]!.querySelector<HTMLButtonElement>(".folder-open")!.click();
    expect(on.open).toHaveBeenCalledWith(courses);
    items[0]!.querySelector<HTMLButtonElement>(".folder-forget")!.click();
    expect(on.forget).toHaveBeenCalledWith(project);
    bar.el.querySelector<HTMLButtonElement>(".folder-add")!.click();
    expect(on.add).toHaveBeenCalled();
  });
});

describe("the page of a folder", () => {
  it("says what to do", async () => {
    const page = new FolderPage("Choose a file");
    expect((await page.chapter(0)).body.textContent).toBe("Choose a file");
    await expect(page.chapter(1)).rejects.toThrow();
  });
});
