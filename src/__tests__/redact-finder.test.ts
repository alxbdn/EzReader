import { describe, expect, it, vi } from "vitest";
import { AnnotationSession } from "../annotation-session";
import { RedactFinder } from "../redact-finder";

const page = (str: string) => ({ getTextContent: async () => ({ items: [{ str, transform: [12, 0, 0, 12, 50, 700], width: 300, height: 12 }] }) });

function setup(pages = ["The lamp and the lamp", "Write to ada@example.org", "A lamp"]) {
  const session = new AnnotationSession();
  const getPage = vi.fn(async (n: number) => page(pages[n - 1]!));
  const doc = { numPages: pages.length, getPage };
  return { session, getPage, finder: new RedactFinder(session, () => doc) };
}

describe("RedactFinder", () => {
  it("counts the words, hides them all in one step and shows them again", async () => {
    const { session, finder } = setup();
    const found = await finder.matches({ query: "lamp" });
    expect(found.count).toBe(3);
    expect(finder.isHidden(found)).toBe(false);

    expect(finder.hide(found)).toHaveLength(3);
    expect(finder.isHidden(found)).toBe(true);
    expect(finder.hide(found)).toHaveLength(0);
    expect(session.all()).toHaveLength(3);
    session.undo();
    expect(session.all()).toHaveLength(0);

    finder.hide(found);
    expect(finder.show(found)).toHaveLength(3);
    expect(session.all()).toHaveLength(0);
  });

  it("is not hidden any more when one mark goes, and hides only that one again", async () => {
    const { session, finder } = setup();
    const found = await finder.matches({ query: "lamp" });
    finder.hide(found);
    session.remove(session.forPage(3)[0]!);
    expect(finder.isHidden(found)).toBe(false);
    expect(finder.hide(found).map((mark) => mark.page)).toEqual([3]);
  });

  it("leaves the other redactions of the user alone", async () => {
    const { session, finder } = setup();
    session.add({ kind: "redact", page: 1, x: 400, y: 100, width: 50, height: 50 });
    const found = await finder.matches({ query: "lamp" });
    finder.hide(found);
    finder.show(found);
    expect(session.all()).toHaveLength(1);
  });

  it("knows which patterns are hidden, and nothing is hidden where nothing is found", async () => {
    const { finder } = setup();
    finder.hide(await finder.matches({ pattern: "email" }));
    finder.hide(await finder.matches({ pattern: "iban" }));
    expect([...finder.hiddenPatterns]).toEqual(["email"]);
  });

  it("reads the document once for the same words", async () => {
    const { finder, getPage } = setup();
    await finder.matches({ query: "lamp" });
    await finder.matches({ query: " LAMP " });
    expect(getPage).toHaveBeenCalledTimes(3);
  });
});
