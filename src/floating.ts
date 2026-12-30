interface Spot { x: number; y: number }

const MARGIN = 16;
const CORNER: Spot = { x: 1, y: 1 };
const within = (value: number, most: number): number => Math.min(Math.max(0, value), Math.max(0, most));

function savedSpot(key: string): Spot {
  try {
    const { x, y } = JSON.parse(localStorage.getItem(key) ?? "") as Spot;
    return Number.isFinite(x) && Number.isFinite(y) ? { x: within(x, 1), y: within(y, 1) } : CORNER;
  } catch {
    return CORNER;
  }
}

export class Floating {
  private cornered = false;

  constructor(
    private readonly el: HTMLElement,
    private readonly head: HTMLElement,
    private readonly room: () => HTMLElement,
    private readonly key: string,
  ) {
    el.addEventListener("pointerdown", (e) => this.grab(e));
    if (typeof ResizeObserver !== "undefined") {
      const sizes = new ResizeObserver(() => this.place());
      sizes.observe(el);
      queueMicrotask(() => sizes.observe(room()));
    }
  }

  keepInCorner(on: boolean): void {
    this.cornered = on;
    this.place();
  }

  place(spot: Spot = this.cornered ? CORNER : savedSpot(this.key)): void {
    if (this.el.hidden) return;
    const room = this.room();
    this.el.style.maxWidth = `${Math.max(0, room.clientWidth - 2 * MARGIN)}px`;
    const origin = (this.el.offsetParent ?? document.documentElement).getBoundingClientRect();
    const { left, top } = room.getBoundingClientRect();
    const free = this.free();
    this.el.classList.toggle("cornered", spot.x > 0.5 && spot.y > 0.5);
    this.el.style.left = `${left - origin.left + MARGIN + spot.x * free.x}px`;
    this.el.style.top = `${top - origin.top + MARGIN + within(spot.y * free.y, room.clientHeight - this.el.offsetHeight - 2 * MARGIN)}px`;
  }

  private free(): Spot {
    const room = this.room();
    return {
      x: Math.max(0, room.clientWidth - this.el.offsetWidth - 2 * MARGIN),
      y: Math.max(0, room.clientHeight - this.head.offsetHeight - 2 * MARGIN),
    };
  }

  private grab(down: PointerEvent): void {
    if (down.button !== 0 || (down.target as Element).closest("button")) return;
    down.preventDefault();
    const [box, room, free] = [this.el.getBoundingClientRect(), this.room().getBoundingClientRect(), this.free()];
    const start = { x: box.left - room.left - MARGIN - down.clientX, y: box.top - room.top - MARGIN - down.clientY };
    let spot: Spot | null = null;
    const move = (e: PointerEvent) => {
      const to = { x: start.x + e.clientX, y: start.y + e.clientY };
      spot = { x: free.x ? within(to.x / free.x, 1) : 1, y: free.y ? within(to.y / free.y, 1) : 1 };
      this.place(spot);
    };
    const drop = () => {
      this.el.classList.remove("dragging");
      this.el.removeEventListener("pointermove", move);
      for (const end of ["pointerup", "pointercancel", "lostpointercapture"]) this.el.removeEventListener(end, drop);
      if (spot) try { localStorage.setItem(this.key, JSON.stringify(spot)); } catch {}
    };
    this.el.setPointerCapture(down.pointerId);
    this.el.classList.add("dragging");
    this.el.addEventListener("pointermove", move);
    for (const end of ["pointerup", "pointercancel", "lostpointercapture"]) this.el.addEventListener(end, drop);
  }
}
