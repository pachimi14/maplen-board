// IMPL_PLAN_SH67 §4-1: the premium step selection is tagged with the context
// key it was made in (item | range | current steps). When the key differs the
// pick must be DROPPED (not merely ignored), otherwise returning to the same
// key later would resurrect it.
/** @returns the pick if it still belongs to `key`, else `null`. */
export function reconcilePremiumPick(pick, key) {
  return pick != null && pick.key === key ? pick : null;
}
