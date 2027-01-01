import { appendFileSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const map = JSON.parse(readFileSync(join(root, ".github", "ci-paths.json"), "utf8"));

const matches = (file, path) =>
  path.endsWith("/") ? file.startsWith(path) : path.startsWith("*") ? file.endsWith(path.slice(1)) : file === path;

export function zonesOf(file, { zones } = map) {
  return Object.keys(zones).filter((name) => zones[name].paths.some((path) => matches(file, path)));
}

export function plan(files, rules = map) {
  const chosen = new Set();
  for (const file of files) {
    const zones = zonesOf(file, rules);
    for (const job of zones.length ? zones.flatMap((name) => rules.zones[name].jobs) : ["tests"]) {
      for (const one of job === "tests" ? rules.tests : [job]) chosen.add(one);
    }
  }
  const all = [...chosen].sort();
  return {
    jobs: all.filter((job) => !job.startsWith("codeql:")),
    codeql: all.filter((job) => job.startsWith("codeql:")).map((job) => job.slice("codeql:".length)),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = readFileSync(0, "utf8").split("\n").map((line) => line.trim()).filter(Boolean);
  const { jobs, codeql } = plan(files.length ? files : ["?"]);
  for (const file of files) console.log(`${file}: ${zonesOf(file).join(", ") || "unknown, every test runs"}`);
  const output = `jobs=${JSON.stringify(jobs)}\ncodeql=${JSON.stringify(codeql)}\n`;
  console.log(output);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, output);
}
