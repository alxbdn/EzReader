export const SAMPLE_RATE = 24_000;

const HOP = 360;
const REACH = 240;
const COARSE_STEP = 4;

export class TimeStretch {
  private samples = new Float32Array(0);
  private filled = 0;
  private wanted = 0;
  private previous: number | null = null;
  private complete = false;

  push(chunk: Float32Array): void {
    if (this.filled + chunk.length > this.samples.length) {
      const grown = new Float32Array(Math.max(this.samples.length * 2, this.filled + chunk.length, SAMPLE_RATE * 4));
      grown.set(this.samples.subarray(0, this.filled));
      this.samples = grown;
    }
    this.samples.set(chunk, this.filled);
    this.filled += chunk.length;
  }

  end(): void {
    this.complete = true;
  }

  get finished(): boolean {
    return this.complete && this.wanted >= this.filled;
  }

  get position(): number {
    return this.wanted / SAMPLE_RATE;
  }

  get secondsLeft(): number {
    return Math.max(0, this.filled - this.wanted) / SAMPLE_RATE;
  }

  read(speed: number): Float32Array | null {
    if (this.finished) return null;
    const target = Math.round(this.wanted);
    if (!this.complete && target + REACH + 2 * HOP > this.filled) return null;
    const out = new Float32Array(HOP);
    if (this.previous === null) {
      for (let i = 0; i < HOP; i++) out[i] = this.at(target + i);
      this.previous = target;
    } else {
      const from = this.previous + HOP;
      const start = speed === 1 && Math.abs(from - target) <= REACH ? from : this.closestMatch(from, target);
      for (let i = 0; i < HOP; i++) {
        const mix = 0.5 - 0.5 * Math.cos((Math.PI * i) / HOP);
        out[i] = this.at(from + i) * (1 - mix) + this.at(start + i) * mix;
      }
      this.previous = start;
      if (speed === 1) this.wanted = start;
    }
    this.wanted += HOP * speed;
    return out;
  }

  private at(index: number): number {
    return index >= 0 && index < this.filled ? this.samples[index]! : 0;
  }

  private closestMatch(from: number, target: number): number {
    let best = Math.max(0, target);
    let bestScore = -Infinity;
    const score = (start: number, step: number) => {
      let product = 0;
      let energy = 1e-6;
      for (let i = 0; i < HOP; i += step) {
        const b = this.at(start + i);
        product += this.at(from + i) * b;
        energy += b * b;
      }
      return product / Math.sqrt(energy);
    };
    const search = (center: number, reach: number, step: number, stride: number) => {
      for (let start = Math.max(0, center - reach); start <= center + reach; start += stride) {
        const s = score(start, step);
        if (s > bestScore) {
          bestScore = s;
          best = start;
        }
      }
    };
    search(target, REACH, COARSE_STEP, COARSE_STEP);
    bestScore = -Infinity;
    search(best, COARSE_STEP, 1, 1);
    return best;
  }
}
