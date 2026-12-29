const SIZE = 100;

let context: OffscreenCanvasRenderingContext2D | null | undefined;

export function shareOfWidth(text: string, letters: number, family = "sans-serif"): number {
  if (letters <= 0 || !text) return 0;
  if (letters >= text.length) return 1;
  context ??= typeof OffscreenCanvas === "undefined" ? null : new OffscreenCanvas(1, 1).getContext("2d");
  if (!context) return letters / text.length;
  context.font = `${SIZE}px ${family}`;
  const whole = context.measureText(text).width;
  return whole > 0 ? context.measureText(text.slice(0, letters)).width / whole : letters / text.length;
}
