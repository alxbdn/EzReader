// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RecoveredDocument } from "../recovery";
import { offerRecovery } from "../recovery-offer";

function setup(names: string[]) {
  const deps = {
    list: vi.fn(async () => names.map((name) => ({ id: `1-1/${name}`, name: `${name}.pdf` }))),
    restore: vi.fn(async (id: string) => ({ name: id }) as RecoveredDocument),
    discard: vi.fn(async (_id: string) => {}),
    open: vi.fn(async (_copy: RecoveredDocument) => true),
    failed: vi.fn(),
  };
  return deps;
}

const dialog = () => document.querySelector<HTMLElement>(".confirm-dialog");
const press = (label: string) => [...dialog()!.querySelectorAll("button")].find((b) => b.textContent === label)!.click();
const shown = () => vi.waitFor(() => { if (!dialog()) throw new Error("no dialog"); });

afterEach(() => { document.body.replaceChildren(); });

describe("offerRecovery", () => {
  it("stays silent after a normal exit", async () => {
    await offerRecovery("en", setup([]));
    expect(dialog()).toBeNull();
  });

  it("names the documents, restores them all, then drops their copies", async () => {
    const deps = setup(["a", "b"]);
    const done = offerRecovery("en", deps);
    await shown();
    expect(dialog()!.textContent).toContain("a.pdf, b.pdf");
    press("Restore");
    await done;
    expect(deps.open).toHaveBeenCalledTimes(2);
    expect(deps.discard.mock.calls.flat()).toEqual(["1-1/a", "1-1/b"]);
  });

  it("keeps the copy of a document that did not open", async () => {
    const deps = setup(["a", "b", "c"]);
    deps.open.mockResolvedValueOnce(false);
    deps.restore.mockResolvedValueOnce({} as RecoveredDocument).mockRejectedValueOnce(new Error("unreadable"));
    const done = offerRecovery("en", deps);
    await shown();
    press("Restore");
    await done;
    expect(deps.failed).toHaveBeenCalledTimes(1);
    expect(deps.discard.mock.calls.flat()).toEqual(["1-1/c"]);
  });

  it("discards without opening", async () => {
    const deps = setup(["a"]);
    const done = offerRecovery("fr", deps);
    await shown();
    press("Abandonner");
    await done;
    expect(deps.restore).not.toHaveBeenCalled();
    expect(deps.discard).toHaveBeenCalledWith("1-1/a");
  });

  it("asks again next time after Escape", async () => {
    const deps = setup(["a"]);
    const done = offerRecovery("en", deps);
    await shown();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await done;
    expect(deps.restore).not.toHaveBeenCalled();
    expect(deps.discard).not.toHaveBeenCalled();
  });
});
