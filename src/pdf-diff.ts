export interface DiffToken {
  kind: "same" | "del" | "add";
  text: string;
}

export interface TextDiffResult {
  tokens: DiffToken[];
  added: number;
  removed: number;
  unchanged: number;
}

export interface VisualDiffResult {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  changedPixels: number;
  diffRatio: number;
}

export interface PageDiffSummary {
  page: number;
  added: number;
  removed: number;
  changed: boolean;
  tokens: DiffToken[];
}

export function tokenizeText(text: string): string[] {
  const matches = text.match(/\S+|\s+/g);
  return matches ? matches : [];
}

export function diffTokens(leftText: string, rightText: string): TextDiffResult {
  const a = tokenizeText(leftText);
  const b = tokenizeText(rightText);
  if (a.length === 0 && b.length === 0) {
    return { tokens: [], added: 0, removed: 0, unchanged: 0 };
  }
  if (a.length * b.length > 2_500_000) {
    return diffLinesFallback(leftText, rightText);
  }
  const tokens = myersDiff(a, b);
  return summarizeTokens(tokens);
}

function diffLinesFallback(leftText: string, rightText: string): TextDiffResult {
  const a = leftText.split(/(\r?\n)/);
  const b = rightText.split(/(\r?\n)/);
  const tokens = myersDiff(a, b);
  return summarizeTokens(tokens);
}

function summarizeTokens(raw: DiffToken[]): TextDiffResult {
  const tokens: DiffToken[] = [];
  let added = 0;
  let removed = 0;
  let unchanged = 0;
  for (const tok of raw) {
    const isWord = /\S/.test(tok.text);
    if (isWord) {
      if (tok.kind === "add") added++;
      else if (tok.kind === "del") removed++;
      else unchanged++;
    }
    const prev = tokens[tokens.length - 1];
    if (prev && prev.kind === tok.kind) prev.text += tok.text;
    else tokens.push({ ...tok });
  }
  return { tokens, added, removed, unchanged };
}

function myersDiff(a: string[], b: string[]): DiffToken[] {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  const offset = max;
  const v = new Int32Array(2 * max + 1);
  const trace: Int32Array[] = [];

  for (let d = 0; d <= max; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x: number;
      if (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) {
        x = v[offset + k + 1];
      } else {
        x = v[offset + k - 1] + 1;
      }
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        return backtrackMyers(trace, a, b, offset);
      }
    }
  }
  return [];
}

function backtrackMyers(trace: Int32Array[], a: string[], b: string[], offset: number): DiffToken[] {
  let x = a.length;
  let y = b.length;
  const out: DiffToken[] = [];

  for (let d = trace.length - 1; d > 0; d--) {
    const prev = trace[d];
    const k = x - y;
    const prevK = k === -d || (k !== d && prev[offset + k - 1] < prev[offset + k + 1]) ? k + 1 : k - 1;
    const prevX = prev[offset + prevK];
    const prevY = prevX - prevK;

    while (x > prevX && y > prevY) {
      out.push({ kind: "same", text: a[x - 1] });
      x--;
      y--;
    }
    if (x === prevX) {
      out.push({ kind: "add", text: b[prevY] });
    } else {
      out.push({ kind: "del", text: a[prevX] });
    }
    x = prevX;
    y = prevY;
  }

  while (x > 0 && y > 0) {
    out.push({ kind: "same", text: a[x - 1] });
    x--;
    y--;
  }
  out.reverse();
  return out;
}

export function computeVisualDiff(
  left: { data: Uint8ClampedArray; width: number; height: number },
  right: { data: Uint8ClampedArray; width: number; height: number },
  threshold = 24,
): VisualDiffResult {
  const width = Math.max(left.width, right.width);
  const height = Math.max(left.height, right.height);
  const data = new Uint8ClampedArray(width * height * 4);
  let changedPixels = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const inL = x < left.width && y < left.height;
      const inR = x < right.width && y < right.height;
      const li = (y * left.width + x) * 4;
      const ri = (y * right.width + x) * 4;
      const lr = inL ? left.data[li] : 255;
      const lg = inL ? left.data[li + 1] : 255;
      const lb = inL ? left.data[li + 2] : 255;
      const rr = inR ? right.data[ri] : 255;
      const rg = inR ? right.data[ri + 1] : 255;
      const rb = inR ? right.data[ri + 2] : 255;

      const delta = Math.abs(lr - rr) + Math.abs(lg - rg) + Math.abs(lb - rb);
      if (delta <= threshold * 3) {
        const luma = 0.299 * lr + 0.587 * lg + 0.114 * lb;
        const muted = Math.round(luma * 0.35 + 165);
        data[o] = muted;
        data[o + 1] = muted;
        data[o + 2] = muted;
        data[o + 3] = 255;
      } else {
        changedPixels++;
        const leftLuma = 0.299 * lr + 0.587 * lg + 0.114 * lb;
        const rightLuma = 0.299 * rr + 0.587 * rg + 0.114 * rb;
        if (leftLuma + 16 < rightLuma) {
          data[o] = 229;
          data[o + 1] = 57;
          data[o + 2] = 53;
        } else if (rightLuma + 16 < leftLuma) {
          data[o] = 22;
          data[o + 1] = 163;
          data[o + 2] = 74;
        } else {
          data[o] = 217;
          data[o + 1] = 119;
          data[o + 2] = 6;
        }
        data[o + 3] = 255;
      }
    }
  }

  const total = Math.max(1, width * height);
  return { data, width, height, changedPixels, diffRatio: changedPixels / total };
}

export function computePageDiffSummary(leftPages: string[], rightPages: string[]): PageDiffSummary[] {
  const count = Math.max(leftPages.length, rightPages.length);
  const out: PageDiffSummary[] = [];
  for (let i = 0; i < count; i++) {
    const res = diffTokens(leftPages[i] ?? "", rightPages[i] ?? "");
    out.push({
      page: i + 1,
      added: res.added,
      removed: res.removed,
      changed: res.added > 0 || res.removed > 0,
      tokens: res.tokens,
    });
  }
  return out;
}
