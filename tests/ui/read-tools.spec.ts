import { expect, start, test } from "./fixture";

test("the Read mode row bookmarks the page and opens the dialogs", async ({ page }) => {
  await start(page, { doc: true });
  const bookmark = page.locator("[data-action=bookmark]");
  const ribbon = page.locator(".page-wrapper[data-page='1'] .pdf-ribbon");
  await expect(bookmark).toHaveAttribute("aria-pressed", "false");
  await bookmark.click();
  await expect(bookmark).toHaveAttribute("aria-pressed", "true");
  await expect(ribbon).toBeAttached();
  await page.keyboard.press("Control+b");
  await expect(bookmark).toHaveAttribute("aria-pressed", "false");
  await expect(ribbon).toHaveCount(0);

  await page.click("[data-action=print]");
  await expect(page.locator("#print-modal")).not.toHaveClass(/hidden/);
  await page.click("#print-cancel-btn");
  await expect(page.locator("#print-modal")).toHaveClass(/hidden/);
  await page.click("[data-action=settings]");
  await expect(page.locator("#settings-modal")).not.toHaveClass(/hidden/);
});
