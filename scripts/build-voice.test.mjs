import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fetchOriginal, originalUrl, otherMacTarget, packStamp } from "./build-voice.mjs";

const list = JSON.parse(readFileSync("src-tauri/voice/originals.json", "utf8"));
const digest = (text) => createHash("sha256").update(text).digest("hex");

describe("voice files", () => {
  let folder;
  const file = { name: "a.bin", path: "models/a.bin", revision: "f".repeat(40), sha256: digest("weights") };

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "ezreader-voice-"));
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  it("pins every original to a revision and a checksum", () => {
    expect(list.files).toHaveLength(17);
    for (const { name, revision, sha256 } of list.files) {
      expect(revision, name).toMatch(/^[0-9a-f]{40}$/);
      expect(sha256, name).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(originalUrl("owner/models", file)).toBe(`https://huggingface.co/owner/models/resolve/${file.revision}/models/a.bin`);
  });

  it("downloads an original once", async () => {
    const get = async () => new Response("weights");
    expect(await fetchOriginal("owner/models", file, folder, get)).toBe("downloaded");
    expect(readFileSync(join(folder, "a.bin"), "utf8")).toBe("weights");
    const never = () => Promise.reject(new Error("no second download"));
    expect(await fetchOriginal("owner/models", file, folder, never)).toBe("kept");
  });

  it("refuses a file that is not the expected one", async () => {
    const get = async () => new Response("something else");
    await expect(fetchOriginal("owner/models", file, folder, get)).rejects.toThrow("checksum");
    expect(existsSync(join(folder, "a.bin"))).toBe(false);
    expect(existsSync(join(folder, "a.bin.part"))).toBe(false);
  });

  it("replaces a damaged original", async () => {
    writeFileSync(join(folder, "a.bin"), "weig");
    expect(await fetchOriginal("owner/models", file, folder, async () => new Response("weights"))).toBe("downloaded");
  });

  it("adds the other processor only to the universal macOS program", () => {
    expect(otherMacTarget("universal-apple-darwin", "arm64")).toBe("x86_64-apple-darwin");
    expect(otherMacTarget("universal-apple-darwin", "x64")).toBe("aarch64-apple-darwin");
    expect(otherMacTarget("aarch64-apple-darwin", "arm64")).toBeNull();
    expect(otherMacTarget(undefined, "arm64")).toBeNull();
  });

  it("makes the voice files again when a source changes, not when line ends do", () => {
    expect(packStamp(["a\nb"])).toBe(packStamp(["a\r\nb"]));
    expect(packStamp(["a\nb"])).not.toBe(packStamp(["a\nc"]));
  });
});
