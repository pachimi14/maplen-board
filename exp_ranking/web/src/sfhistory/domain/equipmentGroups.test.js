import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildEquipmentSets, findSetKeyForItem, levelLowerBound } from "./equipmentGroups.js";

// The committed server list (IMPL_PLAN_SH66 §8) is the realistic 38-item input.
const LIST_URL = new URL("../../../../../server/sf-history/data/sf_history_items.json", import.meta.url);
const ITEMS = JSON.parse(readFileSync(LIST_URL, "utf-8")).items.map((row) => ({
  itemId: row.itemId,
  itemName: row.itemName,
  group: row.group,
}));

describe("levelLowerBound", () => {
  it("reads the lower bound of the band", () => {
    expect(levelLowerBound("RANGE_200_TO_209")).toBe(200);
    expect(levelLowerBound("RANGE_128_TO_137")).toBe(128);
    expect(levelLowerBound("nonsense")).toBe(0);
  });
});

describe("buildEquipmentSets", () => {
  it("makes 9 sets in the planned order with 38 distinct items in total", () => {
    const sets = buildEquipmentSets(ITEMS);
    expect(ITEMS).toHaveLength(38);
    expect(sets.map((s) => s.label)).toEqual([
      "Arcane Umbra",
      "Pitched Boss",
      "AbsoLab",
      "Boss Accessory",
      "Twilight Mark",
      "Root Abyss",
      "Cygnus",
      "Normal",
      "Royal Von Leon",
    ]);
    expect(sets.map((s) => s.items.length)).toEqual([7, 5, 5, 6, 3, 3, 4, 1, 4]);
    const ids = sets.flatMap((s) => s.items.map((i) => i.itemId));
    expect(ids).toHaveLength(38);
    expect(new Set(ids).size).toBe(38);
  });

  it("orders items by level band (high first) then name", () => {
    const sets = buildEquipmentSets(ITEMS);
    const pitched = sets.find((s) => s.setKey === "BOSS_PITCHED_BOSS_SET");
    expect(pitched.items.map((i) => i.itemName)).toEqual([
      "Dreamy Belt",
      "Endless Terror",
      "Berserked",
      "Magic Eyepatch",
      "Source of Suffering",
    ]);
  });

  it("leaves out items whose group is null; all null -> []", () => {
    const mixed = ITEMS.map((it, i) => (i === 0 ? { ...it, group: null } : it));
    const ids = buildEquipmentSets(mixed).flatMap((s) => s.items.map((i) => i.itemId));
    expect(ids).toHaveLength(37);
    expect(ids).not.toContain(ITEMS[0].itemId);
    expect(buildEquipmentSets(ITEMS.map((it) => ({ ...it, group: null })))).toEqual([]);
    expect(buildEquipmentSets([])).toEqual([]);
  });

  it("shows an unknown equipType with spaces instead of hiding it", () => {
    const sets = buildEquipmentSets([
      { itemId: 1, itemName: "X", group: { equipLevelType: "RANGE_210_TO_219", equipType: "BOSS_NEW_THING", equipPartType: "CAP" } },
    ]);
    expect(sets[0].label).toBe("BOSS NEW THING");
  });
});

describe("findSetKeyForItem", () => {
  it("finds the set of an item, null when absent", () => {
    const sets = buildEquipmentSets(ITEMS);
    expect(findSetKeyForItem(sets, 1382265)).toBe("BOSS_ARCANE_UMBRA_SET");
    expect(findSetKeyForItem(sets, -1)).toBeNull();
  });
});
