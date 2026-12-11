import { describe, expect, it } from "vitest";
import { reconcilePremiumPick } from "./premiumPick.js";

describe("reconcilePremiumPick", () => {
  const pickA = { key: "A", lower: 4, upper: 4 };
  it("keeps a pick while the key is unchanged", () => {
    expect(reconcilePremiumPick(pickA, "A")).toBe(pickA);
  });
  it("A -> B drops the pick, and coming back to A does not resurrect it", () => {
    let pick = reconcilePremiumPick(pickA, "B");
    expect(pick).toBeNull();
    pick = reconcilePremiumPick(pick, "A");
    expect(pick).toBeNull();
  });
  it("key becoming null (e.g. prices reloading) drops the pick", () => {
    expect(reconcilePremiumPick(pickA, null)).toBeNull();
  });
});
