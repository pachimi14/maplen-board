import { useTranslation } from "../../../i18n/I18nContext.jsx";

/**
 * IMPL_PLAN_SH52: which of the item's cubes (Occult / Bonus Occult / Red /
 * Black / Bonus Potential / White) the cube-history chart is showing.
 * `cubes` is `[{ cubeItemId, cubeName }]` straight from the server -- names
 * are the server's (`discovery.cube_display_name`), in-game item names stay
 * English in every locale. Same CSS classes as `../../components/
 * CubeTypeSelector.jsx` (the SH-41 4-cube selector) and the same label key;
 * only the option source differs (discovery has 6 cubes keyed by itemId, not
 * the 4 `cube_sub_type`s) -- no new CSS.
 */
export default function DiscoveryCubeTypeSelector({ cubes, value, onChange }) {
  const { t } = useTranslation();
  return (
    <div className="sfh-select-group">
      <span className="sfh-field-label">{t("sfhistoryCube.cubeType.label")}</span>
      <div className="sfh-period-tabs" role="tablist">
        {cubes.map((cube) => (
          <button
            key={cube.cubeItemId}
            type="button"
            role="tab"
            aria-selected={value === cube.cubeItemId}
            onClick={() => onChange(cube.cubeItemId)}
            className={`sfh-period-tab ${value === cube.cubeItemId ? "sfh-period-tab-active" : ""}`}
          >
            {cube.cubeName}
          </button>
        ))}
      </div>
    </div>
  );
}
