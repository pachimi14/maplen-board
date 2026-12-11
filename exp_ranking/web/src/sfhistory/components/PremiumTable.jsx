import { useTranslation } from "../../i18n/I18nContext.jsx";
import { formatCompactNeso, formatExactNeso } from "../domain/format.js";
import { premiumStepLabel, selectedRowKey } from "../domain/postRevamp.js";

function Row({ label, mark, value, selected, onPick }) {
  return (
    <li>
      <button
        type="button"
        aria-pressed={selected}
        onClick={onPick}
        className={`sfh-premium-row flex w-full items-center justify-between gap-3 rounded-lg px-3 py-1.5 text-left text-sm ${selected ? "sfh-premium-row-selected" : ""}`}
      >
        <span className="text-slate-200">
          {label}
          {mark ? <span className="ml-2 rounded px-1.5 py-0.5 text-[11px] text-slate-300" style={{ background: "rgba(148,163,184,0.25)" }}>{mark}</span> : null}
        </span>
        <span className="font-semibold tabular-nums text-slate-100" title={value != null ? formatExactNeso(value) : undefined}>
          {value != null ? formatCompactNeso(value) : "--"}
        </span>
      </button>
    </li>
  );
}

/**
 * IMPL_PLAN_SH75 §2-5: "next update with a premium" table -- the current
 * price, then ☆15~19 and ☆20+ both set to each premium step. Pressing a row
 * selects it (`onPick` gets the `{lower, upper}` pick; the 1-step table below
 * follows). `table` = `buildPremiumTable`'s result, or `null` when the steps
 * cannot be determined (one `premium.unknown` line then).
 */
export default function PremiumTable({ table, steps, selected, onPick }) {
  const { t } = useTranslation();
  if (!table) {
    return <p className="text-sm text-slate-400">{t("sfhistory.premium.unknown")}</p>;
  }
  const picked = selectedRowKey(steps, selected);
  const currentName = table.current.label.kind === "same"
    ? premiumStepLabel(table.current.label.step)
    : `${t("sfhistory.premium.tierLower")} ${premiumStepLabel(table.current.label.lower)} / ${t("sfhistory.premium.tierUpper")} ${premiumStepLabel(table.current.label.upper)}`;
  const mark = t("sfhistory.premium.currentMark");
  return (
    <div className="sfh-summary-card space-y-2">
      <div>
        <h2 className="text-sm font-semibold text-slate-200">{t("sfhistory.premium.title")}</h2>
        <p className="text-xs text-slate-400">{t("sfhistory.premium.hint")}</p>
      </div>
      <ul className="space-y-1">
        <Row
          label={`${t("sfhistory.premium.rowCurrent")} (${currentName})`}
          mark={mark}
          value={table.current.value}
          selected={picked === "current"}
          onPick={() => onPick("current")}
        />
        {table.steps.map((row) => (
          <Row
            key={row.step}
            label={premiumStepLabel(row.step)}
            mark={row.isCurrent ? mark : null}
            value={row.value}
            selected={picked === row.step}
            onPick={() => onPick(row.step)}
          />
        ))}
      </ul>
      <div className="space-y-0.5 text-xs text-slate-500">
        <p>{t("sfhistory.premium.derivedNote")}</p>
        <p>{t("sfhistory.premium.announcedNote")}</p>
      </div>
    </div>
  );
}
