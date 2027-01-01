// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { dotChip, watermarkSeed, type DotReading } from "../watermark";
import {
  CopyLedger,
  distinctCopies,
  identifyCopy,
  MATCH_THRESHOLD,
  pagesLeftToRead,
  setUpCopyTracking,
  type CopyRecord,
  type CopyTrackingDeps,
  type LedgerStorage,
} from "../copy-tracking";
import type { IdentifyState } from "../identify-modal";
import type { WatermarkRequest } from "../watermark-modal";

const fixedKey = new Uint8Array(32).fill(5);

function memoryStorage(): LedgerStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
  };
}

function record(code: string | null, pages = [1, 2, 3], fingerprint = "doc"): CopyRecord {
  return { fingerprint, code, text: `For ${code}`, date: "30/11/2026", pages, file: `${code}.pdf`, madeAt: "2026-11-30T18:00:00.000Z" };
}

async function readingOf(key: Uint8Array, fingerprint: string, page: number, code: string | null, strength = 1): Promise<DotReading> {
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

describe("CopyLedger", () => {
  it("keeps one paired key and copy list and survives broken storage", () => {
    const s = memoryStorage();
    const ledger = new CopyLedger(s);
    const k1 = ledger.key();
    expect(k1).toHaveLength(32);
    expect(ledger.key()).toEqual(k1);
    expect(ledger.list()).toEqual([]);
    ledger.add(record("AAAAAA"));
    ledger.add(record("BBBBBB"));
    expect(ledger.list().map((r) => r.code)).toEqual(["AAAAAA", "BBBBBB"]);
    s.map.set("ezreader.watermarkCopies", "{oops");
    expect(ledger.list()).toEqual([]);
  });

  it("merges the pages of the same copy saved twice, newest first", () => {
    const merged = distinctCopies([record("AAAAAA", [1]), record("BBBBBB", [1]), record("AAAAAA", [2])]);
    expect(merged.map((r) => [r.code, r.pages])).toEqual([["BBBBBB", [1]], ["AAAAAA", [1, 2]]]);
  });
});

describe("identifyCopy", () => {
  it("finds the copy whose code is hidden in the dots", async () => {
    const readings = [await readingOf(fixedKey, "doc", 1, "BBBBBB")];
    const match = await identifyCopy(readings, [record("AAAAAA"), record("BBBBBB"), record("CCCCCC")], fixedKey);
    expect(match?.record.code).toBe("BBBBBB");
    expect(match?.page).toBe(1);
    expect(match!.score).toBeGreaterThan(MATCH_THRESHOLD);
  });

  it("finds a page that was exported on its own", async () => {
    const readings = [await readingOf(fixedKey, "doc", 7, "AAAAAA")];
    const progress = vi.fn();
    const match = await identifyCopy(readings, [record("AAAAAA", [5, 6, 7])], fixedKey, progress);
    expect(match?.page).toBe(7);
  });

  it("answers nothing for a document it never watermarked or under another key", async () => {
    const readings = [await readingOf(fixedKey, "other", 1, "AAAAAA")];
    expect(await identifyCopy(readings, [record("AAAAAA"), record("BBBBBB")], fixedKey)).toBeNull();
    const docReadings = [await readingOf(fixedKey, "doc", 1, "AAAAAA")];
    expect(await identifyCopy(docReadings, [record("AAAAAA")], new Uint8Array(32).fill(6))).toBeNull();
  });
});

describe("setUpCopyTracking", () => {
  function setup(over: Partial<CopyTrackingDeps> = {}) {
    const storage = memoryStorage();
    let confirm: ((o: WatermarkRequest) => void | Promise<void>) | null = null;
    const identifyStates: IdentifyState[] = [];
    const watermarkModal: CopyTrackingDeps["watermarkModal"] = {
      isOpen: false,
      open: vi.fn(),
      close: vi.fn(),
      startRunning: vi.fn(),
      setProgress: vi.fn(),
      finishRunning: vi.fn(),
      onConfirm: (h) => { confirm = h; },
      onIdentify: vi.fn(),
    };
    const identifyModal: CopyTrackingDeps["identifyModal"] = {
      isOpen: false,
      open: vi.fn(),
      set: vi.fn((state) => { identifyStates.push(state); }),
    };
    const backend: CopyTrackingDeps["backend"] = {
      savePdfDialog: vi.fn(async (s: string) => s),
      pickDirectory: vi.fn(async () => "/out"),
      existingFiles: vi.fn(async () => []),
      writeImageFile: vi.fn(async () => {}),
    };
    const pdf: CopyTrackingDeps["pdf"] = {
      renderPreview: vi.fn(async () => document.createElement("canvas")),
      renderWatermarkedPages: vi.fn(async () => []),
      renderWatermarkedImages: vi.fn(async (_i, _draw, write, _dpi, _prog, pages) => {
        for (const p of pages) await write(p, `jpeg${p}`);
      }),
      watermarkPages: vi.fn(async () => {}),
      fingerprint: vi.fn(async () => "doc-fp"),
      readDots: vi.fn(async () => []),
    };
    const deps: CopyTrackingDeps = {
      session: { isOpen: true, sourcePath: "/d/id.pdf", materialize: vi.fn(async () => "/tmp/current.pdf") },
      watermarkModal,
      identifyModal,
      refuse: () => false,
      messages: {
        msg: (k, v) => (k === "msgWmFileSuffix" ? "watermarked" : `${k}:${v?.name ?? v?.err ?? ""}`),
        errText: String,
      },
      ui: { notify: vi.fn(), ask: vi.fn(async () => true) },
      backend,
      pdf,
      storage,
      now: () => new Date("2026-11-30T18:00:00.000Z"),
      today: () => "26/11/2026",
      formatDate: () => "30 Nov 2026, 19:00",
      pages: () => ({ current: 2, total: 5 }),
      ...over,
    };
    const flows = setUpCopyTracking(deps);
    return { deps, storage, watermarkModal, identifyModal, identifyStates, backend, pdf, flows, confirm: () => confirm! };
  }

  it("watermarks a copy and identifies it back through the shared key and ledger", async () => {
    const { deps, storage, pdf, watermarkModal, identifyStates, flows, confirm } = setup();
    await flows.openWatermark();
    await confirm()({ text: "For Alice", date: "26/11/2026", code: "ABCDEF", recipient: "alice@bank.example", opacity: 0.6, pages: [1, 2], format: "pdf" });

    expect(deps.backend.savePdfDialog).toHaveBeenCalledWith("/d/id-watermarked.pdf");
    expect(pdf.watermarkPages).toHaveBeenCalledWith("/tmp/current.pdf", "/d/id-watermarked.pdf", []);
    expect(watermarkModal.close).toHaveBeenCalled();

    const key = new CopyLedger(storage).key();
    vi.mocked(pdf.readDots).mockResolvedValueOnce([await readingOf(key, "doc-fp", 2, "ABCDEF")]);

    await flows.openIdentify();
    expect(pdf.readDots).toHaveBeenCalledWith("/tmp/current.pdf", [1, 2, 3]);
    const last = identifyStates.at(-1)!;
    expect(last.kind).toBe("found");
    if (last.kind === "found") {
      expect(last.match.record.text).toBe("For Alice");
      expect(last.match.record.code).toBe("ABCDEF");
      expect(last.match.record.recipient).toBe("alice@bank.example");
      expect(last.match.page).toBe(2);
      expect(last.madeAt).toBe("30 Nov 2026, 19:00");
    }
  });

  it("reads a later page when only that page has a watermark", async () => {
    const { storage, pdf, identifyStates, flows } = setup({ pages: () => ({ current: 1, total: 12 }) });
    const ledger = new CopyLedger(storage);
    ledger.add(record("AAAAAA", [10], "doc-fp"));
    ledger.add(record("BBBBBB", [10, 11], "doc-fp"));
    const blank = await readingOf(ledger.key(), "blank", 1, null);
    vi.mocked(pdf.readDots).mockResolvedValueOnce([blank, blank, blank]);
    vi.mocked(pdf.readDots).mockResolvedValueOnce([await readingOf(ledger.key(), "doc-fp", 10, "AAAAAA")]);
    await flows.openIdentify();
    expect(pdf.readDots).toHaveBeenLastCalledWith("/tmp/current.pdf", [10]);
    const last = identifyStates.at(-1)!;
    expect(last.kind === "found" && [last.match.record.code, last.match.page]).toEqual(["AAAAAA", 10]);
  });

  it("reads one page of each copy, and only the pages of the document", () => {
    const copies = [record("AAAAAA", [2, 9]), record("BBBBBB", [7, 8]), record("CCCCCC", [8]), record("DDDDDD", [7]), record("EEEEEE", [40])];
    expect(pagesLeftToRead(copies, [1, 2, 3], 12)).toEqual([7, 8]);
  });

  it("exports one JPEG per page and asks before replacing existing files", async () => {
    const { deps, backend, pdf, flows, confirm } = setup();
    await flows.openWatermark();
    await confirm()({ text: "x", date: null, code: null, recipient: null, opacity: 1, pages: [1, 3], format: "jpeg" });
    expect(backend.savePdfDialog).not.toHaveBeenCalled();
    expect(backend.writeImageFile).toHaveBeenCalledWith("/out/id-watermarked-p01.jpg", "jpeg1");
    expect(backend.writeImageFile).toHaveBeenCalledWith("/out/id-watermarked-p03.jpg", "jpeg3");

    vi.mocked(backend.existingFiles).mockResolvedValueOnce(["/out/id-watermarked-p01.jpg"]);
    vi.mocked(deps.ui.ask).mockResolvedValueOnce(false);
    vi.mocked(pdf.renderWatermarkedImages).mockClear();
    await flows.openWatermark();
    await confirm()({ text: "x", date: null, code: null, recipient: null, opacity: 1, pages: [1], format: "jpeg" });
    expect(deps.ui.ask).toHaveBeenCalled();
    expect(pdf.renderWatermarkedImages).not.toHaveBeenCalled();
  });

  it("handles empty ledger, read failures, burn failures, and protected documents", async () => {
    const { deps, pdf, watermarkModal, identifyStates, flows, confirm } = setup();
    await flows.openIdentify();
    expect(identifyStates).toEqual([{ kind: "empty" }]);
    expect(pdf.readDots).not.toHaveBeenCalled();

    vi.mocked(pdf.watermarkPages).mockRejectedValueOnce(new Error("disk full"));
    await flows.openWatermark();
    await confirm()({ text: "x", date: null, code: null, recipient: null, opacity: 1, pages: [1], format: "pdf" });
    expect(watermarkModal.close).not.toHaveBeenCalled();
    expect(deps.ui.notify).toHaveBeenCalledWith("msgWatermarkFailed:Error: disk full", true);

    const locked = setup({ refuse: () => true });
    await locked.flows.openWatermark();
    expect(locked.watermarkModal.open).not.toHaveBeenCalled();

    const broken = setup();
    new CopyLedger(broken.storage).add(record("AAAAAA"));
    vi.mocked(broken.pdf.readDots).mockRejectedValueOnce(new Error("broken"));
    await broken.flows.openIdentify();
    expect(broken.identifyStates.at(-1)).toEqual({ kind: "failed", error: "Error: broken" });
  });
});
