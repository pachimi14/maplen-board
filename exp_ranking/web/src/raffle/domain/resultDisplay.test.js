import { describe, expect, it } from "vitest";
import { SEASON_TIER_TABLES } from "./contract.js";
import { ASCENDANT_BOSS_LABELS_BY_SEASON, bossMonogram, formatAscendantTierTitle, formatRaffleTimestamp, formatRewardQuantity, groupRaffleResultsForDisplay, groupWonRewards, isAscendantRaffleResult, powerCrystalFaceValue, rewardClassificationLabel, sortAscendantResultsByTier, splitLayerLabel, summarizeRaffleResults } from "./resultDisplay.js";

describe("raffle result display", () => {
  it("groups all ascendant raffle wins into one display group", () => {
    const results = [
      { resultId: "boss-1", bossName: "Lucid" },
      { resultId: "asc-1", bossName: "Ascendant Tier Raffle" },
      { resultId: "boss-2", bossName: "Will" },
      { resultId: "asc-2", bossName: "Ascendant Tier Raffle" },
    ];
    expect(isAscendantRaffleResult(results[1])).toBe(true);
    expect(groupRaffleResultsForDisplay(results)).toEqual([
      { kind: "single", result: results[0] },
      { kind: "ascendant", results: [results[1], results[3]] },
      { kind: "single", result: results[2] },
    ]);
  });
  it.each([
    ["Ascendant Tier 1", "Ascendant Tier 1 - Hard Lotus"],
    ["Ascendant Tier 2", "Ascendant Tier 2 - Hard Damien"],
    ["Ascendant Tier 3", "Ascendant Tier 3 - Normal Lucid"],
    ["Ascendant Tier 4", "Ascendant Tier 4 - Easy Will"],
    ["Ascendant Tier 5", "Ascendant Tier 5 - Hard Lucid"],
    ["Ascendant Tier 6", "Ascendant Tier 6 - Normal Will"],
    ["Ascendant Tier 7", "Ascendant Tier 7 - Hard Will"],
    ["Ascendant Tier 8", "Ascendant Tier 8 - Normal Gloom"],
    ["Ascendant Tier 9", "Ascendant Tier 9 - Chaos Guardian Angel Slime"],
    ["Ascendant Tier 10", "Ascendant Tier 10 - Chaos Gloom"],
  ])("labels %s with its corresponding boss", (tier, expected) => {
    for (const raffledAt of ["2026-11-19T00:00:00Z", "2026-12-10T00:00:00Z", "2026-12-16T23:59:59Z"]) {
      expect(formatAscendantTierTitle(`[Ascendant Tier Raffle] ${tier}`, "Ascendant Tier Raffle", raffledAt)).toBe(expected);
    }
  });

  it.each([
    ["Ascendant Tier 1", "Ascendant Tier 1 - Normal Lucid"],
    ["Ascendant Tier 2", "Ascendant Tier 2 - Easy Will"],
    ["Ascendant Tier 3", "Ascendant Tier 3 - Hard Lucid"],
    ["Ascendant Tier 4", "Ascendant Tier 4 - Normal Will"],
    ["Ascendant Tier 5", "Ascendant Tier 5 - Hard Will"],
    ["Ascendant Tier 6", "Ascendant Tier 6 - Chaos Guardian Angel Slime"],
    ["Ascendant Tier 7", "Ascendant Tier 7 - Normal Gloom"],
    ["Ascendant Tier 8", "Ascendant Tier 8 - Normal Verus Hilla"],
    ["Ascendant Tier 9", "Ascendant Tier 9 - Chaos Gloom"],
    ["Ascendant Tier 10", "Ascendant Tier 10 - Hard Verus Hilla"],
  ])("labels %s with its Season 13 boss", (tier, expected) => {
    for (const raffledAt of ["2026-12-17T00:00:00Z", "2027-01-07T00:00:00Z"]) {
      expect(formatAscendantTierTitle(`[Ascendant Tier Raffle] ${tier}`, "Ascendant Tier Raffle", raffledAt)).toBe(expected);
    }
  });

  it("every season in SEASON_TIER_TABLES has a boss label table covering all 10 tiers", () => {
    for (const [, table] of SEASON_TIER_TABLES) {
      const labels = ASCENDANT_BOSS_LABELS_BY_SEASON.get(table);
      expect(labels).toBeDefined();
      for (let n = 1; n <= 10; n += 1) expect(labels[`ascendant tier ${n}`]).toEqual(expect.any(String));
    }
  });

  it("returns the tier name only when raffledAt is missing or invalid (never guesses a season)", () => {
    for (const raffledAt of [undefined, null, "", "garbage", "2026-12-17", "2026-12-17T00:00:00.000Z", 20261217]) {
      expect(formatAscendantTierTitle("[Ascendant Tier Raffle] Ascendant Tier 8", "Ascendant Tier Raffle", raffledAt)).toBe("Ascendant Tier 8");
    }
  });

  it("shows Ascendant Tier 5 as a natural title and falls back to the bare name for unknown tiers", () => {
    const s12 = "2026-12-10T00:00:00Z";
    const s13 = "2026-12-17T00:00:00Z";
    expect(formatAscendantTierTitle("[Ascendant Tier Raffle] Ascendant Tier 5", "Ascendant Tier Raffle", s12)).toBe("Ascendant Tier 5 - Hard Lucid");
    expect(formatAscendantTierTitle("[Ascendant Tier Raffle] Ascendant Tier 11", "Ascendant Tier Raffle", s12)).toBe("Ascendant Tier 11");
    expect(formatAscendantTierTitle("[Ascendant Tier Raffle] Ascendant Tier 11", "Ascendant Tier Raffle", s13)).toBe("Ascendant Tier 11");
    expect(formatAscendantTierTitle("[Ascendant Tier Raffle] Ascendant Tier 1", "Ascendant Tier Raffle", s12)).toBe("Ascendant Tier 1 - Hard Lotus");
  });

  it("sorts Ascendant results from the highest tier to the lowest, Tier 10 above Tier 9 and Tier 1 last", () => {
    const tiers = [1, 10, 5, 2, 9, 3, 7, 4, 8, 6].map((n) => `Ascendant Tier ${n}`);
    const sorted = sortAscendantResultsByTier(tiers.map((layerName) => ({ layerName, bossName: "Ascendant Tier Raffle" })));
    expect(sorted.map((result) => result.layerName)).toEqual([10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((n) => `Ascendant Tier ${n}`));
  });

  it("summarizes NESO, Power Crystal face value, and repeated items across raffles", () => {
    const summary = summarizeRaffleResults([
      { rewards: [
        { rewardName: "NESO", classification: "NESO", quantity: "1500000", won: true },
        { rewardName: "10K Power Crystal Coupon", classification: "POWER_CRYSTAL", quantity: "112", won: true },
        { rewardName: "Sealed Nodestone", classification: "OTHER", quantity: "1", won: true },
      ] },
      { rewards: [
        { rewardName: "NESO", classification: "NESO", quantity: "12000000", won: true },
        { rewardName: "10M Power Crystal Coupon", classification: "POWER_CRYSTAL", quantity: "15", won: true },
        { rewardName: "Sealed Nodestone", classification: "OTHER", quantity: "2", won: true },
      ] },
    ]);
    expect(summary.totalNeso).toBe("13500000");
    expect(summary.totalPowerCrystal).toBe("151120000");
    expect(summary.items.find((item) => item.rewardName === "Sealed Nodestone")?.quantity).toBe("3");
    expect(powerCrystalFaceValue("10M Power Crystal Coupon")).toBe(10000000n);
  });

  // S4 (docs/IMPL_PLAN_RAFFLE_REWARD_VOCAB.md): the official API now also grants Power
  // Crystal directly (server classification POWER_CRYSTAL, display name literally "Power
  // Crystal", quantity IS the amount). Before this fix the weekly-totals preview silently
  // showed 0 for this reward -- the same symptom the user originally reported.
  it("sums a direct Power Crystal grant (quantity IS the amount, face value 1)", () => {
    expect(powerCrystalFaceValue("Power Crystal")).toBe(1n);
    expect(powerCrystalFaceValue(" power crystal ")).toBe(1n);
    const summary = summarizeRaffleResults([
      { rewards: [{ rewardName: "Power Crystal", classification: "POWER_CRYSTAL", quantity: "55000000", won: true }] },
    ]);
    expect(summary.totalPowerCrystal).toBe("55000000");
  });

  it("keeps the legacy coupon-name total unchanged (no regression)", () => {
    const summary = summarizeRaffleResults([
      { rewards: [{ rewardName: "10M Power Crystal Coupon", classification: "POWER_CRYSTAL", quantity: "5", won: true }] },
    ]);
    expect(summary.totalPowerCrystal).toBe("50000000");
  });

  it("sums a mix of direct-grant and legacy-coupon Power Crystal rewards", () => {
    const summary = summarizeRaffleResults([
      { rewards: [
        { rewardName: "Power Crystal", classification: "POWER_CRYSTAL", quantity: "55000000", won: true },
        { rewardName: "10M Power Crystal Coupon", classification: "POWER_CRYSTAL", quantity: "5", won: true },
      ] },
    ]);
    expect(summary.totalPowerCrystal).toBe("105000000");
  });

  it("treats a non-matching name as face value 0", () => {
    expect(powerCrystalFaceValue("Item 1000")).toBe(0n);
    expect(powerCrystalFaceValue("Something Else")).toBe(0n);
    expect(powerCrystalFaceValue("")).toBe(0n);
  });

  it("groups repeated won items without mixing classifications", () => {
    expect(groupWonRewards([
      { rewardName: "Phantasma Coin", classification: "COIN", quantity: "1", won: true, iconUrl: "https://api-static.msu.io/itemimages/icon/4310218.png" },
      { rewardName: "Phantasma Coin", classification: "COIN", quantity: "2", won: true, iconUrl: "https://api-static.msu.io/itemimages/icon/4310218.png" },
      { rewardName: "Phantasma Coin", classification: "OTHER", quantity: "99", won: false },
    ])).toEqual([{ rewardName: "Phantasma Coin", classification: "COIN", quantity: "3", won: true, iconUrl: "https://api-static.msu.io/itemimages/icon/4310218.png" }]);
  });

  it("extracts difficulty and avoids repeating the boss name", () => {
    expect(splitLayerLabel("[Hard] Lucid", "Lucid")).toEqual({ difficulty: "Hard", detail: "" });
    expect(splitLayerLabel("[Ascendant Tier Raffle] Ascendant Tier 5", "Ascendant Tier Raffle")).toEqual({ difficulty: "Ascendant Tier Raffle", detail: "Ascendant Tier 5" });
  });

  it("formats compact labels and exact large quantities", () => {
    expect(bossMonogram("Crimson Queen")).toBe("CQ");
    expect(formatRaffleTimestamp("2026-07-30T00:00:00Z")).toBe("2026/07/30 00:00 UTC");
    expect(formatRewardQuantity("9007199254740993123")).toBe("9,007,199,254,740,993,123");
  });
});

// R1/LULU-119 code review: FT_ITEM must resolve to a human label, and any
// classification the server can send (known or not) must never render as its
// raw technical string (LULU-084).
describe("rewardClassificationLabel (LULU-084: never show a raw classification code)", () => {
  it("labels every known classification, including FT_ITEM", () => {
    expect(rewardClassificationLabel("NESO")).toBe("NESO");
    expect(rewardClassificationLabel("POWER_CRYSTAL")).toBe("Power Crystal");
    expect(rewardClassificationLabel("COIN")).toBe("Coin");
    expect(rewardClassificationLabel("EQUIPMENT")).toBe("Equipment");
    expect(rewardClassificationLabel("FT_ITEM")).toBe("FT Item");
    expect(rewardClassificationLabel("ASCENDANT_NESO")).toBe("Ascendant NESO");
    expect(rewardClassificationLabel("OTHER")).toBe("Other");
    expect(rewardClassificationLabel("UNKNOWN")).toBe("Unknown");
  });

  it("falls back to the Unknown label instead of the raw code for any unrecognized classification", () => {
    expect(rewardClassificationLabel("SOME_FUTURE_CLASSIFICATION")).toBe("Unknown");
    expect(rewardClassificationLabel("")).toBe("Unknown");
    expect(rewardClassificationLabel(undefined)).toBe("Unknown");
  });
});
