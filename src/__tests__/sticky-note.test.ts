import { describe, expect, it } from "vitest";
import type { NoteAnnotation } from "../models";
import { bodyRect, foldRect, lookFont, noteHeading, noteLook, noteMaxScroll, notePartAt, noteRect, setNoteLook, titleRect } from "../sticky-note";

const note = (more: Partial<NoteAnnotation> = {}): NoteAnnotation => ({
  kind: "note", page: 1, x: 100, y: 200, width: 170, height: 110, content: "", color: { r: 254, g: 240, b: 138 }, ...more,
});

describe("the shape of a sticky note", () => {
  it("is its bar alone when folded, and the top edge stays in place", () => {
    expect(noteRect(note())).toEqual({ x: 100, y: 200, width: 170, height: 110 });
    expect(noteRect(note({ folded: true }))).toEqual({ x: 100, y: 288, width: 170, height: 22 });
  });

  it("has a wide place for the chevron, a bar to hold and a body to write in", () => {
    expect(foldRect(note())).toEqual({ x: 244, y: 288, width: 26, height: 22 });
    expect(notePartAt(note(), 250, 300)).toBe("fold");
    expect(notePartAt(note(), 150, 300)).toBe("bar");
    expect(notePartAt(note(), 150, 250)).toBe("body");
    expect(notePartAt(note({ folded: true }), 150, 289)).toBe("bar");
  });

  it("writes the title between the grip and the chevron, and the text below the bar", () => {
    const title = titleRect(note());
    expect(title.x).toBeGreaterThan(100);
    expect(title.x + title.width).toBe(foldRect(note()).x);
    expect(bodyRect(note())).toEqual({ x: 100, y: 200, width: 170, height: 88 });
  });

  it("scrolls only the text that does not fit", () => {
    expect(noteMaxScroll(note(), 40)).toBe(0);
    expect(noteMaxScroll(note(), 100)).toBe(28);
    expect(noteMaxScroll(note({ folded: true }), 100)).toBe(0);
  });
});

describe("the words in the bar", () => {
  it("are the title, or the first line of a folded note without a title", () => {
    expect(noteHeading(note({ title: "Bank", content: "Call" }))).toBe("Bank");
    expect(noteHeading(note({ content: "Call" }))).toBe("");
    expect(noteHeading(note({ content: "\n  Call Paul \nbefore noon", folded: true }))).toBe("Call Paul");
    expect(noteHeading(note({ folded: true }))).toBe("");
  });
});

describe("the letters of a note", () => {
  it("are the plain ones of before when the note names none", () => {
    expect(noteLook(note())).toEqual({
      color: { r: 38, g: 38, b: 38 }, fontSize: 10, bold: false, italic: false, underline: false, strikethrough: false, fontFamily: "helvetica", fontName: null,
    });
  });

  it("keep what the options bar gives them", () => {
    const ann = note({ fontName: "Georgia" });
    const look = { color: { r: 1, g: 2, b: 3 }, fontSize: 14, bold: true, italic: true, underline: true, strikethrough: true, fontFamily: "times" as const, fontName: null };
    setNoteLook(ann, look);
    expect(noteLook(ann)).toEqual(look);
    expect(ann).not.toHaveProperty("fontName");
    expect(lookFont(look, 2)).toMatch(/^italic bold 28px /);
    look.color.r = 200;
    expect(ann.textColor!.r).toBe(1);
  });
});
