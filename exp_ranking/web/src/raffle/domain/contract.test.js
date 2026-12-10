import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { S12_ASCENDANT_TIER_BY_CLEAR as ASCENDANT_TIER_BY_CLEAR, RAFFLE_BOSSES, RAFFLE_CLASSIFICATION_VERSION, SEASON_TIER_TABLES, ascendantTierTable, normalizeJobPayload } from "./contract.js";

// raffledAt is required (S13-2); every test below that is not about the season picks a Season 12 round.
const S12_RAFFLED_AT = "2026-12-10T00:00:00Z";
const normalize = (value, raffledAt = S12_RAFFLED_AT) => normalizeJobPayload(value, raffledAt);

function payload(overrides = {}) {
  return {
    schemaVersion: 3,
    classificationVersion: RAFFLE_CLASSIFICATION_VERSION,
    status: "complete",
    progress: { completedCharacters: 2, totalCharacters: 2, stage: "complete", elapsedMs: 10 },
    raffleResults: [{ resultId: "result-other-1", memberId: "member-1", raffledAt: "2026-07-30T00:00:00Z", layerName: "Other Layer", bossCode: null, bossName: "Other Boss", outcome: "WIN", rewards: [{ rewardName: "Other Reward", classification: "OTHER", quantity: "1", won: true }] }],
    clears: [{ clearId: "clear-lucid-hard", boss: "LUCID", bossDifficulty: "HARD", ascendantTier: "Ascendant Tier 5", partyCount: 2, historyMemberIds: ["member-1"], complete: true, members: [
      { memberId: "member-1", bossNeso: "600", powerCrystalAmount: "100", ascendantNeso: "50", drops: [{ dropId: "coin1", category: "COIN", name: "Phantasma Coin", quantity: "10" }] },
      { memberId: "member-2", bossNeso: "0", powerCrystalAmount: "0", ascendantNeso: "0", drops: [{ dropId: "gear1", category: "EQUIPMENT", name: "Gear", quantity: "1" }] },
    ] }],
    warnings: [], errors: [], ...overrides,
  };
}

describe("normalizeJobPayload", () => {
  it("accepts all-result display data and a complete party clear", () => {
    const result = normalize(payload());
    expect(result.ok).toBe(true);
    expect(result.data.raffleResults[0].bossCode).toBe(null);
    expect(result.data.clears[0].members[0].drops[0].category).toBe("COIN");
  });

  it("accepts official item icons and rejects arbitrary image origins", () => {
    const official = payload();
    official.raffleResults[0].rewards[0].iconUrl = "https://api-static.msu.io/itemimages/icon/4310218.png";
    official.clears[0].members[1].drops[0].imageUrl = "https://api-static.msu.io/itemimages/icon/1000000.png";
    expect(normalize(official).ok).toBe(true);
    official.raffleResults[0].rewards[0].iconUrl = "https://tracking.example/item.png";
    expect(normalize(official).code).toBe("invalidRaffleReward");
    official.raffleResults[0].rewards[0].iconUrl = "";
    official.clears[0].members[1].drops[0].imageUrl = "https://tracking.example/item.png";
    expect(normalize(official).code).toBe("invalidDrop");
  });
  // F1/F2 (LULU-119): FT_ITEM is a valid reward classification and drop
  // category (Will's Sealed Mirror World Nodestone), alongside COIN/EQUIPMENT.
  it("accepts FT_ITEM as a reward classification and drop category", () => {
    const value = payload();
    value.raffleResults[0].rewards[0].classification = "FT_ITEM";
    value.clears[0].members[1].drops[0] = { dropId: "ft1", category: "FT_ITEM", name: "Sealed Mirror World Nodestone", quantity: "1" };
    const result = normalize(value);
    expect(result.ok).toBe(true);
    expect(result.data.clears[0].members[1].drops[0].category).toBe("FT_ITEM");
  });

  it("keeps official clear, history, and saved distribution counts independent", () => {
    const partial = payload();
    partial.clears[0].historyMemberIds = ["member-1"];
    partial.clears[0].partyCount = 6;
    expect(normalize(partial).ok).toBe(true);
    partial.clears[0].partyCount = 2;
    partial.clears[0].historyMemberIds = ["member-3"];
    expect(normalize(partial).code).toBe("invalidClear");
    partial.clears[0].historyMemberIds = ["member-1", "member-2"];
    partial.clears[0].partyCount = 1;
    expect(normalize(partial).code).toBe("invalidClear");
  });

  it("rejects a boss difficulty and Ascendant tier mismatch", () => {
    const value = payload();
    value.clears[0].ascendantTier = "Ascendant Tier 7";
    expect(normalize(value).code).toBe("invalidClear");
  });

  // docs/IMPL_PLAN_RAFFLE_CHAOS_SLIME.md S5 acceptance criterion 6: a SLIME:CHAOS clear passes
  // the contract like any other distribution-target boss/difficulty pair.
  it("accepts a SLIME:CHAOS clear", () => {
    const value = payload();
    value.clears[0].boss = "SLIME";
    value.clears[0].bossDifficulty = "CHAOS";
    value.clears[0].ascendantTier = "Ascendant Tier 9";
    value.clears[0].members.forEach((member) => { member.drops = []; });
    const result = normalize(value);
    expect(result.ok).toBe(true);
    expect(result.data.clears[0].boss).toBe("SLIME");
  });
  it("rejects unsafe numeric JSON amounts", () => {
    const value = payload();
    value.clears[0].members[0].bossNeso = 9007199254740993;
    expect(normalize(value).code).toBe("invalidClearMember");
  });

  it("accepts multiple difficulties of one boss but rejects an incomplete clear", () => {
    const incomplete = payload();
    incomplete.clears[0].complete = false;
    expect(normalize(incomplete).code).toBe("invalidClear");
    const mixed = payload();
    mixed.clears.push(structuredClone(mixed.clears[0]));
    mixed.clears[1].clearId = "clear-lucid-normal-p2";
    mixed.clears[1].bossDifficulty = "NORMAL";
    mixed.clears[1].ascendantTier = "Ascendant Tier 3";
    mixed.clears[1].historyMemberIds = ["member-2"];
    mixed.clears[1].members.forEach((member) => { member.drops = []; });
    expect(normalize(mixed).ok).toBe(true);
    // docs/IMPL_PLAN_RAFFLE_MULTI_CLEAR.md S2: a second candidate that ends up with the exact
    // same boss+difficulty+partyCount as clears[0] is no longer rejected on that basis alone --
    // two independent clusters can legitimately share it (distinct clearId is what matters).
    mixed.clears[1].bossDifficulty = "HARD";
    mixed.clears[1].ascendantTier = "Ascendant Tier 5";
    expect(normalize(mixed).ok).toBe(true);
  });

  it("accepts independent partyCount clusters of the same boss+difficulty but rejects a duplicate clearId (LULU-096)", () => {
    const multiCluster = payload();
    multiCluster.clears.push(structuredClone(multiCluster.clears[0]));
    multiCluster.clears[1].clearId = "clear-lucid-hard-p6";
    multiCluster.clears[1].partyCount = 6;
    multiCluster.clears[1].historyMemberIds = ["member-2"];
    multiCluster.clears[1].members.forEach((member) => { member.drops = []; });
    expect(normalize(multiCluster).ok).toBe(true);
    expect(normalize(multiCluster).data.clears.map((clear) => clear.partyCount)).toEqual([2, 6]);

    const exactDuplicate = payload();
    exactDuplicate.clears.push(structuredClone(exactDuplicate.clears[0]));
    exactDuplicate.clears[1].members.forEach((member) => { member.drops = []; });
    expect(normalize(exactDuplicate).code).toBe("invalidClear");
  });

  // docs/IMPL_PLAN_RAFFLE_MULTI_CLEAR.md S2: two independent clusters can legitimately share
  // the same boss+difficulty+partyCount (e.g. two disjoint one-hour parties both clearing at
  // 6 people); uniqueness is keyed on clearId alone, not boss:difficulty:partyCount.
  it("accepts two independent clusters at the same boss+difficulty+partyCount when clearId differs", () => {
    const sameCount = payload();
    sameCount.clears.push(structuredClone(sameCount.clears[0]));
    sameCount.clears[1].clearId = "clear-lucid-hard-p2-2";
    sameCount.clears[1].historyMemberIds = ["member-2"];
    sameCount.clears[1].members.forEach((member) => { member.drops = []; });
    const result = normalize(sameCount);
    expect(result.ok).toBe(true);
    expect(result.data.clears.map((clear) => [clear.clearId, clear.partyCount])).toEqual([
      ["clear-lucid-hard", 2],
      ["clear-lucid-hard-p2-2", 2],
    ]);
  });

  // docs/IMPL_PLAN_RAFFLE_MULTI_CLEAR.md S3: clearedAt lets the UI tell apart same-partyCount
  // candidates by clear time. Invalid/missing values degrade to "" rather than failing the
  // payload.
  it("accepts a valid ISO 8601 clearedAt and normalizes an invalid one to an empty string", () => {
    const withValidClearedAt = payload();
    withValidClearedAt.clears[0].clearedAt = "2026-07-23T14:00:00Z";
    expect(normalize(withValidClearedAt).data.clears[0].clearedAt).toBe("2026-07-23T14:00:00Z");

    const withInvalidClearedAt = payload();
    withInvalidClearedAt.clears[0].clearedAt = "not-a-date";
    const invalidResult = normalize(withInvalidClearedAt);
    expect(invalidResult.ok).toBe(true);
    expect(invalidResult.data.clears[0].clearedAt).toBe("");

    const withoutClearedAt = payload();
    expect(normalize(withoutClearedAt).data.clears[0].clearedAt).toBe("");
  });

  // S3 (docs/IMPL_PLAN_RAFFLE_REWARD_VOCAB.md): excludedRewards surfaces OTHER-classified,
  // non-distributable rewards so a future classification gap is visible instead of silently
  // vanishing. Same degrade-gracefully treatment as clearedAt/memberWallets.
  it("accepts a valid excludedRewards list and defaults to empty when missing/invalid", () => {
    const withRewards = payload();
    withRewards.clears[0].excludedRewards = [{ name: "Sealed Nodestone", quantity: "2" }];
    const result = normalize(withRewards);
    expect(result.ok).toBe(true);
    expect(result.data.clears[0].excludedRewards).toEqual([{ name: "Sealed Nodestone", quantity: "2" }]);

    expect(normalize(payload()).data.clears[0].excludedRewards).toEqual([]);
  });

  it("silently drops malformed excludedRewards entries instead of failing the whole payload", () => {
    const value = payload();
    value.clears[0].excludedRewards = [
      { name: "Sealed Nodestone", quantity: "2" },
      { name: "", quantity: "1" },
      { name: "Bad Quantity", quantity: "not-a-number" },
      { quantity: "3" },
      "not-an-object",
    ];
    const result = normalize(value);
    expect(result.ok).toBe(true);
    expect(result.data.clears[0].excludedRewards).toEqual([{ name: "Sealed Nodestone", quantity: "2" }]);
  });

  it.each([
    ["fixture-lucid.json", ["LUCID", "WILL", "SLIME", "GLOOM"]],
    ["fixture-lucid-s13.json", ["LUCID", "WILL", "SLIME", "GLOOM", "VERUS", "VERUS"]],
  ])("accepts the repository shared weekly contract fixture %s", (caseFile, bosses) => {
    const fixtureUrl = new URL("../../../../../testdata/raffle/v1/cases/" + caseFile, import.meta.url);
    const fixture = JSON.parse(readFileSync(fixtureUrl, "utf8"));
    const result = normalize(fixture.expectedJob, fixture.request.raffledAt);
    expect(result.ok).toBe(true);
    expect(result.data.clears.map((clear) => clear.boss)).toEqual(bosses);
    expect(result.data.clears.map((clear) => clear.excludedRewards)).toEqual(bosses.map(() => []));
    expect(result.data.memberWallets).toEqual({ "member-1": "0x0b89e0acd94a1998c9c7c7ba707d8e639cd44135" });
  });
});

// LULU-069/LULU-103: memberWallets carries each requested member's own owner
// wallet. Format-validated only (0x + 40 hex); malformed entries are dropped
// without failing the whole payload.
describe("normalizeJobPayload memberWallets (LULU-069/LULU-103)", () => {
  it("keeps well-formed 0x + 40-hex wallet entries", () => {
    const value = payload({ memberWallets: { "member-1": "0xEE158FbBF3507A4a7e42C112e49725db4875a5b9" } });
    const result = normalize(value);
    expect(result.ok).toBe(true);
    expect(result.data.memberWallets).toEqual({ "member-1": "0xEE158FbBF3507A4a7e42C112e49725db4875a5b9" });
  });

  it("silently drops malformed wallet entries instead of failing the whole payload", () => {
    const value = payload({
      memberWallets: {
        "member-1": "not-a-wallet",
        "member-2": "0x1234", // too short
        "member-3": 12345, // not a string
      },
    });
    const result = normalize(value);
    expect(result.ok).toBe(true);
    expect(result.data.memberWallets).toEqual({});
  });

  it("defaults to an empty object when memberWallets is missing/invalid", () => {
    expect(normalize(payload()).data.memberWallets).toEqual({});
    expect(normalize(payload({ memberWallets: null })).data.memberWallets).toEqual({});
    expect(normalize(payload({ memberWallets: "not-an-object" })).data.memberWallets).toEqual({});
  });

  // docs/IMPL_PLAN_RAFFLE_ASCENDANT_S12.md: Season 12 tier table (must equal the server's).
  it("holds exactly the eight Season 12 Ascendant Tier targets and no Lucid Easy", () => {
    expect(ASCENDANT_TIER_BY_CLEAR).toEqual({
      "LUCID:NORMAL": "Ascendant Tier 3",
      "WILL:EASY": "Ascendant Tier 4",
      "LUCID:HARD": "Ascendant Tier 5",
      "WILL:NORMAL": "Ascendant Tier 6",
      "WILL:HARD": "Ascendant Tier 7",
      "SLIME:CHAOS": "Ascendant Tier 9",
      "GLOOM:NORMAL": "Ascendant Tier 8",
      "GLOOM:CHAOS": "Ascendant Tier 10",
    });
    expect(RAFFLE_CLASSIFICATION_VERSION).toBe(7);
  });

  it("rejects pre-Season 12 tier names, Lucid Easy, and Tier 10 on a non-Gloom-Chaos clear", () => {
    for (const tier of ["Divine Ascendant", "Ascendant Tier 10", "Ascendant Tier 1"]) {
      const value = payload();
      value.clears[0].ascendantTier = tier;
      expect(normalize(value).code).toBe("invalidClear");
    }
    const easy = payload();
    easy.clears[0].bossDifficulty = "EASY";
    easy.clears[0].ascendantTier = "Dawning Ascendant 2";
    expect(normalize(easy).code).toBe("invalidClear");
  });

  // docs/IMPL_PLAN_RAFFLE_GLOOM.md: Tier 10 belongs to Gloom Chaos only; Tier 8 to Gloom Normal only.
  it("accepts Gloom Normal (Tier 8) and Gloom Chaos (Tier 10) and rejects them crossed", () => {
    const member = { memberId: "member-1", bossNeso: "1", powerCrystalAmount: "0", ascendantNeso: "0", drops: [] };
    const gloom = (clearId, bossDifficulty, ascendantTier) => ({ clearId, boss: "GLOOM", bossDifficulty, ascendantTier, partyCount: 1, historyMemberIds: ["member-1"], complete: true, members: [member] });
    const result = normalize(payload({ clears: [gloom("g-normal", "NORMAL", "Ascendant Tier 8"), gloom("g-chaos", "CHAOS", "Ascendant Tier 10")] }));
    expect(result.ok).toBe(true);
    expect(result.data.clears.map((clear) => clear.boss)).toEqual(["GLOOM", "GLOOM"]);
    expect(normalize(payload({ clears: [gloom("g1", "CHAOS", "Ascendant Tier 8")] })).code).toBe("invalidClear");
    expect(normalize(payload({ clears: [gloom("g2", "NORMAL", "Ascendant Tier 10")] })).code).toBe("invalidClear");
    const lucid = payload();
    lucid.clears[0].ascendantTier = "Ascendant Tier 10";
    expect(normalize(lucid).code).toBe("invalidClear");
  });

  it("caps clears at 66", () => {
    const base = payload().clears[0];
    const many = (count) => Array.from({ length: count }, (_, index) => ({ ...base, clearId: "c" + index, members: base.members.map((member) => ({ ...member, drops: member.drops.map((drop) => ({ ...drop, dropId: drop.dropId + "-" + index })) })) }));
    expect(normalize(payload({ clears: many(66) })).ok).toBe(true);
    expect(normalize(payload({ clears: many(67) })).code).toBe("invalidClears");
  });

});

// docs/IMPL_PLAN_RAFFLE_S13_1.md / S13_2.md: season selection by raffledAt. The server test
// (test_ascendant_layer_vocabulary.py) pins the same entries. Expected values are literals.
describe("ascendantTierTable (S13-1/S13-2)", () => {
  const PINNED_SEASON_12_TABLE = {
    "LUCID:NORMAL": "Ascendant Tier 3",
    "WILL:EASY": "Ascendant Tier 4",
    "LUCID:HARD": "Ascendant Tier 5",
    "WILL:NORMAL": "Ascendant Tier 6",
    "WILL:HARD": "Ascendant Tier 7",
    "SLIME:CHAOS": "Ascendant Tier 9",
    "GLOOM:NORMAL": "Ascendant Tier 8",
    "GLOOM:CHAOS": "Ascendant Tier 10",
  };
  const PINNED_SEASON_13_TABLE = {
    "LUCID:NORMAL": "Ascendant Tier 1",
    "WILL:EASY": "Ascendant Tier 2",
    "LUCID:HARD": "Ascendant Tier 3",
    "WILL:NORMAL": "Ascendant Tier 4",
    "WILL:HARD": "Ascendant Tier 5",
    "SLIME:CHAOS": "Ascendant Tier 6",
    "GLOOM:NORMAL": "Ascendant Tier 7",
    "VERUS:NORMAL": "Ascendant Tier 8",
    "GLOOM:CHAOS": "Ascendant Tier 9",
    "VERUS:HARD": "Ascendant Tier 10",
  };

  it.each(["2026-11-19T00:00:00Z", "2026-12-10T00:00:00Z", "2026-12-16T23:59:59Z"])("returns the 8-entry Season 12 table for %s", (raffledAt) => {
    expect(ascendantTierTable(raffledAt)).toEqual(PINNED_SEASON_12_TABLE);
    expect(Object.keys(ascendantTierTable(raffledAt))).toHaveLength(8);
  });

  it.each(["2026-12-17T00:00:00Z", "2026-12-24T00:00:00Z", "2027-01-07T00:00:00Z"])("returns the 10-entry Season 13 table for %s", (raffledAt) => {
    expect(ascendantTierTable(raffledAt)).toEqual(PINNED_SEASON_13_TABLE);
    expect(Object.keys(ascendantTierTable(raffledAt))).toHaveLength(10);
  });

  it("registers Season 12 and Season 13, classification version 7, and VERUS as a boss", () => {
    expect(SEASON_TIER_TABLES).toHaveLength(2);
    expect(RAFFLE_CLASSIFICATION_VERSION).toBe(7);
    expect(RAFFLE_BOSSES).toEqual(["LUCID", "WILL", "SLIME", "GLOOM", "VERUS"]);
  });

  const verusClear = (clearId, bossDifficulty, ascendantTier) => ({ clearId, boss: "VERUS", bossDifficulty, ascendantTier, partyCount: 1, historyMemberIds: ["member-1"], complete: true, members: [{ memberId: "member-1", bossNeso: "1", powerCrystalAmount: "0", ascendantNeso: "0", drops: [] }] });

  it("accepts Verus Hilla Tier 8/10 in Season 13 and rejects it in Season 12", () => {
    const value = payload({ clears: [verusClear("v-normal", "NORMAL", "Ascendant Tier 8"), verusClear("v-hard", "HARD", "Ascendant Tier 10")] });
    expect(normalize(value, "2026-12-17T00:00:00Z").ok).toBe(true);
    expect(normalize(value, "2026-12-10T00:00:00Z").code).toBe("invalidClear");
  });

  it("rejects a Season 12 Lucid Hard Tier 5 clear from 2026-12-17 and accepts it before", () => {
    expect(normalize(payload(), "2026-12-10T00:00:00Z").ok).toBe(true);
    expect(normalize(payload(), "2026-12-17T00:00:00Z").code).toBe("invalidClear");
  });
});

// docs/IMPL_PLAN_RAFFLE_S13_2.md: raffledAt is required. A missing or malformed value must not
// silently select a season's table.
describe("raffledAt is required (S13-2)", () => {
  it.each([undefined, null, "", "2026-12-10", "2026-12-10T00:00:00", "2026-12-10T00:00:00+00:00", "not a date", 20261210])("rejects %s without picking a season", (raffledAt) => {
    expect(ascendantTierTable(raffledAt)).toBeNull();
    expect(normalizeJobPayload(payload(), raffledAt)).toEqual({ ok: false, code: "invalidRaffledAt" });
  });
});
