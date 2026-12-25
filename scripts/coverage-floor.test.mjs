import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "..");
let dir;

beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "coverage-floor-")); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function check(lines, floor = 80) {
  const write = (name, data) => {
    const path = join(dir, name);
    writeFileSync(path, JSON.stringify(data));
    return path;
  };
  return spawnSync(process.execPath, [
    join(root, "scripts", "coverage-floor.mjs"),
    write("frontend.json", { total: { lines: { pct: lines } } }),
    write("backend.json", { data: [{ totals: { lines: { percent: 85 } } }] }),
    write("floor.json", { frontend: { lines: floor }, backend: { lines: 85 } }),
  ], { encoding: "utf8", env: { ...process.env, GITHUB_STEP_SUMMARY: "" } });
}

describe("coverage floor", () => {
  it("accepts coverage at the floor", () => {
    expect(check(80).status).toBe(0);
  });

  it("refuses coverage below the floor and names the measure", () => {
    const run = check(79.99);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("Frontend (TypeScript): lines coverage is 79.99 %, the floor is 80 %");
  });

  it("says when the floor can go up", () => {
    const run = check(83.4);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("raise the floor to 83");
  });

  it("refuses a report without the measure", () => {
    expect(check(Number.NaN).status).toBe(1);
  });

  it("has a floor for both parts of the app", () => {
    const floors = JSON.parse(readFileSync(join(root, "coverage-floor.json"), "utf8"));
    expect(floors.frontend.lines).toBeGreaterThanOrEqual(80);
    expect(floors.backend.lines).toBeGreaterThanOrEqual(80);
  });
});
