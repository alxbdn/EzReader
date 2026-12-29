// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { Floating } from "../floating";

const KEY = "spot";

describe("Floating", () => {
  let room: HTMLElement;
  let el: HTMLElement;
  let head: HTMLElement;
  let size: { room: [number, number]; el: [number, number]; head: number };
  let floating: Floating;

  const sized = (target: HTMLElement, width: () => number, height: () => number) => {
    for (const [name, get] of Object.entries({ clientWidth: width, offsetWidth: width, clientHeight: height, offsetHeight: height })) {
      Object.defineProperty(target, name, { get, configurable: true });
    }
  };
  const at = () => [parseFloat(el.style.left), parseFloat(el.style.top)];
  const pointer = (type: string, x: number, y: number, target: Element = el) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
    Object.defineProperty(event, "pointerId", { value: 1 });
    target.dispatchEvent(event);
  };
  const drag = (x: number, y: number, target?: Element) => {
    const [left, top] = at() as [number, number];
    pointer("pointerdown", left, top, target);
    pointer("pointermove", x, y);
    pointer("pointerup", x, y);
  };

  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = `<div id="room"></div><div id="el"><div id="head"><button></button></div></div>`;
    [room, el, head] = ["room", "el", "head"].map((id) => document.getElementById(id)!) as [HTMLElement, HTMLElement, HTMLElement];
    size = { room: [1000, 800], el: [368, 60], head: 60 };
    sized(room, () => size.room[0], () => size.room[1]);
    sized(el, () => size.el[0], () => size.el[1]);
    sized(head, () => size.el[0], () => size.head);
    el.getBoundingClientRect = () => ({ left: at()[0], top: at()[1] }) as DOMRect;
    el.setPointerCapture = () => {};
    floating = new Floating(el, head, () => room, KEY);
    floating.place();
  });

  it("starts at the bottom right", () => {
    expect(at()).toEqual([616, 724]);
  });

  it("goes where it is dragged and comes back there", () => {
    drag(200, 100);
    expect(at()).toEqual([200, 100]);
    floating.place({ x: 1, y: 1 });
    new Floating(el, head, () => room, KEY).place();
    expect(at().map(Math.round)).toEqual([200, 100]);
  });

  it("stays inside its room", () => {
    drag(-500, 5000);
    expect(at()).toEqual([16, 724]);
    size.room = [500, 300];
    floating.place();
    expect(at()).toEqual([16, 224]);
  });

  it("keeps its place when it unfolds, unless it would leave the room", () => {
    drag(200, 100);
    size.el = [368, 230];
    floating.place();
    expect(at().map(Math.round)).toEqual([200, 100]);
    floating.place({ x: 1, y: 1 });
    expect(at()).toEqual([616, 554]);
  });

  it("does not move from its buttons", () => {
    drag(200, 100, head.querySelector("button")!);
    expect(at()).toEqual([616, 724]);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("starts at the bottom right when the saved place is broken", () => {
    localStorage.setItem(KEY, "{oops");
    floating.place();
    expect(at()).toEqual([616, 724]);
  });
});
