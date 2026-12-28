import { describe, expect, it } from "vitest";
import { SAMPLE_RATE, TimeStretch } from "../time-stretch";

const PITCH = 200;

function tone(seconds: number): Float32Array {
  return Float32Array.from({ length: Math.round(seconds * SAMPLE_RATE) }, (_, i) => 0.5 * Math.sin((2 * Math.PI * PITCH * i) / SAMPLE_RATE));
}

function stretch(input: Float32Array, speed: number, chunk = 1920): Float32Array {
  const sound = new TimeStretch();
  const parts: Float32Array[] = [];
  const drain = () => {
    for (let part = sound.read(speed); part; part = sound.read(speed)) parts.push(part);
  };
  for (let i = 0; i < input.length; i += chunk) {
    sound.push(input.subarray(i, i + chunk));
    drain();
  }
  sound.end();
  drain();
  expect(sound.finished).toBe(true);
  return Float32Array.from(parts.flatMap((part) => [...part]));
}

function pitchOf(samples: Float32Array): number {
  const middle = samples.subarray(samples.length * 0.2, samples.length * 0.8);
  let rises = 0;
  for (let i = 1; i < middle.length; i++) if (middle[i - 1]! < 0 && middle[i]! >= 0) rises++;
  return rises / (middle.length / SAMPLE_RATE);
}

describe("TimeStretch", () => {
  it("gives the same samples back at normal speed", () => {
    const input = tone(0.5);
    const out = stretch(input, 1);
    expect(out.length - input.length).toBeLessThan(360);
    for (let i = 0; i < input.length; i++) expect(out[i]).toBeCloseTo(input[i]!, 5);
  });

  it.each([0.75, 1.25, 1.5, 2])("changes the length and keeps the pitch at %s×", (speed) => {
    const out = stretch(tone(1), speed);
    expect(out.length / SAMPLE_RATE).toBeCloseTo(1 / speed, 1);
    expect(Math.abs(pitchOf(out) - PITCH)).toBeLessThan(4);
  });

  it("does not depend on how the sound arrives", () => {
    const input = tone(0.4);
    expect(stretch(input, 1.5, 500)).toEqual(stretch(input, 1.5, input.length));
  });

  it("waits for more sound until the end is known", () => {
    const sound = new TimeStretch();
    sound.push(new Float32Array(100));
    expect(sound.read(1)).toBeNull();
    expect(sound.finished).toBe(false);
    sound.end();
    expect(sound.read(1)).not.toBeNull();
    expect(sound.read(1)).toBeNull();
    expect(sound.finished).toBe(true);
  });

  it("follows a speed change in the middle of a sentence", () => {
    const sound = new TimeStretch();
    sound.push(tone(1));
    sound.end();
    for (let i = 0; i < 20; i++) sound.read(1);
    let rest = 0;
    while (sound.read(2)) rest++;
    expect(rest).toBeGreaterThan(20);
    expect(rest).toBeLessThan(27);
  });
});
