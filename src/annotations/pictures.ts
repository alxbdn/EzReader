import { SIGNATURE_PRESETS, type ImageAnnotation, type SignatureAnnotation } from "../models";
import { drawVector, SIGNATURE_INK } from "../signature-ink";
import { boxPlace, CORNERS, drawTurned, MIN_SIZE_PT } from "./box";
import type { AnnotationKind, PageCanvas } from "./kind";

const loaded = new Map<string, HTMLImageElement>();

const pictureSrc = (b64: string): string => `data:image/${b64.startsWith("/9j/") ? "jpeg" : "png"};base64,${b64}`;

function pictureOf(imageData: string, page: PageCanvas): HTMLImageElement {
  const known = loaded.get(imageData);
  if (known) return known;
  const img = new Image();
  img.onload = () => page.redraw();
  img.src = pictureSrc(imageData);
  loaded.set(imageData, img);
  return img;
}

function drawPicture(ann: SignatureAnnotation | ImageAnnotation, page: PageCanvas): void {
  const img = pictureOf(ann.imageData, page);
  if (!img.complete || img.naturalWidth === 0) return;
  drawTurned(page, ann.x, ann.y + ann.height, (ctx) =>
    ctx.drawImage(img, 0, 0, ann.width * page.scale, ann.height * page.scale));
}

export const image: AnnotationKind<ImageAnnotation> = {
  ...boxPlace(CORNERS, MIN_SIZE_PT, true),
  draw: drawPicture,
  copies: () => "mark",
  style: null,
};

export const signature: AnnotationKind<SignatureAnnotation> = {
  ...boxPlace(CORNERS, MIN_SIZE_PT, true),
  draw: (ann, page) => {
    const { vector } = ann;
    if (!vector || !(vector.w > 0 && vector.h > 0)) {
      drawPicture(ann, page);
      return;
    }
    drawTurned(page, ann.x, ann.y + ann.height, (ctx) => {
      ctx.scale((ann.width * page.scale) / vector.w, (ann.height * page.scale) / vector.h);
      drawVector(ctx, vector, ann.color);
    });
  },
  copies: () => "mark",
  style: {
    presets: SIGNATURE_PRESETS,
    panel: (ann) => (ann.vector ? "signature" : null),
    color: (ann) => (ann.vector && ann.color ? ann.color : null),
    read: (ann) => ({ signatureColor: { ...(ann.color ?? SIGNATURE_INK) } }),
    alreadyHas: ({ color }, { signatureColor: c }) =>
      !!color && color.r === c.r && color.g === c.g && color.b === c.b,
    write: (ann, style) => { ann.color = { ...style.signatureColor }; },
  },
};
