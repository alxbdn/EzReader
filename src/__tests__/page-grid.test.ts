// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { PageGrid } from "../page-grid";

function mount() {
  document.body.innerHTML = "";
  const root = document.createElement("div");
  const list = document.createElement("div");
  const card = document.createElement("div");
  card.className = "page-sidebar-thumb";
  card.dataset["page"] = "1";
  const frame = document.createElement("div");
  frame.className = "page-sidebar-frame";
  card.append(frame);
  list.append(card);
  root.append(list);
  document.body.append(root);
  const grid = new PageGrid(root, list, {
    ready: () => true,
    selection: () => new Set(),
    select: () => {},
    zoneOf: () => "list",
    zoneLabel: () => "",
    onTabZone: () => {},
    move: async () => {},
    release: () => {},
  });
  grid.setCards([card], null);
  const clicked = vi.fn<() => void>();
  list.addEventListener("click", clicked);
  const send = (type: string, x: number, y: number) =>
    card.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: x, clientY: y }));
  return { grid, card, clicked, send };
}

describe("PageGrid", () => {
  it("ignores the click that ends a box, but not the click that follows at once", () => {
    const { grid, card, clicked, send } = mount();
    send("pointerdown", 10, 10);
    send("pointermove", 60, 60);
    expect(grid.active).toBe(true);
    send("pointerup", 60, 60);
    card.click();
    expect(clicked).not.toHaveBeenCalled();
    send("pointerdown", 10, 10);
    send("pointerup", 10, 10);
    card.click();
    expect(clicked).toHaveBeenCalledOnce();
  });
});
