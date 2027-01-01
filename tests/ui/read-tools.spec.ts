import { expect, start, test } from "./fixture";

test("the Read mode row prints, protects, presents and starts the tour", async ({ page }) => {
  await start(page, { doc: true });
  await page.click("[data-action=print]");
  await expect(page.locator("#print-modal")).not.toHaveClass(/hidden/);
  await page.click("#print-cancel-btn");
  await expect(page.locator("#print-modal")).toHaveClass(/hidden/);

  const lock = page.locator("[data-action=password]");
  await expect(lock).toHaveText("Protect");
  await lock.click();
  const box = page.locator(".password-box");
  for (const field of await box.locator("input[type=password]").all()) await field.fill("a long secret 42");
  await box.locator(".btn-primary").click();
  await expect(box).toBeHidden();
  await expect(lock).toHaveText("Remove protection");
  await lock.click();
  await expect(lock).toHaveText("Protect");

  await page.click("[data-action=present]");
  await expect(page.locator(".presentation")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".presentation")).toHaveCount(0);

  await page.click("[data-action=tour]");
  await expect(page.locator(".tour-choice, .tour-next").first()).toBeVisible();
});

test("the top bar opens the settings in every mode", async ({ page }) => {
  await start(page, { doc: true });
  for (const mode of ["read", "annotate", "edit"]) {
    await page.click(`[data-mode=${mode}]`);
    await page.locator(".tb-actions .icon-btn").last().click();
    await expect(page.locator("#settings-modal")).not.toHaveClass(/hidden/);
    await page.click("#settings-close-btn");
    await expect(page.locator("#settings-modal")).toHaveClass(/hidden/);
  }
});
