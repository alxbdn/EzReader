import { appendFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const [frontendJson, backendJson, floorJson = resolve(import.meta.dirname, "..", "coverage-floor.json")] = process.argv.slice(2);
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const floors = read(floorJson);
const frontend = read(frontendJson).total;
const backend = read(backendJson).data[0].totals;
const measured = {
  frontend: Object.fromEntries(Object.keys(floors.frontend).map((k) => [k, frontend[k].pct])),
  backend: Object.fromEntries(Object.keys(floors.backend).map((k) => [k, backend[k].percent])),
};

const names = { frontend: "Frontend (TypeScript)", backend: "Back end (Rust)" };
const rows = Object.entries(floors).flatMap(([part, kinds]) =>
  Object.entries(kinds).map(([kind, floor]) => {
    const value = measured[part][kind];
    const state = !(value >= floor) ? "too low" : value >= floor + 1 ? `raise the floor to ${Math.floor(value)}` : "ok";
    return { part: names[part], kind, value: Number(value).toFixed(2), floor, state };
  }),
);

const table = [
  "## Test coverage",
  "",
  "| Part | Measure | Coverage | Floor | |",
  "|------|---------|----------|-------|---|",
  ...rows.map((r) => `| ${r.part} | ${r.kind} | ${r.value} % | ${r.floor} % | ${r.state} |`),
  "",
].join("\n");
console.log(table);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, table);

const low = rows.filter((r) => r.state === "too low");
for (const r of low) console.error(`${r.part}: ${r.kind} coverage is ${r.value} %, the floor is ${r.floor} %. Add tests for the new code.`);
if (low.length > 0) process.exit(1);
