import type { Page } from "@playwright/test";
import type { FormFieldValue } from "../../src/models";
import { expect, start, test } from "./fixture";
import { garbledForm } from "./pdf-file";

const flat = (page: Page, label: string) => page.locator(`.page-form-layer .flat[aria-label="${label}"]`);

async function saved(page: Page): Promise<FormFieldValue[]> {
  await page.evaluate(() => { (window as unknown as { __EZ_SAVED_FIELDS__: unknown }).__EZ_SAVED_FIELDS__ = null; });
  await page.keyboard.press("Control+s");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __EZ_SAVED_FIELDS__: unknown }).__EZ_SAVED_FIELDS__)).not.toBeNull();
  return page.evaluate(() => (window as unknown as { __EZ_SAVED_FIELDS__: FormFieldValue[] }).__EZ_SAVED_FIELDS__);
}

test("fill in a form that has no form fields", async ({ page }) => {
  await start(page, { stub: { startupFile: "/docs/flat-form.pdf", pages: 3 } });
  await expect(flat(page, "surname")).toBeVisible();
  await expect(page.locator(".page-wrapper[data-page='1'] .flat")).toHaveCount(10);

  await flat(page, "surname").fill("LOVELACE");
  await flat(page, "Eight").click();
  await expect(flat(page, "Eight")).toBeChecked();
  await flat(page, "Single scull").click();
  await flat(page, "Single scull").click();
  await expect(flat(page, "Single scull")).not.toBeChecked();

  await page.keyboard.press("Control+=");
  await expect(flat(page, "surname")).toHaveValue("LOVELACE");
  await expect(flat(page, "Eight")).toBeChecked();

  const fields = await saved(page);
  expect(fields).toHaveLength(10);
  expect(fields.every((f) => f.place?.page === 1)).toBe(true);
  const value = (label: string) => fields.find((f) => f.name === label)?.value;
  expect([value("surname"), value("Eight"), value("Single scull"), value("Coach")]).toEqual(["LOVELACE", "Yes", "false", ""]);
});

test("a line with ticks takes one letter per box, also when the text of the page is garbled", async ({ page }) => {
  await start(page, { stub: { startupFile: "/docs/ticks.pdf", pages: 1 }, files: { "ticks.pdf": garbledForm() } });
  const boxes = page.locator(".page-form-layer .flat");
  await expect(boxes).toHaveCount(1);
  await expect(boxes).toHaveAttribute("maxlength", "12");
  await boxes.fill("LOVELACE");
  const [field] = await saved(page);
  expect(field).toMatchObject({ value: "LOVELACE", place: { kind: "comb", cells: 12 } });
});

test("a form with its own fields keeps them, and nothing is added", async ({ page }) => {
  await start(page, { stub: { startupFile: "/docs/form-acroform.pdf", pages: 1 } });
  await expect(page.locator(".page-form-layer .form-field").first()).toBeVisible();
  await expect(page.locator(".page-form-layer .flat")).toHaveCount(0);
});
