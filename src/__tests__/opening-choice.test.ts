// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { OpeningChoice } from "../opening-choice";
import type { OpeningMode } from "../settings";

function setup(chosen: OpeningMode | null = null) {
  const state = { chosen };
  const remember = vi.fn((mode: OpeningMode) => { state.chosen = mode; });
  const hasChoice = vi.fn((path: string) => !path.includes("shown"));
  return { remember, hasChoice, choice: new OpeningChoice({ language: () => "en", chosen: () => state.chosen, remember, hasChoice }) };
}

const dialogs = () => document.querySelectorAll<HTMLElement>(".confirm-dialog");
const cards = () => [...document.querySelectorAll<HTMLButtonElement>(".choice-card")];
const press = (key: string) => document.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

afterEach(() => { document.body.replaceChildren(); });

describe("OpeningChoice", () => {
  it("shows a picture of each way to open, and names the file", async () => {
    const { choice } = setup();
    const mode = choice.modeFor(["C:\\docs\\<b>report.pdf"]);
    expect(cards().map((c) => c.querySelector(".ez-card-label")!.textContent)).toEqual(["In a tab", "In a new window"]);
    expect(cards().every((c) => c.querySelector("svg"))).toBe(true);
    expect(document.querySelector(".confirm-text")!.textContent).toBe(
      "A document is already open. Choose where to open <b>report.pdf and the next ones.",
    );
    cards()[0].click();
    expect(await mode).toBe("tabs");
    expect(dialogs()).toHaveLength(0);
  });

  it("remembers the choice and does not ask again", async () => {
    const { choice, remember } = setup();
    const mode = choice.modeFor(["/a.pdf"]);
    cards()[1].click();
    expect(await mode).toBe("windows");
    expect(remember).toHaveBeenCalledExactlyOnceWith("windows");
    expect(await choice.modeFor(["/b.pdf"])).toBe("windows");
    expect(dialogs()).toHaveLength(0);
  });

  it("opens a tab on Escape and asks again the next time", async () => {
    const { choice, remember } = setup();
    const mode = choice.modeFor(["/a.pdf"]);
    press("Escape");
    expect(await mode).toBe("tabs");
    expect(remember).not.toHaveBeenCalled();
    const again = choice.modeFor(["/b.pdf"]);
    expect(dialogs()).toHaveLength(1);
    press("Escape");
    await again;
  });

  it("asks one question for files that arrive together or while it waits", async () => {
    const { choice } = setup();
    const first = choice.modeFor(["/a.pdf", "/b.pdf"]);
    const second = choice.modeFor(["/c.pdf"]);
    expect(dialogs()).toHaveLength(1);
    cards()[1].click();
    expect(await Promise.all([first, second])).toEqual(["windows", "windows"]);
  });

  it("chooses with the arrow keys and Enter", async () => {
    const { choice } = setup();
    const mode = choice.modeFor(["/a.pdf"]);
    expect(document.activeElement).toBe(cards()[0]);
    press("ArrowRight");
    press("ArrowRight");
    expect(document.activeElement).toBe(cards()[1]);
    press("Enter");
    expect(await mode).toBe("windows");
  });

  it("stays silent when there is nothing to choose", async () => {
    expect(await setup("tabs").choice.modeFor(["/a.pdf"])).toBe("tabs");
    expect(await setup("windows").choice.modeFor(["/shown.pdf"])).toBe("windows");
    expect(await setup().choice.modeFor(["/shown.pdf"])).toBe("tabs");
    expect(dialogs()).toHaveLength(0);
  });
});
