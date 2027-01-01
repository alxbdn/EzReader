import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { CRATES, EXPECTED, merge, shippedFiles } from "./sbom.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const files = shippedFiles();
const library = (name) => ({ type: "library", "bom-ref": `${name}@1.0.0`, name, version: "1.0.0", author: "Ann Example <ann@example.org>, ann@example.org, Bob Example <bob@example.org" });
const part = (name, ref, libraries) => ({
  metadata: { component: { type: "application", "bom-ref": ref, name, version: "1.0.0", licenses: [{ expression: "MIT" }] } },
  components: libraries.map(library),
  dependencies: [{ ref, dependsOn: libraries.map((one) => `${one}@1.0.0`) }, ...libraries.map((one) => ({ ref: `${one}@1.0.0` }))],
});
const parts = [
  part("EzReader", "ezreader@1.0.0", ["pdfjs-dist"]),
  part("ezreader", "path+file:///home/runner/src-tauri#ezreader@1.0.0", ["tauri", "lopdf", "webkit2gtk", "objc2"]),
  part("ezreader-shell", "path+file:///home/runner/src-tauri/shell-ext#ezreader-shell@1.0.0", ["webview2-com", "tauri"]),
  part("ezreader-voice", "path+file:///home/runner/src-tauri/voice#ezreader-voice@1.0.0", ["ptts"]),
];

test("the list has the version of the release, for the app and its own programs", () => {
  const list = merge("2.1.0", parts, files);
  expect(list.metadata.component).toMatchObject({ name: "EzReader", version: "2.1.0" });
  for (const name of ["ezreader-shell", "ezreader-voice"]) {
    expect(list.components.find((one) => one.name === name).version).toBe("2.1.0");
  }
});

test("each part is there one time and every link has its two ends", () => {
  const list = merge("2.1.0", parts, files);
  const refs = list.components.map((one) => one["bom-ref"]);
  expect(new Set(refs).size).toBe(refs.length);
  const known = new Set([...refs, list.metadata.component["bom-ref"]]);
  for (const { ref, dependsOn } of list.dependencies) expect([ref, ...dependsOn].filter((one) => !known.has(one))).toEqual([]);
  expect(list.dependencies.find((one) => one.ref === "ezreader").dependsOn).toEqual(expect.arrayContaining(["ezreader-voice", "ezreader-shell", "tauri@1.0.0", "pdfjs-dist@1.0.0"]));
});

test("no folder of the build computer and no mail address goes out", () => {
  const text = JSON.stringify(merge("2.1.0", parts, files));
  expect(text).not.toMatch(/file:\/\/|@example/);
  expect(text).toContain("Ann Example, Bob Example");
  expect(text).toContain("Ann Example");
});

test("the voices, the text recognition and the font are in the list", () => {
  const names = files.map((one) => one.name);
  expect(names).toEqual(expect.arrayContaining(["en.safetensors", "rec.onnx", "Inter"]));
  expect(files.filter((one) => one.hashes && !/^[0-9a-f]{64}$/.test(one.hashes[0].content))).toEqual([]);
});

test("a list without one of the main parts is refused", () => {
  expect(() => merge("2.1.0", parts.slice(0, 3), files)).toThrow("ptts");
  expect(EXPECTED).toContain("ezreader-voice");
});

test("every program that ships is in the list", () => {
  const crates = execFileSync("git", ["ls-files", "*Cargo.toml"], { cwd: root, encoding: "utf8" }).trim().split("\n").map((path) => dirname(path));
  expect(crates.filter((path) => path !== "src-tauri/fuzz").sort()).toEqual([...CRATES].sort());
});
