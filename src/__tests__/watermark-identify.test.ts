// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { dotChip, watermarkSeed, type DotReading } from "../watermark";
import { distinctCopies, identifyCopy, MATCH_THRESHOLD } from "../watermark-identify";
import { CopyRegistry, type CopyRecord } from "../watermark-registry";
import { setUpIdentify, type IdentifyDeps } from "../identify-flow";

const key = new Uint8Array(32).fill(5);

function record(code: string | null, pages = [1, 2, 3], fingerprint = "doc"): CopyRecord {
  return { fingerprint, code, text: `For ${code}`, date: "30/11/2026", pages, file: `${code}.pdf`, madeAt: "2026-11-30T18:00:00.000Z" };
}

async function readingOf(fingerprint: string, page: number, code: string | null, strength = 1): Promise<DotReading> {
  const { copy } = await watermarkSeed(key, fingerprint, page, code);
  const cols = 120, rows = 160, n = cols * rows;
  const cells = Uint32Array.from({ length: n }, (_, i) => i);
  let noise = 12345;
  const weights = Float32Array.from(cells, (c) => {
    noise = (noise * 1103515245 + 12345) >>> 0;
    const random = (noise / 2 ** 32 - 0.5) * 2;
    return (strength * dotChip(copy, c % cols, Math.floor(c / cols)) * 0.3 + random) / Math.sqrt(n);
  });
  return { cols, cells, weights };
}

describe("copy registry", () => {
  function storage() {
    const map = new Map<string, string>();
    return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); } };
  }

  it("keeps each watermarked copy and survives broken data", () => {
    const s = storage();
    const registry = new CopyRegistry(s);
    expect(registry.list()).toEqual([]);
    registry.add(record("AAAAAA"));
    registry.add(record("BBBBBB"));
    expect(registry.list().map((r) => r.code)).toEqual(["AAAAAA", "BBBBBB"]);
    s.map.set("ezreader.watermarkCopies", "{oops");
    expect(registry.list()).toEqual([]);
  });

  it("merges the pages of the same copy saved twice, newest first", () => {
    const merged = distinctCopies([record("AAAAAA", [1]), record("BBBBBB", [1]), record("AAAAAA", [2])]);
    expect(merged.map((r) => [r.code, r.pages])).toEqual([["BBBBBB", [1]], ["AAAAAA", [1, 2]]]);
  });
});

describe("identify a copy", () => {
  it("finds the copy whose code is hidden in the dots", async () => {
    const readings = [await readingOf("doc", 1, "BBBBBB")];
    const match = await identifyCopy(readings, [record("AAAAAA"), record("BBBBBB"), record("CCCCCC")], key);
    expect(match?.record.code).toBe("BBBBBB");
    expect(match?.page).toBe(1);
    expect(match!.score).toBeGreaterThan(MATCH_THRESHOLD);
  });

  it("finds a page that was exported on its own", async () => {
    const readings = [await readingOf("doc", 7, "AAAAAA")];
    const progress = vi.fn();
    const match = await identifyCopy(readings, [record("AAAAAA", [5, 6, 7])], key, progress);
    expect(match?.page).toBe(7);
  });

  it("answers nothing for a document it never watermarked", async () => {
    const readings = [await readingOf("other", 1, "AAAAAA")];
    expect(await identifyCopy(readings, [record("AAAAAA"), record("BBBBBB")], key)).toBeNull();
  });

  it("needs the key that made the copy", async () => {
    const readings = [await readingOf("doc", 1, "AAAAAA")];
    expect(await identifyCopy(readings, [record("AAAAAA")], new Uint8Array(32).fill(6))).toBeNull();
  });
});

describe("identify flow", () => {
  function deps(over: Partial<IdentifyDeps> = {}) {
    const modal = { isOpen: false, open: vi.fn(), set: vi.fn() };
    const d: IdentifyDeps = {
      session: { isOpen: true, materialize: vi.fn(async () => "/tmp/leak.pdf") } as never,
      modal: modal as never,
      messages: { errText: String },
      pageCount: () => 5,
      read: vi.fn(async (_input: string, pages: number[]) => Promise.all(pages.map(() => readingOf("doc", 1, "AAAAAA")))),
      records: () => [record("AAAAAA")],
      key: () => key,
      formatDate: () => "30 Nov 2026, 19:00",
      ...over,
    };
    return { d, modal, open: setUpIdentify(d) };
  }

  it("reads the first three pages and shows the copy found", async () => {
    const { d, modal, open } = deps();
    await open();
    expect(d.read).toHaveBeenCalledWith("/tmp/leak.pdf", [1, 2, 3]);
    const last = modal.set.mock.calls.at(-1)![0];
    expect(last.kind).toBe("found");
    expect(last.match.record.code).toBe("AAAAAA");
    expect(last.madeAt).toBe("30 Nov 2026, 19:00");
  });

  it("says when no copy was ever watermarked here", async () => {
    const { d, modal, open } = deps({ records: () => [] });
    await open();
    expect(modal.set).toHaveBeenCalledWith({ kind: "empty" });
    expect(d.read).not.toHaveBeenCalled();
  });

  it("reports a document it can't read", async () => {
    const { modal, open } = deps({ read: vi.fn(async () => { throw new Error("broken"); }) });
    await open();
    expect(modal.set).toHaveBeenLastCalledWith({ kind: "failed", error: "Error: broken" });
  });
});
