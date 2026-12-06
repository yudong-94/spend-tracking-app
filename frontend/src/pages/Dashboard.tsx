import { useDataCache, Tx } from "@/state/data-cache";
import { fmtUSD, fmtUSDSigned } from "@/lib/format";
import { COL } from "@/lib/colors";
import PageHeader from "@/components/PageHeader";
import { useMemo, useState } from "react";
import { BarChart, Bar, Cell, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import { X } from "lucide-react";
import { computeQuickRange, formatDateRange, getMonthBounds, getMonthToDateRanges } from "@/lib/date-range";

type Summary = { totalIncome: number; totalExpense: number; netCashFlow: number };
type CatAmt = { category: string; amount: number };
type CategorySelection = {
  label: string;
  type: "income" | "expense";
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
const chartInset = "rounded-lg border border-slate-200 bg-white p-4 sm:p-5";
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

function KPIRow({ summary }: { summary: Summary | null }) {
  const net = summary?.netCashFlow ?? 0;
  const netClass = net > 0 ? "text-emerald-600" : net < 0 ? "text-rose-600" : "text-slate-600";
  return (
    <section className="grid gap-3 sm:grid-cols-3">
      <div>
        Income: <strong className="text-emerald-600">{fmtUSD(summary?.totalIncome ?? 0)}</strong>
      </div>
      <div>
        Expense: <strong className="text-rose-600">{fmtUSD(summary?.totalExpense ?? 0)}</strong>
      </div>
      <div>
        Net: <strong className={netClass}>{fmtUSD(net)}</strong>
      </div>
    </section>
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
  kind: "income" | "expense";
  onCategoryClick?: (category: string) => void;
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
  const yCatWidth = Math.max(90, Math.min(260, Math.round(maxLabelLen * 7.2 + 16)));
  const containerHeight = Math.max(108, 28 * normalizedData.length + 38);
  const maxAmount = Math.max(0, ...normalizedData.map((x) => x.amount));
  const handleRowClick = (row: NormalizedRow) => {
    if (!onCategoryClick || row.isAggregate) return;
    onCategoryClick(row.rawCategory);
  };
  return (
    <figure className={chartInset}>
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
                <YAxis {...chartAxis} type="category" dataKey="label" width={yCatWidth} interval={0} />
                <Tooltip {...chartTooltip} />
                <Bar
                  dataKey="amount"
                  name={kind === "expense" ? "Spending" : "Income"}
                  fill={color}
                  radius={chartBarRadius}
                  maxBarSize={18}
                  cursor={onCategoryClick ? "pointer" : undefined}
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
                      disabled={!onCategoryClick || row.isAggregate}
                    >
                      <div className="flex items-baseline justify-between text-sm">
                        <span className="text-slate-600">{row.label}</span>
                        <span className="font-medium tabular-nums text-slate-700">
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
  const yIncomeCats = getBreakdown("income", y.start, y.end);
  const yExpenseCats = getBreakdown("expense", y.start, y.end);

  const previousSpending = getSummary(previous.start, previous.end).totalExpense;
  const change = Math.round((mSummary.totalExpense - previousSpending) * 100) / 100;
  const driver = canCompare && change
    ? biggestSpendingChange(mExpenseCats, getBreakdown("expense", previous.start, previous.end), change)
    : undefined;

  const trend = Array.from({ length: 6 }, (_, index) => {
    const month = getMonthBounds(today, index - 5);
    const partial = index === 5;
    const end = partial ? m.end : month.end;
    const label = monthName.format(new Date(month.start));
    return {
      month: month.start,
      label: partial ? `${label}*` : label,
      amount: firstDate && firstDate <= end ? getSummary(month.start, end).totalExpense : null,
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

  return (
    <div className="space-y-8">
      <PageHeader lastUpdated={lastSyncAt ?? null} onRefresh={onRefresh} isRefreshing={isRefreshing} />

      <section className={chartInset}>
        <h2 className={chartTitle}>Spending this month</h2>
        {isLoading && !lastSyncAt ? (
          <p role="status" className="mt-2 text-sm text-slate-500">Loading spending…</p>
        ) : (
          <>
            <p className="mt-1 text-3xl font-semibold tabular-nums text-slate-900">
              {fmtUSD(mSummary.totalExpense, 2)}
            </p>
            {canCompare ? (
              <div className="mt-1 text-sm text-slate-700">
                <p>
                  {change === 0
                    ? "Same spending as this point last month"
                    : `${fmtUSD(Math.abs(change), 2)} ${change > 0 ? "more" : "less"} than at this point last month`}
                  <span className="ml-2 text-xs text-slate-500">
                    {formatDateRange(m)} vs. {formatDateRange(previous)}
                  </span>
                </p>
                {driver && (
                  <p className="mt-1">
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
              </div>
            ) : (
              <p className="mt-1 text-sm text-slate-500">
                {hasHistory ? "No recorded history for the same period last month." : "No transactions recorded yet."}
              </p>
            )}
          </>
        )}
        {hasHistory && (
          <figure className="mt-5 border-t border-slate-200 pt-4">
            <figcaption className={chartTitle}>Spending over six months</figcaption>
            <div className="mt-3 h-40">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={trend} margin={{ left: 0, right: 16, top: 4, bottom: 4 }}>
                  <CartesianGrid {...chartGrid} vertical={false} />
                  <XAxis {...chartAxis} dataKey="label" interval={0} />
                  <YAxis {...chartAxis} width={56} tickFormatter={formatChartAxis} />
                  <Tooltip {...chartTooltip} />
                  <Bar dataKey="amount" name="Spending" fill={COL.expense} radius={chartBarRadius} maxBarSize={40}>
                    {trend.map((point) => (
                      <Cell
                        key={point.month}
                        fillOpacity={point.partial ? 0.3 : 1}
                        stroke={point.partial ? COL.expense : undefined}
                        strokeDasharray={point.partial ? "3 2" : undefined}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            <p className="mt-1 text-xs text-slate-500">* Current month through {formatDateRange({ start: m.end, end: m.end })}</p>
            <ul className="sr-only">
              {trend.map((point) => (
                <li key={point.month}>
                  {point.label} {point.amount === null ? "No history" : fmtUSD(point.amount, 2)}
                </li>
              ))}
            </ul>
          </figure>
        )}
      </section>

      <CategoryChart
        title="Spending by category this month"
        data={mExpenseCats}
        kind="expense"
        onCategoryClick={(category) =>
          openCategoryTransactions(category, "expense", { ...m, label: "This Month to Date" })
        }
      />

      <details className="rounded-lg border bg-white p-4">
        <summary className="cursor-pointer text-sm font-medium text-slate-700">
          Income and year-to-date details
        </summary>
        <div className="mt-4 space-y-4">
          <h2 className="font-semibold">This Month</h2>
          <KPIRow summary={mSummary} />
          <CategoryChart
            title="Income by category this month"
            data={mIncomeCats}
            kind="income"
            onCategoryClick={(category) =>
              openCategoryTransactions(category, "income", { ...m, label: "This Month to Date" })
            }
          />
          <h2 className="font-semibold">Year to Date</h2>
          <KPIRow summary={ySummary} />
          <div className="grid gap-4 lg:grid-cols-2">
            <CategoryChart
              title="Income by category this year"
              data={yIncomeCats}
              kind="income"
              onCategoryClick={(category) =>
                openCategoryTransactions(category, "income", { ...y, label: "Year to Date" })
              }
            />
            <CategoryChart
              title="Spending by category this year"
              data={yExpenseCats}
              kind="expense"
              onCategoryClick={(category) =>
                openCategoryTransactions(category, "expense", { ...y, label: "Year to Date" })
              }
            />
          </div>
        </div>
      </details>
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
