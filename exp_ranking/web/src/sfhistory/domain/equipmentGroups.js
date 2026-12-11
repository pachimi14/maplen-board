// IMPL_PLAN_SH66: arrange equipment into official sets for the set picker.
// Pure. The classification itself (`item.group`) comes from the server's
// item list; this file only sorts and labels it.

const SET_LABELS = {
  BOSS_ARCANE_UMBRA_SET: "Arcane Umbra",
  BOSS_PITCHED_BOSS_SET: "Pitched Boss",
  BOSS_ABSOLAB_SET: "AbsoLab",
  BOSS_BOSS_ACCESSORY_SET: "Boss Accessory",
  NORMAL_TWILIGHT_MARK: "Twilight Mark",
  BOSS_ROOT_ABYSS_SET: "Root Abyss",
  BOSS_CYGNUS_SET: "Cygnus",
  NORMAL: "Normal",
  BOSS_ROYAL_VON_LEON_SET: "Royal Von Leon",
};

/** "RANGE_200_TO_209" -> 200. Unparseable -> 0. */
export function levelLowerBound(equipLevelType) {
  const m = /^RANGE_(\d+)_TO_\d+$/.exec(String(equipLevelType ?? ""));
  return m ? Number(m[1]) : 0;
}

export function setLabel(equipType) {
  return SET_LABELS[equipType] ?? String(equipType).replace(/_/g, " ");
}

const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** items (normalized equipment) -> [{ setKey, label, items }] */
export function buildEquipmentSets(items) {
  const sets = new Map();
  for (const item of items ?? []) {
    const equipType = item?.group?.equipType;
    if (!equipType) continue;
    if (!sets.has(equipType)) sets.set(equipType, { setKey: equipType, label: setLabel(equipType), items: [] });
    sets.get(equipType).items.push(item);
  }
  const lower = (item) => levelLowerBound(item.group.equipLevelType);
  const result = [...sets.values()];
  for (const set of result) {
    set.items.sort((a, b) => lower(b) - lower(a) || byName(a.itemName, b.itemName));
    set.top = lower(set.items[0]);
  }
  result.sort((a, b) => b.top - a.top || byName(a.label, b.label));
  return result.map(({ setKey, label, items: list }) => ({ setKey, label, items: list }));
}

/** setKey of the set that contains `itemId`, or null. */
export function findSetKeyForItem(sets, itemId) {
  const hit = sets.find((s) => s.items.some((it) => it.itemId === itemId));
  return hit ? hit.setKey : null;
}
