import { createHash, randomUUID } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT_REF = "ezreader";

export const CRATES = ["src-tauri", "src-tauri/shell-ext", "src-tauri/voice"];
export const EXPECTED = ["pdfjs-dist", "tauri", "lopdf", "ptts", "webview2-com", "webkit2gtk", "objc2", "ezreader-shell", "ezreader-voice", "en.safetensors", "rec.onnx"];

const withoutFolder = (part) => JSON.parse(JSON.stringify(part).replaceAll(/path\+file:\/\/[^"#]*#/g, "local#"));
const names = (author = "") => author.split(",").map((one) => one.split("<")[0].trim()).filter((one) => one && !one.includes("@")).join(", ");
const withoutAddress = ({ author, ...component }) => (names(author) ? { ...component, author: names(author) } : component);
const license = (id) => [{ license: { id } }];
const sha256 = (path) => [{ alg: "SHA-256", content: createHash("sha256").update(readFileSync(path)).digest("hex") }];

export function shippedFiles(folder = root) {
  const voice = join(folder, "src-tauri", "voice"), ocr = join(folder, "src-tauri", "ocr-models");
  const { repository, files } = JSON.parse(readFileSync(join(voice, "originals.json"), "utf8"));
  return [
    ...files.map(({ name, path, revision, sha256: content }) => ({
      type: name.endsWith(".safetensors") ? "machine-learning-model" : "data",
      "bom-ref": `model#${name}`,
      name,
      version: revision,
      purl: `pkg:huggingface/${repository}@${revision}#${path}`,
      hashes: [{ alg: "SHA-256", content }],
      licenses: license("CC-BY-4.0"),
    })),
    ...readdirSync(join(voice, "recorded")).sort().map((name) => ({
      type: "data",
      "bom-ref": `voice#${name}`,
      name,
      description: "Voice of Read aloud. NOTICE.txt gives its origin",
      hashes: sha256(join(voice, "recorded", name)),
    })),
    ...readdirSync(ocr).filter((name) => !name.endsWith(".md")).sort().map((name) => ({
      type: name.endsWith(".onnx") ? "machine-learning-model" : "data",
      "bom-ref": `ocr#${name}`,
      name,
      description: "Text recognition on Linux",
      hashes: sha256(join(ocr, name)),
      licenses: license("Apache-2.0"),
    })),
    { type: "library", "bom-ref": "font#Inter", name: "Inter", description: "Font of the interface", licenses: license("OFL-1.1") },
  ];
}

export function merge(version, parts, files) {
  const components = new Map(files.map((file) => [file["bom-ref"], file]));
  const links = new Map([[ROOT_REF, new Set(files.map((file) => file["bom-ref"]))]]);
  for (const raw of parts) {
    const part = withoutFolder(raw);
    const { "bom-ref": ref, type, name, licenses } = part.metadata.component;
    const own = name.toLowerCase() === "ezreader" ? ROOT_REF : name;
    if (own !== ROOT_REF) {
      components.set(own, { type, "bom-ref": own, name, version, licenses });
      links.get(ROOT_REF).add(own);
    }
    const renamed = (one) => (one === ref ? own : one);
    for (const component of part.components ?? []) components.set(component["bom-ref"], withoutAddress(component));
    for (const { ref: from, dependsOn = [] } of part.dependencies ?? []) {
      const known = links.get(renamed(from)) ?? new Set();
      for (const one of dependsOn) known.add(renamed(one));
      links.set(renamed(from), known);
    }
  }
  const names = new Set([...components.values()].map((component) => component.name));
  const missing = EXPECTED.filter((name) => !names.has(name));
  if (missing.length) throw new Error(`the list does not have ${missing.join(", ")}`);
  return {
    bomFormat: "CycloneDX",
    specVersion: "1.5",
    serialNumber: `urn:uuid:${randomUUID()}`,
    version: 1,
    metadata: {
      timestamp: new Date().toISOString(),
      lifecycles: [{ phase: "build" }],
      tools: { components: ["npm", "cargo-cyclonedx", "scripts/sbom.mjs"].map((name) => ({ type: "application", name })) },
      component: {
        type: "application",
        "bom-ref": ROOT_REF,
        name: "EzReader",
        version,
        purl: `pkg:github/alxbdn/EzReader@v${version}`,
        licenses: license("MIT"),
      },
    },
    components: [...components.values()].sort((a, b) => a["bom-ref"].localeCompare(b["bom-ref"])),
    dependencies: [...links].map(([ref, to]) => ({ ref, dependsOn: [...to].sort() })),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [version, output, ...inputs] = process.argv.slice(2);
  if (!/^\d+\.\d+\.\d+/.test(version ?? "") || inputs.length !== CRATES.length + 1) {
    console.error(`Usage: sbom.mjs <version> <output> <npm list> <one list for each of ${CRATES.join(", ")}>`);
    process.exit(2);
  }
  const list = merge(version, inputs.map((path) => JSON.parse(readFileSync(path, "utf8"))), shippedFiles());
  writeFileSync(output, JSON.stringify(list, null, 1));
  console.log(`${output}: EzReader ${version}, ${list.components.length} components`);
}
