// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToolSelection } from "../annotation-editor";
import { AnnotationSession } from "../annotation-session";
import { CanvasOverlay } from "../canvas-overlay";
import type { RectAnnotation } from "../models";

const PAGE = { width: 600, height: 800 };
const EDGE: [number, number] = [125, 350];
const CORNER: [number, number] = [205, 405];

const makeRect = (): RectAnnotation => ({
  kind: "rect", page: 1, x: 100, y: 400, width: 100, height: 50, color: { r: 200, g: 0, b: 0 }, strokeWidth: 2,
});

const silentContext = new Proxy({}, { get: () => () => undefined, set: () => true });

function mouse(target: EventTarget, type: string, [x, y]: [number, number]): void {
  const event = new MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true });
  Object.defineProperties(event, { offsetX: { value: x }, offsetY: { value: y } });
  target.dispatchEvent(event);
}

describe("a gesture on the page", () => {
  let overlay: CanvasOverlay;
  let canvas: HTMLCanvasElement;
  let session: AnnotationSession;
  const changed = vi.fn();
  const shown = () => session.forPage(1)[0] as RectAnnotation;

  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(silentContext as never);
    Object.defineProperty(document, "elementFromPoint", { value: () => null, configurable: true });
    document.body.innerHTML = `<div class="page-wrapper"><canvas></canvas></div>`;
    canvas = document.querySelector("canvas")!;
    Object.defineProperties(canvas, { clientWidth: { value: PAGE.width }, clientHeight: { value: PAGE.height } });
    session = new AnnotationSession();
    session.load([makeRect()]);
    session.onChange(changed);
    const tools = new ToolSelection();
    tools.floating = false;
    overlay = new CanvasOverlay(canvas, canvas.parentElement!, tools, session);
    overlay.syncToPage(1, 1, PAGE.height);
    overlay.select(shown());
    changed.mockClear();
  });

  afterEach(() => {
    overlay.destroy();
    vi.restoreAllMocks();
    Reflect.deleteProperty(document, "elementFromPoint");
  });

  const press = (at: [number, number]) => mouse(canvas, "mousedown", at);
  const move = (to: [number, number]) => mouse(window, "mousemove", to);
  const release = (at: [number, number]) => mouse(window, "mouseup", at);

  it("changes nothing when it is a click on a handle", () => {
    press(CORNER);
    release(CORNER);
    expect(changed).not.toHaveBeenCalled();
    expect(session.canUndo).toBe(false);
    expect(shown()).toEqual(makeRect());
  });

  it("is one undo step when it drags a handle", () => {
    press(CORNER);
    for (const x of [215, 225, 235]) move([x, 415]);
    expect(changed).not.toHaveBeenCalled();
    release([235, 415]);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(shown().width).toBe(135);
    session.undo();
    expect(shown()).toEqual(makeRect());
    expect(session.canUndo).toBe(false);
  });

  it("is one undo step when it drags a shape, and none when the shape comes back", () => {
    press(EDGE);
    move([155, 360]);
    move(EDGE);
    release(EDGE);
    expect(changed).not.toHaveBeenCalled();
    expect(session.canUndo).toBe(false);

    press(EDGE);
    move([145, 355]);
    move([155, 360]);
    release([155, 360]);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(shown()).toMatchObject({ x: 130, y: 390 });
    session.undo();
    expect(shown()).toEqual(makeRect());
    expect(session.canUndo).toBe(false);
  });

  it("reports the change when the page is drawn again before the button goes up", () => {
    press(EDGE);
    move([155, 360]);
    overlay.syncToPage(1, 2, PAGE.height);
    expect(changed).toHaveBeenCalledTimes(1);
    release([155, 360]);
    expect(changed).toHaveBeenCalledTimes(1);
    session.undo();
    expect(shown()).toEqual(makeRect());
  });

  it("reaches the page after a text box closes as soon as it opens", () => {
    vi.useFakeTimers();
    try {
      const at: [number, number] = [300, 600];
      const textBox = () => canvas.parentElement!.querySelector("div[style*='pre-wrap']");
      canvas.className = "page-annotation-canvas";
      overlay.setTool("text");
      press(at);
      release(at);
      textBox()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(textBox()).toBeNull();
      vi.runAllTimers();

      press(at);
      release(at);
      expect(textBox()).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
