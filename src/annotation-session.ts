import type { Annotation } from "./models";

interface State {
  refs: Annotation[];
  pinned: Map<Annotation, string>;
}

interface Step {
  before: State;
  undo: State[];
  redo: State[];
}

export interface Gesture {
  update(fn: () => void): void;
  end(): void;
}

export interface AnnotationSnapshot {
  pages: Map<number, Annotation[]>;
  undo: State[];
  redo: State[];
}

export class AnnotationSession {
  private static readonly MAX_HISTORY = 50;

  private pages = new Map<number, Annotation[]>();
  private undoStack: State[] = [];
  private redoStack: State[] = [];
  private changing = false;

  private changeHandlers: (() => void)[] = [];
  private contentHandlers: (() => void)[] = [];

  forPage(page: number): readonly Annotation[] {
    return this.pages.get(page) ?? [];
  }

  all(): Annotation[] {
    const result: Annotation[] = [];
    for (const list of this.pages.values()) result.push(...list);
    return result;
  }

  has(ann: Annotation): boolean {
    return this.pages.get(ann.page)?.includes(ann) ?? false;
  }

  isEmpty(): boolean {
    return this.pages.size === 0;
  }

  get canUndo(): boolean { return this.undoStack.length > 0; }
  get canRedo(): boolean { return this.redoStack.length > 0; }

  onChange(h: () => void): void { this.changeHandlers.push(h); }
  onContentChange(h: () => void): void { this.contentHandlers.push(h); }

  change(fn: () => void): void { this.run([], fn); }

  edit(ann: Annotation, fn: () => void): void { this.run([ann], fn); }

  gesture(ann: Annotation, { live = false }: { live?: boolean } = {}): Gesture {
    let step: Step | null = null;
    const isLast = (s: Step): boolean => this.undoStack.at(-1) === s.before;
    return {
      update: (fn) => {
        if (step && isLast(step)) this.mutate(fn);
        else step = this.record([ann], fn);
        if (step && live) this.emitChange();
      },
      end: () => {
        if (step && isLast(step) && !this.takeBackIfSame(step) && !live) this.emitChange();
        step = null;
      },
    };
  }

  add(ann: Annotation): void {
    this.change(() => {
      let list = this.pages.get(ann.page);
      if (!list) this.pages.set(ann.page, (list = []));
      list.push(ann);
    });
  }

  remove(ann: Annotation): boolean {
    const list = this.pages.get(ann.page);
    const idx = list?.indexOf(ann) ?? -1;
    if (!list || idx === -1) return false;
    this.change(() => {
      list.splice(idx, 1);
      if (list.length === 0) this.pages.delete(ann.page);
    });
    return true;
  }

  relocate(ann: Annotation, page: number): void {
    if (ann.page === page) return;
    const from = this.pages.get(ann.page);
    const idx = from?.indexOf(ann) ?? -1;
    if (!from || idx === -1) return;
    this.edit(ann, () => {
      from.splice(idx, 1);
      if (from.length === 0) this.pages.delete(ann.page);
      ann.page = page;
      let to = this.pages.get(page);
      if (!to) this.pages.set(page, (to = []));
      to.push(ann);
    });
  }

  undo(): boolean {
    return this.step(this.undoStack, this.redoStack);
  }

  redo(): boolean {
    return this.step(this.redoStack, this.undoStack);
  }

  load(anns: Annotation[]): void {
    this.setAll(anns);
    this.undoStack = [];
    this.redoStack = [];
  }

  snapshot(): AnnotationSnapshot {
    const pages = new Map<number, Annotation[]>();
    for (const [n, list] of this.pages) pages.set(n, [...list]);
    return { pages, undo: [...this.undoStack], redo: [...this.redoStack] };
  }

  restoreParked(s: AnnotationSnapshot): void {
    this.pages = new Map([...s.pages].map(([n, list]) => [n, [...list]]));
    this.emitContent();
    this.undoStack = [...s.undo];
    this.redoStack = [...s.redo];
  }

  clear(): void {
    this.load([]);
  }

  private run(edited: readonly Annotation[], fn: () => void): void {
    if (this.changing) {
      this.pin(edited);
      fn();
    } else if (this.record(edited, fn)) {
      this.emitChange();
    }
  }

  private record(edited: readonly Annotation[], fn: () => void): Step | null {
    const step: Step = { before: this.capture(), undo: this.undoStack, redo: this.redoStack };
    this.undoStack = [...step.undo, step.before].slice(-AnnotationSession.MAX_HISTORY);
    this.pin(edited);
    this.mutate(fn);
    if (this.takeBackIfSame(step)) return null;
    this.redoStack = [];
    return step;
  }

  private mutate(fn: () => void): void {
    this.changing = true;
    try {
      fn();
    } finally {
      this.changing = false;
    }
  }

  private takeBackIfSame({ before, undo, redo }: Step): boolean {
    const now = this.all();
    const same = now.length === before.refs.length
      && before.refs.every((ann, i) => ann === now[i])
      && [...before.pinned].every(([ann, json]) => JSON.stringify(ann) === json);
    if (!same) return false;
    this.undoStack = undo;
    this.redoStack = redo;
    return true;
  }

  private capture(): State {
    return { refs: this.all(), pinned: new Map() };
  }

  private pin(edited: readonly Annotation[]): void {
    for (const ann of edited) {
      let json: string | null = null;
      for (const state of [...this.undoStack, ...this.redoStack]) {
        if (state.pinned.has(ann) || !state.refs.includes(ann)) continue;
        json ??= JSON.stringify(ann);
        state.pinned.set(ann, json);
      }
    }
  }

  private step(from: State[], to: State[]): boolean {
    const state = from.pop();
    if (state === undefined) return false;
    to.push(this.capture());
    this.restore(state);
    return true;
  }

  private restore(state: State): void {
    this.setAll(state.refs.map((ann) => {
      const json = state.pinned.get(ann);
      return json === undefined ? ann : JSON.parse(json) as Annotation;
    }));
  }

  private setAll(anns: Annotation[]): void {
    this.pages.clear();
    for (const ann of anns) {
      let list = this.pages.get(ann.page);
      if (!list) this.pages.set(ann.page, (list = []));
      list.push(ann);
    }
    this.emitContent();
  }

  private emitChange(): void { this.changeHandlers.forEach((h) => h()); this.emitContent(); }
  private emitContent(): void { this.contentHandlers.forEach((h) => h()); }
}
