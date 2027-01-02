import type { Annotation, RgbColor } from "../models";
import { highlight } from "./highlight";
import type { AnnotationKind } from "./kind";
import { note } from "./note";
import { image, signature } from "./pictures";
import { redact } from "./redact";
import { circle, ink, rect } from "./shapes";
import { stamp } from "./stamp";
import { text } from "./text";

type OfKind<K extends Annotation["kind"]> = Extract<Annotation, { kind: K }>;

const KINDS: { readonly [K in Annotation["kind"]]: AnnotationKind<OfKind<K>> } = {
  rect, circle, ink, highlight, note, text, signature, image, stamp, redact,
};

export function kindOf(ann: Annotation): AnnotationKind<Annotation> {
  return KINDS[ann.kind];
}

export function annotationColor(ann: Annotation): RgbColor | null {
  return kindOf(ann).style?.color(ann) ?? null;
}
