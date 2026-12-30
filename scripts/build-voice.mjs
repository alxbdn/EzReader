import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import list from "../src-tauri/voice/originals.json" with { type: "json" };

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const crate = join(root, "src-tauri", "voice");
const originals = join(crate, "originals");
const recorded = join(crate, "recorded");
const pack = join(crate, "pack");
const stamp = join(pack, "stamp.txt");
const release = join(crate, "target", "release");
const macProgram = join(crate, "target", "bundle", "ezreader-voice");
const exe = (name) => join(release, process.platform === "win32" ? `${name}.exe` : name);

export function originalUrl(repository, file) {
  return `https://huggingface.co/${repository}/resolve/${file.revision}/${file.path}`;
}

export function packStamp(sources) {
  const hash = createHash("sha256");
  for (const text of sources) hash.update(text.replaceAll("\r\n", "\n")).update("\0");
  return hash.digest("hex");
}

export async function sha256(path) {
  const hash = createHash("sha256");
  await pipeline(createReadStream(path), hash);
  return hash.digest("hex");
}

export async function fetchOriginal(repository, file, folder, get = fetch) {
  const target = join(folder, file.name);
  if (existsSync(target) && (await sha256(target)) === file.sha256) return "kept";
  const partial = `${target}.part`;
  const answer = await get(originalUrl(repository, file));
  if (!answer.ok) throw new Error(`${file.name}: the download answered ${answer.status}`);
  await pipeline(Readable.fromWeb(answer.body), createWriteStream(partial));
  if ((await sha256(partial)) !== file.sha256) {
    rmSync(partial);
    throw new Error(`${file.name}: the download does not match its checksum`);
  }
  renameSync(partial, target);
  return "downloaded";
}

function currentStamp() {
  try {
    return readFileSync(stamp, "utf8");
  } catch {
    return null;
  }
}

function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited with ${result.status}`);
}

export function otherMacTarget(triple, arch) {
  if (triple !== "universal-apple-darwin") return null;
  return arch === "arm64" ? "x86_64-apple-darwin" : "aarch64-apple-darwin";
}

function compile(...options) {
  run("cargo", ["build", "--release", "--locked", "--manifest-path", join(crate, "Cargo.toml"), "--config", join(crate, "avx2.toml"), ...options]);
}

function makeMacProgram() {
  const parts = [exe("ezreader-voice")];
  const other = otherMacTarget(process.env.TAURI_ENV_TARGET_TRIPLE, process.arch);
  if (other) {
    compile("--bin", "ezreader-voice", "--target", other);
    parts.push(join(crate, "target", other, "release", "ezreader-voice"));
  }
  mkdirSync(dirname(macProgram), { recursive: true });
  run("lipo", ["-create", ...parts, "-output", macProgram]);
  run("codesign", ["--force", "--sign", "-", macProgram]);
}

async function main() {
  const onMac = process.platform === "darwin";
  if (onMac) {
    process.env.MACOSX_DEPLOYMENT_TARGET ??= "11.0";
    process.env.CFLAGS_x86_64_apple_darwin ??= "-mavx2";
  }
  compile();
  if (onMac) makeMacProgram();
  if (process.env.TAURI_ENV_DEBUG === "true" && process.platform === "win32") {
    console.log("Debug build: the voice files are not needed.");
    return;
  }
  const sources = ["NOTICE.txt", "LAME-LICENSE.txt", "originals.json", "src/bin/pack.rs", "src/language.rs", "src/pack.rs"].map((name) => join(crate, name));
  const voices = await Promise.all(readdirSync(recorded).sort().map(async (name) => `${name} ${await sha256(join(recorded, name))}`));
  const wanted = packStamp([...sources.map((path) => readFileSync(path, "utf8")), ...voices]);
  if (currentStamp() !== wanted) {
    mkdirSync(originals, { recursive: true });
    for (const file of list.files) console.log(`${file.name}: ${await fetchOriginal(list.repository, file, originals)}`);
    rmSync(pack, { recursive: true, force: true });
    run(exe("ezreader-voice-pack"), [originals, recorded, pack]);
    for (const name of ["NOTICE.txt", "LAME-LICENSE.txt"]) copyFileSync(join(crate, name), join(pack, name));
    writeFileSync(stamp, wanted);
  }
  run(onMac ? macProgram : exe("ezreader-voice"), ["--check", "--voices", pack]);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
