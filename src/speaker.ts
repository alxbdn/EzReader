import type { Voice } from "./reading-voices";
import type { ReadingLanguage } from "./reading-language";

export interface SpokenRequest {
  id: number;
  language: ReadingLanguage;
  voice: Voice;
  text: string;
}

export type VoiceMessage =
  | ArrayBuffer
  | { type: "words"; id: number; ends: number[] }
  | { type: "done"; id: number }
  | { type: "error"; id: number; message: string }
  | { type: "closed"; failed: boolean };

export interface AudioJob {
  language: ReadingLanguage;
  voice: Voice;
  speed: number;
  sentences: { text: string; pause: number }[];
}

export interface AudioHost {
  exportAudio(job: AudioJob, output: string, onProgress: (sentencesDone: number) => void): Promise<number>;
  stopAudioExport(): Promise<void>;
}

export interface VoiceHost {
  readAloudAvailable(): Promise<boolean>;
  startVoice(onMessage: (message: VoiceMessage) => void): Promise<void>;
  say(request: SpokenRequest): Promise<void>;
  cancelSpeech(through: number): Promise<void>;
  stopVoice(): Promise<void>;
}

const ID_BYTES = 4;
const FULL_SCALE = 32_768;

export function readSound(message: ArrayBuffer): { id: number; samples: Float32Array } {
  const id = new DataView(message).getUint32(0, true);
  const pcm = new Int16Array(message, ID_BYTES, (message.byteLength - ID_BYTES) >> 1);
  return { id, samples: Float32Array.from(pcm, (value) => value / FULL_SCALE) };
}
