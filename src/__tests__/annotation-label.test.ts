import { describe, expect, it } from "vitest";
import { describeAnnotation } from "../annotation-label";
import type { InkAnnotation, NoteAnnotation, RectAnnotation, TextAnnotation } from "../models";

const black = { r: 0, g: 0, b: 0 };
const rect: RectAnnotation = { page: 1, kind: "rect", x: 0, y: 0, width: 10, height: 10, color: black, strokeWidth: 1 };
const ink = (points: [number, number][], arrow = false): InkAnnotation => ({
  page: 1, kind: "ink", x: 0, y: 0, points, color: black, strokeWidth: 2, ...(arrow ? { arrow } : {}),
} as InkAnnotation);
const text = {
  page: 2, kind: "text", x: 0, y: 0, width: 50, content: "Bonjour", color: black, fontSize: 12, bold: false, italic: false, underline: false,
} as TextAnnotation;

describe("describeAnnotation", () => {
  it("quotes the title of a note before its words", () => {
    const note: NoteAnnotation = { page: 1, kind: "note", x: 0, y: 0, width: 170, height: 110, content: "Call Paul", color: black };
    expect(describeAnnotation(note).quote).toBe("Call Paul");
    expect(describeAnnotation({ ...note, title: "Bank" }).quote).toBe("Bank · Call Paul");
    expect(describeAnnotation({ ...note, title: "Bank", content: "" }).quote).toBe("Bank");
  });

  it("names each kind, and quotes the words of text and notes", () => {
    expect(describeAnnotation(text).fb).toBe("Text");
    expect(describeAnnotation(text).quote).toBe("Bonjour");
    expect(describeAnnotation(rect).fb).toBe("Rectangle");
    expect(describeAnnotation(ink([[0, 0], [1, 1], [2, 0]])).fb).toBe("Freehand");
    expect(describeAnnotation(ink([[0, 0], [5, 5]])).fb).toBe("Line");
    expect(describeAnnotation(ink([[0, 0], [5, 5]], true)).fb).toBe("Arrow");
  });
});
