import { S12_ASCENDANT_TIER_BY_CLEAR, S13_ASCENDANT_TIER_BY_CLEAR, ascendantTierTable } from "./contract.js";

export function groupWonRewards(rewards) {
  const grouped = new Map();
  for (const reward of Array.isArray(rewards) ? rewards : []) {
    if (!reward?.won) continue;
    const key = [reward.rewardName, reward.classification, reward.iconUrl || ""].join("\u0000");
    const current = grouped.get(key);
    const quantity = BigInt(reward.quantity);
    if (current) current.quantity = (BigInt(current.quantity) + quantity).toString();
    else grouped.set(key, { ...reward, iconUrl: reward.iconUrl || "", quantity: quantity.toString() });
  }
  return [...grouped.values()];
}

export function isAscendantRaffleResult(result) {
  return String(result?.bossName || "").trim().toLocaleLowerCase() === "ascendant tier raffle";
}

export function groupRaffleResultsForDisplay(results) {
  const groups = [];
  let ascendantGroup = null;
  for (const result of Array.isArray(results) ? results : []) {
    if (isAscendantRaffleResult(result)) {
      if (!ascendantGroup) {
        ascendantGroup = { kind: "ascendant", results: [] };
        groups.push(ascendantGroup);
      }
      ascendantGroup.results.push(result);
    } else {
      groups.push({ kind: "single", result });
    }
  }
  return groups;
}

// Tier number is the rank (higher = better tier) in every season. Labels name the boss/difficulty behind each tier
// and ARE season-dependent: one label table per season, keyed by that season's tier table from contract.js so the
// season cut-over date lives only in contract.js SEASON_TIER_TABLES.
// Season 12.
const S12_ASCENDANT_BOSS_LABEL_BY_TIER = Object.freeze({
  "ascendant tier 1": "Hard Lotus",
  "ascendant tier 2": "Hard Damien",
  "ascendant tier 3": "Normal Lucid",
  "ascendant tier 4": "Easy Will",
  "ascendant tier 5": "Hard Lucid",
  "ascendant tier 6": "Normal Will",
  "ascendant tier 7": "Hard Will",
  "ascendant tier 8": "Normal Gloom",
  "ascendant tier 9": "Chaos Guardian Angel Slime",
  "ascendant tier 10": "Chaos Gloom",
});

// Season 13 (official notice events/3599849): Hard Lotus / Hard Damien left the raffle.
const S13_ASCENDANT_BOSS_LABEL_BY_TIER = Object.freeze({
  "ascendant tier 1": "Normal Lucid",
  "ascendant tier 2": "Easy Will",
  "ascendant tier 3": "Hard Lucid",
  "ascendant tier 4": "Normal Will",
  "ascendant tier 5": "Hard Will",
  "ascendant tier 6": "Chaos Guardian Angel Slime",
  "ascendant tier 7": "Normal Gloom",
  "ascendant tier 8": "Normal Verus Hilla",
  "ascendant tier 9": "Chaos Gloom",
  "ascendant tier 10": "Hard Verus Hilla",
});

export const ASCENDANT_BOSS_LABELS_BY_SEASON = new Map([
  [S12_ASCENDANT_TIER_BY_CLEAR, S12_ASCENDANT_BOSS_LABEL_BY_TIER],
  [S13_ASCENDANT_TIER_BY_CLEAR, S13_ASCENDANT_BOSS_LABEL_BY_TIER],
]);

const ASCENDANT_TIER_RANK = Object.freeze({
  "ascendant tier 1": 1,
  "ascendant tier 2": 2,
  "ascendant tier 3": 3,
  "ascendant tier 4": 4,
  "ascendant tier 5": 5,
  "ascendant tier 6": 6,
  "ascendant tier 7": 7,
  "ascendant tier 8": 8,
  "ascendant tier 9": 9,
  "ascendant tier 10": 10,
});

function ascendantTierName(layerName, bossName = "Ascendant Tier Raffle") {
  const layer = splitLayerLabel(layerName, bossName);
  return layer.detail || layer.difficulty || String(layerName || "Ascendant Tier").trim();
}

// raffledAt is the REQUESTED round (never the payload's own raffledAt, which contract.js does not pin to the request).
// Missing/invalid raffledAt -> no season -> tier name only (never guess a season).
export function formatAscendantTierTitle(layerName, bossName = "Ascendant Tier Raffle", raffledAt) {
  const tierName = ascendantTierName(layerName, bossName);
  const labels = ASCENDANT_BOSS_LABELS_BY_SEASON.get(ascendantTierTable(raffledAt));
  const bossLabel = labels?.[tierName.toLocaleLowerCase()];
  const shortTierName = tierName.replace(/\s+Ascendant(?=\s+\d+$|$)/i, "");
  return bossLabel ? `${shortTierName} - ${bossLabel}` : shortTierName;
}

export function sortAscendantResultsByTier(results) {
  return (Array.isArray(results) ? results : [])
    .map((result, index) => ({ result, index }))
    .sort((left, right) => {
      const leftRank = ASCENDANT_TIER_RANK[ascendantTierName(left.result.layerName, left.result.bossName).toLocaleLowerCase()] || 0;
      const rightRank = ASCENDANT_TIER_RANK[ascendantTierName(right.result.layerName, right.result.bossName).toLocaleLowerCase()] || 0;
      return rightRank - leftRank || left.index - right.index;
    })
    .map(({ result }) => result);
}

export function splitLayerLabel(layerName, bossName) {
  const raw = typeof layerName === "string" ? layerName.trim() : "";
  const match = /^\[([^\]]+)]\s*(.*)$/.exec(raw);
  const detail = (match?.[2] || raw).trim();
  return {
    difficulty: (match?.[1] || "").trim(),
    detail: detail && detail.toLocaleLowerCase() !== String(bossName || "").toLocaleLowerCase() ? detail : "",
  };
}

export function bossMonogram(name) {
  const words = String(name || "?").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toLocaleUpperCase();
  return words.slice(0, 2).map((word) => word[0]).join("").toLocaleUpperCase();
}

export function formatRaffleTimestamp(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value || "");
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "UTC",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value || "";
  return `${get("year")}/${get("month")}/${get("day")} ${get("hour")}:${get("minute")} UTC`;
}

const POWER_CRYSTAL_COUPON_PATTERN = /^(\d+)([KM]?) Power Crystal Coupon$/i;
// docs/IMPL_PLAN_RAFFLE_REWARD_VOCAB.md S4: the official API now also grants Power Crystal
// directly (server classification POWER_CRYSTAL, display name literally "Power Crystal",
// quantity IS the amount -- face value 1). The legacy coupon-name pattern (quantity = coupon
// count, face value from the name) is kept unchanged so older rounds' weekly totals do not
// change.
const POWER_CRYSTAL_DIRECT_NAME = "power crystal";

export function powerCrystalFaceValue(rewardName) {
  const trimmed = String(rewardName || "").trim();
  if (trimmed.toLocaleLowerCase() === POWER_CRYSTAL_DIRECT_NAME) return 1n;
  const match = POWER_CRYSTAL_COUPON_PATTERN.exec(trimmed);
  if (!match) return 0n;
  const multiplier = { "": 1n, K: 1_000n, M: 1_000_000n }[match[2].toLocaleUpperCase()];
  return BigInt(match[1]) * multiplier;
}

export function summarizeRaffleResults(results) {
  const rewards = (Array.isArray(results) ? results : []).flatMap((result) => Array.isArray(result?.rewards) ? result.rewards : []);
  const items = groupWonRewards(rewards).sort((left, right) => {
    const priority = { NESO: 0, ASCENDANT_NESO: 0, POWER_CRYSTAL: 1, COIN: 2, EQUIPMENT: 3, FT_ITEM: 4, OTHER: 5, UNKNOWN: 6 };
    const priorityDifference = (priority[left.classification] ?? 9) - (priority[right.classification] ?? 9);
    if (priorityDifference) return priorityDifference;
    if (left.classification === "POWER_CRYSTAL" && right.classification === "POWER_CRYSTAL") {
      const faceValueDifference = powerCrystalFaceValue(right.rewardName) - powerCrystalFaceValue(left.rewardName);
      if (faceValueDifference) return faceValueDifference > 0n ? 1 : -1;
    }
    return left.rewardName.localeCompare(right.rewardName, "en");
  });
  let totalNeso = 0n;
  let totalPowerCrystal = 0n;
  for (const item of items) {
    const quantity = BigInt(item.quantity);
    if (item.classification === "NESO" || item.classification === "ASCENDANT_NESO") totalNeso += quantity;
    if (item.classification === "POWER_CRYSTAL") totalPowerCrystal += powerCrystalFaceValue(item.rewardName) * quantity;
  }
  return { totalNeso: totalNeso.toString(), totalPowerCrystal: totalPowerCrystal.toString(), items };
}

export function formatRewardQuantity(value) {
  try { return BigInt(value).toLocaleString("en-US"); } catch { return String(value || "0"); }
}

// LULU-084: never show a raw technical classification string to the user.
// Every reward classification the server can currently send must resolve to
// a human label here; anything not in this table (a future/unexpected
// server value) falls back to the same label UNKNOWN itself uses -- the raw
// code is never rendered (R1, LULU-119 code review: FT_ITEM was missing
// here and leaked as the literal string "FT_ITEM" in the badge).
const CLASSIFICATION_LABELS = Object.freeze({
  NESO: "NESO",
  POWER_CRYSTAL: "Power Crystal",
  COIN: "Coin",
  EQUIPMENT: "Equipment",
  FT_ITEM: "FT Item",
  ASCENDANT_NESO: "Ascendant NESO",
  OTHER: "Other",
  UNKNOWN: "Unknown",
});

export function rewardClassificationLabel(classification) {
  return CLASSIFICATION_LABELS[classification] || CLASSIFICATION_LABELS.UNKNOWN;
}
