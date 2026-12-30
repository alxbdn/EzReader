const WIDTH = 300;
const HEIGHT = 128;
const DOT = 10;
const RED = "#e53935";
const INK = "#18181b";
const LINE = "#d4d4d8";
const SCAN_LINE = "#a1a1aa";
const ARROW = "#8e8e96";
const PAPER_EDGE = "rgba(0, 0, 0, .1)";
const PRIVATE_WORD = "#8e8e96";
const SCAN_SECONDS = 6;
const WAVE_SECONDS_PER_KEY = 0.16;
const KEY_ROW_WEIGHT = 1.4;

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
  let columns = "";
  for (let column = 1; column < 29; column++) {
    const loudness = Math.abs(Math.sin(column * 0.55) * 0.6 + Math.sin(column * 1.27 + 1) * 0.45) * Math.sin((Math.PI * column) / 29);
    const reach = Math.round(loudness * 5.2);
    const size = 2 * reach + 1;
    const scale = (change: number): string => ((2 * Math.max(0, Math.min(5, reach + change)) + 1) / size).toFixed(3);
    const last = reach > 0 && reach < 4 ? 1 : -1;
    columns += `<rect class="welcome-wave" x="${column * DOT}" y="${59 - size * 5}" width="${DOT}" height="${size * DOT}" style="--a:${scale(-1)};--b:${scale(-2)};--c:${scale(last)};animation-delay:-${((column * 0.37) % 1.6).toFixed(2)}s"/>`;
  }
  return `<defs><clipPath id="welcome-wave-columns">${columns}</clipPath><pattern id="welcome-wave-dots" width="${DOT}" height="${DOT}" y="4" patternUnits="userSpaceOnUse"><circle cx="5" cy="5" r="3.7" fill="${RED}"/></pattern></defs>`
    + `<rect width="${WIDTH}" height="${HEIGHT}" clip-path="url(#welcome-wave-columns)" fill="url(#welcome-wave-dots)"/>`;
}

function edit(): string {
  return sheet(52, 24, 196, 120)
    + bar(72, 44, 96)
    + `<text x="71" y="92" textLength="95" lengthAdjust="spacingAndGlyphs" font-family="Georgia, serif" font-size="34" font-weight="700" fill="${INK}">Hello</text>`
    + `<defs><clipPath id="welcome-edit-line"><path d="M54 58h192v46H54z"/></clipPath></defs>`
    + `<g clip-path="url(#welcome-edit-line)"><g class="welcome-typing"><path d="M166 58h100v46H166z" fill="#fff"/><rect class="welcome-caret" x="171" y="62" width="3.4" height="38" rx="1.7" fill="${RED}"/></g></g>`
    + bar(72, 112, 140);
}

function redact(): string {
  const words = [[140, 38, 88], [110, 80, 64], [124, 102, 104]] as const;
  return sheet(52, 20, 196, 130)
    + bar(72, 40, 60)
    + bar(72, 62, 120)
    + bar(72, 82, 30) + bar(182, 82, 46)
    + bar(72, 104, 44)
    + words.map(([x, y, width], i) => `${bar(x, y + 2, width, { fill: PRIVATE_WORD })}<g class="welcome-redaction-${i + 1}">${bar(x, y, width, { fill: RED, height: 13 })}</g>`).join("");
}

const along = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

type Quad = readonly [Point, Point, Point, Point];

const outline = (quad: Quad): string => `M${quad.map((corner) => corner.map(n).join(" ")).join("L")}Z`;

function lineOn([topLeft, topRight, bottomRight, bottomLeft]: Quad, down: number, start: number, end: number): string {
  const onPage = (across: number): string =>
    along(along(topLeft, topRight, across), along(bottomLeft, bottomRight, across), down).map(n).join(" ");
  return `M${onPage(start)}L${onPage(end)}`;
}

function straighten(): string {
  return `<g class="welcome-scan-still">${scanBeforeAfter()}</g><g class="welcome-scan-moving">${scanInMotion()}</g>`;
}

function scanBeforeAfter(): string {
  const page: Quad = [[62, 26], [122, 16], [132, 104], [50, 112]];
  const line = (down: number, end: number): string => lineOn(page, down, 0.18, end);
  const straight = { height: 6.5 };
  return `<path d="${outline(page)}" fill="#e4e4e7" stroke="${RED}" stroke-width="2.4" stroke-linejoin="round"/>`
    + `<path d="${line(0.2, 0.62)}${line(0.38, 0.82)}${line(0.56, 0.82)}${line(0.74, 0.5)}" stroke="${SCAN_LINE}" stroke-width="6.5" stroke-linecap="round"/>`
    + page.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="6" fill="${RED}"/>`).join("")
    + `<path class="welcome-art-arrow" d="M152 64h22m-8-8 8 8-8 8"/>`
    + sheet(192, 16, 72, 96)
    + bar(204, 32, 34, { fill: INK, height: 6.5 }) + bar(204, 50, 48, straight) + bar(204, 68, 48, straight) + bar(204, 86, 26, straight);
}

function animate(attribute: string, frames: readonly (readonly [number, string | number])[], ease = ""): string {
  const spline = ease ? ` calcMode="spline" keySplines="${frames.slice(1).map(() => ease).join(";")}"` : "";
  return `<animate attributeName="${attribute}" dur="${SCAN_SECONDS}s" repeatCount="indefinite"${spline} keyTimes="${frames.map(([time]) => time).join(";")}" values="${frames.map(([, value]) => value).join(";")}"/>`;
}

function scanInMotion(): string {
  const crooked: Quad = [[92, 34], [178, 10], [212, 96], [84, 118]];
  const [topLeft, topRight, bottomRight, bottomLeft]: Quad = [[108, 12], [192, 12], [192, 116], [108, 116]];
  const flat: Quad = [topLeft, topRight, bottomRight, bottomLeft];
  const first: Quad = [crooked[0], topRight, crooked[2], crooked[3]];
  const second: Quad = [topLeft, topRight, crooked[2], crooked[3]];
  const third: Quad = [topLeft, topRight, bottomRight, crooked[3]];
  const steps: (readonly [number, Quad])[] = [
    [0, crooked], [0.08, crooked], [0.18, first], [0.22, first], [0.32, second], [0.36, second],
    [0.46, third], [0.5, third], [0.6, flat], [0.965, flat], [0.966, crooked], [1, crooked],
  ];
  const follow = (attribute: string, value: (quad: Quad) => string | number): string =>
    animate(attribute, steps.map(([time, quad]) => [time, value(quad)] as const), ".4 0 .2 1");
  const turn = (attribute: string, before: string | number, after: string | number, from = 0.58, to = 0.66): string =>
    animate(attribute, [[0, before], [from, before], [to, after], [0.965, after], [0.966, before], [1, before]]);
  const moving = (attributes: string, shape: (quad: Quad) => string, more = ""): string =>
    `<path ${attributes} stroke-linejoin="round" stroke-linecap="round" d="${shape(flat)}">${more}${follow("d", shape)}</path>`;
  const heading = (quad: Quad): string => lineOn(quad, 0.2, 0.17, 0.6);
  const text = (quad: Quad): string => lineOn(quad, 0.4, 0.17, 0.83) + lineOn(quad, 0.58, 0.17, 0.83) + lineOn(quad, 0.76, 0.17, 0.5);
  const corners = flat.map(([x, y], i) =>
    `<circle cx="${x}" cy="${y}" r="6" fill="${RED}">${follow("cx", (quad) => quad[i]![0])}${follow("cy", (quad) => quad[i]![1])}</circle>`).join("");
  return animate("opacity", [[0, 1], [0.93, 1], [0.96, 0], [0.97, 0], [1, 1]])
    + `<path d="${outline(flat)}" fill="none" stroke="rgba(0, 0, 0, .12)" stroke-width="6" stroke-linejoin="round">${turn("opacity", 0, 1, 0.62, 0.7)}</path>`
    + moving(`fill="#fff" stroke="#fff" stroke-width="4"`, outline, turn("fill", "#dcdce0", "#ffffff") + turn("stroke", "#dcdce0", "#ffffff"))
    + moving(`fill="none" stroke="${INK}" stroke-width="7"`, heading, turn("stroke", "#8e8e96", INK))
    + moving(`fill="none" stroke="${LINE}" stroke-width="7"`, text, turn("stroke", "#b4b4bb", LINE))
    + `<g>${turn("opacity", 1, 0, 0.64, 0.7)}${moving(`fill="none" stroke="${RED}" stroke-width="2.4"`, outline)}${corners}</g>`;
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
  return `<g class="welcome-big-file"><path d="${foldedSheet(big.x, big.y, big.width, big.height, 7, big.fold)}" fill="#fff" stroke="${PAPER_EDGE}"/>`
    + `<path class="welcome-squeeze" d="${arrows}" fill="none" stroke="${ARROW}" stroke-width="1.15" stroke-linecap="round" stroke-linejoin="round"/></g>`
    + `<g class="welcome-small-file"><path d="${foldedSheet(small.x, small.y, small.width, small.height, 5, 11)}" fill="${RED}"/>`
    + `<path d="M${small.x + 8} ${small.y + 20}h17M${small.x + 8} ${small.y + 30}h11" stroke="#fff" stroke-width="4" stroke-linecap="round"/></g>`;
}

const PICTURES: Record<string, () => string> = { listen, edit, redact, straighten, compact };

function timeKeyWave(board: HTMLElement): void {
  const rows = [...board.querySelectorAll<HTMLElement>(".kb-row")].map((row) => {
    const keys = [...row.querySelectorAll<HTMLElement>(".kb-key")].map((key) => ({
      key,
      width: key.classList.contains("kb-space") ? 6.5 : Number(key.style.flexGrow) || 1,
    }));
    const total = keys.reduce((sum, { width }) => sum + width, 0);
    let left = -total / 2;
    return keys.map(({ key, width }) => {
      left += width;
      return { key, across: left - width / 2 };
    });
  });
  rows.forEach((row, i) => {
    for (const { key, across } of row) {
      const distance = Math.hypot(across, (rows.length - 1 - i) * KEY_ROW_WEIGHT);
      key.style.setProperty("--wave-delay", `${(distance * WAVE_SECONDS_PER_KEY).toFixed(2)}s`);
    }
  });
}

export function mountWelcomeCards(screen: HTMLElement): void {
  for (const art of screen.querySelectorAll<HTMLElement>("[data-art]")) {
    const draw = PICTURES[art.dataset.art!];
    if (draw) art.innerHTML = picture(art.dataset.art!, draw());
  }
  const board = screen.querySelector<HTMLElement>(".kb-board");
  if (board) timeKeyWave(board);
}
