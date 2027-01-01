import { expect, start, test } from "./fixture";

test("every card of the opening screen moves", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await start(page);
  const cards = await page.locator(".welcome-art").all();
  expect(cards).toHaveLength(6);
  for (const card of cards) {
    const first = await card.screenshot({ animations: "allow" });
    await expect.poll(async () => first.equals(await card.screenshot({ animations: "allow" })), { timeout: 8000 }).toBe(false);
  }
});
