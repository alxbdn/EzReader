import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReadingPlaces } from "../reading-places";

const stored = new Map<string, string>();

beforeEach(() => {
  stored.clear();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => { stored.set(k, v); },
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("ReadingPlaces", () => {
  it("gives back the last page of each file, and page 1 for an unknown one", () => {
    const places = new ReadingPlaces();
    places.remember("/a.pdf", 12);
    places.remember("/b.pdf", 3);
    places.remember("/a.pdf", 14);
    expect(places.pageOf("/a.pdf")).toBe(14);
    expect(places.pageOf("/b.pdf")).toBe(3);
    expect(places.pageOf("/c.pdf")).toBe(1);
  });

  it("keeps nothing for a file left on page 1", () => {
    const places = new ReadingPlaces();
    places.remember("/a.pdf", 12);
    places.remember("/a.pdf", 1);
    expect([...stored.values()]).toEqual(["[]"]);
  });

  it("forgets the oldest files after 200", () => {
    const places = new ReadingPlaces();
    for (let i = 0; i <= 200; i++) places.remember(`/${i}.pdf`, 2);
    expect(places.pageOf("/0.pdf")).toBe(1);
    expect(places.pageOf("/1.pdf")).toBe(2);
    expect(places.pageOf("/200.pdf")).toBe(2);
  });

  it.each(["not json", "{}", '[["/a.pdf","x"],["/a.pdf",-4],null]'])("starts afresh when the stored list is damaged: %s", (raw) => {
    stored.set("ezreader.pdf.places", raw);
    expect(new ReadingPlaces().pageOf("/a.pdf")).toBe(1);
  });
});
