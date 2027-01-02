import type { Page } from "@playwright/test";
import { expect, start, test } from "./fixture";
import { calls, emit, toolBar } from "./helpers";

const ROOT = "/work/Project";
const COURSES = "/work/Courses";
const frame = (page: Page) => page.frameLocator("#web-page-reader .web-page-frame");
const row = (page: Page, name: string) => page.locator(".tree-row:visible").filter({ hasText: name });
const files = (page: Page) => page.locator(".side-tab[data-tab]:visible");
const workspaces = (page: Page) => page.locator(".ws-tab");
const house = (page: Page) => page.locator(".ws-tabs").getByRole("button", { name: "Home" });
const list = (page: Page) => page.locator(".ws-tabs").getByRole("button", { name: "Workspaces" });
const menu = (page: Page) => page.locator(".ctx-menu .menu-entry");
const pdf = (page: Page) => page.locator("#viewer-scroll .page-wrapper");

async function open(page: Page, { doc = false, folders = [] as { path: string; name: string }[], readme = true } = {}) {
  const tree = {
    [ROOT]: ["src/", "Guide.pdf", "notes.md", ...(readme ? ["README.md"] : [])],
    [`${ROOT}/src`]: ["main.py", "Plan.pdf"],
    [COURSES]: ["course.md"],
  };
  await start(page, {
    doc,
    stub: { folders, tree },
    files: { "README.md": Buffer.from("# Project\n\nHello."), "notes.md": Buffer.from("# Notes\n"), "course.md": Buffer.from("# Course\n"), "main.py": Buffer.from("print(1)\n") },
  });
}

const drop = (page: Page, path: string) => emit(page, "tauri://drag-drop", { paths: [path], position: { x: 640, y: 400 } });

test.describe("workspaces", () => {
  test("a folder dropped on the home page opens as a workspace, with its files and its README", async ({ page }) => {
    await open(page);
    await expect(house(page)).not.toHaveClass(/active/);
    await drop(page, ROOT);
    await expect(frame(page).locator("h1")).toHaveText("Project");
    await expect(workspaces(page)).toHaveText(["Project"]);
    await expect(workspaces(page)).toHaveClass(/active/);
    await expect(house(page)).not.toHaveClass(/active/);
    await expect(page.locator(".tree-row:visible")).toHaveText(["src", "Guide.pdf", "notes.md", "README.md"]);
    await expect(row(page, "README.md")).toHaveClass(/current/);

    await row(page, "src").click();
    await row(page, "main.py").click();
    await expect(frame(page).locator("pre")).toContainText("print(1)");
    await expect(page).toHaveTitle(/^main\.py/);
    await expect(workspaces(page)).toHaveCount(1);
  });

  test("the files opened on their own stay at home, and each place comes back as it was", async ({ page }) => {
    await open(page, { doc: true, readme: false, folders: [{ path: ROOT, name: "Project" }] });
    const openRow = page.locator(".side-tab-open:visible");
    await expect(openRow).toHaveText("Open a document");
    await list(page).click();
    await menu(page).filter({ hasText: "Project" }).click();
    await expect(page.locator("#workspace-page")).toHaveText("Choose a file in the list on the left.");
    await expect(files(page)).toHaveCount(0);
    await expect(openRow).toHaveCount(0);
    await row(page, "Guide.pdf").click();
    await expect(pdf(page)).toHaveCount(4);

    await house(page).click();
    await expect(page.locator("#welcome-screen")).toBeVisible();
    await expect(workspaces(page)).not.toHaveClass(/active/);
    await expect(files(page)).toHaveText(["pdf14-mixed-sizes-rotated.pdf"]);
    await expect(openRow).toBeVisible();
    await files(page).first().click();
    await expect(page).toHaveTitle(/^pdf14-mixed-sizes-rotated/);
    await workspaces(page).locator(".ws-open").click();
    await expect(page).toHaveTitle(/^Guide/);
    await expect(row(page, "Guide.pdf")).toHaveClass(/current/);

    await page.locator(".workspace-name:visible").click();
    await expect(page.locator("#workspace-page")).toBeVisible();
    await page.locator(".ws-close").click();
    await expect(workspaces(page)).toHaveCount(0);
    await expect(page.locator("#welcome-screen")).toBeVisible();
    expect(await calls(page)).not.toContain("forget_folder");
  });

  test("a file opened from Windows shows at home, and the workspace stays open", async ({ page }) => {
    await open(page);
    await drop(page, ROOT);
    await expect(frame(page).locator("h1")).toHaveText("Project");
    await drop(page, "/work/letter.pdf");
    await expect(pdf(page)).toHaveCount(4);
    await expect(house(page)).toHaveClass(/active/);
    await expect(files(page)).toHaveText(["letter.pdf"]);
    await expect(workspaces(page)).toHaveText(["Project"]);
  });

  test("a PDF on screen stays on screen when its workspace opens, as one document", async ({ page }) => {
    await open(page);
    await drop(page, `${ROOT}/src/Plan.pdf`);
    await expect(pdf(page)).toHaveCount(4);
    await page.keyboard.press("End");
    const loads = (await calls(page)).filter((c) => c === "open_for_display").length;
    await drop(page, ROOT);
    await expect(row(page, "Plan.pdf")).toHaveClass(/current/);
    await expect(pdf(page)).toHaveCount(4);
    await expect(page).toHaveTitle(/^Plan/);
    expect((await calls(page)).filter((c) => c === "open_for_display")).toHaveLength(loads);
    await page.locator(".ws-close").click();
    await expect(files(page)).toHaveText(["Plan.pdf"]);
    await expect(files(page)).toHaveClass(/active/);
    await expect(page).toHaveTitle(/^Plan/);
  });

  test("the toolbars stay in place in every state", async ({ page }) => {
    await open(page, { doc: true, readme: false });
    const bar = await toolBar(page).boundingBox();
    const same = async () => expect(await toolBar(page).boundingBox()).toEqual(bar);
    await drop(page, ROOT);
    await expect(page.locator("#workspace-page")).toBeVisible();
    await same();
    await row(page, "notes.md").click();
    await expect(frame(page).locator("h1")).toHaveText("Notes");
    await same();
    await house(page).click();
    await expect(page.locator("#welcome-screen")).toBeVisible();
    await same();
    await expect(toolBar(page).locator(".read-tools")).toHaveJSProperty("inert", true);
  });

  test("the list opens the workspaces, adds one and removes one", async ({ page }) => {
    await open(page, { folders: [{ path: ROOT, name: "Project" }, { path: COURSES, name: "Courses" }] });
    await list(page).click();
    await expect(menu(page)).toHaveText(["Project", "Courses", "Add a workspace…"]);
    await list(page).click();
    await expect(menu(page)).toHaveCount(0);
    for (const name of ["Courses", "Project"]) {
      await list(page).click();
      await menu(page).filter({ hasText: name }).click();
    }
    await expect(workspaces(page)).toHaveText(["Courses", "Project"]);
    await expect(frame(page).locator("h1")).toHaveText("Project");

    await list(page).click();
    const line = page.locator(".menu-line").filter({ hasText: "Project" });
    await line.hover();
    await line.getByRole("button", { name: "Remove from the list" }).click();
    await expect.poll(() => calls(page)).toContain("forget_folder");
    await expect(menu(page)).toHaveText(["Courses", "Add a workspace…"]);
    await expect(workspaces(page)).toHaveCount(2);
  });

  test("Ctrl+W closes the file, then the workspace", async ({ page }) => {
    await open(page);
    await drop(page, ROOT);
    await expect(frame(page).locator("h1")).toHaveText("Project");
    await page.keyboard.press("Control+w");
    await expect(page.locator("#workspace-page")).toBeVisible();
    await page.keyboard.press("Control+w");
    await expect(page.locator("#welcome-screen")).toBeVisible();
    await expect(workspaces(page)).toHaveCount(0);
  });
});
