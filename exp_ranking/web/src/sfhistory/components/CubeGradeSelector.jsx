import { useTranslation } from "../../i18n/I18nContext.jsx";
import { CUBE_GRADE_LABEL_KEYS, CUBE_GRADE_ORDER } from "../domain/cubeSeries.js";

/**
 * IMPL_PLAN_SH70 §2-2: which potential grade (rare / epic / unique /
 * legendary) the current price below is for. Same pill-button look as
 * `CubeTypeSelector`; pressing one only changes what is read from the already
 * loaded `/latest` response (no request).
 */
export default function CubeGradeSelector({ value, onChange }) {
  const { t } = useTranslation();
  return (
    <div className="sfh-select-group">
      <span className="sfh-field-label">{t("sfhistoryCube.grade.label")}</span>
      <div className="sfh-period-tabs" role="tablist">
        {CUBE_GRADE_ORDER.map((grade) => (
          <button
            key={grade}
            type="button"
            role="tab"
            aria-selected={value === grade}
            onClick={() => onChange(grade)}
            className={`sfh-period-tab ${value === grade ? "sfh-period-tab-active" : ""}`}
          >
            {t(CUBE_GRADE_LABEL_KEYS[grade])}
          </button>
        ))}
      </div>
    </div>
  );
}
