import { describe, it, expect, vi } from "vitest";
import { AnnotationSession } from "../annotation-session";
import type { Annotation, RectAnnotation } from "../models";

const rect = (width: number, page = 1): RectAnnotation => ({
  page, kind: "rect", x: 0, y: 0, width, height: 10,
  color: { r: 0, g: 0, b: 0 }, strokeWidth: 1,
});
const widths = (s: AnnotationSession) => s.all().map(a => a.width);

const resize = (s: AnnotationSession, ann: Annotation, width: number) => s.edit(ann, () => { ann.width = width; });

function setup(...loaded: Annotation[]) {
  const changed = vi.fn();
  const s = new AnnotationSession();
  s.load(loaded);
  s.onChange(changed);
  return { s, changed };
}

describe("AnnotationSession page index", () => {
  it("groups annotations by page and forgets empty pages", () => {
    const { s } = setup();
    const a = rect(1), b = rect(2, 3);
    s.add(a); s.add(b);
    expect(s.forPage(1)).toEqual([a]);
    expect(s.forPage(3)).toEqual([b]);
    expect(s.forPage(2)).toEqual([]);
    expect(s.remove(a)).toBe(true);
    expect(s.remove(a)).toBe(false);
    expect(s.has(b)).toBe(true);
    s.remove(b);
    expect(s.isEmpty()).toBe(true);
  });

  it("notifies every user change, not restores", () => {
    const { s, changed } = setup();
    const a = rect(1);
    s.add(a);
    s.edit(a, () => { a.x = 5; });
    s.remove(a);
    expect(changed).toHaveBeenCalledTimes(3);
    s.undo(); s.redo(); s.load([rect(4)]);
    expect(changed).toHaveBeenCalledTimes(3);
  });
});

describe("AnnotationSession undo / redo", () => {
  it("takes back each change, in-place edits included", () => {
    const { s } = setup();
    const a = rect(1);
    s.add(a);
    resize(s, a, 9);
    s.add(rect(2));
    expect(widths(s)).toEqual([9, 2]);

    expect(s.undo()).toBe(true);
    expect(widths(s)).toEqual([9]);
    expect(s.undo()).toBe(true);
    expect(widths(s)).toEqual([1]);
    expect(s.undo()).toBe(true);
    expect(widths(s)).toEqual([]);
    expect(s.undo()).toBe(false);

    expect(s.redo()).toBe(true);
    expect(s.redo()).toBe(true);
    expect(widths(s)).toEqual([9]);
    s.add(rect(3));
    expect(s.redo()).toBe(false);
  });

  it("change() groups several mutations into one undo step", () => {
    const { s } = setup();
    const a = rect(1);
    s.add(a);
    s.change(() => { s.remove(a); s.add(rect(2)); s.add(rect(3)); });
    expect(widths(s)).toEqual([2, 3]);
    s.undo();
    expect(widths(s)).toEqual([1]);
  });

  it("keeps at most 50 steps", () => {
    const { s } = setup();
    for (let i = 0; i < 60; i++) s.add(rect(i));
    let n = 0;
    while (s.undo()) n++;
    expect(n).toBe(50);
    expect(s.all()).toHaveLength(10);
  });

  it("load() starts a fresh history", () => {
    const { s } = setup();
    s.add(rect(1));
    s.load([rect(7)]);
    expect(s.undo()).toBe(false);
    expect(widths(s)).toEqual([7]);
  });
});

describe("AnnotationSession change that changes nothing", () => {
  it("leaves no undo step, keeps redo and reports nothing", () => {
    const a = rect(1);
    const { s, changed } = setup(a);
    resize(s, a, 5);
    s.undo();
    changed.mockClear();
    const shown = s.all()[0]!;
    resize(s, shown, 1);
    s.edit(shown, () => { shown.x = 9; shown.x = 0; });
    s.change(() => {});
    s.change(() => { const b = rect(2); s.add(b); s.remove(b); });
    expect(changed).not.toHaveBeenCalled();
    expect(s.canUndo).toBe(false);
    expect(s.redo()).toBe(true);
    expect(widths(s)).toEqual([5]);
  });

  it("keeps the oldest step of a full history", () => {
    const a = rect(0);
    const { s } = setup(a);
    for (let i = 1; i <= 50; i++) resize(s, a, i);
    resize(s, a, 50);
    let n = 0;
    while (s.undo()) n++;
    expect(n).toBe(50);
    expect(widths(s)).toEqual([0]);
  });

  it("reports an edit inside a group once, with the other changes", () => {
    const a = rect(1), b = rect(2);
    const { s, changed } = setup(a, b);
    s.change(() => { resize(s, a, 10); resize(s, b, 20); s.add(rect(3)); });
    expect(changed).toHaveBeenCalledTimes(1);
    s.undo();
    expect(widths(s)).toEqual([1, 2]);
    s.redo();
    expect(widths(s)).toEqual([10, 20, 3]);
  });
});

describe("AnnotationSession gesture", () => {
  const drag = (s: AnnotationSession, a: Annotation, widths: number[], live = false) => {
    const gesture = s.gesture(a, { live });
    for (const width of widths) gesture.update(() => { a.width = width; });
    return gesture;
  };

  it("is one undo step, reported when it ends", () => {
    const a = rect(1);
    const { s, changed } = setup(a);
    const gesture = drag(s, a, [2, 3, 4]);
    expect(changed).not.toHaveBeenCalled();
    gesture.end();
    gesture.end();
    expect(changed).toHaveBeenCalledTimes(1);
    drag(s, a, [5, 6]).end();
    s.undo();
    expect(widths(s)).toEqual([4]);
    s.undo();
    expect(widths(s)).toEqual([1]);
    expect(s.canUndo).toBe(false);
  });

  it("reports each change when it is live, and stays one undo step", () => {
    const a = rect(1);
    const { s, changed } = setup(a);
    drag(s, a, [1, 2, 3], true).end();
    expect(changed).toHaveBeenCalledTimes(2);
    s.undo();
    expect(widths(s)).toEqual([1]);
    expect(s.canUndo).toBe(false);
  });

  it("does nothing when it never moves, or comes back to where it began", () => {
    const a = rect(1);
    const { s, changed } = setup(a);
    resize(s, a, 5);
    s.undo();
    changed.mockClear();
    const shown = s.all()[0]!;
    s.gesture(shown).end();
    drag(s, shown, [1]).end();
    drag(s, shown, [2, 3, 1]).end();
    expect(changed).not.toHaveBeenCalled();
    expect(s.canUndo).toBe(false);
    s.redo();
    expect(widths(s)).toEqual([5]);
  });

  it("starts a new step when another change came in between", () => {
    const a = rect(1), b = rect(2);
    const { s } = setup(a, b);
    const gesture = drag(s, a, [10]);
    resize(s, b, 20);
    gesture.update(() => { a.width = 11; });
    gesture.end();
    s.undo();
    expect(widths(s)).toEqual([10, 20]);
    s.undo();
    expect(widths(s)).toEqual([10, 2]);
    s.undo();
    expect(widths(s)).toEqual([1, 2]);
  });

  it("reports nothing more after an undo took it back", () => {
    const a = rect(1);
    const { s, changed } = setup(a);
    const gesture = drag(s, a, [10]);
    s.undo();
    gesture.update(() => { a.width = 11; });
    gesture.end();
    expect(changed).not.toHaveBeenCalled();
    expect(widths(s)).toEqual([1]);
    s.redo();
    expect(widths(s)).toEqual([10]);
  });

  it("carries an annotation to another page in the same step", () => {
    const a = rect(1);
    const { s } = setup(a);
    const gesture = s.gesture(a);
    gesture.update(() => { a.x = 5; });
    gesture.update(() => { s.relocate(a, 2); a.x = 7; });
    gesture.update(() => { a.x = 8; });
    gesture.end();
    expect(s.forPage(2)).toEqual([a]);
    s.undo();
    expect(s.forPage(1).map((x) => x.x)).toEqual([0]);
    expect(s.forPage(2)).toEqual([]);
    expect(s.canUndo).toBe(false);
  });
});

describe("AnnotationSession.relocate", () => {
  it("moves an annotation to the top of another page as part of one undo step", () => {
    const { s } = setup();
    const a = rect(1), b = rect(2, 2);
    s.add(a); s.add(b);
    s.edit(a, () => {
      a.x = 5;
      s.relocate(a, 2);
    });
    expect(s.forPage(1)).toEqual([]);
    expect(s.forPage(2)).toEqual([b, a]);
    expect(a.page).toBe(2);
    s.undo();
    expect(s.forPage(1).map(x => [x.width, x.x])).toEqual([[1, 0]]);
    expect(s.forPage(2).map(x => x.width)).toEqual([2]);
  });

  it("ignores an annotation that is not in the session", () => {
    const { s } = setup();
    const a = rect(1);
    s.relocate(a, 4);
    expect(a.page).toBe(1);
    expect(s.isEmpty()).toBe(true);
  });
});

describe("AnnotationSession undo memory", () => {
  it("keeps a copy only of the annotation an edit names", () => {
    const { s } = setup();
    const all = Array.from({ length: 100 }, (_, i) => rect(i + 1));
    s.load(all);
    resize(s, all[3]!, 500);
    const [step] = s.snapshot().undo;
    expect(step!.refs).toHaveLength(100);
    expect([...step!.pinned.keys()]).toEqual([all[3]]);
    s.undo();
    expect(widths(s)).toEqual(Array.from({ length: 100 }, (_, i) => i + 1));
    s.redo();
    expect(s.all()[3]!.width).toBe(500);
  });

  it("takes back a chain of named edits on several annotations, both ways", () => {
    const { s } = setup();
    const a = rect(1), b = rect(2);
    s.load([a, b]);
    resize(s, a, 10);
    resize(s, b, 20);
    resize(s, a, 100);
    expect(widths(s)).toEqual([100, 20]);
    s.undo(); expect(widths(s)).toEqual([10, 20]);
    s.undo(); expect(widths(s)).toEqual([10, 2]);
    s.undo(); expect(widths(s)).toEqual([1, 2]);
    s.redo(); expect(widths(s)).toEqual([10, 2]);
    s.redo(); expect(widths(s)).toEqual([10, 20]);
    s.redo(); expect(widths(s)).toEqual([100, 20]);
  });

  it("an edit made after an undo does not change what redo brings back", () => {
    const { s } = setup();
    const a = rect(1);
    s.load([a]);
    resize(s, a, 5);
    s.undo();
    const shown = s.all()[0]!;
    resize(s, shown, 7);
    expect(s.redo()).toBe(false);
    s.undo();
    expect(widths(s)).toEqual([1]);
  });

  it("an annotation edited after it was undone away leaves the document and the history alone", () => {
    const { s } = setup();
    const a = rect(1);
    s.load([a]);
    resize(s, a, 5);
    s.undo();
    resize(s, a, 99);
    expect(widths(s)).toEqual([1]);
    expect(s.undo()).toBe(false);
    s.redo();
    expect(widths(s)).toEqual([5]);
  });

  it("a group of edits keeps every step right", () => {
    const { s } = setup();
    const a = rect(1), b = rect(2);
    s.load([a, b]);
    resize(s, a, 10);
    s.change(() => { resize(s, a, 11); resize(s, b, 22); });
    s.undo(); expect(widths(s)).toEqual([10, 2]);
    s.undo(); expect(widths(s)).toEqual([1, 2]);
  });

  it("a parked tab brings its history back with it", () => {
    const { s } = setup();
    const a = rect(1);
    s.load([a]);
    resize(s, a, 3);
    const parked = s.snapshot();
    s.load([rect(50)]);
    s.restoreParked(parked);
    s.undo();
    expect(widths(s)).toEqual([1]);
  });
});
