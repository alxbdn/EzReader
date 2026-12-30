// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Toolbox } from "../toolbox";

const IDS = ["a", "b", "c", "d", "e", "f", "g"];

function mount() {
  document.body.innerHTML = "";
  const runs = new Map(IDS.map((id) => [id, vi.fn<() => void>()]));
  const last = document.createElement("div");
  last.innerHTML = `<input type="range">`;
  const beforeOpen = vi.fn<() => void>();
  const box = new Toolbox("<svg></svg>", IDS.map((id) => ({ id, icon: `<svg data-icon="${id}"></svg>`, run: runs.get(id)!, staysOpen: id === "c" })), last, beforeOpen);
  document.body.append(box.el);
  const tile = (id: string) => box.el.querySelector<HTMLButtonElement>(`[data-tool=${id}]`)!;
  const press = (key: string) => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  const focused = () => (document.activeElement as HTMLElement).dataset["tool"];
  return { box, runs, tile, press, focused, last, beforeOpen };
}

describe("Toolbox", () => {
  beforeEach(() => { document.body.innerHTML = ""; });

  it("opens on its first tile and closes on the button, a click elsewhere or Escape", () => {
    const { box, focused, press, beforeOpen } = mount();
    box.button.click();
    expect(box.isOpen).toBe(true);
    expect(beforeOpen).toHaveBeenCalledOnce();
    expect(box.button.getAttribute("aria-expanded")).toBe("true");
    expect(focused()).toBe("a");
    box.button.click();
    expect(box.isOpen).toBe(false);
    box.button.click();
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(box.isOpen).toBe(false);
    box.button.click();
    press("Escape");
    expect(box.isOpen).toBe(false);
    expect(box.button.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(box.button);
  });

  it("runs a tool and closes, except for a tool that stays open", () => {
    const { box, tile, runs } = mount();
    box.open();
    tile("c").click();
    tile("c").click();
    expect(runs.get("c")).toHaveBeenCalledTimes(2);
    expect(box.isOpen).toBe(true);
    tile("a").click();
    expect(runs.get("a")).toHaveBeenCalledOnce();
    expect(box.isOpen).toBe(false);
  });

  it("moves with the arrow keys in rows of three", () => {
    const { box, press, focused } = mount();
    box.open();
    for (const [key, id] of [["ArrowRight", "b"], ["ArrowDown", "e"], ["ArrowDown", "g"], ["ArrowUp", "d"], ["ArrowLeft", "c"], ["End", "g"], ["ArrowRight", "g"], ["Home", "a"], ["ArrowUp", "a"]] as const) {
      press(key);
      expect(focused(), key).toBe(id);
    }
  });

  it("leaves the arrow keys to the slider and closes when the focus goes out", () => {
    const { box, last } = mount();
    const outside = document.createElement("button");
    document.body.append(outside);
    box.open();
    const range = last.querySelector("input")!;
    range.focus();
    expect(box.isOpen).toBe(true);
    const key = new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true });
    range.dispatchEvent(key);
    expect(key.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(range);
    outside.focus();
    expect(box.isOpen).toBe(false);
  });

  it("shows the state of a tool", () => {
    const { box, tile } = mount();
    box.show("b", { icon: `<svg data-icon="new"></svg>`, title: "Remove", on: true, current: true });
    box.label("b").textContent = "Unlock";
    expect(tile("b").querySelector("[data-icon=new]")).not.toBeNull();
    expect(tile("b").title).toBe("Remove");
    expect(tile("b").className).toBe("toolbox-tile on current");
    expect(tile("b").getAttribute("aria-pressed")).toBe("true");
    expect(tile("b").textContent).toBe("Unlock");
  });
});
