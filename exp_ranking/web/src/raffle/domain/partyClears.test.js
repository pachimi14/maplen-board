import { describe, expect, it } from "vitest";
import { combineSelectedPartyClears, formatPartyClearTitle, groupPartyClearCandidates, isPartyClearCandidate, requiresDistributionConfirmation, selectPartyClearCandidates } from "./partyClears.js";
import { calculateSettlement } from "./settlement.js";

function clear(overrides = {}) {
  return {
    clearId: "clear-lucid-hard",
    boss: "LUCID",
    bossDifficulty: "HARD",
    ascendantTier: "Ascendant Tier 5",
    complete: true,
    partyCount: 2,
    historyMemberIds: ["member-1"],
    members: [{ memberId: "member-1" }, { memberId: "member-2" }],
    ...overrides,
  };
}

describe("formatPartyClearTitle", () => {
  it.each([
    ["LUCID", "NORMAL", "Ascendant Tier 3", "Normal Lucid + Ascendant Tier 3"],
    ["LUCID", "HARD", "Ascendant Tier 5", "Hard Lucid + Ascendant Tier 5"],
    ["WILL", "EASY", "Ascendant Tier 4", "Easy Will + Ascendant Tier 4"],
    ["WILL", "NORMAL", "Ascendant Tier 6", "Normal Will + Ascendant Tier 6"],
    ["WILL", "HARD", "Ascendant Tier 7", "Hard Will + Ascendant Tier 7"],
    ["VERUS", "NORMAL", "Ascendant Tier 8", "Normal Verus Hilla + Ascendant Tier 8"],
    ["VERUS", "HARD", "Ascendant Tier 10", "Hard Verus Hilla + Ascendant Tier 10"],
  ])("combines %s %s with its Ascendant tier", (boss, bossDifficulty, ascendantTier, expected) => {
    expect(formatPartyClearTitle({ boss, bossDifficulty, ascendantTier })).toBe(expected);
  });
});

describe("Party Clear candidates", () => {
  it("keeps the full saved roster when only a subset has matching history", () => {
    const memberIds = ["member-1", "member-2"];
    expect(isPartyClearCandidate(clear(), memberIds)).toBe(true);
    expect(selectPartyClearCandidates([clear()], memberIds)).toHaveLength(1);
  });

  it.each([
    [6, 4, 6],
    [6, 5, 5],
    [4, 3, 5],
    [2, 1, 1],
    [1, 1, 2],
  ])("accepts independent clear=%i history=%i distribution=%i counts", (partyCount, historyCount, distributionCount) => {
    const memberIds = Array.from({ length: distributionCount }, (_, index) => `member-${index + 1}`);
    const candidate = clear({
      partyCount,
      historyMemberIds: memberIds.slice(0, historyCount),
      members: memberIds.map((memberId) => ({ memberId })),
    });
    expect(isPartyClearCandidate(candidate, memberIds)).toBe(true);
    expect(requiresDistributionConfirmation(candidate)).toBe(partyCount !== distributionCount || historyCount !== distributionCount);
  });

  it("rejects an invalid roster, count, history subset, and unsupported boss", () => {
    const memberIds = ["member-1", "member-2"];
    expect(isPartyClearCandidate(clear({ members: [{ memberId: "member-1" }] }), memberIds)).toBe(false);
    expect(isPartyClearCandidate(clear({ partyCount: 7 }), memberIds)).toBe(false);
    expect(isPartyClearCandidate(clear({ partyCount: 1, historyMemberIds: ["member-1", "member-2"] }), memberIds)).toBe(false);
    expect(isPartyClearCandidate(clear({ historyMemberIds: [] }), memberIds)).toBe(false);
    expect(isPartyClearCandidate(clear({ historyMemberIds: ["member-3"] }), memberIds)).toBe(false);
    expect(isPartyClearCandidate(clear({ boss: "LOTUS" }), memberIds)).toBe(false);
  });

  it("combines every selected difficulty before settlement", () => {
    const hard = clear({
      clearId: "clear-will-hard",
      boss: "WILL",
      bossDifficulty: "HARD",
      ascendantTier: "Ascendant Tier 7",
      partyCount: 2,
      historyMemberIds: ["member-1"],
      members: [
        { memberId: "member-1", bossNeso: "100", powerCrystalAmount: "50", ascendantNeso: "20", drops: [{ dropId: "hard-coin", category: "COIN", name: "Arachno Coin", quantity: "1" }] },
        { memberId: "member-2", bossNeso: "0", powerCrystalAmount: "0", ascendantNeso: "0", drops: [] },
      ],
    });
    const normal = clear({
      clearId: "clear-will-normal",
      boss: "WILL",
      bossDifficulty: "NORMAL",
      ascendantTier: "Ascendant Tier 6",
      partyCount: 2,
      historyMemberIds: ["member-2"],
      members: [
        { memberId: "member-1", bossNeso: "0", powerCrystalAmount: "0", ascendantNeso: "0", drops: [] },
        { memberId: "member-2", bossNeso: "200", powerCrystalAmount: "60", ascendantNeso: "30", drops: [{ dropId: "normal-gear", category: "EQUIPMENT", name: "Gear", quantity: "1" }] },
      ],
    });

    const combined = combineSelectedPartyClears([hard, normal], ["member-1", "member-2"]);

    expect(combined.historyMemberIds).toEqual(["member-1", "member-2"]);
    const settlement = calculateSettlement({
      ...combined,
      partyOrder: ["member-1", "member-2"],
      include: { coin: false, equipment: false, bossNeso: true, powerCrystal: true, ascendantNeso: true },
      powerCrystalNesoRate: "1",
      saleNesoByDropId: {},
    });
    expect(settlement.ok).toBe(true);
    expect(settlement.total).toBe("460");
    expect(combined.members).toEqual([
      { memberId: "member-1", bossNeso: "100", powerCrystalAmount: "50", ascendantNeso: "20", drops: hard.members[0].drops },
      { memberId: "member-2", bossNeso: "200", powerCrystalAmount: "60", ascendantNeso: "30", drops: normal.members[1].drops },
    ]);
  });
  // S3 (docs/IMPL_PLAN_RAFFLE_REWARD_VOCAB.md): excludedRewards lives on the clear, not the
  // member, and must merge same-name quantities across every combined source clear.
  it("merges excludedRewards by name across every combined source clear", () => {
    const hard = clear({
      clearId: "clear-will-hard",
      boss: "WILL",
      bossDifficulty: "HARD",
      ascendantTier: "Ascendant Tier 7",
      members: [
        { memberId: "member-1", bossNeso: "0", powerCrystalAmount: "0", ascendantNeso: "0", drops: [] },
        { memberId: "member-2", bossNeso: "0", powerCrystalAmount: "0", ascendantNeso: "0", drops: [] },
      ],
      excludedRewards: [{ name: "Sealed Nodestone", quantity: "1" }],
    });
    const normal = clear({
      clearId: "clear-will-normal",
      boss: "WILL",
      bossDifficulty: "NORMAL",
      ascendantTier: "Ascendant Tier 6",
      historyMemberIds: ["member-2"],
      members: [
        { memberId: "member-1", bossNeso: "0", powerCrystalAmount: "0", ascendantNeso: "0", drops: [] },
        { memberId: "member-2", bossNeso: "0", powerCrystalAmount: "0", ascendantNeso: "0", drops: [] },
      ],
      excludedRewards: [{ name: "Sealed Nodestone", quantity: "2" }, { name: "Green Florin", quantity: "5" }],
    });

    const combined = combineSelectedPartyClears([hard, normal], ["member-1", "member-2"]);

    expect(combined.excludedRewards).toEqual([
      { name: "Sealed Nodestone", quantity: "3" },
      { name: "Green Florin", quantity: "5" },
    ]);
  });

  it("defaults to an empty excludedRewards list when source clears omit it", () => {
    const hard = clear({
      clearId: "clear-will-hard",
      boss: "WILL",
      bossDifficulty: "HARD",
      ascendantTier: "Ascendant Tier 7",
      members: [
        { memberId: "member-1", bossNeso: "0", powerCrystalAmount: "0", ascendantNeso: "0", drops: [] },
        { memberId: "member-2", bossNeso: "0", powerCrystalAmount: "0", ascendantNeso: "0", drops: [] },
      ],
    });
    const combined = combineSelectedPartyClears([hard], ["member-1", "member-2"]);
    expect(combined.excludedRewards).toEqual([]);
  });

  it("groups mixed difficulties under the same boss for explicit selection", () => {
    const hard = clear({ clearId: "clear-will-hard", boss: "WILL", bossDifficulty: "HARD", ascendantTier: "Ascendant Tier 7" });
    const normal = clear({ clearId: "clear-will-normal", boss: "WILL", bossDifficulty: "NORMAL", ascendantTier: "Ascendant Tier 6", historyMemberIds: ["member-2"] });
    expect(groupPartyClearCandidates([hard, normal])).toEqual([{ boss: "WILL", clears: [hard, normal] }]);
  });

  it("combines a 5-person and a separate 6-person Hard Will cluster into a full 6-person distribution (LULU-096 user scenario)", () => {
    // A-E clear Hard Will as a 5-person party; F clears the same boss+difficulty separately in
    // a 6-person party. Both surface as independent candidates (same boss+difficulty, different
    // partyCount) and must combine to split rewards across the full 6-person saved roster.
    const memberIds = ["member-1", "member-2", "member-3", "member-4", "member-5", "member-6"];
    const fivePersonClear = clear({
      clearId: "clear-will-hard-p5",
      boss: "WILL",
      bossDifficulty: "HARD",
      ascendantTier: "Ascendant Tier 7",
      partyCount: 5,
      historyMemberIds: ["member-1", "member-2", "member-3", "member-4", "member-5"],
      members: memberIds.map((memberId, index) => ({
        memberId,
        bossNeso: index < 5 ? "500000" : "0",
        powerCrystalAmount: "0",
        ascendantNeso: "0",
        drops: [],
      })),
    });
    const sixPersonClear = clear({
      clearId: "clear-will-hard-p6",
      boss: "WILL",
      bossDifficulty: "HARD",
      ascendantTier: "Ascendant Tier 7",
      partyCount: 6,
      historyMemberIds: ["member-6"],
      members: memberIds.map((memberId) => ({
        memberId,
        bossNeso: memberId === "member-6" ? "900000" : "0",
        powerCrystalAmount: "0",
        ascendantNeso: "0",
        drops: [],
      })),
    });

    expect(groupPartyClearCandidates([fivePersonClear, sixPersonClear])).toEqual([{ boss: "WILL", clears: [fivePersonClear, sixPersonClear] }]);
    // Each source clear's saved-roster mismatch requires its own explicit confirmation.
    expect(requiresDistributionConfirmation(fivePersonClear)).toBe(true);
    expect(requiresDistributionConfirmation(sixPersonClear)).toBe(true);

    const combined = combineSelectedPartyClears([fivePersonClear, sixPersonClear], memberIds);
    expect(combined.historyMemberIds).toEqual(memberIds);
    expect(combined.members.map((member) => member.bossNeso)).toEqual(["500000", "500000", "500000", "500000", "500000", "900000"]);

    const settlement = calculateSettlement({
      ...combined,
      partyOrder: memberIds,
      include: { coin: false, equipment: false, bossNeso: true, powerCrystal: false, ascendantNeso: false },
      powerCrystalNesoRate: "1",
      saleNesoByDropId: {},
    });
    expect(settlement.ok).toBe(true);
    expect(settlement.total).toBe("3400000");
    expect(settlement.baseShare).toBe("566666");
    expect(settlement.remainder).toBe(4);
    expect(settlement.members.map((member) => ({ memberId: member.memberId, payment: member.payment, receipt: member.receipt }))).toEqual([
      { memberId: "member-1", payment: "0", receipt: "66667" },
      { memberId: "member-2", payment: "0", receipt: "66667" },
      { memberId: "member-3", payment: "0", receipt: "66667" },
      { memberId: "member-4", payment: "0", receipt: "66667" },
      { memberId: "member-5", payment: "0", receipt: "66666" },
      { memberId: "member-6", payment: "333334", receipt: "0" },
    ]);
  });
});
describe("Verus Hilla clears (S13-2)", () => {
  it("is a candidate and sorts after Gloom in the boss groups", () => {
    const verus = clear({ clearId: "v", boss: "VERUS", bossDifficulty: "HARD", ascendantTier: "Ascendant Tier 10", partyCount: 2 });
    const gloom = clear({ clearId: "g", boss: "GLOOM", bossDifficulty: "CHAOS", ascendantTier: "Ascendant Tier 9", partyCount: 2 });
    expect(isPartyClearCandidate(verus, ["member-1", "member-2"])).toBe(true);
    expect(groupPartyClearCandidates([verus, gloom]).map((group) => group.boss)).toEqual(["GLOOM", "VERUS"]);
  });
});
