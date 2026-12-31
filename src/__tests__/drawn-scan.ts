import type { OcrResult } from "../ocr-modal";

const WIDTH = 1190, HEIGHT = 1684, DOTS = 2;
const PAPER = 236, INK = 40;

export class DrawnScan {
  private readonly data = new Uint8ClampedArray(WIDTH * HEIGHT * 4).fill(PAPER);
  private readonly words: OcrResult["lines"] = [];

  constructor(private readonly slope = 0) {}

  fill(x: number, y: number, width: number, height: number, shade = INK): this {
    for (let px = Math.round(x * DOTS); px < Math.round((x + width) * DOTS); px++) {
      const lift = Math.round(px * this.slope);
      for (let py = Math.round(y * DOTS); py < Math.round((y + height) * DOTS); py++) {
        const at = ((py - lift) * WIDTH + px) * 4;
        this.data[at] = this.data[at + 1] = this.data[at + 2] = shade;
      }
    }
    return this;
  }

  line(x: number, right: number, y: number): this {
    return this.fill(x, y, right - x, 1);
  }

  box(x: number, y: number, side: number): this {
    return this.line(x, x + side, y).line(x, x + side, y + side - 1).fill(x, y, 1, side).fill(x + side - 1, y, 1, side);
  }

  comb(x: number, y: number, cells: number, side: number): this {
    this.line(x, x + cells * side + 1, y + side);
    for (let i = 0; i <= cells; i++) this.fill(x + i * side, y, 1, side);
    return this;
  }

  text(text: string, x: number, base: number): this {
    const letter = 5.5, words: OcrResult["lines"][number]["words"] = [];
    let at = x;
    for (const word of text.split(" ")) {
      for (let i = 0; i < word.length; i++) this.fill(at + i * letter, base - 7, 1, 7).fill(at + i * letter + 1, base - 4, 2.5, 1);
      const width = word.length * letter - 2, top = base - 7 - at * this.slope;
      words.push({ text: word, x: (at * DOTS) / WIDTH, y: (top * DOTS) / HEIGHT, w: (width * DOTS) / WIDTH, h: (7 * DOTS) / HEIGHT });
      at += width + 5;
    }
    this.words.push({ text, words });
    return this;
  }

  get picture() {
    return { data: this.data, width: WIDTH, height: HEIGHT };
  }

  get read(): OcrResult {
    return { text: this.words.map((l) => l.text).join("\n"), lines: this.words, language: "en-US" };
  }
}

export const clubForm = (slope = 0) => new DrawnScan(slope)
  .text("Surname", 60, 110).comb(120, 96, 12, 16)
  .text("Eight", 90, 160).box(70, 151, 11)
  .text("Double", 90, 185).box(70, 176, 11)
  .text("Coach", 60, 230).line(95, 330, 233);
