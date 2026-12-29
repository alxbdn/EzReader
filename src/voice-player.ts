import { SAMPLE_RATE, TimeStretch } from "./time-stretch";

export interface AudioOutput {
  readonly now: number;
  play(samples: Float32Array, at: number): void;
  silence(): void;
  pause(): void;
  resume(): void;
  close(): void;
}

export interface VoicePlayerEvents {
  started(id: number): void;
  finished(id: number): void;
  reached(id: number, seconds: number): void;
  loudness(level: number): void;
}

function loudnessOf(samples: Float32Array): number {
  let energy = 0;
  for (const sample of samples) energy += sample * sample;
  return Math.sqrt(energy / samples.length);
}

interface Clip {
  id: number;
  pause: number;
  sound: TimeStretch;
}

const TICK_MS = 40;
const AHEAD_SECONDS = 0.5;
const AHEAD_HIDDEN_SECONDS = 1.6;
const FIRST_DELAY_SECONDS = 0.05;

export class WebAudioOutput implements AudioOutput {
  private readonly context = new AudioContext({ sampleRate: SAMPLE_RATE });
  private readonly playing = new Set<AudioBufferSourceNode>();

  get now(): number { return this.context.currentTime; }

  play(samples: Float32Array, at: number): void {
    const buffer = this.context.createBuffer(1, samples.length, SAMPLE_RATE);
    buffer.getChannelData(0).set(samples);
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.context.destination);
    source.onended = () => this.playing.delete(source);
    this.playing.add(source);
    source.start(at);
  }

  silence(): void {
    for (const source of this.playing) source.stop();
    this.playing.clear();
  }

  pause(): void { this.context.suspend().catch(() => {}); }
  resume(): void { this.context.resume().catch(() => {}); }
  close(): void { this.context.close().catch(() => {}); }
}

export class VoicePlayer {
  private clips: Clip[] = [];
  private cues: { at: number; id: number; kind: "started" | "finished" }[] = [];
  private track: { at: number; id: number; seconds: number; loudness: number }[] = [];
  private startedId = -1;
  private nextAt = 0;
  private paused = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  speed = 1;

  constructor(
    private readonly output: AudioOutput,
    private readonly events: VoicePlayerEvents,
    private readonly hidden: () => boolean = () => document.hidden,
  ) {}

  expect(id: number, pause: number): void {
    this.clips.push({ id, pause, sound: new TimeStretch() });
    this.timer ??= setInterval(() => this.tick(), TICK_MS);
  }

  push(id: number, samples: Float32Array): void {
    this.clips.find((clip) => clip.id === id)?.sound.push(samples);
  }

  complete(id: number): void {
    this.clips.find((clip) => clip.id === id)?.sound.end();
  }

  clear(): void {
    this.output.silence();
    this.clips = [];
    this.cues = [];
    this.track = [];
    this.startedId = -1;
    this.nextAt = 0;
  }

  setPaused(paused: boolean): void {
    if (paused === this.paused) return;
    this.paused = paused;
    if (paused) this.output.pause();
    else this.output.resume();
  }

  close(): void {
    this.clear();
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.output.close();
  }

  tick(): void {
    if (this.paused) return;
    this.schedule();
    const now = this.output.now;
    const due = this.cues.filter((cue) => cue.at <= now);
    this.cues = this.cues.filter((cue) => cue.at > now);
    for (const cue of due) this.events[cue.kind](cue.id);
    const passed = this.track.filter(({ at }) => at <= now);
    this.events.loudness(Math.max(0, ...passed.map((heard) => heard.loudness)));
    const last = passed[passed.length - 1];
    if (!last) return;
    this.track = this.track.slice(passed.length);
    this.events.reached(last.id, last.seconds);
  }

  private schedule(): void {
    const horizon = this.output.now + (this.hidden() ? AHEAD_HIDDEN_SECONDS : AHEAD_SECONDS);
    while (this.clips.length > 0) {
      const clip = this.clips[0]!;
      if (this.nextAt <= this.output.now) this.nextAt = this.output.now + FIRST_DELAY_SECONDS;
      if (this.nextAt >= horizon) return;
      const { position } = clip.sound;
      const samples = clip.sound.read(this.speed);
      if (samples) {
        if (this.startedId !== clip.id) {
          this.startedId = clip.id;
          this.cues.push({ at: this.nextAt, id: clip.id, kind: "started" });
        }
        this.track.push({ at: this.nextAt, id: clip.id, seconds: position, loudness: loudnessOf(samples) });
        this.output.play(samples, this.nextAt);
        this.nextAt += samples.length / SAMPLE_RATE;
      } else if (clip.sound.finished) {
        this.nextAt += clip.pause / this.speed;
        this.cues.push({ at: this.nextAt, id: clip.id, kind: "finished" });
        this.clips.shift();
      } else {
        return;
      }
    }
  }
}
