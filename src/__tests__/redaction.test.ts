import { describe, expect, it, vi } from "vitest";
import type { RedactAnnotation } from "../models";
import { createRedaction, type RedactionCalls } from "../redaction";
import type { PagePicture } from "../tauri-bridge";

const INPUT = "/docs/a.pdf";
const OUTPUT = "/tmp/redacted.pdf";

const area = (page: number, more: Partial<RedactAnnotation> = {}): RedactAnnotation => ({
  kind: "redact",
  page,
  x: 10,
  y: 20,
  width: 30,
  height: 40,
  ...more,
});

const markOn = (page: number) => ({ page, x: 10, y: 20, width: 30, height: 40 });

const picture = (page: number): PagePicture => ({
  page,
  jpegBase64: `picture ${page}`,
  widthPx: 100,
  heightPx: 200,
  view: [0, 0, 100, 200],
});

function setup(answers: number[][], pictures: PagePicture[] = []) {
  const redactPages = vi.fn<RedactionCalls["redactPages"]>(async () => {
    const answer = answers.shift();
    if (!answer) throw new Error("one call too many");
    return answer;
  });
  const renderRedactedPages = vi.fn<RedactionCalls["renderRedactedPages"]>(async () => pictures);
  return { redactPages, renderRedactedPages, redact: createRedaction({ redactPages, renderRedactedPages }) };
}

describe("createRedaction", () => {
  it("writes the file in one pass when no page needs a picture", async () => {
    const { redact, redactPages, renderRedactedPages } = setup([[]]);
    await redact(INPUT, OUTPUT, [area(1)]);
    expect(redactPages.mock.calls).toEqual([[INPUT, OUTPUT, [], [markOn(1)], []]]);
    expect(renderRedactedPages).not.toHaveBeenCalled();
  });

  it("sends the exact marks, and each of their words one time", async () => {
    const { redact, redactPages } = setup([[]]);
    const points: [number, number][] = [[0, 0], [1, 0], [1, 1]];
    await redact(INPUT, OUTPUT, [
      area(1, { text: " Ada " }),
      area(2, { shape: "lasso", points }),
      area(3, { text: "Ada" }),
      area(3, { text: "Lovelace", shape: "rect" }),
      area(4, { text: "  " }),
      area(5, { text: "" }),
    ]);
    const [, , pictures, marks, terms] = redactPages.mock.calls[0]!;
    expect(pictures).toStrictEqual([]);
    expect(marks).toStrictEqual([
      { ...markOn(1), text: " Ada " },
      { ...markOn(2), shape: "lasso", points },
      { ...markOn(3), text: "Ada" },
      { ...markOn(3), text: "Lovelace", shape: "rect" },
      { ...markOn(4), text: "  " },
      markOn(5),
    ]);
    expect(terms).toStrictEqual(["Ada", "Lovelace"]);
  });

  it("draws only the pages that need a picture, then sends every mark again with the pictures", async () => {
    const { redact, redactPages, renderRedactedPages } = setup([[2, 3], []], [picture(2), picture(3)]);
    const onTwo = [area(2, { text: "Ada" }), area(2, { x: 50 })];
    const onThree = area(3);
    await redact(INPUT, OUTPUT, [area(1), ...onTwo, onThree]);
    expect(renderRedactedPages.mock.calls).toEqual([[INPUT, [...onTwo, onThree]]]);
    const marks = [markOn(1), { ...markOn(2), text: "Ada" }, { ...markOn(2), x: 50 }, markOn(3)];
    expect(redactPages.mock.calls).toEqual([
      [INPUT, OUTPUT, [], marks, ["Ada"]],
      [INPUT, OUTPUT, [picture(2), picture(3)], marks, ["Ada"]],
    ]);
  });

  it("never sends the picture of a page that did not need one", async () => {
    const { redact, redactPages } = setup([[2], []], [picture(1), picture(2)]);
    await redact(INPUT, OUTPUT, [area(1), area(2)]);
    expect(redactPages.mock.calls[1]![2]).toEqual([picture(2)]);
  });

  it("fails when a page is still left after the second pass", async () => {
    const { redact, redactPages } = setup([[2], [1, 4]], [picture(2)]);
    await expect(redact(INPUT, OUTPUT, [area(1), area(2), area(4)])).rejects.toThrow("Redaction incomplete on page 1, 4");
    expect(redactPages).toHaveBeenCalledTimes(2);
  });

  it("fails without a second pass when a picture is missing", async () => {
    const { redact, redactPages } = setup([[2, 3], []], [picture(2)]);
    await expect(redact(INPUT, OUTPUT, [area(2), area(3)])).rejects.toThrow("Redaction incomplete on page 3");
    expect(redactPages).toHaveBeenCalledTimes(1);
  });

  it("fails when the first pass fails", async () => {
    const { redact, redactPages, renderRedactedPages } = setup([]);
    redactPages.mockRejectedValueOnce(new Error("first pass"));
    await expect(redact(INPUT, OUTPUT, [area(1)])).rejects.toThrow("first pass");
    expect(renderRedactedPages).not.toHaveBeenCalled();
  });

  it("fails when the pages cannot be drawn", async () => {
    const { redact, redactPages, renderRedactedPages } = setup([[1], []]);
    renderRedactedPages.mockRejectedValueOnce(new Error("no picture"));
    await expect(redact(INPUT, OUTPUT, [area(1)])).rejects.toThrow("no picture");
    expect(redactPages).toHaveBeenCalledTimes(1);
  });

  it("fails when the second pass fails", async () => {
    const { redact, redactPages } = setup([], [picture(1)]);
    redactPages.mockResolvedValueOnce([1]).mockRejectedValueOnce(new Error("second pass"));
    await expect(redact(INPUT, OUTPUT, [area(1)])).rejects.toThrow("second pass");
  });
});
