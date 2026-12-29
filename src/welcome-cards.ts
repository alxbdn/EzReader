const WIDTH = 300;
const HEIGHT = 128;
const DOT = 10;
const RED = "#e53935";
const INK = "#18181b";
const LINE = "#d4d4d8";
const SCAN_LINE = "#a1a1aa";
const ARROW = "#8e8e96";
const PAPER_EDGE = "rgba(0, 0, 0, .1)";

type Point = readonly [number, number];

const n = (value: number): string => String(Math.round(value * 10) / 10);

function picture(name: string, content: string): string {
  return `<svg viewBox="0 0 ${WIDTH} ${HEIGHT}" aria-hidden="true"><defs><pattern id="welcome-dots-${name}" width="${DOT}" height="${DOT}" y="4" patternUnits="userSpaceOnUse"><circle class="welcome-art-dot" cx="5" cy="5" r="1.1"/></pattern></defs><rect x="-220" y="-36" width="740" height="200" fill="url(#welcome-dots-${name})"/>${content}</svg>`;
}

function bar(x: number, y: number, width: number, { fill = LINE, height = 9 } = {}): string {
  return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${height / 2}" fill="${fill}"/>`;
}

function sheet(x: number, y: number, width: number, height: number): string {
  return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="7" fill="#fff" stroke="${PAPER_EDGE}"/>`;
}

function listen(): string {
  let dots = "";
  for (let column = 1; column < 29; column++) {
    const loudness = Math.abs(Math.sin(column * 0.55) * 0.6 + Math.sin(column * 1.27 + 1) * 0.45) * Math.sin((Math.PI * column) / 29);
    const reach = Math.round(loudness * 5.2);
    for (let row = 5 - reach; row <= 5 + reach; row++) {
      dots += `<circle cx="${5 + column * DOT}" cy="${9 + row * DOT}" r="3.7"/>`;
    }
  }
  return `<g fill="${RED}">${dots}</g>`;
}

function edit(): string {
  return sheet(52, 24, 196, 120)
    + bar(72, 44, 96)
    + `<text x="71" y="92" textLength="95" lengthAdjust="spacingAndGlyphs" font-family="Georgia, serif" font-size="34" font-weight="700" fill="${INK}">Hello</text>`
    + `<rect x="171" y="62" width="3.4" height="38" rx="1.7" fill="${RED}"/>`
    + bar(72, 112, 140);
}

function redact(): string {
  const hidden = { fill: RED, height: 13 };
  return sheet(52, 20, 196, 130)
    + bar(72, 40, 60) + bar(140, 38, 88, hidden)
    + bar(72, 62, 120)
    + bar(72, 82, 30) + bar(110, 80, 64, hidden) + bar(182, 82, 46)
    + bar(72, 104, 44) + bar(124, 102, 104, hidden);
}

function straighten(): string {
  const [topLeft, topRight, bottomRight, bottomLeft]: Point[] = [[62, 26], [122, 16], [132, 104], [50, 112]];
  const corners = [topLeft!, topRight!, bottomRight!, bottomLeft!];
  const between = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const onPage = (across: number, down: number): string =>
    between(between(topLeft!, topRight!, across), between(bottomLeft!, bottomRight!, across), down).map(n).join(" ");
  const line = (down: number, end: number): string => `M${onPage(0.18, down)}L${onPage(end, down)}`;
  const straight = { height: 6.5 };
  return `<path d="M${corners.map((corner) => corner.join(" ")).join("L")}Z" fill="#e4e4e7" stroke="${RED}" stroke-width="2.4" stroke-linejoin="round"/>`
    + `<path d="${line(0.2, 0.62)}${line(0.38, 0.82)}${line(0.56, 0.82)}${line(0.74, 0.5)}" stroke="${SCAN_LINE}" stroke-width="6.5" stroke-linecap="round"/>`
    + corners.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="6" fill="${RED}"/>`).join("")
    + `<path class="welcome-art-arrow" d="M152 64h22m-8-8 8 8-8 8"/>`
    + sheet(192, 16, 72, 96)
    + bar(204, 32, 34, { fill: INK, height: 6.5 }) + bar(204, 50, 48, straight) + bar(204, 68, 48, straight) + bar(204, 86, 26, straight);
}

function foldedSheet(x: number, y: number, width: number, height: number, radius: number, fold: number): string {
  const corner = (dx: number, dy: number): string => `a${radius} ${radius} 0 0 1 ${dx * radius} ${dy * radius}`;
  return `M${x + radius} ${y}h${width - radius - fold}l${fold} ${fold}v${height - fold - radius}${corner(-1, 1)}h${2 * radius - width}${corner(-1, -1)}v${2 * radius - height}${corner(1, -1)}z`;
}

function compact(): string {
  const big = { x: 86, y: 8, width: 128, height: 112, fold: 26 };
  const small = { x: 133, y: 43, width: 34, height: 42 };
  const target: Point = [small.x + small.width / 2, small.y + small.height / 2];
  const step = 11.2;
  const columns = Math.floor((big.width - 10) / step);
  const rows = Math.floor((big.height - 10) / step);
  const left = big.x + (big.width - (columns - 1) * step) / 2;
  const top = big.y + (big.height - (rows - 1) * step) / 2;
  const starts: Point[] = [];
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const x = left + column * step;
      const y = top + row * step;
      const onSmall = x > small.x - 5 && x < small.x + small.width + 5 && y > small.y - 5 && y < small.y + small.height + 5;
      const onFold = x - (big.x + big.width - big.fold) - (y - big.y) > -7;
      if (!onSmall && !onFold) starts.push([x, y]);
    }
  }
  const distance = ([x, y]: Point): number => Math.hypot(target[0] - x, target[1] - y);
  const farthest = Math.max(...starts.map(distance));
  const arrows = starts.map((start) => {
    const [x, y] = start;
    const reach = distance(start) / farthest;
    const length = 2.2 + 7.2 * reach;
    const head = 1.3 + 1.5 * reach;
    const angle = Math.atan2(target[1] - y, target[0] - x);
    const dx = (Math.cos(angle) * length) / 2;
    const dy = (Math.sin(angle) * length) / 2;
    const tip = `${n(x + dx)} ${n(y + dy)}`;
    const barb = (turn: number): string => `${n(x + dx - Math.cos(angle + turn) * head)} ${n(y + dy - Math.sin(angle + turn) * head)}`;
    return `M${n(x - dx)} ${n(y - dy)}L${tip}M${barb(0.6)}L${tip}L${barb(-0.6)}`;
  }).join("");
  return `<path d="${foldedSheet(big.x, big.y, big.width, big.height, 7, big.fold)}" fill="#fff" stroke="${PAPER_EDGE}"/>`
    + `<path d="${arrows}" fill="none" stroke="${ARROW}" stroke-width="1.15" stroke-linecap="round" stroke-linejoin="round"/>`
    + `<path d="${foldedSheet(small.x, small.y, small.width, small.height, 5, 11)}" fill="${RED}"/>`
    + `<path d="M${small.x + 8} ${small.y + 20}h17M${small.x + 8} ${small.y + 30}h11" stroke="#fff" stroke-width="4" stroke-linecap="round"/>`;
}

const PICTURES: Record<string, () => string> = { listen, edit, redact, straighten, compact };

export function mountWelcomeCards(screen: HTMLElement): void {
  for (const art of screen.querySelectorAll<HTMLElement>("[data-art]")) {
    const draw = PICTURES[art.dataset.art!];
    if (draw) art.innerHTML = picture(art.dataset.art!, draw());
  }
}
