import type { Page } from "@playwright/test";
import { expect, start, test } from "./fixture";
import { emit } from "./helpers";

const ROOT = "/work/Project";
const reader = (page: Page) => page.locator("#web-page-reader");
const frame = (page: Page) => page.frameLocator("#web-page-reader .web-page-frame");
const row = (page: Page, name: string) => page.locator(".tree-row:visible").filter({ hasText: name });
const item = (page: Page, name: string) => reader(page).locator(".folder-item").filter({ hasText: name });
const tabs = (page: Page) => page.locator(".side-tab[data-tab]");

async function open(page: Page, { doc = false, folders = [] as { path: string; name: string }[], readme = true } = {}) {
  const tree = {
    [ROOT]: ["src/", "Guide.pdf", "notes.md", ...(readme ? ["README.md"] : [])],
    [`${ROOT}/src`]: ["main.py"],
  };
  await start(page, {
    doc,
    stub: { folders, tree },
    files: { "README.md": Buffer.from("# Project\n\nHello."), "notes.md": Buffer.from("# Notes\n"), "main.py": Buffer.from("print(1)\n") },
  });
}

const drop = (page: Page, path: string) => emit(page, "tauri://drag-drop", { paths: [path], position: { x: 640, y: 400 } });

test.describe("folders", () => {
  test("a folder dropped on the home page shows its files and its README", async ({ page }) => {
    await open(page);
    await drop(page, ROOT);
    await expect(frame(page).locator("h1")).toHaveText("Project");
    await expect(tabs(page)).toHaveCount(1);
    await expect(page.locator(".tree-row")).toHaveText(["src", "Guide.pdf", "notes.md", "README.md"]);
    await expect(row(page, "README.md")).toHaveClass(/current/);

    await row(page, "src").click();
    await row(page, "main.py").click();
    await expect(frame(page).locator("pre")).toContainText("print(1)");
    await expect(page).toHaveTitle(/^main\.py/);
    await expect(tabs(page)).toHaveCount(1);
  });

  test("a PDF of a folder has the tools of a PDF, and the next file takes its place", async ({ page }) => {
    await open(page);
    await drop(page, ROOT);
    await row(page, "Guide.pdf").click();
    await expect(page.locator("#viewer-scroll .page-wrapper")).toHaveCount(4);
    await expect(page.locator("#context-toolbar")).toBeVisible();
    await expect(page.locator("#page-sidebar .tree-row.current")).toHaveText("Guide.pdf");
    await row(page, "notes.md").click();
    await expect(frame(page).locator("h1")).toHaveText("Notes");
    await expect(tabs(page)).toHaveCount(1);
    await expect(tabs(page)).toHaveText("Project");
  });

  test("a folder without a README asks for a file", async ({ page }) => {
    await open(page, { readme: false });
    await drop(page, ROOT);
    await expect(frame(page).locator("p")).toHaveText("Choose a file in the list on the left.");
    await page.keyboard.press("Control+w");
    await expect(page.locator("#welcome-screen")).toBeVisible();
  });

  test("the bar opens the saved folders and removes the one on screen", async ({ page }) => {
    await open(page, { folders: [{ path: ROOT, name: "Project" }, { path: "/work/Courses", name: "Courses" }] });
    await drop(page, "/work/notes.md");
    await expect(item(page, "Project")).not.toHaveClass(/active/);
    await item(page, "Project").getByRole("button").click();
    await expect(item(page, "Project")).toHaveClass(/active/);
    await expect(item(page, "Courses").getByRole("button")).toHaveCount(1);
    await emit(page, "folders-changed", [{ path: "/work/Courses", name: "Courses" }]);
    await expect(item(page, "Project")).toHaveCount(0);
    await expect(row(page, "README.md")).toBeVisible();
  });

  test("a folder held over the bar shows where it goes", async ({ page }) => {
    await open(page);
    await drop(page, "/work/notes.md");
    const add = reader(page).locator(".folder-add");
    await expect(add).toBeVisible();
    const bar = (await reader(page).locator(".epub-bar").boundingBox())!;
    await emit(page, "tauri://drag-enter", { paths: [ROOT], position: { x: bar.x + 300, y: bar.y + 20 } });
    await expect(add).toHaveText("Add this folder");
    await expect(add).toHaveClass(/drop/);
    await expect(page.locator("body")).not.toHaveClass(/drag-over/);
    await emit(page, "tauri://drag-leave", null);
    await expect(add).not.toHaveClass(/drop/);
  });

  test("the Folders button of the Read tab lists the folders", async ({ page }) => {
    await open(page, { doc: true, folders: [{ path: ROOT, name: "Project" }] });
    await page.locator('.read-tools [data-action="folders"]').click();
    await expect(page.locator(".ctx-menu .menu-entry")).toHaveText(["Project", "Add a folder…"]);
    await page.locator(".ctx-menu .menu-entry").first().click();
    await expect(frame(page).locator("h1")).toHaveText("Project");
    await expect(tabs(page)).toHaveCount(2);
  });
});
