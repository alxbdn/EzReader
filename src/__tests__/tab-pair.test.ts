import { describe, expect, it } from "vitest";
import { TabPair } from "../tab-pair";

describe("TabPair", () => {
  it("gives each member the other one as its partner", () => {
    const pair = new TabPair();
    pair.set(1, 2);
    expect(pair.partnerOf(1)).toBe(2);
    expect(pair.partnerOf(2)).toBe(1);
    expect(pair.partnerOf(3)).toBeNull();
    expect(pair.partnerOf(null)).toBeNull();
  });

  it("does not pair a tab with itself", () => {
    const pair = new TabPair();
    pair.set(4, 4);
    expect(pair.members).toBeNull();
  });

  it("ends when one of its tabs closes", () => {
    const pair = new TabPair();
    pair.set(1, 2);
    pair.keepOnly([1, 2, 3]);
    expect(pair.members).toEqual([1, 2]);
    pair.keepOnly([1, 3]);
    expect(pair.members).toBeNull();
  });

  it("knows its members", () => {
    const pair = new TabPair();
    pair.set(5, 7);
    expect(pair.has(5)).toBe(true);
    expect(pair.has(6)).toBe(false);
    pair.clear();
    expect(pair.has(5)).toBe(false);
  });
});
