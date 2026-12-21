// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { AdjustView, changesPage, DEFAULT_CLEAN_OPTIONS, type PageSetting } from "../adjust-view";
import { buildPageAdjustments } from "../page-adjustment";
import { setIpcTransport } from "../tauri-bridge";

describe("Clean Scan Studio", () => {
  beforeEach(() => {
    setIpcTransport(null);
  });

  it("marks clean-mode pages as changed and skips them in crop/warp builders", async () => {
    const cleanSetting: PageSetting = {
      page: 1,
      mode: "clean",
      crop: { l: 0, t: 0, r: 1, b: 1 },
      flipH: false,
      flipV: false,
      quad: [[0, 0], [1, 0], [1, 1], [0, 1]],
      clean: { ...DEFAULT_CLEAN_OPTIONS },
      runOcr: true,
    };
    expect(changesPage(cleanSetting)).toBe(true);

    const fakeDoc = {
      getPage: vi.fn(),
    };
    const res = await buildPageAdjustments(fakeDoc, [cleanSetting]);
    expect(res.crops).toEqual([]);
    expect(res.warps).toEqual([]);
    expect(fakeDoc.getPage).not.toHaveBeenCalled();
  });

  it("renders clean-scan mode controls and updates options across pages", async () => {
    const host = document.createElement("div");
    const onApply = vi.fn<(settings: PageSetting[]) => Promise<boolean>>(async () => true);
    const onClose = vi.fn();
    const view = new AdjustView(host, onApply, onClose);

    const fakePage = {
      rotate: 0,
      getViewport: ({ scale }: { scale: number }) => ({ width: 200 * scale, height: 280 * scale }),
      render: () => ({ promise: Promise.resolve() }),
      cleanup: () => {},
    };
    const fakeDoc = {
      numPages: 2,
      getPage: vi.fn(async () => fakePage),
    } as never;

    setIpcTransport(async (cmd) => {
      if (cmd === "preview_clean_scan") return "iVBORw0KGgo=";
      throw new Error(`unexpected ${cmd}`);
    });

    view.open(fakeDoc, { current: 1, selection: [1, 2], total: 2 }, "clean");
    const bwBtn = host.querySelector<HTMLButtonElement>('[data-clean-mode="bw"]')!;
    const ocrBtn = host.querySelector<HTMLButtonElement>('[data-clean-opt="runOcr"]')!;
    expect(bwBtn).not.toBeNull();
    expect(ocrBtn).not.toBeNull();

    bwBtn.click();
    ocrBtn.click();
    await view.finish();

    expect(onApply).toHaveBeenCalledTimes(1);
    const applied = onApply.mock.calls[0][0];
    expect(applied).toHaveLength(2);
    expect(applied[0].mode).toBe("clean");
    expect(applied[0].clean?.mode).toBe("bw");
    expect(applied[0].runOcr).toBe(true);
    expect(applied[1].clean?.mode).toBe("bw");
    expect(applied[1].runOcr).toBe(true);
  });

  it("explains every Clean Scan mode and option via hover tooltips and translates them", async () => {
    const { getTranslations } = await import("../i18n");
    const host = document.createElement("div");
    const view = new AdjustView(host, async () => true, () => {});
    view.applyTranslations(getTranslations("en"));

    const expected: [string, string][] = [
      ['[data-clean-mode="color"]', "Keep colors and sharp text in a smaller file."],
      ['[data-clean-mode="gray"]', "Change the page to shades of gray."],
      ['[data-clean-mode="bw"]', "Change the page to black and white only."],
      ['[data-clean-opt="deskew"]', "Rotate tilted pages so text lines are straight."],
      ['[data-clean-opt="whiten"]', "Make dark or yellow paper white and remove shadows."],
      ['[data-clean-opt="removeBorders"]', "Remove dark scanner edges around the page."],
      ['[data-clean-opt="despeckle"]', "Remove small dust dots from the scan."],
      ['[data-clean-opt="runOcr"]', "Add searchable text to the cleaned pages."],
    ];
    for (const [selector, tip] of expected) {
      const btn = host.querySelector<HTMLButtonElement>(selector)!;
      expect(btn.title).toBe(tip);
    }

    view.applyTranslations(getTranslations("fr"));
    expect(host.querySelector<HTMLButtonElement>('[data-clean-mode="color"]')!.title).toContain("couleurs");
    expect(host.querySelector<HTMLButtonElement>('[data-clean-opt="despeckle"]')!.title).toContain("poussière");
  });
});
