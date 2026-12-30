import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import list from "../src-tauri/voice/originals.json";
import { VOICE_NAMES, VOICES } from "../src/reading-voices.ts";

const RECORDED = "src-tauri/voice/recorded";
const recorded = readdirSync(RECORDED);
const readyMade = list.files.map(({ name }) => name).filter((name) => name.endsWith(".voice.safetensors")).map((name) => name.replace(".safetensors", ""));
const notice = readFileSync("src-tauri/voice/NOTICE.txt", "utf8").split(/\r?\n/);

describe("the voice files", () => {
  it("are the voices that the person can choose, and no other", () => {
    const offered = Object.entries(VOICES).flatMap(([language, voices]) => voices.map((voice) => `${language}.${voice}.voice`));
    expect([...recorded, ...readyMade].sort()).toEqual(offered.sort());
  });

  it("have a source in the notice", () => {
    for (const name of Object.values(VOICE_NAMES)) {
      expect(notice.filter((line) => new RegExp(`^(?:  \\S+|) +${name} {2,}\\S`, "u").test(line)), name).toHaveLength(1);
    }
  });

  it("never come from the same recording", () => {
    const sources = notice.flatMap((line) => /reader \d+|donation \S+|ready voice "\w+"|datasets, "\w+"/.exec(line) ?? []);
    expect(sources).toHaveLength(7);
    expect(new Set(sources).size).toBe(sources.length);
    const contents = recorded.map((name) => createHash("sha256").update(readFileSync(`${RECORDED}/${name}`)).digest("hex"));
    expect(new Set(contents).size).toBe(recorded.length);
  });
});
