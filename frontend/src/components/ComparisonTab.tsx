import { Fragment, useEffect, useMemo, useState } from "react";
import { getComparison, type ComparisonCategory, type ComparisonResponse } from "@/lib/api";
import { fmtUSD } from "@/lib/format";
import { percentFormatter } from "@/lib/chart";
import { formatDateRange, getMonthToDateRanges, getYearToDateRanges } from "@/lib/date-range";
import { getMonthlyComparison } from "@/lib/monthly-comparison";
import { useDataCache } from "@/state/data-cache";

type PresetKey = "month" | "year" | "custom";

type PeriodDraft = {
  earlierStart: string;
  earlierEnd: string;
  recentStart: string;
  recentEnd: string;
};

type ValueMode = "amount" | "percent";

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

const EARLIER_LABEL = "Earlier period";
const RECENT_LABEL = "Recent period";
function makePreset(key: "month" | "year", today = new Date()): PeriodDraft {
  const { current, previous } = key === "month" ? getMonthToDateRanges(today) : getYearToDateRanges(today);
  return {
    earlierStart: previous.start,
    earlierEnd: previous.end,
    recentStart: current.start,
    recentEnd: current.end,
  };
}

function toDisplayDate(iso?: string) {
  if (!iso) return "—";
  const [y, m, d] = iso.split("-").map((segment) => Number(segment));
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return iso;
  return dateFormatter.format(new Date(Date.UTC(y, m - 1, d)));
}

function toTimestamp(iso: string | undefined) {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
}

function formatRange(start?: string, end?: string) {
  if (!start && !end) return "—";
  if (start && !end) return toDisplayDate(start);
  if (!start && end) return toDisplayDate(end);
  if (start === end) return toDisplayDate(start);
  return `${toDisplayDate(start)} → ${toDisplayDate(end)}`;
}

const PRESETS: Array<{ key: PresetKey; label: string; compute: () => PeriodDraft }> = [
  { key: "month", label: "Month to date vs. last month", compute: () => makePreset("month") },
  { key: "year", label: "Year to date vs. last year", compute: () => makePreset("year") },
];

function hasChanges(a: PeriodDraft, b: PeriodDraft) {
  return (
    a.earlierStart !== b.earlierStart ||
    a.earlierEnd !== b.earlierEnd ||
    a.recentStart !== b.recentStart ||
    a.recentEnd !== b.recentEnd
  );
}

type PeriodEditorProps = {
  label: string;
  start: string;
  end: string;
  onChange: (next: { start: string; end: string }) => void;
  invalid: boolean;
};

function PeriodEditor({ label, start, end, onChange, invalid }: PeriodEditorProps) {
  return (
    <div className="rounded border bg-slate-50 p-3">
      <div className="text-sm font-medium text-slate-700">{label}</div>
      <div className="mt-2 grid grid-cols-2 gap-2 text-sm">
        <label className="grid gap-1">
          <span className="text-xs uppercase text-slate-500">Start</span>
          <input
            type="date"
            className="border rounded px-2 py-1"
            value={start}
            onChange={(e) => onChange({ start: e.target.value, end })}
          />
        </label>
        <label className="grid gap-1">
          <span className="text-xs uppercase text-slate-500">End</span>
          <input
            type="date"
            className="border rounded px-2 py-1"
            value={end}
            onChange={(e) => onChange({ start, end: e.target.value })}
          />
        </label>
      </div>
      <div className="mt-2 text-xs text-slate-500">{formatRange(start, end)}</div>
      {invalid && <div className="mt-1 text-xs text-rose-600">End must be on or after start.</div>}
    </div>
  );
}

function ComparisonHighlights({ data }: { data: ComparisonResponse }) {
  const groups = [
    { key: "expense", label: "Spending" },
    { key: "income", label: "Income" },
    { key: "net", label: "Net cash flow" },
  ] as const;

  return (
    <section className="rounded-lg border border-slate-200 bg-white p-4 sm:p-5">
      <h3 className="font-semibold text-slate-900">What changed</h3>
      <p className="mt-1 text-xs text-slate-600">
        {formatRange(data.periodB.start, data.periodB.end)} vs. {formatRange(data.periodA.start, data.periodA.end)}
      </p>
      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        {groups.map(({ key, label }) => {
          const recent = data.periodB.totals[key];
          const earlier = data.periodA.totals[key];
          const delta = Math.round((recent - earlier) * 100) / 100;
          const drivers = key === "net" ? [] : data.categories
            .filter((row) => row.type === key && Math.abs(row.delta) >= 0.005)
            .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
            .slice(0, 3);
          return (
            <div key={key} className="min-w-0 rounded-md bg-slate-50 p-3">
              <p className="text-sm font-medium text-slate-700">{label}</p>
              <p className="mt-1 text-xl font-semibold tabular-nums text-slate-900">
                {delta > 0 ? "+" : ""}{fmtUSD(delta, 2)}
              </p>
              <p className="text-xs tabular-nums text-slate-600">{fmtUSD(recent, 2)} vs. {fmtUSD(earlier, 2)}</p>
              {drivers.length > 0 && (
                <ul className="mt-3 space-y-1 border-t border-slate-200 pt-2 text-sm text-slate-700">
                  {drivers.map((row) => (
                    <li key={row.category} className="flex justify-between gap-2">
                      <span className="min-w-0 break-words">{row.category}</span>
                      <span className="shrink-0 tabular-nums">
                        {row.delta > 0 ? "+" : ""}{fmtUSD(row.delta, 2)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function CategoryTable({
  data,
  mode,
  onModeChange,
}: {
  data: ComparisonResponse;
  mode: ValueMode;
  onModeChange: (mode: ValueMode) => void;
}) {
  const groups = useMemo(() => {
    const byType: Record<"income" | "expense", ComparisonCategory[]> = {
      income: [],
      expense: [],
    };
    for (const row of data.categories) {
      if (Math.abs(row.amountA) <= 0.0001 && Math.abs(row.amountB) <= 0.0001) continue;
      byType[row.type].push(row);
    }
    (Object.keys(byType) as Array<"income" | "expense">).forEach((key) => {
      byType[key].sort((a, b) => Math.abs(b.amountB) - Math.abs(a.amountB));
    });
    return [
      { key: "income" as const, label: "Income categories", rows: byType.income },
      { key: "expense" as const, label: "Spending categories", rows: byType.expense },
    ];
  }, [data.categories]);

  if (groups.every((group) => group.rows.length === 0)) {
    return (
      <section className="rounded border bg-white p-4 text-sm text-slate-500">
        No category-level activity for the selected periods yet.
      </section>
    );
  }

  const totalsByType = {
    income: {
      recent: data.periodB.totals.income,
      earlier: data.periodA.totals.income,
    },
    expense: {
      recent: data.periodB.totals.expense,
      earlier: data.periodA.totals.expense,
    },
  } as const;

  const showAmounts = mode === "amount";
  const columnCount = showAmounts ? 5 : 4;

  const formatShare = (value: number | null) =>
    value != null && Number.isFinite(value) ? percentFormatter(value) : "—";

  const valueClasses = "text-right tabular-nums whitespace-nowrap";

  const toneFor = (type: "income" | "expense", delta: number | null) => {
    if (delta == null || delta === 0) return "text-slate-600";
    const positiveGood = type !== "expense";
    const isPositive = delta > 0;
    return positiveGood === isPositive ? "text-emerald-600" : "text-rose-500";
  };

  return (
    <section className="rounded border bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium text-slate-800">Category comparison</h3>
        <div className="inline-flex rounded-full border border-slate-200 bg-white p-0.5 text-xs">
          {(
            [
              { key: "amount" as const, label: "$" },
              { key: "percent" as const, label: "%" },
            ] satisfies Array<{ key: ValueMode; label: string }>
          ).map(({ key, label }) => (
            <button
              key={key}
              type="button"
              onClick={() => onModeChange(key)}
              className={`rounded-full px-3 py-1 transition ${
                mode === key ? "bg-slate-900 text-white" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-4 hidden overflow-x-auto md:block">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wide text-slate-500">
              <th className="py-2 pr-4">Category</th>
              {showAmounts ? (
                <>
                  <th className="py-2 pr-4 text-right">{EARLIER_LABEL}</th>
                  <th className="py-2 pr-4 text-right">{RECENT_LABEL}</th>
                  <th className="py-2 pr-4 text-right">Delta</th>
                  <th className="py-2 text-right">% diff</th>
                </>
              ) : (
                <>
                  <th className="py-2 pr-4 text-right">{EARLIER_LABEL} %</th>
                  <th className="py-2 pr-4 text-right">{RECENT_LABEL} %</th>
                  <th className="py-2 text-right">Δ share</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {groups.map(({ key, label, rows }) => {
              const total = totalsByType[key];
              const totalDelta = total.recent - total.earlier;
              const totalPct = total.earlier !== 0 ? totalDelta / total.earlier : null;
              const totalEarlierShare = total.earlier !== 0 ? 1 : null;
              const totalRecentShare = total.recent !== 0 ? 1 : null;
              const totalShareDelta =
                totalEarlierShare != null && totalRecentShare != null
                  ? totalRecentShare - totalEarlierShare
                  : null;
              return (
                <Fragment key={`${key}-group`}>
                  <tr>
                    <td colSpan={columnCount} className="pt-5 pb-2 text-xs font-semibold uppercase text-slate-500">
                      {label}
                    </td>
                  </tr>
                  {rows.map((row) => {
                    const delta = row.amountB - row.amountA;
                    const earlierShare = total.earlier !== 0 ? row.amountA / total.earlier : null;
                    const recentShare = total.recent !== 0 ? row.amountB / total.recent : null;
                    const shareDelta =
                      earlierShare != null && recentShare != null ? recentShare - earlierShare : null;
                    const tone = toneFor(key, showAmounts ? delta : shareDelta);
                    return (
                      <tr key={`${row.type}-${row.category}`} className="border-b last:border-b-0">
                        <td className="py-2 pr-4 text-slate-800">{row.category}</td>
                        {showAmounts ? (
                          <>
                            <td className={`py-2 pr-4 text-slate-700 ${valueClasses}`}>{fmtUSD(row.amountA)}</td>
                            <td className={`py-2 pr-4 text-slate-700 ${valueClasses}`}>{fmtUSD(row.amountB)}</td>
                            <td className={`py-2 pr-4 font-medium ${tone} ${valueClasses}`}>
                              {delta > 0 ? "+" : ""}
                              {fmtUSD(delta)}
                            </td>
                            <td className={`py-2 text-slate-600 ${valueClasses}`}>
                              {row.pct != null ? percentFormatter(row.pct) : "—"}
                            </td>
                          </>
                        ) : (
                          <>
                            <td className={`py-2 pr-4 text-slate-700 ${valueClasses}`}>{formatShare(earlierShare)}</td>
                            <td className={`py-2 pr-4 text-slate-700 ${valueClasses}`}>{formatShare(recentShare)}</td>
                            <td className={`py-2 text-right font-medium ${tone} ${valueClasses}`}>
                              {shareDelta != null ? percentFormatter(shareDelta) : "—"}
                            </td>
                          </>
                        )}
                      </tr>
                    );
                  })}
                  <tr className="font-medium">
                    <td className="py-2 pr-4 text-slate-800">Total {key}</td>
                    {showAmounts ? (
                      <>
                        <td className={`py-2 pr-4 text-slate-800 ${valueClasses}`}>{fmtUSD(total.earlier)}</td>
                        <td className={`py-2 pr-4 text-slate-800 ${valueClasses}`}>{fmtUSD(total.recent)}</td>
                        <td className={`py-2 pr-4 ${toneFor(key, totalDelta)} ${valueClasses}`}>
                          {totalDelta > 0 ? "+" : ""}
                          {fmtUSD(totalDelta)}
                        </td>
                        <td className={`py-2 text-slate-600 ${valueClasses}`}>
                          {totalPct != null ? percentFormatter(totalPct) : "—"}
                        </td>
                      </>
                    ) : (
                      <>
                        <td className={`py-2 pr-4 text-slate-800 ${valueClasses}`}>{formatShare(totalEarlierShare)}</td>
                        <td className={`py-2 pr-4 text-slate-800 ${valueClasses}`}>{formatShare(totalRecentShare)}</td>
                        <td className={`py-2 text-slate-600 ${valueClasses}`}>{formatShare(totalShareDelta)}</td>
                      </>
                    )}
                  </tr>
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="mt-4 space-y-4 md:hidden">
        {groups.map(({ key, label, rows }) => {
          const total = totalsByType[key];
          const totalDelta = total.recent - total.earlier;
          const totalEarlierShare = total.earlier !== 0 ? 1 : null;
          const totalRecentShare = total.recent !== 0 ? 1 : null;
          const totalShareDelta =
            totalEarlierShare != null && totalRecentShare != null
              ? totalRecentShare - totalEarlierShare
              : null;
          return (
            <div key={`${key}-mobile`} className="space-y-3">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</div>
              {rows.map((row) => {
                const delta = row.amountB - row.amountA;
                const earlierShare = total.earlier !== 0 ? row.amountA / total.earlier : null;
                const recentShare = total.recent !== 0 ? row.amountB / total.recent : null;
                const shareDelta =
                  earlierShare != null && recentShare != null ? recentShare - earlierShare : null;
                const tone = toneFor(key, showAmounts ? delta : shareDelta);
                const deltaLabel = showAmounts
                  ? `${delta > 0 ? '+' : ''}${fmtUSD(delta)}`
                  : shareDelta != null
                  ? `${shareDelta > 0 ? '+' : ''}${percentFormatter(shareDelta)}`
                  : '—';
                return (
                  <div key={`${row.type}-${row.category}-card`} className="rounded border bg-white p-3 shadow-sm">
                    <div className="flex items-start justify-between gap-3">
                      <span className="text-sm font-medium text-slate-800 truncate">{row.category}</span>
                      <span className={`text-sm font-semibold ${tone}`}>{deltaLabel}</span>
                    </div>
                    {showAmounts ? (
                      <dl className="mt-2 grid grid-cols-2 gap-y-1 text-xs text-slate-600">
                        <dt>Earlier</dt>
                        <dd className={valueClasses}>{fmtUSD(row.amountA)}</dd>
                        <dt>Recent</dt>
                        <dd className={valueClasses}>{fmtUSD(row.amountB)}</dd>
                      </dl>
                    ) : (
                      <dl className="mt-2 grid grid-cols-2 gap-y-1 text-xs text-slate-600">
                        <dt>Earlier share</dt>
                        <dd className={valueClasses}>{formatShare(earlierShare)}</dd>
                        <dt>Recent share</dt>
                        <dd className={valueClasses}>{formatShare(recentShare)}</dd>
                      </dl>
                    )}
                  </div>
                );
              })}
              <div className="rounded border bg-white p-3 text-sm font-medium text-slate-800">
                <div className="flex items-start justify-between gap-3">
                  <span>Total {key}</span>
                  <span className={`${toneFor(key, showAmounts ? totalDelta : totalShareDelta)} ${valueClasses}`}>
                    {showAmounts
                      ? `${totalDelta > 0 ? '+' : ''}${fmtUSD(totalDelta)}`
                      : totalShareDelta != null
                      ? `${totalShareDelta > 0 ? '+' : ''}${percentFormatter(totalShareDelta)}`
                      : '—'}
                  </span>
                </div>
                {showAmounts ? (
                  <dl className="mt-2 grid grid-cols-2 gap-y-1 text-xs text-slate-600">
                    <dt>Earlier</dt>
                    <dd className={valueClasses}>{fmtUSD(total.earlier)}</dd>
                    <dt>Recent</dt>
                    <dd className={valueClasses}>{fmtUSD(total.recent)}</dd>
                  </dl>
                ) : (
                  <dl className="mt-2 grid grid-cols-2 gap-y-1 text-xs text-slate-600">
                    <dt>Earlier share</dt>
                    <dd className={valueClasses}>{formatShare(totalEarlierShare)}</dd>
                    <dt>Recent share</dt>
                    <dd className={valueClasses}>{formatShare(totalRecentShare)}</dd>
                  </dl>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function ComparisonTab() {
  const [preset, setPreset] = useState<PresetKey>("month");
  const [draft, setDraft] = useState<PeriodDraft>(() => makePreset("month"));
  const [applied, setApplied] = useState<PeriodDraft>(() => makePreset("month"));
  const [data, setData] = useState<ComparisonResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [valueMode, setValueMode] = useState<ValueMode>("amount");
  const [retryCount, setRetryCount] = useState(0);

  const invalidEarlier = draft.earlierStart && draft.earlierEnd && draft.earlierStart > draft.earlierEnd;
  const invalidRecent = draft.recentStart && draft.recentEnd && draft.recentStart > draft.recentEnd;

  const earlierStartTs = toTimestamp(draft.earlierStart);
  const earlierEndTs = toTimestamp(draft.earlierEnd);
  const recentStartTs = toTimestamp(draft.recentStart);
  const recentEndTs = toTimestamp(draft.recentEnd);

  let periodError: string | null = null;
  if (!invalidEarlier && !invalidRecent && earlierStartTs != null && earlierEndTs != null && recentStartTs != null && recentEndTs != null) {
    if (earlierStartTs >= recentStartTs) {
      periodError = 'Earlier period must start before the recent period.';
    } else if (earlierEndTs >= recentStartTs) {
      periodError = 'Earlier period must end before the recent period begins.';
    } else if (earlierEndTs >= recentEndTs) {
      periodError = 'Recent period must finish after the earlier period.';
    }
  }

  const canSubmit =
    !!draft.earlierStart &&
    !!draft.earlierEnd &&
    !!draft.recentStart &&
    !!draft.recentEnd &&
    !invalidEarlier &&
    !invalidRecent &&
    !periodError;
  const pendingChanges = hasChanges(draft, applied);

  const filteredData = useMemo(() => {
    if (!data) return null;
    const categories = data.categories.filter(
      (row) => Math.abs(row.amountA) > 0.0001 || Math.abs(row.amountB) > 0.0001,
    );
    return { ...data, categories };
  }, [data]);

  useEffect(() => {
    let cancelled = false;
    if (!applied.earlierStart || !applied.earlierEnd || !applied.recentStart || !applied.recentEnd) return;
    setIsLoading(true);
    setError(null);
    void getComparison({
      aStart: applied.earlierStart,
      aEnd: applied.earlierEnd,
      bStart: applied.recentStart,
      bEnd: applied.recentEnd,
    })
      .then((payload) => {
        if (!cancelled) setData(payload);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : "Unable to compare periods";
        setError(message);
        setData(null);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [applied.earlierStart, applied.earlierEnd, applied.recentStart, applied.recentEnd, retryCount]);

  return (
    <div className="space-y-5">
      <section className="space-y-4 rounded-lg border bg-white p-4">
        <div>
          <div className="text-sm font-medium text-slate-700">Preset</div>
          <div className="mt-2 flex flex-wrap gap-2">
            {PRESETS.map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => {
                  setPreset(opt.key);
                  const dates = opt.compute();
                  setDraft(dates);
                  if (hasChanges(dates, applied)) {
                    setIsLoading(true);
                    setApplied(dates);
                  }
                }}
                className={`rounded-full border px-3 py-1 text-sm transition ${
                  preset === opt.key
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                }`}
                aria-pressed={preset === opt.key}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <PeriodEditor
            label={EARLIER_LABEL}
            start={draft.earlierStart}
            end={draft.earlierEnd}
            invalid={Boolean(invalidEarlier)}
            onChange={(next) => {
              setPreset("custom");
              setDraft((prev) => ({ ...prev, earlierStart: next.start, earlierEnd: next.end }));
            }}
          />
          <PeriodEditor
            label={RECENT_LABEL}
            start={draft.recentStart}
            end={draft.recentEnd}
            invalid={Boolean(invalidRecent)}
            onChange={(next) => {
              setPreset("custom");
              setDraft((prev) => ({ ...prev, recentStart: next.start, recentEnd: next.end }));
            }}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <button
            type="button"
            onClick={() => {
              if (!canSubmit) return;
              setIsLoading(true);
              if (pendingChanges) setApplied({ ...draft });
              else setRetryCount((previous) => previous + 1);
            }}
            className="rounded bg-slate-900 px-4 py-2 text-white transition disabled:cursor-not-allowed disabled:opacity-40"
            disabled={isLoading || !canSubmit || (!pendingChanges && !error)}
          >
            {isLoading && !pendingChanges ? "Comparing…" : error && !pendingChanges ? "Retry" : "Compare"}
          </button>
          <span className="text-xs text-slate-500">
            Adjust the periods and click Compare to refresh the analysis.
          </span>
        </div>
        {periodError && <div className="text-sm text-rose-600">{periodError}</div>}
        {error && <div className="text-sm text-rose-600">{error}</div>}
      </section>

      {filteredData && !isLoading && (
        <div className="space-y-4">
          <ComparisonHighlights data={filteredData} />
          <CategoryTable data={filteredData} mode={valueMode} onModeChange={setValueMode} />
          <MonthlyBenchmark />
        </div>
      )}

      {!data && !isLoading && !error && (
        <div className="rounded border bg-white p-4 text-sm text-slate-500">
          Pick your periods and run Compare to see results here.
        </div>
      )}

      {isLoading && (
        <div role="status" className="rounded border bg-white p-4 text-sm text-slate-500">Comparing periods…</div>
      )}
    </div>
  );
}

function MonthlyBenchmark() {
  const { txns } = useDataCache();
  const today = new Date();
  const { current, baseline, currentTotals, baselineTotals, months } = getMonthlyComparison(
    txns, [], today, "annual", today,
  );
  if (!baseline || !currentTotals || !baselineTotals) return null;

  return (
    <details className="rounded-lg border border-slate-200 bg-white p-4">
      <summary className="cursor-pointer font-medium text-slate-800">Monthly average benchmark</summary>
      <p className="mt-2 text-xs text-slate-600">
        {formatDateRange(current, true)} vs. the {months}-month average ({formatDateRange(baseline, true)}).
      </p>
      <dl className="mt-3 grid gap-3 sm:grid-cols-3">
        {([["expense", "Spending"], ["income", "Income"], ["net", "Net cash flow"]] as const).map(([key, label]) => (
          <div key={key}>
            <dt className="text-xs text-slate-600">{label}</dt>
            <dd className="text-sm tabular-nums text-slate-900">
              {fmtUSD(currentTotals[key], 2)} vs. {fmtUSD(baselineTotals[key], 2)}
            </dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

export default ComparisonTab;
