# Strokes are computed once, in TypeScript

The page and the saved PDF must show the same annotation. Until now, TypeScript drew it on the page and Rust drew it again in the PDF, with the same geometry written in the two languages. With six brushes and six looks, each with its own noise and bristles, two copies would drift apart.

`strokes.ts` now computes the polygons and the lines of a stroke. The page draws them. On save, the annotation carries them in a `drawing` field, and Rust only copies them into the appearance of the annotation.

## Considered Options

- **Write every look again in Rust**: each change needs the same work twice, and a test that compares two drawings.
- **Save a picture of the stroke**: it is not sharp when you zoom or print.
- **Store the drawing in the file, next to the annotation**: the file holds the same points twice. The annotation stores only the name of its brush or look, and the drawing is computed again.

## Consequences

Only TypeScript can draw these strokes, so the appearance of an annotation must always be written by a save that starts in the window. If `strokes.ts` changes, old annotations get the new drawing when EzReader opens them. A plain frame, circle or pen stroke has no `drawing`, and Rust still draws it.
