import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { map, plan, zonesOf } from "./ci-plan.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const folder = join(root, ".github", "workflows");
const read = (name) => readFileSync(join(folder, name), "utf8").replaceAll("\r\n", "\n");
const jobsOf = (text) => [...text.slice(text.indexOf("\njobs:\n")).matchAll(/^ {2}([\w-]+):$/gm)].map((match) => match[1]);
const listOf = (text, key) => JSON.parse(new RegExp(`${key}: '(\\[.*\\])'`).exec(text)[1]);
const checks = jobsOf(read("checks.yml")).filter((job) => job !== "codeql");
const pullRequest = read("pull-request.yml");
const main = read("main.yml");

describe("tests chosen for a pull request", () => {
  test("a document runs nothing", () => {
    expect(plan(["README.md", "docs/adr/0001-example.md"])).toEqual({ jobs: [], codeql: [] });
  });

  test("the interface runs without the Rust tests", () => {
    const { jobs, codeql } = plan(["src/print-modal.ts"]);
    expect(jobs).toEqual(["e2e-windows", "frontend", "ui"]);
    expect(codeql).toEqual(["javascript-typescript"]);
  });

  test("sensitive code and unknown files run every test", () => {
    const every = plan(["src-tauri/src/pdf/redact.rs"]);
    expect([...every.jobs, ...every.codeql.map((one) => `codeql:${one}`)].sort()).toEqual([...map.tests].sort());
    expect(plan(["new-folder/file.zig"])).toEqual(every);
  });

  test("one document does not hide the code beside it", () => {
    expect(plan(["README.md", "src/main.ts"])).toEqual(plan(["src/main.ts"]));
  });
});

describe("rules of the pipeline", () => {
  test("the map names files that exist", () => {
    const paths = Object.values(map.zones).flatMap((zone) => zone.paths).filter((path) => !path.startsWith("*"));
    expect(paths.filter((path) => !existsSync(join(root, path)))).toEqual([]);
  });

  test("the map names jobs that exist", () => {
    const known = new Set(["tests", ...checks, ...jobsOf(pullRequest)]);
    const named = [...map.tests, ...Object.values(map.zones).flatMap((zone) => zone.jobs)];
    expect(named.filter((job) => !job.startsWith("codeql:") && !known.has(job))).toEqual([]);
  });

  test("the coverage always comes with the jobs that measure it", () => {
    const needs = /\n {2}coverage:\n[\s\S]*?needs: \[(.*)\]/.exec(read("checks.yml"))[1].split(", ");
    for (const { jobs } of Object.values(map.zones).filter((zone) => zone.jobs.includes("coverage"))) {
      expect(jobs.flatMap((job) => (job === "tests" ? map.tests : [job]))).toEqual(expect.arrayContaining(needs));
    }
  });

  test("main runs every check", () => {
    expect(listOf(main, "jobs").sort()).toEqual([...checks].sort());
    expect(listOf(main, "codeql").sort()).toEqual(["actions", "javascript-typescript", "rust"]);
    expect(main).toContain("linux-appimage.yml");
  });

  test("CI required waits for every job of a pull request", () => {
    const needs = /ci-required:[\s\S]*?needs: \[(.*)\]/.exec(pullRequest)[1].split(", ");
    expect(needs.sort()).toEqual(jobsOf(pullRequest).filter((job) => job !== "ci-required").sort());
  });

  test("no other workflow starts on a pull request or a push to main", () => {
    const events = (name) => read(name).split("\njobs:\n")[0];
    const names = readdirSync(folder).filter((name) => name.endsWith(".yml"));
    expect(names.filter((name) => /^ {2}pull_request(_target)?:/m.test(events(name)))).toEqual(["pull-request.yml"]);
    expect(names.filter((name) => /^ {4}branches: \[main\]/m.test(events(name))).sort()).toEqual(["main.yml", "pull-request.yml"]);
  });

  test("the fuzzing uses the libraries of the app", () => {
    const fuzz = read("checks.yml").split("\n  fuzz:\n")[1].split("\n  perf:\n")[0];
    expect(fuzz.indexOf("cp src-tauri/Cargo.lock src-tauri/fuzz/Cargo.lock")).toBeGreaterThan(0);
    expect(fuzz.indexOf("cp src-tauri/Cargo.lock")).toBeLessThan(fuzz.indexOf("rust-cache"));
  });

  test("a release waits for every other job before the draft", () => {
    const release = read("release.yml");
    const needs = /\n {2}draft:\n {4}needs: \[(.*)\]/.exec(release)[1].split(", ");
    const later = ["draft", "macos", "macos-attach", "retry-macos", "publish"];
    expect(needs.sort()).toEqual(jobsOf(release).filter((job) => !later.includes(job)).sort());
    expect(release).toMatch(/\n {2}publish:\n {4}needs: \[draft, macos-attach\]/);
  });

  test("the browser image has the version of Playwright", () => {
    const { devDependencies } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    expect(read("checks.yml")).toContain(`mcr.microsoft.com/playwright:v${devDependencies["@playwright/test"]}-`);
  });

  test("most files of the project belong to a zone", () => {
    const files = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8" }).trim().split("\n");
    expect(files.filter((file) => !zonesOf(file).length).sort()).toEqual([".gitattributes", ".github/dependabot.yml", ".gitignore"]);
  });
});
