import { useTranslation } from "../../i18n/I18nContext.jsx";
import { formatBandRange, formatExactAmount } from "../domain/format.js";
import { buildStepPriceRows } from "../domain/stepPrices.js";

/** IMPL_PLAN_SH63: price of each single upgrade step (☆0->☆1 ... up to
 * `maxStar`). The step label is `formatBandRange` (LULU-208's notation, not
 * rebuilt here); the price is `formatExactAmount`, with the unit named once
 * in the column header. Price column is right-aligned + `tabular-nums`.
 * IMPL_PLAN_SH67 §4-2: optional `note` (one line above the table); omitted ->
 * identical output to before. */
export default function StepPriceTable({ prices, maxStar, note }) {
  const { t } = useTranslation();
  const rows = buildStepPriceRows(prices, maxStar);

  return (
    <div className="overflow-x-auto">
      {note ? <p className="mb-2 text-xs text-slate-500">{note}</p> : null}
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-slate-400">
            <th className="py-1.5 pr-3 font-medium">{t("sfhistory.priceTable.star")}</th>
            <th className="py-1.5 font-medium text-right">{t("sfhistory.priceTable.price")}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-800">
          {rows.map((row) => (
            <tr key={row.step}>
              <td className="py-1.5 pr-3 text-slate-200">{formatBandRange(row.star)}</td>
              <td className="py-1.5 text-slate-100 text-right tabular-nums">{formatExactAmount(row.price)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
