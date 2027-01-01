// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { dotCenter, hueAt, inkWeight, luma, newCopyCode, pageWave, rasterDots, recipientCode, seededRandom, watermarkGeometry, watermarkPhrase, watermarkSeed, WATERMARK_MAX_CHARS, type DotGrid } from "../watermark";
import { watermarkKey, watermarkedImagePaths, watermarkedName } from "../copy-tracking";
import { WatermarkModal, watermarkPages } from "../watermark-modal";

describe("watermark text", () => {
  it("joins text, code and date in capitals, with a separator to repeat on", () => {
    expect(watermarkPhrase({ text: "  Pour la  location ", code: "7K2Q9F", date: "26/11/2026" }))
      .toBe("POUR LA LOCATION • 7K2Q9F • 26/11/2026 •");
    expect(watermarkPhrase({ text: "Pour la location", code: null, date: null })).toBe("POUR LA LOCATION •");
  });

  it("makes six-character codes without look-alike letters", () => {
    const code = newCopyCode((n) => new Uint8Array(n).map((_, i) => i * 40));
    expect(code).toMatch(/^[2-9A-HJ-KM-NP-Z]{6}$/);
    expect(newCopyCode()).toHaveLength(6);
    let call = 0;
    const skewed = (n: number) => new Uint8Array(n).fill(call++ === 0 ? 255 : 0);
    expect(newCopyCode(skewed)).toBe("222222");
  });

  it("gives a recipient one code, however the address is typed, that needs the key", async () => {
    const key = new Uint8Array(32).fill(7);
    const code = await recipientCode(key, "contact@bank.example");
    expect(code).toMatch(/^[2-9A-HJ-KM-NP-Z]{6}$/);
    expect(await recipientCode(key, "  Contact@Bank.example ")).toBe(code);
    expect(await recipientCode(key, "other@bank.example")).not.toBe(code);
    expect(await recipientCode(new Uint8Array(32).fill(8), "contact@bank.example")).not.toBe(code);
  });

  it("fits the longest text with its code and date in the width of a page", () => {
    const phrase = watermarkPhrase({ text: "W".repeat(WATERMARK_MAX_CHARS), code: "7K2Q9F", date: "26/11/2026" });
    expect(phrase.length * watermarkGeometry(1000).fontSize * 0.65).toBeLessThan(1000);
  });

  it("keeps the dots where the copies already sent have them", () => {
    expect(watermarkGeometry(3220).dotStep).toBe(10);
    expect(watermarkGeometry(3220).dotRadius).toBeCloseTo(4.4);
  });

  it("scales with the page so the preview matches the saved file", () => {
    const small = watermarkGeometry(250);
    const big = watermarkGeometry(1000);
    expect(big.fontSize / small.fontSize).toBeCloseTo(4);
    expect(big.dotStep / small.dotStep).toBeCloseTo(4);
  });

  it("names the copy after the original", () => {
    expect(watermarkedName("C:\\docs\\ID card.pdf", "watermarked")).toBe("C:\\docs\\ID card-watermarked.pdf");
    expect(watermarkedName("/home/a/scan", "filigrane")).toBe("/home/a/scan-filigrane.pdf");
  });
});

describe("watermark dialog", () => {
  function modal(): WatermarkModal {
    document.body.innerHTML = "";
    vi.stubGlobal("requestAnimationFrame", () => 0);
    const m = new WatermarkModal();
    m.open(() => new Promise(() => {}), "26/11/2026");
    return m;
  }

  it("waits for a text, with today's date and a code switched on", () => {
    const m = modal();
    const text = m.box.querySelector<HTMLInputElement>(".wm-text")!;
    expect(m.okBtn.disabled).toBe(true);
    expect(text.placeholder).toBe(`Bank ${new Date().getFullYear()}`);
    text.value = "Bank 2026";
    text.dispatchEvent(new Event("input"));
    expect(m.okBtn.disabled).toBe(false);
    expect(m.box.querySelector(".wm-count")!.textContent).toBe("9/24");
    const o = m.options();
    expect(o.text).toBe("Bank 2026");
    expect(o.recipient).toBeNull();
    expect(o.date).toBe("26/11/2026");
    expect(o.code).toMatch(/^[A-Z0-9]{6}$/);
    expect(o.opacity).toBeCloseTo(0.2);
    expect(m.box.querySelector(".wm-code")!.textContent).toBe(o.code);
    expect(o.format).toBe("pdf");
    m.box.querySelector<HTMLButtonElement>("[data-format=jpeg]")!.click();
    expect(m.options().format).toBe("jpeg");
    expect(m.box.querySelector("[data-format=jpeg]")!.classList.contains("active")).toBe(true);
  });

  it("leaves out what is unchecked and blocks an empty text", () => {
    const m = modal();
    const boxes = m.box.querySelectorAll<HTMLInputElement>("input[type=checkbox]");
    boxes.forEach((b) => { b.checked = false; b.dispatchEvent(new Event("change")); });
    expect(m.options().date).toBeNull();
    expect(m.options().code).toBeNull();
    const text = m.box.querySelector<HTMLInputElement>(".wm-text")!;
    text.value = "   ";
    text.dispatchEvent(new Event("input"));
    expect(m.okBtn.disabled).toBe(true);
  });
});

describe("watermark recipient", () => {
  it("takes the code of the recipient and goes back to its own code without one", async () => {
    document.body.innerHTML = "";
    vi.stubGlobal("requestAnimationFrame", () => 0);
    const m = new WatermarkModal();
    m.open(() => new Promise(() => {}), "26/11/2026", undefined, null, async (who) => (who === "a@b.example" ? "AAAAAA" : "BBBBBB"));
    const own = m.options().code;
    const field = m.box.querySelector<HTMLInputElement>(".wm-recipient")!;
    const type = (value: string) => { field.value = value; field.dispatchEvent(new Event("input")); };
    type("a@b");
    type("a@b.example");
    expect(m.okBtn.disabled).toBe(true);
    await vi.waitFor(() => expect(m.options().code).toBe("AAAAAA"));
    expect(m.options().recipient).toBe("a@b.example");
    expect(m.box.querySelector(".wm-code")!.textContent).toBe("AAAAAA");
    type("");
    expect(m.options()).toMatchObject({ code: own, recipient: null });
  });

  it("closes before it identifies the open document", () => {
    document.body.innerHTML = "";
    vi.stubGlobal("requestAnimationFrame", () => 0);
    const m = new WatermarkModal();
    const identify = vi.fn(() => expect(m.isOpen).toBe(false));
    m.onIdentify(identify);
    m.open(() => new Promise(() => {}), "26/11/2026");
    m.box.querySelector<HTMLButtonElement>(".wm-identify")!.click();
    expect(identify).toHaveBeenCalledOnce();
  });
});

describe("watermark pages and dots", () => {
  it("lists the pages of each choice", () => {
    expect(watermarkPages("all", "", 2, 4)).toEqual([1, 2, 3, 4]);
    expect(watermarkPages("this", "", 2, 4)).toEqual([2]);
    expect(watermarkPages("pick", "1, 3-4", 2, 4)).toEqual([1, 3, 4]);
    expect(watermarkPages("pick", "", 2, 4)).toBeNull();
    expect(watermarkPages("pick", "7", 2, 4)).toBeNull();
  });

  it("tints with deep colours on light paper and bright ones on dark paper", () => {
    for (let t = 0; t < 1; t += 0.1) {
      expect(luma(...hueAt(false, t))).toBeLessThan(0.4);
      expect(luma(...hueAt(true, t))).toBeGreaterThan(0.65);
    }
  });

  it("finds ink against the paper around it", () => {
    expect(inkWeight(0.95, 0.97)).toBe(0);
    expect(inkWeight(0.1, 0.95)).toBe(1);
    expect(inkWeight(0.92, 0.12)).toBe(1);
  });
});

describe("watermark seed and dots", () => {
  const key = new Uint8Array(32).fill(7);

  it("lays out every copy of a page the same way and changes only the hidden code", async () => {
    const a = await watermarkSeed(key, "doc", 1, "AAAAAA");
    const b = await watermarkSeed(key, "doc", 1, "BBBBBB");
    const again = await watermarkSeed(key, "doc", 1, "AAAAAA");
    expect([...a.layout]).toEqual([...b.layout]);
    expect([...a.copy]).not.toEqual([...b.copy]);
    expect([...again.copy]).toEqual([...a.copy]);
    expect(a.layout).toHaveLength(8);
  });

  it("can't be guessed without the key, and differs from page to page", async () => {
    const mine = await watermarkSeed(key, "doc", 1, null);
    const other = await watermarkSeed(new Uint8Array(32).fill(8), "doc", 1, null);
    const next = await watermarkSeed(key, "doc", 2, null);
    expect([...mine.layout]).not.toEqual([...other.layout]);
    expect([...mine.layout]).not.toEqual([...next.layout]);
  });

  it("draws the same numbers from the same seed", () => {
    const words = new Uint32Array([1, 2, 3, 4]);
    const a = seededRandom(words), b = seededRandom(words);
    const run = Array.from({ length: 5 }, () => a());
    expect(Array.from({ length: 5 }, () => b())).toEqual(run);
    expect(run.every((x) => x >= 0 && x < 1)).toBe(true);
  });

  it("scatters the dots off a grid but keeps them in their cell", async () => {
    const seed = await watermarkSeed(key, "doc", 1, "AAAAAA");
    const grid: DotGrid = { step: 10, radius: 4, layout: seed.layout, copy: seed.copy };
    const offsets = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const [x, y] = dotCenter(grid, i, 3);
      expect(Math.abs(x - (i + 0.5) * 10)).toBeLessThanOrEqual(2.01);
      expect(Math.abs(y - 35)).toBeLessThanOrEqual(2.01);
      offsets.add(`${Math.round(x - i * 10)},${Math.round(y)}`);
    }
    expect(offsets.size).toBeGreaterThan(5);
    const [x, y] = dotCenter(grid, 4, 4);
    const dots = rasterDots(grid, 100, 100);
    expect(dots[Math.floor(y) * 100 + Math.floor(x)]).toBe(255);
    expect(dots.filter((v) => v === 0).length).toBeGreaterThan(2000);
  });

  it("hides the copy code in the dot sizes without moving the dots", async () => {
    const a = await watermarkSeed(key, "doc", 1, "AAAAAA");
    const b = await watermarkSeed(key, "doc", 1, "BBBBBB");
    const ga: DotGrid = { step: 10, radius: 4, layout: a.layout, copy: a.copy };
    const gb: DotGrid = { step: 10, radius: 4, layout: b.layout, copy: b.copy };
    let differ = 0;
    for (let i = 0; i < 50; i++) {
      const [ax, ay, ar] = dotCenter(ga, i, i);
      const [bx, by, br] = dotCenter(gb, i, i);
      expect([ax, ay]).toEqual([bx, by]);
      if (Math.abs(ar - br) > 0.5) differ++;
    }
    expect(differ).toBeGreaterThan(10);
  });

  it("never repeats the same wave along a line", () => {
    const wave = pageWave({ amplitude: 10, wavelength: 300 }, 2000, seededRandom(new Uint32Array([9, 8, 7, 6])));
    const gaps = [300, 600, 900, 1200].map((p) => Math.abs(wave(100 + p, 0) - wave(100, 0)) + Math.abs(wave(250 + p, 0) - wave(250, 0)));
    expect(Math.max(...gaps)).toBeGreaterThan(1);
    expect(Math.abs(wave(100, 0) - wave(100, 5))).toBeLessThan(1);
  });
});

describe("watermark key", () => {
  it("makes a secret key once and keeps it", () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } };
    const first = watermarkKey(storage);
    expect(first).toHaveLength(32);
    expect([...watermarkKey(storage)]).toEqual([...first]);
    store.set("ezreader.watermarkKey", "broken");
    expect([...watermarkKey(storage)]).not.toEqual([...first]);
  });
});

describe("watermark dialog pages", () => {
  it("offers all pages, this one or a typed list, and blocks an unreadable list", () => {
    document.body.innerHTML = "";
    vi.stubGlobal("requestAnimationFrame", () => 0);
    const m = new WatermarkModal();
    m.open(() => new Promise(() => {}), "26/11/2026", { current: 3, total: 5 });
    m.box.querySelector<HTMLInputElement>(".wm-text")!.value = "Bank 2026";
    expect(m.options().pages).toEqual([1, 2, 3, 4, 5]);
    m.box.querySelector<HTMLButtonElement>("[data-pages=this]")!.click();
    expect(m.options().pages).toEqual([3]);
    m.box.querySelector<HTMLButtonElement>("[data-pages=pick]")!.click();
    const input = m.box.querySelector<HTMLInputElement>(".wm-page-input")!;
    input.value = "2-9";
    input.dispatchEvent(new Event("input"));
    expect(m.okBtn.disabled).toBe(true);
    input.value = "2, 4";
    input.dispatchEvent(new Event("input"));
    expect(m.okBtn.disabled).toBe(false);
    expect(m.options().pages).toEqual([2, 4]);
  });

  it("names the pictures after the watermarked copy, in a Windows folder too", () => {
    expect(watermarkedImagePaths("C:\\out", "C:\\docs\\ID card.pdf", "filigrane", [2, 10], 12))
      .toEqual(["C:\\out\\ID card-filigrane-p02.jpg", "C:\\out\\ID card-filigrane-p10.jpg"]);
  });
});
