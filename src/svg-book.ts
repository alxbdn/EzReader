import { decodeText } from "./book-text";
import { EpubError, prepareChapter, type Book, type BookInfo, type Chapter, type ContentSource, type ResourceUrls } from "./epub-book";

const PICTURE = "picture.svg";
const SVG_NS = "http://www.w3.org/2000/svg";
const SMALLEST_SIDE = 320;
const DEFAULT_SIZE = { width: 300, height: 150 };

const UNITS: Record<string, number> = { "": 1, px: 1, pt: 96 / 72, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96 };

const SVG_CSS = `
:root { color-scheme: light; --viewer: #f4f4f5; --shadow: 0 1px 3px rgba(0, 0, 0, 0.08), 0 8px 24px rgba(0, 0, 0, 0.08); }
:root[data-theme="dark"] { color-scheme: dark; --viewer: #18181b; --shadow: 0 1px 3px rgba(0, 0, 0, 0.5), 0 8px 24px rgba(0, 0, 0, 0.4); }
html { background: var(--viewer); }
body { margin: 0; padding: 20px; }
img { display: block; height: auto; margin: 0 auto; background: #fff; color-scheme: light; object-fit: contain; border-radius: 2px; box-shadow: var(--shadow); }
@media print { html { background: #fff; } img { box-shadow: none; } }
`;

function length(value: string | null): number | null {
  const parts = /^\s*(\d*\.?\d+(?:e[+-]?\d+)?)\s*([a-z]*)\s*$/i.exec(value ?? "");
  const unit = UNITS[parts?.[2]?.toLowerCase() ?? ""];
  const size = Number(parts?.[1]) * (unit ?? NaN);
  return size > 0 ? size : null;
}

export function svgSize(root: Element): { width: number; height: number } {
  const width = length(root.getAttribute("width"));
  const height = length(root.getAttribute("height"));
  if (width && height) return { width, height };
  const [, , boxWidth = 0, boxHeight = 0] = (root.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  if (!(boxWidth > 0 && boxHeight > 0)) return { width: width ?? DEFAULT_SIZE.width, height: height ?? DEFAULT_SIZE.height };
  const scale = width ? width / boxWidth : height ? height / boxHeight : 1;
  return { width: boxWidth * scale, height: boxHeight * scale };
}

export class SvgBook implements Book, ContentSource {
  readonly scrolls = true;
  readonly followsTheme = true;
  readonly info: BookInfo = { title: "", author: "", language: "", spine: [PICTURE], toc: [] };

  private constructor(private readonly bytes: Uint8Array, private readonly width: number) {}

  static open(bytes: Uint8Array): SvgBook {
    const head = new TextDecoder("latin1").decode(bytes.subarray(0, 200));
    const text = decodeText(bytes, /^\s*<\?xml[^>]+encoding\s*=\s*["']([\w-]+)/i.exec(head)?.[1]);
    const doc = new DOMParser().parseFromString(text, "image/svg+xml");
    const root = doc.documentElement;
    if (root?.localName !== "svg" || root.namespaceURI !== SVG_NS || doc.getElementsByTagName("parsererror").length > 0) {
      throw new EpubError("invalid", "not an SVG picture");
    }
    const { width, height } = svgSize(root);
    return new SvgBook(bytes, width * Math.max(1, SMALLEST_SIDE / Math.max(width, height)));
  }

  async chapter(index: number, urls: ResourceUrls): Promise<Chapter> {
    if (index !== 0) throw new EpubError("invalid", "no such picture");
    const doc = document.implementation.createHTMLDocument("");
    const img = doc.createElement("img");
    img.setAttribute("src", PICTURE);
    img.setAttribute("alt", "");
    doc.body.append(img);
    const chapter = await prepareChapter(doc, PICTURE, "", this, urls);
    const width = `img { width: min(${Math.round(this.width)}px, 100% * var(--zoom, 1)); }`;
    return { ...chapter, styles: [SVG_CSS + width], picture: true };
  }

  resolve(_from: string, href: string): { path: string; fragment: string } | null {
    return href === PICTURE ? { path: PICTURE, fragment: "" } : null;
  }

  async resource(path: string): Promise<Blob | null> {
    return path === PICTURE ? new Blob([this.bytes as BlobPart], { type: "image/svg+xml" }) : null;
  }

  async stylesheet(): Promise<string | null> { return null; }
}
