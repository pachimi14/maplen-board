import { Button } from "@/components/ui/button";
import { useTranslation } from "../../i18n/I18nContext.jsx";
import { formatCompactNeso, formatExactNeso, formatTimestamp } from "../domain/format.js";
import { PREMIUM_MULTIPLIERS } from "../domain/premium.js";

const STEP_LABELS = PREMIUM_MULTIPLIERS.map((m) => `+${Math.round((m - 1) * 100)}%`);

function TierRow({ label, currentStep, selectedStep, onPick, currentLabel }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="sfh-field-label mr-1 min-w-[5rem]">{label}</span>
      {STEP_LABELS.map((text, step) => (
        <Button
          key={step}
          type="button"
          variant={step === selectedStep ? "default" : "outline"}
          className="!px-2.5 !py-1 !text-xs"
          aria-pressed={step === selectedStep}
          onClick={() => onPick(step)}
        >
          {text}
          {step === currentStep ? <span className="ml-1 opacity-70">({currentLabel})</span> : null}
        </Button>
      ))}
    </div>
  );
}

/**
 * IMPL_PLAN_SH67 §4-1. Presentational only: the caller decides when to mount
 * it (current price present, target >= ☆16) and owns the selection state.
 * `steps` = `detectPremiumSteps` of the current prices; `selected` =
 * `{ lower, upper }`; `selectedExpected` = number | null (null hides the
 * value line); `targetStar` decides whether the upper row / its unknown
 * note is relevant.
 */
export default function PremiumPanel({ steps, selected, targetStar, selectedExpected, nextUpdateAt, onChange }) {
  const { t, language } = useTranslation();

  if (steps.lower == null) {
    return <p className="text-sm text-slate-400">{t("sfhistory.premium.unknown")}</p>;
  }
  const showUpper = steps.hasUpper && targetStar > 20;
  return (
    <div className="sfh-summary-card space-y-2">
      <h2 className="text-sm font-semibold text-slate-200">{t("sfhistory.premium.title")}</h2>
      <TierRow
        label={t("sfhistory.premium.tierLower")}
        currentStep={steps.lower}
        selectedStep={selected.lower}
        currentLabel={t("sfhistory.premium.current")}
        onPick={(step) => onChange({ ...selected, lower: step })}
      />
      {showUpper && steps.upper != null ? (
        <TierRow
          label={t("sfhistory.premium.tierUpper")}
          currentStep={steps.upper}
          selectedStep={selected.upper}
          currentLabel={t("sfhistory.premium.current")}
          onPick={(step) => onChange({ ...selected, upper: step })}
        />
      ) : null}
      {showUpper && steps.upper == null ? (
        <p className="text-sm text-slate-400">{t("sfhistory.premium.unknown")}</p>
      ) : null}
      {selectedExpected != null ? (
        <p className="text-sm text-slate-200">
          <span className="text-slate-400">{t("sfhistory.premium.selectedExpected")}: </span>
          <span className="font-semibold tabular-nums" title={formatExactNeso(selectedExpected)}>
            {formatCompactNeso(selectedExpected)}
          </span>
        </p>
      ) : null}
      {typeof nextUpdateAt === "string" && Date.parse(nextUpdateAt) > Date.now() ? (
        <p className="text-sm text-slate-400">
          {t("sfhistory.premium.nextUpdate", { date: formatTimestamp(nextUpdateAt, { locale: language }) })}
        </p>
      ) : null}
      <div className="space-y-0.5 text-xs text-slate-500">
        <p>{t("sfhistory.premium.derivedNote")}</p>
        <p>{t("sfhistory.premium.announcedNote")}</p>
      </div>
    </div>
  );
}
