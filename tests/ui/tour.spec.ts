import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { calls } from "./helpers";
import { expect, start, test } from "./fixture";

const SHOTS = process.env.EZ_TOUR_SHOTS;
const OUTLINED = "/docs/unicode-links-outlines.pdf";

async function firstLaunch(page: Page, stub: object = {}) {
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false }));
  await start(page, { stub: { startupFile: OUTLINED, pages: 1, ...stub } });
  await expect(page.locator("#viewer-scroll .page-wrapper").first()).toBeVisible();
}

const mode = (page: Page) => page.locator(".mode-btn.active").getAttribute("data-mode");
const lit = (page: Page) => page.locator(".tour-lit").count();

async function redButtonMatches(page: Page, button: string) {
  await expect.poll(() => page.evaluate((selector) => {
    const box = (el: Element | null | undefined) => { const r = el?.getBoundingClientRect(); return r ? [r.x, r.y, r.width, r.height] : null; };
    const real = [...document.querySelectorAll(selector)].find((el) => el.getBoundingClientRect().width > 0);
    const copy = document.querySelector(".tour-target");
    return real && copy ? JSON.stringify([box(copy), box(copy.querySelector("svg"))!.slice(2)]) === JSON.stringify([box(real), box(real.querySelector("svg"))!.slice(2)]) : false;
  }, button)).toBe(true);
}

async function clearOfLight(page: Page) {
  await expect.poll(() => page.evaluate(() => {
    const card = document.querySelector(".tour-card")!.getBoundingClientRect();
    const inside = card.left >= 0 && card.top >= 0 && card.right <= innerWidth && card.bottom <= innerHeight;
    return inside && [...document.querySelectorAll(".tour-lit, .tour-target")].every((ring) => {
      const r = ring.getBoundingClientRect();
      return r.right <= card.left || r.left >= card.right || r.bottom <= card.top || r.top >= card.bottom;
    });
  })).toBe(true);
}

test.describe("welcome tour", () => {
  for (const scheme of ["light", "dark"] as const) {
    test(`points at the real tools, then leaves the window as it was (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.addInitScript(() => localStorage.setItem("ezreader.readAloud.spot", JSON.stringify({ x: 0, y: 0 })));
      await firstLaunch(page, { defaultReader: false, readAloud: true });
      const card = page.locator(".tour-card");
      const next = page.locator(".tour-next");
      const shot = async (name: string) => {
        if (!SHOTS) return;
        mkdirSync(SHOTS, { recursive: true });
        await page.waitForTimeout(400);
        await page.screenshot({ path: `${SHOTS}/${name}-${scheme}.png` });
      };
      await expect(card).toContainText("Choose how files open");
      const before = { mode: await mode(page), panel: await page.locator("#page-sidebar").getAttribute("class") };
      await next.click({ force: true });
      await page.keyboard.press("Escape");
      await expect(card).toContainText("Choose how files open");
      await page.locator('.tour-choice[data-mode="tabs"]').click();
      await clearOfLight(page);
      await shot("01-start");

      await next.click();
      await expect(card).toContainText("Open a workspace");
      await redButtonMatches(page, '.ws-tabs [aria-haspopup="menu"]');
      await clearOfLight(page);
      await shot("02-open");

      await next.click();
      await expect(page.locator(".ws-tab")).toHaveText(["My folder 2", "My folder"]);
      await expect(page.locator("#page-sidebar .tree-row")).toHaveCount(5);
      await expect(page.locator("#workspace-page")).toBeVisible();
      await expect.poll(() => lit(page)).toBe(3);
      await clearOfLight(page);
      await shot("03-browse");

      await next.click();
      await redButtonMatches(page, ".ws-home");
      await clearOfLight(page);
      await shot("04-home");

      await next.click();
      await expect(page.locator(".ws-tab")).toHaveCount(0);
      await expect(page.locator("#workspace-page")).toBeHidden();
      const player = page.locator("#viewer-area > .read-aloud-player");
      await expect(player).toBeVisible();
      await expect(player.locator(".read-aloud-options")).toBeVisible();
      await expect(player).toHaveCSS("opacity", "1");
      await redButtonMatches(page, "#context-toolbar .read-aloud-opener");
      expect(await lit(page)).toBe(1);
      await clearOfLight(page);
      await shot("05-listen");

      await next.click();
      await expect(player).toBeHidden();
      await redButtonMatches(page, '#context-toolbar [data-action="find-fields"]');
      await clearOfLight(page);
      await shot("06-fill");

      await next.click();
      expect(await mode(page)).toBe("annotate");
      await redButtonMatches(page, '#context-toolbar .mode-btn[data-mode="annotate"]');
      expect(await lit(page)).toBe(1);
      await clearOfLight(page);
      await shot("07-annotate");

      await next.click();
      await expect(page.locator(":is(.sb-bookmarks, .sb-annotations) .sb-mark")).toHaveCount(2);
      await expect.poll(() => lit(page)).toBe(1);
      await clearOfLight(page);
      await shot("08-marks");

      await next.click();
      await expect(page.locator(":is(.sb-bookmarks, .sb-annotations) .sb-mark")).toHaveCount(0);
      expect(await mode(page)).toBe("edit");
      await expect.poll(() => lit(page)).toBe(2);
      await clearOfLight(page);
      await shot("09-edit");

      await next.click();
      await expect(page.locator(".page-sidebar-list")).toBeVisible();
      await expect.poll(() => lit(page)).toBe(1);
      await clearOfLight(page);
      await shot("10-pages");

      await next.click();
      await expect(card).toContainText("Press Space in File Explorer");
      await shot("11-end");
      await next.click();
      await expect(card).toHaveCount(0);
      expect(await mode(page)).toBe(before.mode);
      expect(await page.locator("#page-sidebar").getAttribute("class")).toBe(before.panel);
      await expect(page.locator(".sb-outline-body")).toBeHidden();
      expect(await calls(page)).not.toContain("start_voice");
      expect(await page.evaluate(() => localStorage.getItem("ezreader.readAloud.spot"))).toBe('{"x":0,"y":0}');
      await expect(page.locator(".side-tab.dirty")).toHaveCount(0);

      await page.locator("[data-menu-id=tools]").click();
      await shot("tools-menu");
      await page.locator(".menu-entry", { hasText: "Welcome tour" }).click();
      await expect(card).toContainText("Choose how files open");
      await expect(page.locator('.tour-choice[aria-checked="true"]')).toHaveAttribute("data-mode", "tabs");
    });
  }

  test("stays away after a skip", async ({ page }) => {
    await firstLaunch(page);
    await page.locator(".tour-choice").first().click();
    await page.locator(".tour-next").click();
    await page.locator(".tour-skip").click();
    await page.reload();
    await expect(page.locator("#viewer-scroll .page-wrapper").first()).toBeVisible();
    await page.waitForTimeout(800);
    await expect(page.locator(".tour-card")).toHaveCount(0);
  });

  test("says that a lot has changed to a reader who closed the older tour", async ({ page }) => {
    await page.addInitScript(() => { if (!localStorage.getItem("ezreader.welcome-tour")) localStorage.setItem("ezreader.welcome-tour", "seen"); });
    await firstLaunch(page);
    await expect(page.locator(".tour-card")).toContainText("A lot has changed");
    await page.locator(".tour-next").click();
    await expect(page.locator(".tour-card")).toContainText("Open a workspace");
    await page.locator(".tour-skip").click();
    await expect(page.locator(".tour-card")).toHaveCount(0);
  });

  test("registers the default reader after the tour, not during it", async ({ page }) => {
    await firstLaunch(page, { defaultReader: false });
    await page.locator(".tour-default input").check();
    await page.locator(".tour-choice").first().click();
    await expect(page.locator(".tour-default input")).toBeChecked();
    await page.locator(".tour-next").click();
    expect(await calls(page)).not.toContain("open_default_apps_settings");
    await page.locator(".tour-skip").click();
    await expect.poll(() => calls(page)).toContain("open_default_apps_settings");
  });

  for (const [width, height] of [[900, 620], [640, 480]] as const) {
    test(`fits a ${width} by ${height} window in German`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.addInitScript(() => {
        if (!localStorage.getItem("pdf-rider-settings")) localStorage.setItem("pdf-rider-settings", JSON.stringify({ language: "de" }));
      });
      await firstLaunch(page, { readAloud: true });
      await page.locator(".tour-choice").first().click();
      for (let i = 0; i < 11; i++) {
        if (i === 2) {
          await expect.poll(() => lit(page)).toBeGreaterThan(0);
          expect(await page.evaluate(() => {
            const end = Math.max(...[...document.querySelectorAll(".ws-square")].map((el) => el.getBoundingClientRect().right));
            return [...document.querySelectorAll(".tour-lit")].map((el) => el.getBoundingClientRect()).filter((r) => r.top < 40).every((r) => r.left >= end);
          })).toBe(true);
        }
        if (i === 4) {
          await expect(page.locator("#viewer-area > .read-aloud-player")).toBeVisible();
          await clearOfLight(page);
        }
        const inside = await page.locator(".tour-card").evaluate((el) => {
          const r = el.getBoundingClientRect();
          return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && el.scrollWidth <= el.clientWidth;
        });
        expect(inside).toBe(true);
        await page.locator(".tour-next").click();
      }
      await expect(page.locator(".tour-card")).toHaveCount(0);
    });
  }
});
