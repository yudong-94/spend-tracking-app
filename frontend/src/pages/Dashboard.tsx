import { useDataCache, Tx } from "@/state/data-cache";
import { fmtUSD, fmtUSDSigned } from "@/lib/format";
import { COL } from "@/lib/colors";
import PageHeader from "@/components/PageHeader";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { BarChart, Bar, Cell, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import { ArrowRight, X } from "lucide-react";
import { computeQuickRange, formatDateRange, getMonthBounds, getMonthToDateRanges } from "@/lib/date-range";

type Summary = { totalIncome: number; totalExpense: number; netCashFlow: number };
type CatAmt = { category: string; amount: number };
type CashFlowKind = "income" | "expense";
type TrendPoint = {
  month: string;
  label: string;
  income: number | null;
  expense: number | null;
  partial: boolean;
};
type CategorySelection = {
  label: string;
  type: CashFlowKind;
  start: string;
  end: string;
  rangeLabel: string;
};
const monthName = new Intl.DateTimeFormat(undefined, { month: "short", timeZone: "UTC" });
const compactUSD = new Intl.NumberFormat(undefined, {
  style: "currency",
  currency: "USD",
  notation: "compact",
});
const chartTitle = "text-sm font-medium text-slate-700";
const cardClass = "min-w-0 rounded-lg border border-slate-200 bg-white p-4 sm:p-5";
const chartAxis = {
  axisLine: false,
  tickLine: false,
  tickMargin: 8,
  tick: { fill: "#475569", fontSize: 12 },
};
const chartGrid = { stroke: COL.grid, strokeDasharray: "3 3" };
const chartTooltip = {
  formatter: (value: number | string) => fmtUSD(Number(value), 2),
  cursor: { fill: "#f1f5f9" },
  contentStyle: {
    backgroundColor: "#fff",
    border: "1px solid #e2e8f0",
    borderRadius: 8,
    color: "#0f172a",
    fontSize: 12,
    padding: "6px 10px",
  },
  itemStyle: { color: "#334155" },
};
const chartBarRadius: [number, number, number, number] = [4, 4, 4, 4];
const formatChartAxis = (value: number) => compactUSD.format(value);

const normalizeCategory = (value?: string | null) => {
  const trimmed = (value ?? "").trim();
  return trimmed || "Uncategorized";
};

function SummaryRow({ summary, highlightSpending = false }: {
  summary: Summary;
  highlightSpending?: boolean;
}) {
  const metrics = [
    { label: "Spending", amount: summary.totalExpense, color: "text-slate-900" },
    { label: "Income", amount: summary.totalIncome, color: "text-emerald-700" },
    {
      label: "Net cash flow",
      amount: summary.netCashFlow,
      color: summary.netCashFlow < 0 ? "text-rose-700" : "text-slate-900",
    },
  ];
  return (
    <dl className="grid grid-cols-3 items-start gap-2 sm:gap-6">
      {metrics.map(({ label, amount, color }, index) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs text-slate-600 sm:text-sm">{label}</dt>
          <dd className={`mt-1 break-words font-semibold tabular-nums ${color} ${
            highlightSpending && index === 0 ? "text-lg sm:text-3xl" : "text-sm sm:text-xl"
          }`}>
            {fmtUSD(amount, highlightSpending ? 2 : 0)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function CategoryChart({
  title,
  data,
  kind,
  onCategoryClick,
}: {
  title: string;
  data: CatAmt[];
  kind: CashFlowKind;
  onCategoryClick: (category: string) => void;
}) {
  const color = COL[kind];
  type ChartDatum = CatAmt & { isAggregate?: boolean };
  type NormalizedRow = { label: string; amount: number; rawCategory: string; isAggregate: boolean };
  // Prepare data: sort desc, cap to top N, group the rest as "Other"
  const MAX_BARS = 15;
  const sorted = [...data].sort((a, b) => (b.amount || 0) - (a.amount || 0));
  const othersTotal = sorted.slice(MAX_BARS - 1).reduce((s, x) => s + (x.amount || 0), 0);
  const chartData: ChartDatum[] =
    sorted.length > MAX_BARS
      ? [...sorted.slice(0, MAX_BARS - 1), { category: "Other", amount: othersTotal, isAggregate: true }]
      : sorted;
  const normalizedData: NormalizedRow[] = chartData.map((item) => {
    const normalized = normalizeCategory(item.category);
    const isAggregate = Boolean(item.isAggregate);
    const label = isAggregate ? "Other" : normalized;
    return { label, amount: item.amount || 0, rawCategory: normalized, isAggregate };
  });
  const maxLabelLen = Math.max(0, ...normalizedData.map((x) => x.label.length));
  const yCatWidth = Math.max(90, Math.min(160, Math.round(maxLabelLen * 7.2 + 16)));
  const containerHeight = Math.max(176, 28 * normalizedData.length + 38);
  const maxAmount = Math.max(0, ...normalizedData.map((x) => x.amount));
  const handleRowClick = (row: NormalizedRow) => {
    if (row.isAggregate) return;
    onCategoryClick(row.rawCategory);
  };
  return (
    <figure className={cardClass}>
      <figcaption className={chartTitle}>{title}</figcaption>
      {normalizedData.length === 0 ? (
        <p className="mt-2 text-sm text-slate-500">No data yet.</p>
      ) : (
        <>
          <div className="mt-3 hidden md:block" style={{ height: containerHeight }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                layout="vertical"
                data={normalizedData}
                margin={{ left: 0, right: 16, top: 4, bottom: 4 }}
              >
                <CartesianGrid {...chartGrid} horizontal={false} />
                <XAxis {...chartAxis} type="number" tickFormatter={formatChartAxis} />
                <YAxis
                  {...chartAxis}
                  type="category"
                  dataKey="label"
                  width={yCatWidth}
                  interval={0}
                  tickFormatter={(label: string) => label.length > 21 ? `${label.slice(0, 20)}…` : label}
                />
                <Tooltip {...chartTooltip} />
                <Bar
                  dataKey="amount"
                  name={kind === "expense" ? "Spending" : "Income"}
                  fill={color}
                  radius={chartBarRadius}
                  maxBarSize={18}
                  cursor="pointer"
                  onClick={({ payload }: { payload?: NormalizedRow }) => {
                    if (payload) handleRowClick(payload);
                  }}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-3 md:hidden">
            <ul className="space-y-3">
              {normalizedData.map((row, idx) => {
                const pct = maxAmount > 0 ? Math.min(100, (row.amount / maxAmount) * 100) : 0;
                return (
                  <li key={`${row.label.toLowerCase().replace(/\s+/g, "-")}-${idx}`}>
                    <button
                      type="button"
                      className="w-full space-y-1 rounded text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-slate-500"
                      onClick={() => handleRowClick(row)}
                      disabled={row.isAggregate}
                    >
                      <div className="flex items-baseline justify-between gap-3 text-sm">
                        <span className="text-slate-600">{row.label}</span>
                        <span className="shrink-0 font-medium tabular-nums text-slate-700">
                          {fmtUSD(row.amount, 2)}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded bg-slate-100">
                        <div
                          aria-hidden="true"
                          className="h-full rounded"
                          style={{ width: `${pct}%`, backgroundColor: color }}
                        />
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </>
      )}
    </figure>
  );
}

function TrendChart({ kind, data, through }: { kind: CashFlowKind; data: TrendPoint[]; through: string }) {
  const label = kind === "expense" ? "Spending" : "Income";
  return (
    <figure className={cardClass}>
      <figcaption className={chartTitle}>{label} over six months</figcaption>
      {data.some((point) => point[kind] !== null) ? (
        <>
          <div className="mt-3 h-44">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} margin={{ left: 0, right: 16, top: 4, bottom: 4 }}>
                <CartesianGrid {...chartGrid} vertical={false} />
                <XAxis {...chartAxis} dataKey="label" interval={0} />
                <YAxis {...chartAxis} width={56} tickFormatter={formatChartAxis} />
                <Tooltip {...chartTooltip} />
                <Bar dataKey={kind} name={label} fill={COL[kind]} radius={chartBarRadius} maxBarSize={40}>
                  {data.map((point) => (
                    <Cell
                      key={point.month}
                      fillOpacity={point.partial ? 0.3 : 1}
                      stroke={point.partial ? COL[kind] : undefined}
                      strokeDasharray={point.partial ? "3 2" : undefined}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-1 text-xs text-slate-500">* Current month through {through}</p>
          <ul className="sr-only">
            {data.map((point) => {
              const amount = point[kind];
              return <li key={point.month}>{point.label} {amount === null ? "No history" : fmtUSD(amount, 2)}</li>;
            })}
          </ul>
        </>
      ) : (
        <p className="mt-2 text-sm text-slate-500">No data yet.</p>
      )}
    </figure>
  );
}

function biggestSpendingChange(current: CatAmt[], previous: CatAmt[], totalChange: number) {
  const changes = new Map<string, number>();
  for (const { category, amount } of current) {
    const label = normalizeCategory(category);
    changes.set(label, (changes.get(label) ?? 0) + Math.round(amount * 100));
  }
  for (const { category, amount } of previous) {
    const label = normalizeCategory(category);
    changes.set(label, (changes.get(label) ?? 0) - Math.round(amount * 100));
  }

  let biggest: { category: string; cents: number } | undefined;
  for (const [category, cents] of changes) {
    if (Math.sign(cents) === Math.sign(totalChange) && Math.abs(cents) > Math.abs(biggest?.cents ?? 0)) {
      biggest = { category, cents };
    }
  }
  return biggest;
}

export default function Dashboard() {
  const { getSummary, getBreakdown, refresh, txns, isLoading, lastSyncAt } = useDataCache();
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<CategorySelection | null>(null);
  const today = new Date();
  const { current: m, previous } = getMonthToDateRanges(today);
  const y = computeQuickRange("ytd");
  const firstDate = txns.reduce((first, tx) => (!first || tx.date < first ? tx.date : first), "");
  const hasHistory = Boolean(firstDate && firstDate <= m.end);
  const canCompare = Boolean(firstDate && firstDate <= previous.end);
  const mSummary = getSummary(m.start, m.end);
  const mIncomeCats = getBreakdown("income", m.start, m.end);
  const mExpenseCats = getBreakdown("expense", m.start, m.end);
  const ySummary = getSummary(y.start, y.end);

  const previousSpending = getSummary(previous.start, previous.end).totalExpense;
  const change = Math.round((mSummary.totalExpense - previousSpending) * 100) / 100;
  const driver = canCompare && change
    ? biggestSpendingChange(mExpenseCats, getBreakdown("expense", previous.start, previous.end), change)
    : undefined;

  const trend: TrendPoint[] = Array.from({ length: 6 }, (_, index) => {
    const month = getMonthBounds(today, index - 5);
    const partial = index === 5;
    const end = partial ? m.end : month.end;
    const label = monthName.format(new Date(month.start));
    const summary = firstDate && firstDate <= end
      ? partial ? mSummary : getSummary(month.start, end)
      : null;
    return {
      month: month.start,
      label: partial ? `${label}*` : label,
      income: summary?.totalIncome ?? null,
      expense: summary?.totalExpense ?? null,
      partial,
    };
  });

  async function onRefresh() {
    setIsRefreshing(true);
    try {
      await refresh();
    } finally {
      setIsRefreshing(false);
    }
  }

  const openCategoryTransactions = (
    category: string,
    type: "income" | "expense",
    bounds: { start: string; end: string; label: string },
  ) => {
    setSelectedCategory({
      label: normalizeCategory(category),
      type,
      start: bounds.start,
      end: bounds.end,
      rangeLabel: bounds.label,
    });
  };

  const closeSelection = () => setSelectedCategory(null);

  const filteredTransactions = useMemo(() => {
    if (!selectedCategory) return [];
    return txns
      .filter((tx) => {
        if (tx.type !== selectedCategory.type) return false;
        if (selectedCategory.start && tx.date < selectedCategory.start) return false;
        if (selectedCategory.end && tx.date > selectedCategory.end) return false;
        return normalizeCategory(tx.category) === selectedCategory.label;
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [txns, selectedCategory]);

  const initialLoading = isLoading && !lastSyncAt;
  const through = formatDateRange({ start: m.end, end: m.end });

  return (
    <div className="space-y-6">
      <PageHeader lastUpdated={lastSyncAt ?? null} onRefresh={onRefresh} isRefreshing={isRefreshing} />

      <section aria-labelledby="this-month" className={cardClass}>
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h2 id="this-month" className="font-semibold text-slate-900">This month</h2>
          <span className="text-xs text-slate-500">{formatDateRange(m)}</span>
        </div>
        {initialLoading ? (
          <p role="status" className="text-sm text-slate-500">Loading dashboard…</p>
        ) : (
          <>
            <SummaryRow summary={mSummary} highlightSpending />
            <div className="mt-4 space-y-1 border-t border-slate-200 pt-3 text-sm text-slate-700">
              {canCompare ? (
                <>
                  <p>
                    {change === 0
                      ? "Same spending as this point last month."
                      : `${fmtUSD(Math.abs(change), 2)} ${change > 0 ? "more" : "less"} spent than at this point last month.`}
                    <span className="block text-xs text-slate-500 sm:ml-2 sm:inline">
                      {formatDateRange(m)} vs. {formatDateRange(previous)}
                    </span>
                  </p>
                  {driver && (
                    <p>
                      Biggest {change > 0 ? "increase" : "decrease"} was{" "}
                      <button
                        type="button"
                        className="font-medium text-slate-900 underline decoration-slate-400 underline-offset-2 hover:decoration-slate-900"
                        onClick={() => openCategoryTransactions(
                          driver.category,
                          "expense",
                          change > 0
                            ? { ...m, label: "This Month to Date" }
                            : { ...previous, label: "Same Period Last Month" },
                        )}
                      >
                        {driver.category}
                      </button>
                      {" "}({driver.cents > 0 ? "+" : "−"}{fmtUSD(Math.abs(driver.cents) / 100, 2)}).
                    </p>
                  )}
                </>
              ) : (
                <p className="text-slate-500">
                  {hasHistory ? "No recorded history for the same period last month." : "No transactions recorded yet."}
                </p>
              )}
            </div>
          </>
        )}
      </section>

      {!initialLoading && (
        <>
          {([
            { kind: "expense", label: "Spending", categories: mExpenseCats },
            { kind: "income", label: "Income", categories: mIncomeCats },
          ] as const).map(({ kind, label, categories }) => (
            <section key={kind} aria-labelledby={`${kind}-heading`} className="space-y-3">
              <h2 id={`${kind}-heading`} className="font-semibold text-slate-900">{label}</h2>
              <div className="grid items-start gap-4 md:grid-cols-2">
                <CategoryChart
                  title={`${label} by category this month`}
                  data={categories}
                  kind={kind}
                  onCategoryClick={(category) =>
                    openCategoryTransactions(category, kind, { ...m, label: "This Month to Date" })
                  }
                />
                <TrendChart kind={kind} data={trend} through={through} />
              </div>
            </section>
          ))}

          <section aria-labelledby="year-to-date" className={cardClass}>
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-2">
              <h2 id="year-to-date" className="font-semibold text-slate-900">Year to date</h2>
              <Link
                to="/analytics?tab=breakdown&range=ytd"
                className="inline-flex items-center gap-1 text-sm font-medium text-slate-700 underline-offset-2 hover:underline"
              >
                View YTD in Analytics <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
            <SummaryRow summary={ySummary} />
          </section>
        </>
      )}
      {selectedCategory ? (
        <TransactionsModal
          selection={selectedCategory}
          transactions={filteredTransactions}
          onClose={closeSelection}
        />
      ) : null}
    </div>
  );
}

function TransactionsModal({
  selection,
  transactions,
  onClose,
}: {
  selection: CategorySelection;
  transactions: Tx[];
  onClose: () => void;
}) {
  const total = useMemo(
    () => transactions.reduce((sum, tx) => sum + tx.amount, 0),
    [transactions],
  );
  const rangeDescription = `${selection.start} to ${selection.end}`;
  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/40 px-4 py-10"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="relative w-full max-w-3xl rounded-lg bg-white shadow-xl">
        <button
          type="button"
          onClick={onClose}
          className="absolute right-3 top-3 rounded-md p-1 text-slate-500 hover:text-slate-700"
          aria-label="Close category transactions"
        >
          <X className="h-4 w-4" />
        </button>
        <div className="border-b px-6 py-4 space-y-1">
          <h3 className="text-lg font-semibold text-slate-900">{selection.label}</h3>
          <p className="text-sm text-slate-600">
            {selection.rangeLabel} · {selection.type === "income" ? "Income" : "Expense"}
          </p>
          <p className="text-xs text-slate-500">
            {rangeDescription} · {transactions.length}{" "}
            {transactions.length === 1 ? "transaction" : "transactions"}
          </p>
          <p className="text-sm font-medium text-slate-800">
            Total: {fmtUSDSigned(total, selection.type)}
          </p>
        </div>
        <div className="max-h-[70vh] overflow-y-auto p-6">
          {transactions.length === 0 ? (
            <p className="text-sm text-slate-600">No transactions match this category and range yet.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-slate-500">
                  <th className="pb-2 font-medium">Date</th>
                  <th className="pb-2 font-medium">Description</th>
                  <th className="pb-2 font-medium hidden sm:table-cell">Category</th>
                  <th className="pb-2 font-medium text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {transactions.map((tx) => (
                  <tr key={tx.id ?? `${tx.date}-${tx.category}-${tx.amount}`} className="border-t border-slate-100">
                    <td className="py-2 text-slate-600 tabular-nums">{tx.date}</td>
                    <td className="py-2 text-slate-700">
                      <div className="text-sm">{tx.description || "—"}</div>
                      <div className="text-xs text-slate-500 sm:hidden">{normalizeCategory(tx.category)}</div>
                    </td>
                    <td className="py-2 text-slate-600 hidden sm:table-cell">{normalizeCategory(tx.category)}</td>
                    <td className="py-2 text-right font-medium text-slate-900 tabular-nums">
                      {fmtUSDSigned(tx.amount, tx.type)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
