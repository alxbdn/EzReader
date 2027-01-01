export const CSS_UNITS = 96 / 72;

export const MIN_SCALE = 0.1;
export const MAX_SCALE = 8.0;

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export function hexToRgb(hex: string): RgbColor {
  const n = parseInt(hex.replace("#", ""), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function rgbToHex(c: RgbColor): string {
  return (
    "#" +
    [c.r, c.g, c.b]
      .map((v) => v.toString(16).padStart(2, "0"))
      .join("")
  );
}

export function rgbToCss(c: RgbColor): string {
  return `rgb(${c.r},${c.g},${c.b})`;
}

interface BaseAnnotation {
  page: number;
  x: number;
  y: number;
}

export type ShapeLook = "clean" | "quill" | "brush" | "sketch" | "dashed" | "cartoon";
export type BrushKind = "pen" | "fountain" | "marker" | "brush" | "pencil" | "airbrush";

export interface RectAnnotation extends BaseAnnotation {
  kind: "rect";
  width: number;
  height: number;
  color: RgbColor;
  strokeWidth: number;
  fillColor?: RgbColor | null;
  opacity?: number;
  look?: ShapeLook;
}

export interface CircleAnnotation extends BaseAnnotation {
  kind: "circle";
  width: number;
  height: number;
  color: RgbColor;
  strokeWidth: number;
  fillColor?: RgbColor | null;
  opacity?: number;
  look?: ShapeLook;
}

export type HighlightStyle = "highlight" | "underline" | "strikeout";

export interface InkAnnotation extends BaseAnnotation {
  kind: "ink";
  width: number;
  height: number;
  points: [number, number][];
  color: RgbColor;
  strokeWidth: number;
  fillColor?: RgbColor | null;
  opacity?: number;
  arrow?: boolean;
  pressures?: number[];
  calligraphy?: boolean;
  brush?: BrushKind;
  look?: ShapeLook;
}

export interface HighlightAnnotation extends BaseAnnotation {
  kind: "highlight";
  width: number;
  height: number;
  rects: { x: number; y: number; width: number; height: number }[];
  color: RgbColor;
  opacity: number;
  style?: HighlightStyle;
}

export interface NoteAnnotation extends BaseAnnotation {
  kind: "note";
  width: number;
  height: number;
  content: string;
  color: RgbColor;
  title?: string;
  folded?: boolean;
  textColor?: RgbColor;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  fontFamily?: FontFamilyValue;
  fontName?: string;
}

export interface TextLook {
  color: RgbColor;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strikethrough: boolean;
  fontFamily: FontFamilyValue;
  fontName: string | null;
}

export type TextAlignmentValue = "left" | "center" | "right";

export type FontFamilyValue = "helvetica" | "times" | "courier";

export const FONT_FAMILIES: { value: FontFamilyValue; label: string; css: string }[] = [
  { value: "helvetica", label: "Helvetica", css: `"Segoe UI", Helvetica, Arial, sans-serif` },
  { value: "times",     label: "Times",     css: `"Times New Roman", Times, serif` },
  { value: "courier",   label: "Courier",   css: `"Courier New", Courier, monospace` },
];

export const SYSTEM_FONTS: { name: string; fallback: FontFamilyValue }[] = [
  { name: "Arial", fallback: "helvetica" },
  { name: "Arial Black", fallback: "helvetica" },
  { name: "Verdana", fallback: "helvetica" },
  { name: "Tahoma", fallback: "helvetica" },
  { name: "Trebuchet MS", fallback: "helvetica" },
  { name: "Georgia", fallback: "times" },
  { name: "Times New Roman", fallback: "times" },
  { name: "Courier New", fallback: "courier" },
  { name: "Comic Sans MS", fallback: "helvetica" },
  { name: "Impact", fallback: "helvetica" },
  { name: "Palatino Linotype", fallback: "times" },
  { name: "Book Antiqua", fallback: "times" },
  { name: "Garamond", fallback: "times" },
  { name: "Century Gothic", fallback: "helvetica" },
  { name: "Franklin Gothic Medium", fallback: "helvetica" },
  { name: "Lucida Console", fallback: "courier" },
  { name: "Segoe UI", fallback: "helvetica" },
  { name: "Calibri", fallback: "helvetica" },
  { name: "Cambria", fallback: "times" },
  { name: "Candara", fallback: "helvetica" },
  { name: "Consolas", fallback: "courier" },
  { name: "Constantia", fallback: "times" },
  { name: "Corbel", fallback: "helvetica" },
  { name: "Helvetica Neue", fallback: "helvetica" },
  { name: "Avenir Next", fallback: "helvetica" },
  { name: "Futura", fallback: "helvetica" },
  { name: "Gill Sans", fallback: "helvetica" },
  { name: "Optima", fallback: "helvetica" },
  { name: "Baskerville", fallback: "times" },
  { name: "Menlo", fallback: "courier" },
  { name: "Aptos", fallback: "helvetica" },
  { name: "Calibri Light", fallback: "helvetica" },
  { name: "Arial Narrow", fallback: "helvetica" },
  { name: "Century Schoolbook", fallback: "times" },
  { name: "Bookman Old Style", fallback: "times" },
  { name: "Lucida Sans Unicode", fallback: "helvetica" },
  { name: "Microsoft Sans Serif", fallback: "helvetica" },
  { name: "Myriad Pro", fallback: "helvetica" },
  { name: "Roboto", fallback: "helvetica" },
  { name: "Open Sans", fallback: "helvetica" },
];

export function fontCss(family: FontFamilyValue | undefined, name?: string | null): string {
  const base = (FONT_FAMILIES.find(f => f.value === family) ?? FONT_FAMILIES[0]).css;
  return name ? `"${name.replace(/["\\]/g, "")}", ${base}` : base;
}

export interface TextAnnotation extends BaseAnnotation {
  kind: "text";
  width: number;
  content: string;
  color: RgbColor;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strikethrough?: boolean;
  alignment: TextAlignmentValue;
  fontFamily?: FontFamilyValue;
  fontName?: string;
  backgroundColor?: RgbColor | null;
  cover?: TextCover;
}

export interface TextCover { x: number; y: number; width: number; height: number; color: RgbColor }

export interface InkVector {
  w: number;
  h: number;
  segs: number[];
}

export interface SignatureAnnotation extends BaseAnnotation {
  kind: "signature";
  width: number;
  height: number;
  imageData: string;
  vector?: InkVector;
  color?: RgbColor;
}

export interface ImageAnnotation extends BaseAnnotation {
  kind: "image";
  width: number;
  height: number;
  imageData: string;
}

export type StampMark = "check" | "cross";

export interface StampAnnotation extends BaseAnnotation {
  kind: "stamp";
  width: number;
  height: number;
  mark: StampMark;
  color: RgbColor;
}

export type RedactShape = "rect" | "ellipse" | "lasso" | "poly";

export interface RedactAnnotation extends BaseAnnotation {
  kind: "redact";
  width: number;
  height: number;
  shape?: RedactShape;
  points?: [number, number][];
  text?: string;
}

export type Annotation =
  | RectAnnotation
  | CircleAnnotation
  | InkAnnotation
  | HighlightAnnotation
  | NoteAnnotation
  | TextAnnotation
  | SignatureAnnotation
  | ImageAnnotation
  | StampAnnotation
  | RedactAnnotation;

export type StoredAnnotation = Exclude<Annotation, RedactAnnotation>;

export function isRedaction(a: Annotation): a is RedactAnnotation {
  return a.kind === "redact";
}

export interface FlatPlace {
  page: number;
  kind: "check" | "comb" | "text";
  rect: [number, number, number, number];
  cells: number;
  size: number;
  label: string;
}

export interface FormFieldValue {
  name: string;
  value: string;
  place?: FlatPlace;
}

export type ToolKind =
  | "select" | "rect" | "circle" | "arrow" | "ink" | "line" | "eraser" | "highlight" | "note"
  | "text" | "signature" | "redact"
  | "etext" | "image" | "redact-text" | "stamp";

export const DRAW_TOOLS: readonly ToolKind[] = ["rect", "circle", "arrow", "ink", "line", "eraser", "note", "text", "redact", "stamp"];

export interface ActiveToolState {
  tool: ToolKind;
  color: RgbColor;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strikethrough: boolean;
  alignment: TextAlignmentValue;
  fontFamily: FontFamilyValue;
  fontName: string | null;
  shapeColor: RgbColor;
  fillColor: RgbColor | null;
  strokeWidth: number;
  opacity: number;
  textBackground: RgbColor | null;
  highlightColor: RgbColor;
  highlightOpacity: number;
  highlightStyle: HighlightStyle;
  brush: BrushKind;
  look: ShapeLook;
  noteColor: RgbColor;
  noteText: TextLook;
  redactShape: RedactShape;
  stampMark: StampMark;
  stampColor: RgbColor;
  stampImage: { data: string; ratio: number } | null;
  stampSize: number;
  /** The side of a check or cross mark, in millimetres. */
  markSize: number;
  signatureColor: RgbColor;
}

export const HIGHLIGHT_PRESETS: [string, string][] = [
  ["#fef08a", "Yellow"],
  ["#bbf7d0", "Green"],
  ["#fbcfe8", "Pink"],
  ["#bfdbfe", "Blue"],
  ["#fed7aa", "Orange"],
];

const COLOR_KEYS = {
  Black: "colBlack", Red: "colRed", Blue: "colBlue", Green: "colGreen", Yellow: "colYellow",
  White: "colWhite", Pink: "colPink", Orange: "colOrange", "Ink blue": "colInkBlue",
} as const;

export function colorKey(english: string): (typeof COLOR_KEYS)[keyof typeof COLOR_KEYS] | undefined {
  return (COLOR_KEYS as Record<string, (typeof COLOR_KEYS)[keyof typeof COLOR_KEYS]>)[english];
}

export const INK_PRESETS: [string, string][] = [
  ["#000000", "Black"], ["#e53935", "Red"], ["#2563eb", "Blue"], ["#16a34a", "Green"], ["#facc15", "Yellow"],
];
export const NOTE_PRESETS: [string, string][] = [
  ["#fde047", "Yellow"], ["#f9a8d4", "Pink"], ["#93c5fd", "Blue"], ["#86efac", "Green"], ["#fdba74", "Orange"],
];
export const STAMP_PRESETS: [string, string][] = [
  ["#000000", "Black"], ["#1e3a8a", "Ink blue"], ["#16a34a", "Green"], ["#dc2626", "Red"], ["#2563eb", "Blue"],
];
export const SIGNATURE_PRESETS: [string, string][] = [
  ["#18181b", "Black"], ["#1d4ed8", "Blue"], ["#dc2626", "Red"], ["#15803d", "Green"],
];

export function textDecoration(look: { underline?: boolean; strikethrough?: boolean }): string {
  return [look.underline && "underline", look.strikethrough && "line-through"].filter(Boolean).join(" ") || "none";
}

export function defaultNoteLook(): TextLook {
  return { color: { r: 38, g: 38, b: 38 }, fontSize: 10, bold: false, italic: false, underline: false, strikethrough: false, fontFamily: "helvetica", fontName: null };
}

export function defaultToolState(): ActiveToolState {
  return {
    tool: "select",
    color: { r: 0, g: 0, b: 0 },
    fontSize: 14,
    bold: false,
    italic: false,
    underline: false,
    strikethrough: false,
    alignment: "left",
    fontFamily: "helvetica",
    fontName: null,
    shapeColor: { r: 229, g: 57, b: 53 },
    fillColor: null,
    strokeWidth: 2,
    opacity: 1,
    textBackground: null,
    highlightColor: { r: 254, g: 240, b: 138 },
    highlightOpacity: 0.55,
    highlightStyle: "highlight",
    brush: "pen",
    look: "clean",
    noteColor: { r: 253, g: 224, b: 71 },
    noteText: defaultNoteLook(),
    redactShape: "rect",
    stampMark: "check",
    stampColor: { r: 0, g: 0, b: 0 },
    stampImage: null,
    stampSize: 35,
    markSize: 3,
    signatureColor: { r: 24, g: 24, b: 27 },
  };
}

export interface DocumentState {
  filePath: string | null;
  outputPath: string | null;
  pageCount: number;
  currentPage: number;
  zoomLevel: number;
  isDirty: boolean;
}

export function canvasToPdf(
  canvasX: number,
  canvasY: number,
  scale: number,
  pageHeightPt: number
): { x: number; y: number } {
  return {
    x: canvasX / scale,
    y: pageHeightPt - canvasY / scale,
  };
}

export function pdfToCanvas(
  pdfX: number,
  pdfY: number,
  scale: number,
  pageHeightPt: number
): { x: number; y: number } {
  return {
    x: pdfX * scale,
    y: (pageHeightPt - pdfY) * scale,
  };
}
