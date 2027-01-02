import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "..");
let dir;

beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "ui-coverage-")); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const line = (n) => ({ start: { line: n, column: 0 }, end: { line: n, column: null } });
const file = (path, hits) => ({
  [path]: {
    path,
    statementMap: Object.fromEntries(hits.map((_, i) => [i, line(i + 1)])),
    s: Object.fromEntries(hits.map((n, i) => [i, n])),
    fnMap: {}, f: {}, branchMap: {}, b: {},
  },
});

function total(unit, ...parts) {
  const write = (name, data) => {
    const path = join(dir, name);
    writeFileSync(path, JSON.stringify(data));
    return path;
  };
  const out = join(dir, "total.json");
  const run = spawnSync(process.execPath, [join(root, "tests/ui/merge.mjs"), "total", out, write("unit.json", unit), ...parts.map((part, i) => write(`part-${i}.json`, part))], { encoding: "utf8" });
  return { ...run, lines: run.status === 0 ? JSON.parse(readFileSync(out, "utf8")).total.lines : null };
}

describe("coverage of the interface", () => {
  it("adds the parts of the browser tests to the unit tests of another system", () => {
    const unit = { ...file("D:\\a\\EzReader\\EzReader\\src\\pages\\grid.ts", [1, 0, 0, 0]), ...file("D:\\a\\EzReader\\EzReader\\src\\main.ts", []) };
    const { lines } = total(unit, file("src/pages/grid.ts", [0, 2, 0, 0]), { ...file("src/pages/grid.ts", [0, 1, 1, 0]), ...file("src/main.ts", [1]) });
    expect(lines).toMatchObject({ covered: 4, total: 5 });
  });

  it("leaves out a file that the unit tests do not count", () => {
    expect(total(file("/home/me/src/a.ts", [1]), file("src/other.ts", [0])).lines).toMatchObject({ covered: 1, total: 1 });
  });

  it("refuses to give a total without the browser tests", () => {
    expect(total(file("/home/me/src/a.ts", [1])).status).not.toBe(0);
  });
});
