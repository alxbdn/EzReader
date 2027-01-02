import { NOTE_PRESETS, type NoteAnnotation } from "../models";
import { NOTE_MIN_H, NOTE_MIN_W, noteLook, noteMaxScroll, noteRect, paintNote, setNoteLook } from "../sticky-note";
import { CLOCKWISE, drawTurned, edgeUnder, framed, rectBounds, resizeBox, sideHandles } from "./box";
import type { AnnotationKind, PageView, ResizeHandle } from "./kind";

const textHeights = new WeakMap<NoteAnnotation, number>();

export function noteScrollRoom(ann: NoteAnnotation): number {
  return noteMaxScroll(ann, textHeights.get(ann) ?? 0);
}

const bounds = (ann: NoteAnnotation, view: PageView) => rectBounds(noteRect(ann), view);

const handles = (ann: NoteAnnotation, rotation: number): readonly ResizeHandle[] =>
  (ann.folded ? sideHandles(rotation) : CLOCKWISE);

export const note: AnnotationKind<NoteAnnotation> = {
  ...framed<NoteAnnotation>({
    bounds,
    handles,
    resizer: (ann, handle, rotation) => resizeBox(ann, handle, rotation, { minWidth: NOTE_MIN_W, minHeight: NOTE_MIN_H }),
  }),
  frame: null,
  handleAt: (ann, x, y, view) => edgeUnder(bounds(ann, view), handles(ann, view.rotation), x, y),
  draw: (ann, page) => drawTurned(page, ann.x, ann.y + ann.height, (ctx) => {
    const textHeight = paintNote(ctx, ann, { scale: page.scale, ...page.notePaint(ann) });
    if (textHeight) textHeights.set(ann, textHeight);
  }),
  copies: () => "mark",
  style: {
    presets: NOTE_PRESETS,
    panel: () => "note",
    color: (ann) => ann.color,
    read: (ann) => ({ noteColor: { ...ann.color }, noteText: noteLook(ann) }),
    write: (ann, style) => {
      ann.color = { ...style.noteColor };
      setNoteLook(ann, style.noteText);
    },
  },
};
