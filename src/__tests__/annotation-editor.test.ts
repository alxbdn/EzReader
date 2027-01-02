// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { AnnotationEditor, AnnotationWorkbench, ToolSelection, type SelectionOwner } from "../annotation-editor";
import { AnnotationSession } from "../annotation-session";
import {
  defaultToolState,
  type HighlightAnnotation,
  type InkAnnotation,
  type NoteAnnotation,
  type RectAnnotation,
  type SignatureAnnotation,
  type TextAnnotation,
} from "../models";

const makeText = (page = 1, cover = false): TextAnnotation => ({
  kind: "text",
  page,
  x: 10,
  y: 20,
  width: 80,
  content: "Hello",
  color: { r: 0, g: 0, b: 0 },
  fontSize: 12,
  bold: false,
  italic: false,
  underline: false,
  alignment: "left",
  fontFamily: "helvetica",
  backgroundColor: null,
  ...(cover ? { cover: { x: 9, y: 16, width: 82, height: 14, color: { r: 255, g: 255, b: 255 } } } : {}),
});

const makeRect = (page = 1): RectAnnotation => ({
  kind: "rect",
  page,
  x: 0,
  y: 0,
  width: 50,
  height: 30,
  color: { r: 200, g: 0, b: 0 },
  strokeWidth: 2,
});

const makePencil = (page = 1): InkAnnotation => ({
  kind: "ink",
  page,
  x: 0,
  y: 0,
  width: 40,
  height: 20,
  points: [[0, 0], [40, 20]],
  color: { r: 0, g: 0, b: 200 },
  strokeWidth: 3,
});

const makeHighlight = (page = 1): HighlightAnnotation => ({
  kind: "highlight",
  page,
  x: 0,
  y: 0,
  width: 100,
  height: 12,
  rects: [{ x: 0, y: 0, width: 100, height: 12 }],
  color: { r: 255, g: 235, b: 59 },
  opacity: 0.4,
});

const makeSignature = (page = 2): SignatureAnnotation => ({
  kind: "signature",
  page,
  x: 10,
  y: 10,
  width: 100,
  height: 40,
  imageData: "",
  vector: { w: 50, h: 20, segs: [0, 0, 1, 1, 2, 2, 3, 3, 2] },
  color: { r: 1, g: 2, b: 3 },
});

const makeNote = (): NoteAnnotation => ({
  kind: "note",
  page: 1,
  x: 0,
  y: 0,
  width: 90,
  height: 60,
  content: "",
  color: { r: 254, g: 240, b: 138 },
});

const owner = () => ({ selectionLost: vi.fn<() => void>() }) satisfies SelectionOwner;

function setup() {
  const log: string[] = [];
  const tools = new ToolSelection();
  const session = new AnnotationSession();
  const editor = new AnnotationEditor(
    tools,
    session,
    {
      redraw: (page) => log.push(`redraw ${page}`),
      fitTextWidth: (ann) => ann.fontSize * 10,
    },
    {
      showText: () => log.push("show text"),
      showShape: (_a, panel) => log.push(`show shape ${panel}`),
      showHighlight: () => log.push("show highlight"),
      showSignature: () => log.push("show signature"),
      showNote: () => log.push("show note"),
      showStamp: () => log.push("show stamp"),
      hide: (p) => log.push(`hide ${p}`),
    },
  );
  return { log, tools, session, editor };
}

describe("ToolSelection and AnnotationEditor", () => {
  it("tracks one selection across pages and notifies the previous owner", () => {
    const tools = new ToolSelection();
    const state = tools.state;
    tools.setTool("rect");
    tools.setStyle({ strokeWidth: 7 });
    expect(tools.state).toBe(state);
    expect(state).toMatchObject({ tool: "rect", strokeWidth: 7 });

    const page1 = owner();
    const page2 = owner();
    const a = makeRect(1);
    const b = makeRect(2);
    tools.select(a, page1);
    tools.select(a, page1);
    expect(page1.selectionLost).not.toHaveBeenCalled();

    tools.select(b, page2);
    expect(tools.selected).toBe(b);
    expect(page1.selectionLost).toHaveBeenCalledTimes(1);
    expect(page2.selectionLost).not.toHaveBeenCalled();

    tools.deselectOnPage(1);
    expect(tools.selected).toBe(b);
    tools.deselectOnPage(2);
    expect(tools.selected).toBeNull();
    expect(page2.selectionLost).toHaveBeenCalledTimes(1);
  });

  it("shows one style panel at a time from the single selection source", () => {
    const { log, tools, editor } = setup();
    const text = makeText();
    const pencil = makePencil();

    tools.select(text);
    expect(log).toEqual(["show text"]);
    expect(editor.editing).toBe(text);

    log.length = 0;
    tools.select(pencil);
    expect(log).toEqual(["hide text", "show shape pencil"]);
    expect(editor.editing).toBe(pencil);

    log.length = 0;
    tools.select(null);
    expect(log).toEqual(["hide shape"]);
    expect(editor.editing).toBeNull();
  });

  it("mutates text, shape, highlight, and signature annotations directly in AnnotationSession with undo", () => {
    const { log, tools, session, editor } = setup();
    const text = makeText(1, true);
    const pencil = makePencil(1);
    const highlight = makeHighlight(1);
    const sig = makeSignature(2);
    session.add(text);
    session.add(pencil);
    session.add(highlight);
    session.add(sig);

    tools.select(text);
    log.length = 0;
    editor.restyle({
      ...defaultToolState(),
      color: { r: 10, g: 20, b: 30 },
      fontSize: 18,
      bold: true,
      fontName: "Georgia",
    });
    expect(text).toMatchObject({ color: { r: 10, g: 20, b: 30 }, fontSize: 18, bold: true, fontName: "Georgia", width: 180 });
    expect(log).toEqual(["redraw 1"]);
    expect(session.undo()).toBe(true);
    expect((session.forPage(1)[0] as TextAnnotation).fontSize).toBe(12);

    tools.select(pencil);
    log.length = 0;
    editor.restyle({
      ...defaultToolState(),
      shapeColor: { r: 5, g: 6, b: 7 },
      strokeWidth: 0,
      opacity: 0.5,
    });
    expect(pencil).toMatchObject({ color: { r: 5, g: 6, b: 7 }, strokeWidth: 1, opacity: 0.5 });
    expect(log).toEqual(["redraw 1"]);

    tools.select(highlight);
    log.length = 0;
    editor.restyle({
      ...defaultToolState(),
      highlightColor: { r: 0, g: 255, b: 0 },
      highlightOpacity: 0.7,
    });
    expect(highlight).toMatchObject({ color: { r: 0, g: 255, b: 0 }, opacity: 0.7 });
    expect(log).toEqual(["redraw 1"]);

    tools.select(sig);
    log.length = 0;
    const sigStyle = { ...defaultToolState(), signatureColor: { r: 9, g: 9, b: 9 } };
    editor.restyle(sigStyle);
    expect(sig.color).toEqual({ r: 9, g: 9, b: 9 });
    expect(log).toEqual(["redraw 2"]);
    log.length = 0;
    editor.restyle(sigStyle);
    expect(log).toEqual([]);
  });

  it("recolors a selected sticky note", () => {
    const { log, tools, session, editor } = setup();
    const note = makeNote();
    session.add(note);
    tools.select(note);
    expect(log).toEqual(["show note"]);
    editor.restyle({ ...defaultToolState(), noteColor: { r: 1, g: 2, b: 3 } });
    expect(note.color).toEqual({ r: 1, g: 2, b: 3 });
  });

  it("gives a selected sticky note the font, the size and the color of the bar", () => {
    const { session, tools, editor } = setup();
    const note = makeNote();
    session.add(note);
    tools.select(note);
    const style = defaultToolState();
    editor.restyle({ ...style, noteText: { ...style.noteText, color: { r: 9, g: 8, b: 7 }, fontSize: 14, bold: true } });
    expect(note).toMatchObject({ textColor: { r: 9, g: 8, b: 7 }, fontSize: 14, bold: true });
    session.undo();
    expect(session.forPage(1)[0]).not.toHaveProperty("fontSize");
  });

  it("takes a whole drag back with one undo, and the next drag with another", () => {
    const { tools, session, editor } = setup();
    session.add(makeRect());
    const width = () => (session.forPage(1)[0] as RectAnnotation).strokeWidth;
    tools.select(session.forPage(1)[0]!);
    for (const strokeWidth of [3, 4, 5]) editor.restyle({ ...defaultToolState(), strokeWidth });
    editor.settle();
    for (const strokeWidth of [6, 7]) editor.restyle({ ...defaultToolState(), strokeWidth });
    expect(width()).toBe(7);
    session.undo();
    expect(width()).toBe(5);
    session.undo();
    expect(width()).toBe(2);
  });

  it("leaves no undo step for a style that is already there, or a slider that comes back", () => {
    const { tools, session, editor } = setup();
    const rect: RectAnnotation = { ...makeRect(), fillColor: null, opacity: 1 };
    session.add(rect);
    tools.select(rect);
    const changed = vi.fn();
    session.onChange(changed);
    const style = { ...defaultToolState(), shapeColor: rect.color };
    editor.restyle(style);
    editor.settle();
    expect(changed).not.toHaveBeenCalled();
    for (const strokeWidth of [3, 4, 2]) editor.restyle({ ...style, strokeWidth });
    editor.settle();
    expect(changed).toHaveBeenCalledTimes(3);
    session.undo();
    expect(session.isEmpty()).toBe(true);
  });

  it("drops selection and hides every panel including signatures, or releases quietly", () => {
    const { log, tools, session, editor } = setup();
    const sig = makeSignature(2);
    session.add(sig);

    tools.select(sig);
    log.length = 0;
    editor.release();
    expect(log).toEqual([]);
    expect(editor.editing).toBeNull();

    tools.refreshSelection(sig);
    log.length = 0;
    editor.drop();
    expect(tools.selected).toBeNull();
    expect(editor.editing).toBeNull();
    expect(log).toContain("hide signature");
    expect(log).toContain("hide text");
    expect(log).toContain("hide shape");
    expect(log).toContain("hide highlight");
  });

  it("stops editing and clears selection when the active annotation is removed", () => {
    const { log, tools, session, editor } = setup();
    const text = makeText();
    const other = makeRect();
    session.add(text);
    session.add(other);

    tools.select(text);
    log.length = 0;
    editor.removed(other);
    expect(log).toEqual([]);
    expect(editor.editing).toBe(text);

    editor.removed(text);
    expect(log).toEqual(["hide text"]);
    expect(editor.editing).toBeNull();
    expect(tools.selected).toBeNull();
  });
});

describe("AnnotationWorkbench", () => {
  it("shares one ActiveToolState between tool controls, options bar, and selected annotation restyling", () => {
    document.body.innerHTML = `<div id="bar"></div><div id="area"></div>`;
    const redrawn: number[] = [];
    const session = new AnnotationSession();
    const workbench = new AnnotationWorkbench(session, {
      redraw: (p) => redrawn.push(p),
      fitTextWidth: (ann) => ann.fontSize * 8,
    });
    workbench.mount(document.getElementById("bar")!, document.getElementById("area")!);
    workbench.setLoaded(true);
    workbench.setMode("annotate");

    const text = makeText(1, true);
    session.add(text);
    workbench.tools.select(text);
    expect(workbench.optionsEl.hidden).toBe(false);

    const sizeSelect = workbench.optionsEl.querySelector<HTMLSelectElement>(".opt-size")!;
    sizeSelect.value = "24";
    sizeSelect.dispatchEvent(new Event("change"));

    expect(workbench.state.fontSize).toBe(24);
    expect(text.fontSize).toBe(24);
    expect(text.width).toBe(192);
    expect(redrawn).toEqual([1]);

    workbench.adoptTextStyle({
      color: { r: 12, g: 34, b: 56 },
      fontSize: 16,
      bold: true,
      italic: false,
      underline: false,
      fontFamily: "times",
    });
    expect(workbench.state).toMatchObject({
      color: { r: 12, g: 34, b: 56 },
      fontSize: 16,
      bold: true,
      fontFamily: "times",
      textBackground: null,
    });

    workbench.removeAnnotation(text);
    expect(workbench.selected).toBeNull();
    expect(session.has(text)).toBe(false);
  });

  function mountBar() {
    document.body.innerHTML = `<div id="bar"></div><div id="area"></div>`;
    const session = new AnnotationSession();
    const duplicate = vi.fn();
    const moveBar = vi.fn((change: () => number) => { change(); });
    const workbench = new AnnotationWorkbench(session, { redraw: () => {}, duplicate, moveBar });
    workbench.mount(document.getElementById("bar")!, document.getElementById("area")!);
    workbench.setLoaded(true);
    const bar = workbench.optionsEl;
    const action = (name: string) => bar.querySelector<HTMLButtonElement>(`[data-mark=${name}]`)!;
    return { session, workbench, bar, action, duplicate, moveBar };
  }

  it("shows the bar for a tool or a selected annotation only, and never in Read mode", () => {
    const { session, workbench, bar, moveBar } = mountBar();
    expect(bar.hidden).toBe(true);
    workbench.setMode("annotate");
    expect(bar.hidden).toBe(true);
    document.querySelector<HTMLButtonElement>("[data-group=pencil]")!.click();
    expect(bar.hidden).toBe(false);
    workbench.clearActiveTool();
    expect(bar.hidden).toBe(true);

    const rect = makeRect();
    session.add(rect);
    workbench.tools.select(rect);
    expect(bar.hidden).toBe(false);
    workbench.setMode("read");
    expect(bar.hidden).toBe(true);
    expect(workbench.tools.floating).toBe(true);
    workbench.setMode("edit");
    expect(bar.hidden).toBe(false);
    expect(workbench.tools.floating).toBe(false);
    expect(moveBar).toHaveBeenCalledTimes(5);
  });

  it("waits for the mouse button to go up before the bar moves the page", () => {
    vi.useFakeTimers();
    const { session, workbench, bar } = mountBar();
    workbench.setMode("annotate");
    const rect = makeRect();
    session.add(rect);
    document.getElementById("area")!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    workbench.tools.select(rect);
    expect(bar.hidden).toBe(true);
    window.dispatchEvent(new MouseEvent("pointerup"));
    vi.runAllTimers();
    expect(bar.hidden).toBe(false);
    vi.useRealTimers();
  });

  it("copies a selected annotation and deletes it", () => {
    const { session, workbench, action, duplicate } = mountBar();
    workbench.setMode("annotate");
    const a = makeRect(), b = makeRect();
    session.add(a);
    session.add(b);
    workbench.tools.select(b);
    action("copy").click();
    expect(duplicate).toHaveBeenCalledWith(b);
    action("delete").click();
    expect(session.forPage(1)).toHaveLength(1);
    expect(session.forPage(1)[0]).toBe(a);
    expect(workbench.optionsEl.hidden).toBe(true);
  });
});
