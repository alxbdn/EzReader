import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import type { FormFieldValue } from "../../src/models";
import { expect, start, test } from "./fixture";
import { garbledForm, harbourPaper, repeatPage } from "./pdf-file";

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

test("fill in the scan of a form", async ({ page }) => {
  const recognized = JSON.parse(readFileSync(join(import.meta.dirname, "scanned-form-words.json"), "utf8")) as unknown;
  await start(page, { stub: { startupFile: "/docs/scanned-form.pdf", pages: 1, recognized } });
  await expect(flat(page, "Surname")).toHaveAttribute("maxlength", "20");
  await expect(page.locator(".page-form-layer .flat")).toHaveCount(9);

  await flat(page, "Surname").fill("LOVELACE");
  await flat(page, "Eight").click();
  await expect(flat(page, "Eight")).toBeChecked();
  await flat(page, "Coach").fill("Grace Hopper");

  const fields = await saved(page);
  expect(fields).toHaveLength(9);
  const value = (label: string) => fields.find((f) => f.name === label)?.value;
  expect([value("Surname"), value("Eight"), value("Coach"), value("Town")]).toEqual(["LOVELACE", "Yes", "Grace Hopper", ""]);
});

test("a long scan gets its fields when the person asks for them", async ({ page }) => {
  const recognized = JSON.parse(readFileSync(join(import.meta.dirname, "scanned-form-words.json"), "utf8")) as unknown;
  const scan = readFileSync(join(import.meta.dirname, "..", "..", "src-tauri", "tests", "corpus", "scanned-form.pdf"));
  await start(page, {
    stub: { startupFile: "/docs/long-scan.pdf", pages: 6, recognized },
    files: { "long-scan.pdf": repeatPage(scan, 4, 7, 6) },
  });
  const first = page.locator(".page-wrapper[data-page='1']");
  await expect(page.locator("#viewer-scroll .page-wrapper")).toHaveCount(6);
  await expect(first.locator(".has-ocr")).toBeAttached();
  await page.waitForTimeout(1500);
  await expect(page.locator(".page-form-layer .flat")).toHaveCount(0);

  await page.click("[data-action=find-fields]");
  await expect(first.locator(".flat")).toHaveCount(9);
  await expect(first.locator(".flat:focus")).toHaveCount(1);
});

test("a document without places to fill in says so", async ({ page }) => {
  await start(page, { stub: { startupFile: "/docs/paper.pdf", pages: 2 }, files: { "paper.pdf": harbourPaper() } });
  await expect(page.locator(".page-wrapper[data-page='1'] .page-form-layer")).toHaveAttribute("style", /width/);
  await page.click("[data-action=find-fields]");
  await expect(page.locator("#toast")).toHaveText("No fields to fill in on the pages shown");
});

test("a form with its own fields keeps them, and nothing is added", async ({ page }) => {
  await start(page, { stub: { startupFile: "/docs/form-acroform.pdf", pages: 1 } });
  await expect(page.locator(".page-form-layer .form-field").first()).toBeVisible();
  await expect(page.locator(".page-form-layer .flat")).toHaveCount(0);
});
