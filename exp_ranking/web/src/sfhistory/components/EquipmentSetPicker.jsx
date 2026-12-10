import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { useTranslation } from "../../i18n/I18nContext.jsx";
import { flattenCandidates } from "../domain/equipmentSearch.js";
import { buildEquipmentSets, findSetKeyForItem } from "../domain/equipmentGroups.js";

/**
 * IMPL_PLAN_SH66: pick equipment by walking set -> item (two rows of small
 * buttons, same look as the ranking page's job filter). The search box
 * (EquipmentSelector) stays as is; this only offers a second way in.
 *
 * `selectedItemId` is the REPRESENTATIVE id (what drives prices/latest).
 * Picking an item calls `onSelect` with the same candidate shape the search
 * list produces (`flattenCandidates`), so the tabs' `handleSelectEquipment`
 * handles both identically. Renders nothing when the server sent no groups.
 */
export default function EquipmentSetPicker({ items, selectedItemId, onSelect }) {
  const { t } = useTranslation();
  const sets = useMemo(() => buildEquipmentSets(items), [items]);
  const [shownKey, setShownKey] = useState(null);

  // Follow the selection (search box or this picker): show the selected item's set.
  useEffect(() => {
    const key = findSetKeyForItem(sets, selectedItemId);
    if (key) setShownKey(key);
  }, [sets, selectedItemId]);

  if (!sets.length) return null;
  const shown = sets.find((s) => s.setKey === shownKey) ?? sets[0];

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="sfh-field-label mr-1">{t("sfhistory.equipment.setLabel")}</span>
        {sets.map((set) => (
          <Button
            key={set.setKey}
            type="button"
            variant={set.setKey === shown.setKey ? "default" : "outline"}
            className="!px-2.5 !py-1 !text-xs"
            onClick={() => setShownKey(set.setKey)}
          >
            {set.label}
          </Button>
        ))}
      </div>
      <div className="flex flex-wrap gap-1.5 border-l-2 border-slate-700 pl-2">
        {shown.items.map((item) => (
          <Button
            key={item.itemId}
            type="button"
            variant={item.itemId === selectedItemId ? "default" : "outline"}
            className="!px-2.5 !py-1 !text-xs max-w-full text-left"
            onClick={() => onSelect(flattenCandidates([item]).find((c) => c.itemId === item.itemId))}
          >
            {item.itemName}
          </Button>
        ))}
      </div>
    </div>
  );
}
