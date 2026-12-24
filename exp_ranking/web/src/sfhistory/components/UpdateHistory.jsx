import { updateHistory } from "../domain/updateHistory.js";

export default function UpdateHistory({ series, current, updatedAt, language, t }) {
  const rows = updateHistory(series, current, updatedAt);
  if (!rows.length) return null;
  const cost = new Intl.NumberFormat(language, { maximumFractionDigits: 0 });
  const percent = new Intl.NumberFormat(language, {
    style: "percent", signDisplay: "exceptZero", maximumFractionDigits: 2,
  });
  return (
    <section className="rounded-xl border border-slate-700 p-4">
      <h2 className="mb-3 text-sm font-semibold text-slate-200">{t("sfhistory.updates.title")}</h2>
      <div className="max-h-72 overflow-auto">
        <table className="w-full whitespace-nowrap text-right text-sm tabular-nums">
          <thead className="text-xs text-slate-400">
            <tr>
              <th scope="col" className="text-left">{t("sfhistory.updates.date")} (UTC)</th>
              <th scope="col" className="px-3">{t("sfhistory.updates.cost")} (NESO)</th>
              <th scope="col">{t("sfhistory.updates.change")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ date, value, change }, index) => (
              <tr key={date + ":" + index} className="border-b border-slate-700/50 text-slate-300 first:font-semibold first:text-slate-100">
                <th scope="row" className="py-2 text-left font-normal">{date}</th>
                <td className="px-3">{cost.format(value)}</td>
                <td className={change > 0 ? "text-rose-400" : change < 0 ? "text-sky-400" : "text-slate-400"}>
                  {change == null ? "—" : percent.format(change)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
