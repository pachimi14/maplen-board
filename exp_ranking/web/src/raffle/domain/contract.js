export const RAFFLE_SCHEMA_VERSION = 3;
export const RAFFLE_CLASSIFICATION_VERSION = 7;
export const RAFFLE_BOSSES = Object.freeze(["LUCID", "WILL", "SLIME", "GLOOM", "VERUS"]);
export const RAFFLE_JOB_STATUSES = Object.freeze(["queued", "resolving", "fetching", "normalizing", "complete", "partial", "error", "cancelled"]);
const RESULT_OUTCOMES = new Set(["WIN", "LOSE", "UNKNOWN"]);
const REWARD_CLASSIFICATIONS = new Set(["NESO", "POWER_CRYSTAL", "COIN", "EQUIPMENT", "FT_ITEM", "ASCENDANT_NESO", "OTHER", "UNKNOWN"]);
const DROP_CATEGORIES = new Set(["COIN", "EQUIPMENT", "FT_ITEM"]);
// Season 12 (2026-11-12) renamed the Ascendant layers to "Ascendant Tier 1".."10"
// (docs/IMPL_PLAN_RAFFLE_ASCENDANT_S12.md). Must match server/raffle-api/normalizer.py
// S12_ASCENDANT_TIER_BY_BOSS exactly. Lucid Easy / Normal Guardian Angel Slime were removed by the
// official side; Lotus/Damien (Tier 1, 2) are intentionally not distribution targets.
export const S12_ASCENDANT_TIER_BY_CLEAR = Object.freeze({
  "LUCID:NORMAL": "Ascendant Tier 3",
  "WILL:EASY": "Ascendant Tier 4",
  "LUCID:HARD": "Ascendant Tier 5",
  "WILL:NORMAL": "Ascendant Tier 6",
  "WILL:HARD": "Ascendant Tier 7",
  "SLIME:CHAOS": "Ascendant Tier 9",
  "GLOOM:NORMAL": "Ascendant Tier 8",
  "GLOOM:CHAOS": "Ascendant Tier 10",
});
// Season 13 (2026-12-10; https://msu.io/maplestoryn/news/events/3599849) reuses the layer names
// "Ascendant Tier 1".."10" with different bosses (docs/IMPL_PLAN_RAFFLE_S13_2.md); the first raffle
// round on this table is 2026-12-17T00:00:00Z. Must match server/raffle-api/normalizer.py
// S13_ASCENDANT_TIER_BY_BOSS exactly. Verus Hilla has no coin; Tiers 6-10 award NESO only.
export const S13_ASCENDANT_TIER_BY_CLEAR = Object.freeze({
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
});
// Season-keyed lookup (docs/IMPL_PLAN_RAFFLE_S13_1.md). The official layers reuse the same IDs and
// names across seasons, so only raffledAt can tell which table applies. Entries are
// [first raffledAt of the season, table], ascending. raffledAt is always YYYY-MM-DDTHH:MM:SSZ, so
// plain string comparison orders by date. Rounds before 2026-12-17 resolve to Season 12.
// Must match server/raffle-api/normalizer.py SEASON_TIER_TABLES.
export const SEASON_TIER_TABLES = Object.freeze([
  Object.freeze(["", S12_ASCENDANT_TIER_BY_CLEAR]),
  Object.freeze(["2026-12-17T00:00:00Z", S13_ASCENDANT_TIER_BY_CLEAR]),
]);

const RAFFLED_AT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

/**
 * Tier table of the latest season whose start <= raffledAt, or null when raffledAt is missing or
 * not YYYY-MM-DDTHH:MM:SSZ (it would otherwise compare as "oldest" and silently pick the oldest
 * season's table).
 */
export function ascendantTierTable(raffledAt) {
  if (typeof raffledAt !== "string" || !RAFFLED_AT_PATTERN.test(raffledAt)) return null;
  let table = SEASON_TIER_TABLES[0][1];
  for (const [start, seasonTable] of SEASON_TIER_TABLES) {
    if (start <= raffledAt) table = seasonTable;
  }
  return table;
}
const INTEGER_PATTERN = /^\d+$/;
const ITEM_ICON_PATTERN = /^https:\/\/api-static\.msu\.io\/itemimages\/[A-Za-z0-9_./-]+$/;
const WALLET_PATTERN = /^0x[0-9a-fA-F]{40}$/;
const ISO_8601_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

function validIntegerString(value) {
  return typeof value === "string" && INTEGER_PATTERN.test(value) && value.length <= 60;
}

// A clear's clearedAt (docs/IMPL_PLAN_RAFFLE_MULTI_CLEAR.md S1/S2) is the cluster's earliest
// history timestamp, used only to let a person tell apart same-boss/difficulty/partyCount
// candidates in the UI -- an invalid/missing value degrades to "no time shown" rather than
// failing the whole payload.
function normalizedClearedAt(value) {
  return typeof value === "string" && ISO_8601_PATTERN.test(value) ? value : "";
}

// memberWallets (LULU-069/LULU-103): each requested party member's own owner
// wallet, keyed by memberId. Malformed entries are dropped silently (not a
// hard schema failure) -- a missing/invalid wallet degrades to "wallet
// unknown for this member" in the UI rather than invalidating the whole job
// payload.
function normalizeMemberWallets(value) {
  const result = {};
  if (!value || typeof value !== "object") return result;
  for (const [memberId, wallet] of Object.entries(value)) {
    if (typeof memberId === "string" && memberId && typeof wallet === "string" && WALLET_PATTERN.test(wallet)) {
      result[memberId] = wallet;
    }
  }
  return result;
}

// excludedRewards (docs/IMPL_PLAN_RAFFLE_REWARD_VOCAB.md S3): rewards this clear won that
// fell out of every distributable category (classification OTHER server-side), surfaced so a
// future classification gap is visible instead of silently vanishing (the exact class of bug
// behind LULU-119/130 and this plan's own Ring Box/itemId-1000 fixes). Same degrade-gracefully
// treatment as clearedAt/memberWallets: missing/malformed entries drop out rather than
// failing the whole payload.
function normalizedExcludedRewards(value) {
  if (!Array.isArray(value)) return [];
  const result = [];
  for (const entry of value) {
    if (entry && typeof entry.name === "string" && entry.name && validIntegerString(entry.quantity)) {
      result.push({ name: entry.name, quantity: entry.quantity });
    }
    if (result.length >= 50) break;
  }
  return result;
}

export function normalizeJobPayload(payload, raffledAt) {
  if (!payload || payload.schemaVersion !== RAFFLE_SCHEMA_VERSION || payload.classificationVersion !== RAFFLE_CLASSIFICATION_VERSION || !RAFFLE_JOB_STATUSES.includes(payload.status)) {
    return { ok: false, code: "invalidFormat" };
  }
  const progress = payload.progress;
  if (!progress || !Number.isInteger(progress.completedCharacters) || !Number.isInteger(progress.totalCharacters) || progress.completedCharacters < 0 || progress.totalCharacters < 1 || progress.totalCharacters > 6 || progress.completedCharacters > progress.totalCharacters || !Number.isInteger(progress.elapsedMs) || progress.elapsedMs < 0) {
    return { ok: false, code: "invalidProgress" };
  }

  if (!Array.isArray(payload.raffleResults) || payload.raffleResults.length > 1000) return { ok: false, code: "invalidRaffleResults" };
  const resultIds = new Set();
  for (const result of payload.raffleResults) {
    if (!result || typeof result.resultId !== "string" || !result.resultId || resultIds.has(result.resultId) || typeof result.memberId !== "string" || !result.memberId || typeof result.raffledAt !== "string" || typeof result.layerName !== "string" || typeof result.bossName !== "string" || (result.bossCode !== null && !RAFFLE_BOSSES.includes(result.bossCode)) || !RESULT_OUTCOMES.has(result.outcome) || !Array.isArray(result.rewards) || result.rewards.length > 50) {
      return { ok: false, code: "invalidRaffleResult" };
    }
    resultIds.add(result.resultId);
    for (const reward of result.rewards) {
      if (!reward || typeof reward.rewardName !== "string" || !REWARD_CLASSIFICATIONS.has(reward.classification) || !validIntegerString(reward.quantity) || typeof reward.won !== "boolean" || (reward.iconUrl !== undefined && (typeof reward.iconUrl !== "string" || (reward.iconUrl !== "" && !ITEM_ICON_PATTERN.test(reward.iconUrl))))) return { ok: false, code: "invalidRaffleReward" };
    }
  }

  // Up to 6 party sizes per boss/difficulty (LULU-096 independent clusters) x (3 difficulties x
  // 2 bosses [Lucid/Will] + 1 difficulty x 1 boss [Slime, Chaos-only -- LULU-141] + 2 difficulties
  // x 1 boss [Gloom, Normal/Chaos] + 2 difficulties x 1 boss [Verus Hilla, Normal/Hard -- S13]) = 66.
  if (!Array.isArray(payload.clears) || payload.clears.length > 66) return { ok: false, code: "invalidClears" };
  const tierTable = ascendantTierTable(raffledAt);
  if (!tierTable) return { ok: false, code: "invalidRaffledAt" };
  const clearIds = new Set();
  const dropIds = new Set();
  const normalizedClears = [];
  for (const clear of payload.clears) {
    const registeredCount = Array.isArray(clear?.members) ? clear.members.length : 0;
    const clearKey = clear?.boss + ":" + clear?.bossDifficulty;
    const expectedAscendantTier = tierTable[clearKey];
    // A given boss+difficulty+partyCount may legitimately produce multiple independent clear
    // candidates (e.g. two disjoint one-hour parties both clearing at the same official party
    // size -- docs/IMPL_PLAN_RAFFLE_MULTI_CLEAR.md), so uniqueness is keyed on clearId alone.
    if (!clear || typeof clear.clearId !== "string" || !clear.clearId || clearIds.has(clear.clearId) || !RAFFLE_BOSSES.includes(clear.boss) || clear.complete !== true || !expectedAscendantTier || clear.ascendantTier !== expectedAscendantTier || !Number.isInteger(clear.partyCount) || clear.partyCount < 1 || clear.partyCount > 6 || !Array.isArray(clear.members) || registeredCount < 1 || registeredCount > 6 || !Array.isArray(clear.historyMemberIds) || clear.historyMemberIds.length < 1 || clear.historyMemberIds.length > registeredCount || clear.historyMemberIds.length > clear.partyCount) {
      return { ok: false, code: "invalidClear" };
    }
    clearIds.add(clear.clearId);
    const memberIds = new Set();
    for (const member of clear.members) {
      if (!member || typeof member.memberId !== "string" || !member.memberId || memberIds.has(member.memberId) || !validIntegerString(member.bossNeso) || !validIntegerString(member.powerCrystalAmount) || !validIntegerString(member.ascendantNeso) || !Array.isArray(member.drops)) {
        return { ok: false, code: "invalidClearMember" };
      }
      memberIds.add(member.memberId);
      for (const drop of member.drops) {
        if (!drop || typeof drop.dropId !== "string" || !drop.dropId || dropIds.has(drop.dropId) || !DROP_CATEGORIES.has(drop.category) || typeof drop.name !== "string" || !validIntegerString(drop.quantity) || (drop.imageUrl !== undefined && (typeof drop.imageUrl !== "string" || (drop.imageUrl !== "" && !ITEM_ICON_PATTERN.test(drop.imageUrl))))) {
          return { ok: false, code: "invalidDrop" };
        }
        dropIds.add(drop.dropId);
      }
    }
    const historyMemberIds = new Set(clear.historyMemberIds);
    if (historyMemberIds.size !== clear.historyMemberIds.length || clear.historyMemberIds.some((memberId) => typeof memberId !== "string" || !memberIds.has(memberId))) {
      return { ok: false, code: "invalidClear" };
    }
    normalizedClears.push({ ...clear, clearedAt: normalizedClearedAt(clear.clearedAt), excludedRewards: normalizedExcludedRewards(clear.excludedRewards) });
  }

  return {
    ok: true,
    code: "ok",
    data: {
      schemaVersion: payload.schemaVersion,
      classificationVersion: payload.classificationVersion,
      status: payload.status,
      progress: { completedCharacters: progress.completedCharacters, totalCharacters: progress.totalCharacters, stage: typeof progress.stage === "string" ? progress.stage : payload.status, elapsedMs: progress.elapsedMs },
      raffleResults: payload.raffleResults,
      clears: normalizedClears,
      warnings: Array.isArray(payload.warnings) ? payload.warnings : [],
      errors: Array.isArray(payload.errors) ? payload.errors : [],
      memberWallets: normalizeMemberWallets(payload.memberWallets),
    },
  };
}