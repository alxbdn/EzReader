import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RECOVERY_DELAY_MS, RecoveryKeeper, type RecoveryCopy, type RecoveryState } from "../recovery";

const state = { page: 1 } as RecoveryState;
const copyOf = (key: string, base: string): RecoveryCopy => ({ key, base, name: "report.pdf", savePath: "/docs/report.pdf", state });

function setup() {
  let current: RecoveryCopy | "busy" | null = copyOf("a", "/docs/report.pdf");
  const log: string[] = [];
  const port = {
    saveRecovery: vi.fn(async (key: string, base: string | null) => { log.push(`save ${key} ${base ?? "same pdf"}`); }),
    clearRecovery: vi.fn(async (key: string) => { log.push(`clear ${key}`); }),
  };
  const keeper = new RecoveryKeeper(port, () => current);
  return { keeper, port, log, show: (copy: RecoveryCopy | "busy" | null) => { current = copy; } };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("RecoveryKeeper", () => {
  it("writes once per delay while changes keep coming", async () => {
    const { keeper, log } = setup();
    for (let i = 0; i < 5; i++) {
      keeper.changed();
      await vi.advanceTimersByTimeAsync(RECOVERY_DELAY_MS / 2);
    }
    expect(log).toEqual(["save a /docs/report.pdf", "save a same pdf"]);
  });

  it("sends the PDF again when its pages changed", async () => {
    const { keeper, log, show } = setup();
    keeper.changed();
    await keeper.flush();
    show(copyOf("a", "/tmp/turned.pdf"));
    keeper.changed();
    await keeper.flush();
    expect(log).toEqual(["save a /docs/report.pdf", "save a /tmp/turned.pdf"]);
  });

  it("waits for a page change to finish", async () => {
    const { keeper, log, show } = setup();
    show("busy");
    keeper.changed();
    await vi.advanceTimersByTimeAsync(RECOVERY_DELAY_MS);
    expect(log).toEqual([]);
    show(copyOf("a", "/tmp/turned.pdf"));
    await vi.advanceTimersByTimeAsync(RECOVERY_DELAY_MS);
    expect(log).toEqual(["save a /tmp/turned.pdf"]);
  });

  it("forgets a saved document, even while its copy is being written", async () => {
    const { keeper, log } = setup();
    keeper.changed();
    void keeper.flush();
    keeper.changed();
    keeper.forget("a");
    await vi.advanceTimersByTimeAsync(RECOVERY_DELAY_MS * 2);
    expect(log).toEqual(["save a /docs/report.pdf", "clear a"]);
    expect(keeper.holds("a")).toBe(false);
  });

  it("has nothing to clear for a document that never changed", async () => {
    const { keeper, log } = setup();
    keeper.forget("a");
    await keeper.forgetAll();
    expect(log).toEqual([]);
  });

  it("clears every copy when the window closes", async () => {
    const { keeper, log, show } = setup();
    keeper.changed();
    void keeper.flush();
    show(copyOf("b", "/docs/b.pdf"));
    keeper.changed();
    void keeper.flush();
    await keeper.forgetAll();
    expect(log.slice(2)).toEqual(["clear a", "clear b"]);
  });

  it("does not count a copy that could not be written, and tries the whole PDF again", async () => {
    const { keeper, port, log } = setup();
    port.saveRecovery.mockRejectedValueOnce(new Error("disk full"));
    keeper.changed();
    await keeper.flush();
    expect(keeper.holds("a")).toBe(false);
    keeper.changed();
    await keeper.flush();
    expect(keeper.holds("a")).toBe(true);
    port.saveRecovery.mockRejectedValueOnce(new Error("disk full"));
    keeper.changed();
    await keeper.flush();
    keeper.changed();
    await keeper.flush();
    expect(log).toEqual(["save a /docs/report.pdf", "save a /docs/report.pdf"]);
  });

  it("writes nothing when there is nothing to recover", async () => {
    const { keeper, log, show } = setup();
    show(null);
    keeper.changed();
    await keeper.flush();
    expect(log).toEqual([]);
  });
});
