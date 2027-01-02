import type { Page } from "@playwright/test";
import { expect, start, test } from "./fixture";
import { textUnderMark, toolBar } from "./helpers";

interface Spoken { language: string; text: string }

const reader = (page: Page) => page.locator("#web-page-reader");
const frame = (page: Page) => page.frameLocator("#web-page-reader .web-page-frame");
const player = (page: Page) => reader(page).getByRole("region", { name: "Read aloud" });
const speaker = (page: Page) => toolBar(page).getByRole("button", { name: /^(Read aloud|Stop reading)/ });
const spoken = async (page: Page) => (await page.evaluate(() => (window as unknown as { __EZ_SPOKEN__: Spoken[] }).__EZ_SPOKEN__)).map((s) => `${s.language} ${s.text}`);
const marked = (page: Page) => textUnderMark(page, "#web-page-reader .web-page-frame", "sentence");

const NOTES = `# Notes de la semaine

Il faut lancer le programme dans le dossier. C'est la seule commande.

\`\`\`python
print("bonjour")
\`\`\`

Le programme affiche un message.

${Array.from({ length: 30 }, () => "Une ligne de texte pour la suite.\n").join("\n")}
La fin du fichier est ici.
`;

async function open(page: Page, file: string, text: string, stub: Record<string, unknown> = {}) {
  await start(page, { stub: { startupFile: `/books/${file}`, readAloud: true, secondsPerSentence: 60, ...stub }, files: { [file]: Buffer.from(text) } });
  await expect(frame(page).locator("body")).toContainText(text.slice(2, 10));
}

test.describe("Read aloud in a Markdown file", () => {
  test("names a block of code and does not read it", async ({ page }) => {
    await open(page, "notes.md", NOTES, { secondsPerSentence: 0.3 });
    await speaker(page).click();
    await expect.poll(() => spoken(page)).toContain("fr Le programme affiche un message.");
    expect((await spoken(page)).slice(0, 5)).toEqual([
      "fr Notes de la semaine", "fr Il faut lancer le programme dans le dossier.", "fr C'est la seule commande.", "fr Bloc de code.", "fr Le programme affiche un message.",
    ]);
  });

  test("marks the sentence, starts from a click and scrolls with the voice", async ({ page }) => {
    await open(page, "notes.md", NOTES);
    await speaker(page).click();
    await expect.poll(() => marked(page)).toBe("Notes de la semaine");
    await frame(page).getByText("C'est la seule commande.").click({ position: { x: 380, y: 10 } });
    await expect.poll(() => marked(page)).toBe("C'est la seule commande.");
    await player(page).getByRole("button", { name: "Next sentence" }).click();
    await expect.poll(() => marked(page)).toBe('print("bonjour")');
    await frame(page).getByText("La fin du fichier est ici.").click({ position: { x: 20, y: 10 } });
    await expect.poll(() => marked(page)).toBe("La fin du fichier est ici.");
    for (let i = 0; i < 20; i++) await player(page).getByRole("button", { name: "Previous sentence" }).click();
    await expect.poll(() => marked(page)).toBe("Une ligne de texte pour la suite.");
    await expect(frame(page).getByText("La fin du fichier est ici.")).not.toBeInViewport();
    await player(page).getByRole("button", { name: "Language, voice and speed" }).click();
    await expect(player(page).locator(".read-aloud-progress")).toHaveText(/^\d+ %$/);
  });

  test("Space pauses and Escape stops, from the page too", async ({ page }) => {
    await open(page, "notes.md", NOTES);
    await frame(page).locator("h1").click();
    await speaker(page).click();
    await expect(player(page).getByRole("button", { name: "Pause (Space)" })).toBeVisible();
    await page.keyboard.press(" ");
    await expect(player(page).getByRole("button", { name: "Play (Space)" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(player(page)).toBeHidden();
    expect(await marked(page)).toBeNull();
    await page.keyboard.press("Control+Shift+U");
    await expect(player(page)).toBeVisible();
  });

  test("keeps the mark on the text when the page is zoomed or the window is narrower", async ({ page }) => {
    await open(page, "notes.md", NOTES);
    await speaker(page).click();
    await player(page).getByRole("button", { name: "Next sentence" }).click();
    const sentence = "Il faut lancer le programme dans le dossier.";
    await expect.poll(() => marked(page)).toBe(sentence);
    for (let i = 0; i < 4; i++) await page.keyboard.press("Control+=");
    await expect.poll(() => marked(page)).toBe(sentence);
    await page.setViewportSize({ width: 760, height: 700 });
    await expect.poll(() => marked(page)).toBe(sentence);
  });

  test("has a grey button for a file of code", async ({ page }) => {
    await open(page, "main.py", "# a file of code\nprint(1)\n");
    await expect(speaker(page)).toHaveAttribute("inert", "");
    await page.keyboard.press("Control+Shift+U");
    await expect(player(page)).toBeHidden();
  });
});
