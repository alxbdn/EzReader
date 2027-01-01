const COLUMNS = 3;
const COLUMN_GAP_PX = 4;
const DRAG_THRESHOLD_PX = 5;
const AUTOSCROLL_EDGE_PX = 32;
const AUTOSCROLL_STEP_PX = 10;
const BOX_INSET_PX = 8;
const REASSEMBLE_MS = 200;
const LAND_MS = 160;
const EASING = "cubic-bezier(0.2, 0.8, 0.2, 1)";

export type DragZone = "list" | "tab" | "window";

export interface PageGridHooks {
  ready(): boolean;
  selection(): ReadonlySet<number>;
  select(pages: ReadonlySet<number>): void;
  zoneOf(e: PointerEvent): DragZone;
  zoneLabel(zone: DragZone): string;
  onTabZone(over: boolean): void;
  move(pages: number[], insertAt: number): Promise<unknown>;
  release(pages: number[], zone: "tab" | "window", e: PointerEvent): void;
}

interface Point { x: number; y: number }

interface Press {
  pointerId: number;
  start: Point;
  last: Point;
  from: Point;
  card: HTMLElement | null;
  before: ReadonlySet<number>;
  adds: boolean;
  scrollRaf: number;
}

interface PageDrag {
  cards: HTMLElement[];
  zone: DragZone;
  ghost: HTMLElement;
  label: HTMLElement;
  grab: Point;
}

const still = (): boolean => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
const clamp = (v: number, min: number, max: number): number => Math.max(min, Math.min(max, v));
const pageOf = (card: HTMLElement): number => Number(card.dataset["page"]);
const frameOf = (card: HTMLElement): Element => card.firstElementChild!;
const same = (a: readonly unknown[], b: readonly unknown[]): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

export class PageGrid {
  private cards: HTMLElement[] = [];
  private order: HTMLElement[] = [];
  private tail: HTMLElement | null = null;
  private press: Press | null = null;
  private drag: PageDrag | null = null;
  private box: HTMLElement | null = null;
  private dropped = false;
  private swallowClick = false;
  private moving = new Map<HTMLElement, Animation>();
  private readonly gap = document.createElement("div");
  private readonly onMove = (e: PointerEvent) => this.pointerMoved(e);
  private readonly onUp = (e: PointerEvent) => this.pointerReleased(e);
  private readonly onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !this.active) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    this.cancel();
  };

  constructor(private readonly root: HTMLElement, private readonly list: HTMLElement, private readonly hooks: PageGridHooks) {
    this.gap.className = "page-sidebar-gap";
    list.addEventListener("pointerdown", (e) => this.pointerPressed(e));
    list.addEventListener("click", (e) => { if (this.swallowClick) e.stopImmediatePropagation(); }, true);
  }

  get active(): boolean { return this.drag !== null || this.box !== null; }

  setCards(cards: HTMLElement[], tail: HTMLElement | null): void {
    this.cards = cards;
    this.order = [...cards];
    this.tail = tail;
    this.dropped = false;
    this.moving.clear();
    this.gap.remove();
  }

  get droppedOrder(): readonly number[] | null { return this.dropped ? this.order.map(pageOf) : null; }

  cancel(): void {
    const { press, box } = this;
    this.endGesture();
    if (box && press) this.hooks.select(press.before);
    if (!this.dropped) this.place(this.cards);
  }

  showGap(x: number, y: number): number {
    const at = this.order.indexOf(this.gap);
    const cell = this.cellAt({ x, y });
    if (at >= 0 && cell === at) return at;
    const next = this.order.filter((el) => el !== this.gap);
    const to = Math.min(cell, next.length);
    next.splice(to, 0, this.gap);
    this.place(next);
    return to;
  }

  hideGap(): void {
    if (this.order.includes(this.gap)) this.place(this.order.filter((el) => el !== this.gap));
  }

  private pointerPressed(e: PointerEvent): void {
    this.swallowClick = false;
    const target = e.target as Element;
    if (e.button !== 0 || this.dropped || !this.hooks.ready()) return;
    if (target.closest(".page-sidebar-mark, .page-sidebar-add")) return;
    const card = target.closest(".page-sidebar-frame")?.closest<HTMLElement>(".page-sidebar-thumb") ?? null;
    const adds = e.ctrlKey || e.metaKey;
    if (card ? adds || e.shiftKey : e.pointerType === "touch") return;
    if (target === this.list && (e.offsetX < 0 || e.offsetX >= this.list.clientWidth)) return;
    this.cancel();
    const at = { x: e.clientX, y: e.clientY };
    this.press = {
      pointerId: e.pointerId, start: at, last: at, from: this.inList(at), card, adds,
      before: new Set(this.hooks.selection()), scrollRaf: 0,
    };
    window.addEventListener("pointermove", this.onMove);
    window.addEventListener("pointerup", this.onUp);
    window.addEventListener("pointercancel", this.onUp);
    window.addEventListener("keydown", this.onKey, true);
  }

  private pointerMoved(e: PointerEvent): void {
    const press = this.press;
    if (!press || e.pointerId !== press.pointerId) return;
    press.last = { x: e.clientX, y: e.clientY };
    if (!this.active) {
      if (Math.hypot(e.clientX - press.start.x, e.clientY - press.start.y) < DRAG_THRESHOLD_PX) return;
      try { this.list.setPointerCapture(e.pointerId); } catch {}
      if (press.card) this.startDrag(press, press.card);
      else this.startBox();
      this.autoscroll(press);
    }
    e.preventDefault();
    if (this.drag) this.setZone(this.drag, this.hooks.zoneOf(e));
    this.follow();
  }

  private pointerReleased(e: PointerEvent): void {
    const { press, drag } = this;
    if (!press || e.pointerId !== press.pointerId) return;
    if (e.type === "pointercancel") { this.cancel(); return; }
    if (this.active) {
      this.swallowClick = true;
      setTimeout(() => { this.swallowClick = false; }, 0);
    }
    const zone = drag ? this.hooks.zoneOf(e) : "list";
    if (drag && zone !== "list") {
      this.cancel();
      this.hooks.release(drag.cards.map(pageOf), zone, e);
      return;
    }
    this.endGesture(drag !== null);
    if (drag) this.drop(drag);
  }

  private startDrag(press: Press, card: HTMLElement): void {
    const selected = this.hooks.selection();
    const cards = selected.has(pageOf(card)) ? this.cards.filter((c) => selected.has(pageOf(c))) : [card];
    const r = frameOf(card).getBoundingClientRect();
    const ghost = document.createElement("div");
    ghost.className = "page-sidebar-ghost";
    const paper = document.createElement("div");
    paper.className = "page-sidebar-ghost-page";
    paper.style.width = `${r.width}px`;
    paper.style.height = `${r.height}px`;
    paper.append(this.copyOf(card));
    if (cards.length > 1) {
      const count = document.createElement("span");
      count.className = "page-sidebar-ghost-count";
      count.textContent = String(cards.length);
      paper.append(count);
    }
    const label = document.createElement("span");
    label.className = "page-sidebar-ghost-label";
    label.hidden = true;
    ghost.append(paper, label);
    document.body.append(ghost);
    for (const c of cards) c.classList.add("slot");
    this.root.classList.add("dragging");
    this.drag = { cards, zone: "list", ghost, label, grab: { x: press.start.x - r.left, y: press.start.y - r.top } };
  }

  private copyOf(card: HTMLElement): HTMLCanvasElement {
    const source = card.querySelector("canvas")!;
    const copy = document.createElement("canvas");
    copy.width = source.width;
    copy.height = source.height;
    if (source.width > 0 && source.height > 0) copy.getContext("2d")?.drawImage(source, 0, 0);
    return copy;
  }

  private startBox(): void {
    this.box = document.createElement("div");
    this.box.className = "page-sidebar-box";
    this.list.append(this.box);
  }

  private setZone(drag: PageDrag, zone: DragZone): void {
    if (zone === drag.zone) return;
    if ((zone === "tab") !== (drag.zone === "tab")) this.hooks.onTabZone(zone === "tab");
    drag.zone = zone;
    drag.label.hidden = zone === "list";
    drag.label.textContent = this.hooks.zoneLabel(zone);
  }

  private follow(): void {
    const press = this.press;
    if (!press) return;
    if (this.box) this.stretchBox(press, this.box);
    const drag = this.drag;
    if (!drag) return;
    const { ghost, grab } = drag;
    ghost.style.left = `${clamp(press.last.x - grab.x, 4, window.innerWidth - ghost.offsetWidth - 4)}px`;
    ghost.style.top = `${clamp(press.last.y - grab.y, 4, window.innerHeight - ghost.offsetHeight - 4)}px`;
    this.place(drag.zone === "list" ? this.orderFor(drag, press.last) : this.cards);
  }

  private orderFor({ cards }: PageDrag, at: Point): HTMLElement[] {
    const cell = this.cellAt(at);
    const first = this.order.indexOf(cards[0]!);
    const together = cards.every((c, i) => this.order[first + i] === c);
    if (together && cell >= first && cell < first + cards.length) return this.order;
    const taken = new Set(cards);
    const rest = this.order.filter((c) => !taken.has(c));
    const before = this.order.slice(0, cell).filter((c) => !taken.has(c)).length;
    rest.splice(before + (together && cell > first ? 1 : 0), 0, ...cards);
    return rest;
  }

  private stretchBox(press: Press, box: HTMLElement): void {
    const to = this.inList(press.last);
    const left = clamp(Math.min(press.from.x, to.x), 0, this.list.clientWidth);
    const right = clamp(Math.max(press.from.x, to.x), 0, this.list.clientWidth);
    const top = clamp(Math.min(press.from.y, to.y), 0, this.list.scrollHeight);
    const bottom = clamp(Math.max(press.from.y, to.y), 0, this.list.scrollHeight);
    Object.assign(box.style, { left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px` });
    const pages = new Set(press.adds ? press.before : []);
    for (const card of this.cards) {
      const x = card.offsetLeft + BOX_INSET_PX;
      const y = card.offsetTop + BOX_INSET_PX;
      if (x < right && x + card.offsetWidth - 2 * BOX_INSET_PX > left && y < bottom && card.offsetTop + card.offsetHeight > top) pages.add(pageOf(card));
    }
    const now = this.hooks.selection();
    if (pages.size !== now.size || [...pages].some((p) => !now.has(p))) this.hooks.select(pages);
  }

  private drop({ cards, ghost }: PageDrag): void {
    this.land(cards, ghost);
    if (same(this.order, this.cards)) return;
    const at = this.order.indexOf(cards[0]!);
    const shown = this.cards;
    this.dropped = true;
    void this.hooks.move(cards.map(pageOf), at === 0 ? 0 : pageOf(this.order[at - 1]!)).catch(() => {}).then(() => {
      if (!this.dropped || this.cards !== shown) return;
      this.dropped = false;
      this.place(shown);
    });
  }

  private land(cards: HTMLElement[], ghost: HTMLElement): void {
    const done = () => {
      ghost.remove();
      for (const c of cards) c.classList.remove("slot");
    };
    const paper = ghost.firstElementChild!;
    const from = paper.getBoundingClientRect();
    const to = frameOf(cards[0]!).getBoundingClientRect();
    if (still() || typeof ghost.animate !== "function") { done(); return; }
    const fly = ghost.animate(
      [{ transform: "none" }, { transform: `translate(${to.left - from.left}px, ${to.top - from.top}px)` }],
      { duration: LAND_MS, easing: "ease-out", fill: "forwards" },
    );
    fly.onfinish = fly.oncancel = done;
  }

  private endGesture(keepGhost = false): void {
    const { press, drag } = this;
    if (!press) return;
    this.press = null;
    this.drag = null;
    cancelAnimationFrame(press.scrollRaf);
    window.removeEventListener("pointermove", this.onMove);
    window.removeEventListener("pointerup", this.onUp);
    window.removeEventListener("pointercancel", this.onUp);
    window.removeEventListener("keydown", this.onKey, true);
    this.root.classList.remove("dragging");
    this.box?.remove();
    this.box = null;
    if (!drag) return;
    if (drag.zone === "tab") this.hooks.onTabZone(false);
    if (keepGhost) return;
    drag.ghost.remove();
    for (const c of drag.cards) c.classList.remove("slot");
  }

  private autoscroll(press: Press): void {
    const step = () => {
      if (this.press !== press) return;
      const r = this.list.getBoundingClientRect();
      const before = this.list.scrollTop;
      if (!this.drag || this.drag.zone === "list") {
        if (press.last.y < r.top + AUTOSCROLL_EDGE_PX) this.list.scrollTop -= AUTOSCROLL_STEP_PX;
        else if (press.last.y > r.bottom - AUTOSCROLL_EDGE_PX) this.list.scrollTop += AUTOSCROLL_STEP_PX;
      }
      if (this.list.scrollTop !== before) this.follow();
      press.scrollRaf = requestAnimationFrame(step);
    };
    press.scrollRaf = requestAnimationFrame(step);
  }

  private inList({ x, y }: Point): Point {
    const r = this.list.getBoundingClientRect();
    return { x: x - r.left, y: y - r.top + this.list.scrollTop };
  }

  private cellAt({ x, y }: Point): number {
    const first = this.order[0];
    if (!first) return 0;
    const r = this.list.getBoundingClientRect();
    const at = this.inList({ x, y: clamp(y, r.top, r.bottom - 1) });
    let low = 0;
    let high = Math.ceil(this.order.length / COLUMNS) - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (this.order[middle * COLUMNS]!.offsetTop <= at.y) low = middle;
      else high = middle - 1;
    }
    const column = clamp(Math.floor((at.x - first.offsetLeft) / (first.offsetWidth + COLUMN_GAP_PX)), 0, COLUMNS - 1);
    return Math.min(low * COLUMNS + column, this.order.length);
  }

  private place(next: readonly HTMLElement[]): void {
    const previous = this.order;
    if (same(previous, next)) return;
    const first = next.findIndex((el, i) => el !== previous[i]);
    const start = first < 0 ? next.length : first;
    let end = next.length;
    if (next.length === previous.length) while (next[end - 1] === previous[end - 1]) end--;
    const changed = next.slice(start, end);
    const was = new Map(changed.map((el) => [el, el.getBoundingClientRect()]));
    for (const el of changed) this.moving.get(el)?.cancel();
    if (!next.includes(this.gap)) this.gap.remove();
    const after = next[end] ?? this.tail;
    if (after) after.before(...changed);
    else this.list.append(...changed);
    this.order = [...next];
    this.number();
    if (!still()) this.slide(changed, was);
  }

  private number(): void {
    let n = 0;
    for (const card of this.order) {
      if (card === this.gap) continue;
      const number = card.querySelector(".page-sidebar-number");
      const text = String(++n);
      if (number && number.textContent !== text) number.textContent = text;
    }
  }

  private slide(cards: readonly HTMLElement[], was: ReadonlyMap<HTMLElement, DOMRect>): void {
    const view = this.list.getBoundingClientRect();
    const inView = (r: DOMRect): boolean => r.bottom > view.top && r.top < view.bottom;
    const paths = cards.flatMap((el) => {
      const a = was.get(el)!;
      const b = el.getBoundingClientRect();
      const x = a.left - b.left;
      const y = a.top - b.top;
      return a.width > 0 && (x || y) && (inView(a) || inView(b)) ? [{ el, x, y }] : [];
    });
    for (const { el, x, y } of paths) {
      if (typeof el.animate !== "function") return;
      const run = el.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: "none" }], { duration: REASSEMBLE_MS, easing: EASING });
      this.moving.set(el, run);
      run.onfinish = () => { if (this.moving.get(el) === run) this.moving.delete(el); };
    }
  }
}
