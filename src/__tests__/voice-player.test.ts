import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { SAMPLE_RATE } from "../time-stretch";
import { type AudioOutput, VoicePlayer } from "../voice-player";

class FakeOutput implements AudioOutput {
  now = 0;
  played: { samples: Float32Array; at: number }[] = [];
  silenced = 0;
  paused = false;
  closed = false;
  play(samples: Float32Array, at: number) { this.played.push({ samples, at }); }
  silence() { this.silenced++; }
  pause() { this.paused = true; }
  resume() { this.paused = false; }
  close() { this.closed = true; }
}

const second = () => new Float32Array(SAMPLE_RATE).fill(0.1);

describe("VoicePlayer", () => {
  let output: FakeOutput;
  let log: string[];
  let heard: [number, number][];
  let levels: number[];
  let player: VoicePlayer;
  let hidden: boolean;

  const run = (seconds: number) => {
    for (let t = 0; t < seconds; t += 0.05) {
      output.now += 0.05;
      player.tick();
    }
  };

  beforeEach(() => {
    vi.useFakeTimers();
    output = new FakeOutput();
    log = [];
    heard = [];
    levels = [];
    hidden = false;
    player = new VoicePlayer(output, { started: (id) => log.push(`start ${id}`), finished: (id) => log.push(`end ${id}`), reached: (id, seconds) => heard.push([id, seconds]), loudness: (level) => levels.push(level) }, () => hidden);
  });
  afterEach(() => vi.useRealTimers());

  const say = (id: number, pause = 0.1) => {
    player.expect(id, pause);
    player.push(id, second());
    player.complete(id);
  };

  it("plays sentences one after the other and says when each starts and ends", () => {
    say(1);
    say(2);
    run(1);
    expect(log).toEqual(["start 1"]);
    run(0.4);
    expect(log).toEqual(["start 1", "end 1", "start 2"]);
    run(1.2);
    expect(log).toEqual(["start 1", "end 1", "start 2", "end 2"]);
  });

  it("says how far the voice is, in seconds of its own sound", () => {
    player.speed = 2;
    say(1);
    run(0.35);
    const [id, seconds] = heard[heard.length - 1]!;
    expect(id).toBe(1);
    expect(seconds).toBeGreaterThan(0.4);
    expect(seconds).toBeLessThan(0.65);
    expect(heard.map(([, s]) => s)).toEqual(heard.map(([, s]) => s).sort((a, b) => a - b));
  });

  it("says how loud the voice is, and that it is quiet after the end", () => {
    say(1);
    run(0.5);
    expect(levels[levels.length - 1]).toBeCloseTo(0.1, 2);
    run(1.5);
    expect(levels[levels.length - 1]).toBe(0);
  });

  it("leaves no gap and no overlap inside a sentence", () => {
    say(1);
    run(1.2);
    for (let i = 1; i < output.played.length; i++) {
      const before = output.played[i - 1]!;
      expect(output.played[i]!.at).toBeCloseTo(before.at + before.samples.length / SAMPLE_RATE, 6);
    }
  });

  it("goes faster without a wait for more sound", () => {
    player.speed = 2;
    say(1);
    run(0.8);
    expect(log).toEqual(["start 1", "end 1"]);
  });

  it("waits for a late sentence and starts it as soon as it comes", () => {
    player.expect(1, 0.1);
    run(1);
    expect(log).toEqual([]);
    player.push(1, second());
    player.complete(1);
    run(0.2);
    expect(log).toEqual(["start 1"]);
    expect(output.played[0]!.at).toBeGreaterThan(1);
  });

  it("prepares more sound ahead when the window is hidden", () => {
    say(1);
    say(2);
    player.tick();
    const shown = output.played.length;
    hidden = true;
    player.tick();
    expect(output.played.length).toBeGreaterThan(shown * 2);
  });

  it("stands still while paused", () => {
    say(1);
    player.tick();
    player.setPaused(true);
    const count = output.played.length;
    run(1);
    expect(output.paused).toBe(true);
    expect(output.played.length).toBe(count);
    player.setPaused(false);
    expect(output.paused).toBe(false);
  });

  it("forgets everything on clear", () => {
    say(1);
    player.tick();
    player.clear();
    run(2);
    expect(output.silenced).toBe(1);
    expect(log).toEqual([]);
  });

  it("ticks by itself and stops at close", () => {
    say(1);
    vi.advanceTimersByTime(50);
    expect(output.played.length).toBeGreaterThan(0);
    player.close();
    expect(output.closed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});
