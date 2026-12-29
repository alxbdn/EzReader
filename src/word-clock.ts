import { SAMPLE_RATE } from "./time-stretch";

const FRAME = SAMPLE_RATE / 100;
const SECONDS_PER_FRAME = FRAME / SAMPLE_RATE;
const QUIET = 0.03;
const SECONDS_PER_LETTER = 0.066;
const LETTERS_PER_WORD = 0.5;
const SHORTEST_PAUSE = 0.1;
const PAUSE_GAIN = 80;
const LONGEST_GAIN = 0.4;
const ROUNDING = 1e-6;
const PAUSE_MARK = /[,;:.!?…–—][)\]"'»”’]*$/u;

interface Gap {
  at: number;
  length: number;
}

interface Anchor {
  word: number;
  at: number;
}

interface Path extends Anchor {
  gap: number;
  cost: number;
  previous: Path | null;
}

export class WordClock {
  private readonly pauses: boolean[];
  private readonly loudness: number[] = [];
  private rest = new Float32Array(0);
  private letters: number[];
  private complete = false;
  private starts: number[] | null = null;

  constructor(text: string) {
    const words = text.split(" ");
    this.pauses = words.map((word) => PAUSE_MARK.test(word));
    this.letters = words.map((word) => word.length + 1);
  }

  setEnds(ends: readonly number[]): void {
    if (ends.length !== this.letters.length) return;
    this.letters = ends.map((end, i) => end - (ends[i - 1] ?? 0));
    this.starts = null;
  }

  push(samples: Float32Array): void {
    const all = new Float32Array(this.rest.length + samples.length);
    all.set(this.rest);
    all.set(samples, this.rest.length);
    let at = 0;
    for (; at + FRAME <= all.length; at += FRAME) {
      let energy = 0;
      for (let i = at; i < at + FRAME; i++) energy += all[i]! * all[i]!;
      this.loudness.push(Math.sqrt(energy / FRAME));
    }
    this.rest = all.slice(at);
    this.starts = null;
  }

  end(): void {
    this.complete = true;
    this.starts = null;
  }

  wordAt(seconds: number): number {
    this.starts ??= this.findStarts();
    const next = this.starts.findIndex((start) => start > seconds);
    return (next < 0 ? this.starts.length : next) - 1;
  }

  private findStarts(): number[] {
    const limit = this.loudness.reduce((most, level) => Math.max(most, level), 0) * QUIET;
    const speaks = this.loudness.map((level) => level > limit);
    const weights = this.letters.map((letters) => letters + LETTERS_PER_WORD);
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    const first = Math.max(0, speaks.indexOf(true)) * SECONDS_PER_FRAME;
    const heard = (speaks.lastIndexOf(true) + 1 || speaks.length) * SECONDS_PER_FRAME;
    const gaps = gapsIn(speaks, first, heard);
    const silent = gaps.reduce((sum, gap) => sum + gap.length, 0);
    const spoken = heard - first - silent;
    const voiced = this.complete ? spoken : Math.max(spoken, total * SECONDS_PER_LETTER);
    const starts: number[] = [];
    let [from, begins] = [0, 0];
    for (const { word, at } of [...this.anchors(weights, voiced / total, voiced, gaps), { word: weights.length, at: voiced }]) {
      const share = weights.slice(from, word).reduce((sum, weight) => sum + weight, 0);
      let passed = 0;
      for (let i = from; i < word; i++) {
        starts.push(begins + (passed / share) * (at - begins));
        passed += weights[i]!;
      }
      [from, begins] = [word, at];
    }
    return starts.map((start) => first + start + gaps.reduce((sum, gap) => (gap.at <= start + ROUNDING ? sum + gap.length : sum), 0));
  }

  private anchors(weights: readonly number[], pace: number, voiced: number, gaps: readonly Gap[]): Anchor[] {
    const before = [0];
    for (const weight of weights) before.push(before[before.length - 1]! + weight);
    const marks = this.pauses.flatMap((pause, i) => (pause && i < weights.length - 1 ? [i + 1] : []));
    const unevenness = (a: Anchor, b: Anchor) => {
      const letters = before[b.word]! - before[a.word]!;
      const seconds = Math.max(b.at - a.at, SECONDS_PER_FRAME);
      return letters * Math.log(seconds / (letters * pace)) ** 2;
    };
    const paths: Path[] = [{ word: 0, at: 0, gap: -1, cost: 0, previous: null }];
    const extended = (word: number, at: number, gap: number, gain: number): Path => {
      let best: Path | null = null;
      for (const path of paths) {
        if (path.word >= word || path.gap >= gap) continue;
        const cost = path.cost + unevenness(path, { word, at }) - gain;
        if (!best || cost < best.cost) best = { word, at, gap, cost, previous: path };
      }
      return best!;
    };
    for (const word of marks) {
      paths.push(...gaps.map((gap, i) => extended(word, gap.at, i, PAUSE_GAIN * Math.min(gap.length, LONGEST_GAIN))));
    }
    const anchors: Anchor[] = [];
    for (let path = extended(weights.length, voiced, gaps.length, 0).previous; path?.previous; path = path.previous) anchors.unshift(path);
    return anchors;
  }
}

function gapsIn(speaks: readonly boolean[], first: number, heard: number): Gap[] {
  const gaps: Gap[] = [];
  let quietFrom: number | null = null;
  let silent = first;
  speaks.forEach((loud, i) => {
    if (!loud) {
      quietFrom ??= i;
      return;
    }
    const from = (quietFrom ?? i) * SECONDS_PER_FRAME;
    const length = i * SECONDS_PER_FRAME - from;
    if (length >= SHORTEST_PAUSE && from > first && from < heard) {
      gaps.push({ at: from - silent, length });
      silent += length;
    }
    quietFrom = null;
  });
  return gaps;
}
