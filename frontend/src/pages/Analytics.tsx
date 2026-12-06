import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useDataCache } from "@/state/data-cache";
import type { Tx } from "@/state/data-cache";
import { fmtUSD } from "@/lib/format";
import { COL } from "@/lib/colors";
import PageHeader from "@/components/PageHeader";
import CategorySelect from "@/components/CategorySelect";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  LineChart,
  Line,
  Legend,
} from "recharts";
import { estimateYAxisWidthFromMax, percentFormatter } from "@/lib/chart";
import ComparisonTab from "@/components/ComparisonTab";
import {
  QUICK_RANGE_OPTIONS,
  computeQuickRange,
  formatDateRange,
  getMonthBounds,
  toDateInputValue,
  isQuickRangeKey,
  type QuickRangeKey,
} from "@/lib/date-range";
import { getMonthlyComparison } from "@/lib/monthly-comparison";

// Tooltip for savings rate charts
type SavingsTooltipPayload = Array<{ value?: number | string }>;

type SimpleTooltipFormatter = (
  value: number | string,
  name: string,
  payload: unknown,
  index: number,
) => string;


function RateTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: SavingsTooltipPayload;
  label?: string;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const rawValue = payload[0]?.value;
  const v = typeof rawValue === "number" ? rawValue : Number(rawValue);
  return (
    <div className="rounded border bg-white p-2 text-sm shadow">
      <div className="font-medium">{label ?? ""}</div>
      <div>Saving rate: {Number.isFinite(v) ? percentFormatter(v) : "—"}</div>
      <div className="mt-1 text-xs text-slate-500">
        Formula: net ÷ income. Years with zero income are omitted.
      </div>
    </div>
  );
}
type Point = { month: string; income: number; expense: number; net: number };
type YearPoint = { year: string; income: number; expense: number; net: number };
type CategoryRow = { id: string; label: string; amount: number };

const formatTooltipValue: SimpleTooltipFormatter = (value) =>
  fmtUSD(typeof value === "number" ? value : Number(value));

const ym = (d: string) => d.slice(0, 7);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MIN_Y_AXIS = 56; // lower bound for Y-axis width
const MONTH_LABEL_FORMATTER = new Intl.DateTimeFormat(undefined, { month: "short", year: "numeric" });
const MAX_CATEGORY_ROWS = 15;

const formatMonthLabel = (value: string) => {
  if (!value) return value;
  const [yearStr, monthStr] = value.split("-");
  const year = Number.parseInt(yearStr, 10);
  const month = Number.parseInt(monthStr, 10);
  if (Number.isNaN(year) || Number.isNaN(month) || month < 1 || month > 12) return value;
  return MONTH_LABEL_FORMATTER.format(new Date(year, month - 1, 1));
};

const prepareCategoryRows = (items: Array<{ category: string; amount: number }>): CategoryRow[] => {
  const sorted = [...items].sort((a, b) => (b.amount || 0) - (a.amount || 0));
  if (!sorted.length) return [];
  const trimmed =
    sorted.length > MAX_CATEGORY_ROWS
      ? [
          ...sorted.slice(0, MAX_CATEGORY_ROWS - 1),
          { category: "Other", amount: sorted.slice(MAX_CATEGORY_ROWS - 1).reduce((s, x) => s + (x.amount || 0), 0) },
        ]
      : sorted;
  return trimmed.map((row, idx) => {
    const rawName = typeof row.category === "string" ? row.category.trim() : "";
    const isOtherBucket = rawName.toLowerCase() === "other";
    const label = rawName || (isOtherBucket ? "Other" : "Uncategorized");
    const idBase = rawName
      ? rawName.toLowerCase().replace(/\s+/g, "-")
      : isOtherBucket
        ? "other"
        : "uncategorized";
    return {
      id: `${idBase}-${idx}`,
      label,
      amount: row.amount || 0,
    };
  });
};

const getCategoryChartSizing = (rows: CategoryRow[]) => {
  const count = rows.length;
  const maxLabelLen = Math.max(0, ...rows.map((row) => row.label.length));
  const yAxisWidth = Math.max(90, Math.min(260, Math.round(maxLabelLen * 7.2 + 16)));
  const height = Math.max(260, Math.min(560, 28 * count + 40));
  return { height, yAxisWidth };
};

type Tab = "monthly" | "annual" | "breakdown" | "compare";
type AnalyticsView = {
  start: string;
  end: string;
  categories: string[];
  tab: Tab;
  quickRange: QuickRangeKey | "custom";
};

const ANALYTICS_STATE_KEY = "analytics-state-v1";

function readInitialView(searchParams: URLSearchParams): AnalyticsView {
  if (searchParams.get("tab") === "breakdown" && searchParams.get("range") === "ytd") {
    return { ...computeQuickRange("ytd"), categories: [], tab: "breakdown", quickRange: "ytd" };
  }

  const defaults: AnalyticsView = { start: "", end: "", categories: [], tab: "monthly", quickRange: "all" };
  if (typeof window === "undefined") return defaults;

  try {
    const raw = localStorage.getItem(ANALYTICS_STATE_KEY);
    if (!raw) return defaults;
    const saved = JSON.parse(raw) as Partial<AnalyticsView>;
    const quickRange = isQuickRangeKey(saved.quickRange) ? saved.quickRange : "custom";
    const range = quickRange === "custom"
      ? { start: saved.start ?? "", end: saved.end ?? "" }
      : computeQuickRange(quickRange);
    return {
      ...range,
      categories: Array.isArray(saved.categories) ? saved.categories : defaults.categories,
      tab: saved.tab ?? defaults.tab,
      quickRange,
    };
  } catch (error) {
    console.debug("Unable to load analytics filters", error);
    return defaults;
  }
}

const savingsRate = (totals: { income: number; net: number }) =>
  totals.income > 0 ? totals.net / totals.income : null;

const formatRate = (rate: number | null) => rate == null ? "—" : percentFormatter(rate);

function Metric({ label, value, color = "text-slate-900" }: { label: string; value: string; color?: string }) {
  return (
    <div className="rounded-lg border bg-white p-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`text-lg font-semibold tabular-nums ${color}`}>{value}</div>
    </div>
  );
}

export default function Analytics() {
  const { txns: all, getCategories, refresh, isLoading, lastSyncAt } = useDataCache();
  const [searchParams] = useSearchParams();
  const [initialView] = useState(() => readInitialView(searchParams));
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [start, setStart] = useState(initialView.start);
  const [end, setEnd] = useState(initialView.end);
  const [categories, setCategories] = useState(initialView.categories);
  const [tab, setTab] = useState(initialView.tab);
  const [quickRange, setQuickRange] = useState(initialView.quickRange);
  useEffect(() => {
    try {
      localStorage.setItem(
        ANALYTICS_STATE_KEY,
        JSON.stringify({ start, end, categories, tab, quickRange }),
      );
    } catch (error) {
      console.debug("Unable to persist analytics filters", error);
    }
  }, [start, end, categories, tab, quickRange]);

  const applyQuickRange = (key: QuickRangeKey) => {
    const { start: nextStart, end: nextEnd } = computeQuickRange(key);
    setQuickRange(key);
    setStart(nextStart);
    setEnd(nextEnd);
  };
  const clearFilters = () => {
    applyQuickRange("all");
    setCategories([]);
  };

  const categoryOptions = useMemo(() => getCategories(), [getCategories]);
  const selectedCategoryDetails = useMemo(() => {
    if (!categories.length) return [] as Array<{ name: string; type?: "income" | "expense" }>;
    const byName = new Map(categoryOptions.map((c) => [c.name, c]));
    return categories
      .map((name) => {
        const trimmed = name.trim();
        const match = byName.get(trimmed);
        return match ? { name: match.name, type: match.type } : { name: trimmed };
      })
      .filter((item) => item.name)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [categories, categoryOptions]);

  async function onRefresh() {
    setIsRefreshing(true);
    try {
      await refresh();
      setLastUpdated(Date.now());
    } finally {
      setIsRefreshing(false);
    }
  }

  // no fetching here – data comes from cache

  // Existing filtered series for the bar charts (respects start/end + category)
  const filtered = useMemo<Tx[]>(() => {
    return all.filter((r) => {
      if (start && r.date < start) return false;
      if (end && r.date > end) return false;
      if (categories.length && !categories.includes(r.category)) return false;
      return true;
    });
  }, [all, start, end, categories]);

  const today = new Date();
  const todayISO = toDateInputValue(today);
  const cutoffISO = end && end < todayISO ? end : todayISO;
  const series: Point[] = useMemo(() => {
    if (filtered.length === 0) return [];
    const by = new Map<string, Point>();
    for (const r of filtered as Tx[]) {
      const key = ym(r.date);
      const p = by.get(key) ?? { month: key, income: 0, expense: 0, net: 0 };
      if (r.type === "income") p.income += r.amount;
      else p.expense += r.amount;
      p.net = p.income - p.expense;
      by.set(key, p);
    }
    const months = [...by.keys()].sort();
    const firstMonth = new Date(`${months[0]}-01T00:00:00`);
    const chartEnd = ym(cutoffISO);
    const lastMonth = chartEnd > months[months.length - 1] ? chartEnd : months[months.length - 1];
    const lastDate = new Date(`${lastMonth}-01T00:00:00`);
    const count = (lastDate.getFullYear() - firstMonth.getFullYear()) * 12
      + lastDate.getMonth() - firstMonth.getMonth() + 1;
    return Array.from({ length: count }, (_, offset) => {
      const month = ym(getMonthBounds(firstMonth, offset).start);
      return by.get(month) ?? { month, income: 0, expense: 0, net: 0 };
    });
  }, [filtered, cutoffISO]);

  const hasIncomeData = useMemo(() => series.some((p) => p.income > 0), [series]);
  const hasExpenseData = useMemo(() => series.some((p) => p.expense > 0), [series]);
  const hasNetData = useMemo(() => series.some((p) => p.net !== 0), [series]);
  const mobileMonthlySeries = useMemo(() => {
    // Show all months, not just last 12
    const all = [...series];
    all.reverse(); // latest first for mobile list
    return all.map((p) => ({
      id: p.month,
      label: formatMonthLabel(p.month),
      income: p.income ?? 0,
      expense: p.expense ?? 0,
      net: p.net ?? 0,
    }));
  }, [series]);
  const mobileMonthlyIncomeMax = useMemo(
    () => Math.max(0, ...series.map((p) => p.income ?? 0)),
    [series],
  );
  const mobileMonthlyExpenseMax = useMemo(
    () => Math.max(0, ...series.map((p) => p.expense ?? 0)),
    [series],
  );
  const mobileMonthlyNetMax = useMemo(
    () => Math.max(0, ...series.map((p) => Math.abs(p.net ?? 0))),
    [series],
  );

  const comparison = tab === "monthly" || tab === "annual"
    ? getMonthlyComparison(
        all,
        categories,
        new Date(`${cutoffISO}T00:00:00`),
        tab,
        today,
      )
    : null;

  // Category breakdowns based on current filters
  const incomeCats = useMemo(() => {
    const by = new Map<string, number>();
    for (const r of filtered) {
      if (r.type !== "income") continue;
      by.set(r.category, (by.get(r.category) || 0) + r.amount);
    }
    return [...by.entries()].map(([category, amount]) => ({ category, amount }));
  }, [filtered]);

  const expenseCats = useMemo(() => {
    const by = new Map<string, number>();
    for (const r of filtered) {
      if (r.type !== "expense") continue;
      by.set(r.category, (by.get(r.category) || 0) + r.amount);
    }
    return [...by.entries()].map(([category, amount]) => ({ category, amount }));
  }, [filtered]);
  const incomeCategoryRows = useMemo(() => prepareCategoryRows(incomeCats), [incomeCats]);
  const expenseCategoryRows = useMemo(() => prepareCategoryRows(expenseCats), [expenseCats]);
  const incomeCategoryMax = useMemo(
    () => Math.max(0, ...incomeCategoryRows.map((row) => row.amount)),
    [incomeCategoryRows],
  );
  const expenseCategoryMax = useMemo(
    () => Math.max(0, ...expenseCategoryRows.map((row) => row.amount)),
    [expenseCategoryRows],
  );

  // Totals across the entire filtered period (used as primary KPI values)
  const totals = useMemo(() => {
    let totalIncome = 0;
    let totalExpense = 0;
    for (const r of filtered) {
      if (r.type === "income") totalIncome += r.amount;
      else totalExpense += r.amount;
    }
    const net = totalIncome - totalExpense;
    return { totalIncome, totalExpense, net };
  }, [filtered]);

  // Savings rate over the filtered period (net ÷ income)
  const periodRate = useMemo(() => {
    return totals.totalIncome > 0 ? totals.net / totals.totalIncome : null;
  }, [totals]);

  // (Overview removed) – no deltas computation needed

  // Annual aggregation (respects start/end + category like monthly)
  const annualSeries: YearPoint[] = useMemo<YearPoint[]>(() => {
    const by = new Map<string, YearPoint>();
    for (const r of filtered) {
      const key = r.date.slice(0, 4); // YYYY
      const p = by.get(key) ?? { year: key, income: 0, expense: 0, net: 0 };
      if (r.type === "income") p.income += r.amount;
      else p.expense += r.amount;
      p.net = p.income - p.expense;
      by.set(key, p);
    }
    return [...by.values()].sort((a, b) => a.year.localeCompare(b.year));
  }, [filtered]);
  const mobileAnnualSeries = useMemo(() => {
    const recent = annualSeries.slice(-10);
    recent.reverse();
    return recent.map((p) => ({
      id: p.year,
      label: p.year,
      income: p.income ?? 0,
      expense: p.expense ?? 0,
      net: p.net ?? 0,
    }));
  }, [annualSeries]);
  const mobileAnnualIncomeMax = useMemo(
    () => Math.max(0, ...mobileAnnualSeries.map((row) => row.income)),
    [mobileAnnualSeries],
  );
  const mobileAnnualExpenseMax = useMemo(
    () => Math.max(0, ...mobileAnnualSeries.map((row) => row.expense)),
    [mobileAnnualSeries],
  );
  const mobileAnnualNetMax = useMemo(
    () => Math.max(0, ...mobileAnnualSeries.map((row) => Math.abs(row.net))),
    [mobileAnnualSeries],
  );

  // Annual savings rate (net / income)
  const annualRateData = useMemo(() => {
    return annualSeries.map((p) => ({
      year: p.year,
      rate: p.income > 0 ? p.net / p.income : null,
    }));
  }, [annualSeries]);

  const hasAnnualIncomeData = useMemo(() => annualSeries.some((p) => p.income > 0), [annualSeries]);
  const hasAnnualExpenseData = useMemo(() => annualSeries.some((p) => p.expense > 0), [annualSeries]);
  const hasAnnualNetData = useMemo(() => annualSeries.some((p) => p.net !== 0), [annualSeries]);
  const hasAnnualRateData = useMemo(() => annualRateData.some((p) => p.rate != null), [annualRateData]);

  // --- YoY cumulative net (Jan..Dec). Ignores start/end; applies category filter.
  const yoyData = useMemo(() => {
    const now = new Date();
    const thisYear = now.getFullYear();
    const lastYear = thisYear - 1;
    const cutoffIdx = now.getMonth(); // 0-based: current month index

    // monthly nets for both years (12 buckets each)
    const monthly: Record<number, number[]> = {
      [thisYear]: Array(12).fill(0),
      [lastYear]: Array(12).fill(0),
    };

    for (const r of all) {
      const y = Number(r.date.slice(0, 4));
      if (y !== thisYear && y !== lastYear) continue;
      if (categories.length && !categories.includes(r.category)) continue;
      const mIdx = Number(r.date.slice(5, 7)) - 1; // 0..11
      const delta = r.type === "income" ? r.amount : -r.amount;
      monthly[y][mIdx] += delta;
    }

    // cumulative series
    const cumThis: (number | null)[] = Array(12).fill(null);
    const cumLast: number[] = Array(12).fill(0);
    let accT = 0,
      accL = 0;
    for (let i = 0; i < 12; i++) {
      accL += monthly[lastYear][i] || 0; // full year
      cumLast[i] = accL;

      if (i <= cutoffIdx) {
        // YTD only
        accT += monthly[thisYear][i] || 0;
        cumThis[i] = accT;
      } else {
        cumThis[i] = null; // makes the line stop after current month
      }
    }

    return Array.from({ length: 12 }, (_, i) => ({
      label: MONTHS[i], // Jan..Dec
      thisYear: cumThis[i],
      lastYear: cumLast[i],
    }));
  }, [all, categories]);

  const hasYoyData = useMemo(() =>
    yoyData.some((d) => ((d.thisYear ?? 0) !== 0) || ((d.lastYear ?? 0) !== 0)),
  [yoyData]);

  const renderMobileList = (
    rows: Array<{ id: string; label: string; value: number }>,
    options: {
      max: number;
      getBarColor: (value: number) => string;
      getValueClass?: (value: number) => string;
    },
  ) => {
    if (!rows.length) {
      return <div className="text-sm text-slate-500">No data</div>;
    }

    return (
      <div className="max-h-96 overflow-y-auto">
        <ul className="space-y-3">
          {rows.map((row) => {
            const pct =
              options.max > 0 ? Math.min(100, (Math.abs(row.value) / options.max) * 100) : 0;
            return (
              <li key={row.id} className="space-y-1">
                <div className="flex items-baseline justify-between text-sm">
                  <span className="text-slate-600">{row.label}</span>
                  <span
                    className={`font-medium tabular-nums ${options.getValueClass?.(row.value) ?? ""}`}
                  >
                    {fmtUSD(row.value)}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded bg-slate-200">
                  <div
                    aria-hidden="true"
                    className="h-full rounded"
                    style={{
                      width: `${pct}%`,
                      backgroundColor: options.getBarColor(row.value),
                    }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    );
  };


  return (
    <div className="space-y-6">
      <PageHeader lastUpdated={lastUpdated} onRefresh={onRefresh} isRefreshing={isRefreshing} />
      {/* Filters – desktop */}
      <div className="sticky top-0 z-10 bg-white/90 backdrop-blur supports-[backdrop-filter]:bg-white/70 border-b py-2 hidden md:block">
        <nav className="text-sm" role="tablist" aria-label="Analytics sections">
          <div className="flex gap-4">
            {([
              ["monthly", "Monthly"],
              ["annual", "Annual"],
              ["breakdown", "Breakdown"],
              ["compare", "Comparison"],
            ] as Array<[Tab, string]>).map(([key, label]) => (
              <button
                key={key}
                role="tab"
                aria-selected={tab === key}
                onClick={() => setTab(key)}
                className={`-mb-px border-b-2 px-1.5 pb-2 transition-colors ${
                  tab === key
                    ? "border-slate-900 text-slate-900 font-medium"
                    : "border-transparent text-slate-500 hover:text-slate-700"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </nav>

        {tab !== "compare" && (
          <div className="mt-3 flex flex-wrap gap-3 items-end">
            <div className="grid w-44">
              <label className="text-sm">Start</label>
              <input
                type="date"
                className="border rounded px-3 py-2"
                value={start}
                onChange={(e) => {
                  setQuickRange("custom");
                  setStart(e.target.value);
                }}
              />
            </div>
            <div className="grid w-44">
              <label className="text-sm">End</label>
              <input
                type="date"
                className="border rounded px-3 py-2"
                value={end}
                onChange={(e) => {
                  setQuickRange("custom");
                  setEnd(e.target.value);
                }}
              />
            </div>
            <div className="grid w-56">
              <label className="text-sm">Category</label>
              <CategorySelect
                multiple
                value={categories}
                onChange={setCategories}
                options={getCategories()}
                className="w-full"
                placeholder="All Categories"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2 basis-full">
              {QUICK_RANGE_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => applyQuickRange(opt.key)}
                  className={`rounded-full border px-3 py-1 text-sm transition ${
                    quickRange === opt.key
                      ? "bg-slate-900 text-white border-slate-900"
                      : "bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                  aria-pressed={quickRange === opt.key}
                >
                  {opt.label}
                </button>
              ))}
              <button
                type="button"
                onClick={clearFilters}
                className="rounded-full border border-slate-200 px-3 py-1 text-sm text-slate-600 transition hover:bg-slate-50"
              >
                Clear filters
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Filters – mobile collapsible */}
      <MobileAnalyticsFilters
        start={start}
        setStart={setStart}
        end={end}
        setEnd={setEnd}
        categories={categories}
        setCategories={setCategories}
        getCategories={getCategories}
        tab={tab}
        setTab={setTab}
        quickRange={quickRange}
        setQuickRange={setQuickRange}
        applyQuickRange={applyQuickRange}
        onClearFilters={clearFilters}
      />

      {selectedCategoryDetails.length > 0 && tab !== "compare" ? (
        <div className="text-xs sm:text-sm text-slate-600 flex flex-wrap items-start gap-1 sm:gap-2">
          <span className="text-slate-500">Categories:</span>
          <div className="flex flex-wrap gap-1.5 sm:gap-2">
            {selectedCategoryDetails.map((item) => (
              <span
                key={item.name}
                className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] sm:text-xs text-slate-700"
              >
                {item.type ? (
                  <span
                    className={`inline-block h-1.5 w-1.5 rounded-full ${
                      item.type === "income" ? "bg-emerald-500" : "bg-rose-500"
                    }`}
                  />
                ) : null}
                <span>{item.name}</span>
              </span>
            ))}
          </div>
        </div>
      ) : null}

      {comparison && (
        <section className="space-y-3">
          <h3 className="text-sm font-medium text-slate-700">Selected period totals</h3>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Metric label="Income" value={fmtUSD(totals.totalIncome)} color="text-emerald-600" />
            <Metric label="Expense" value={fmtUSD(totals.totalExpense)} color="text-rose-600" />
            <Metric label="Net" value={fmtUSD(totals.net)} color={totals.net < 0 ? "text-rose-600" : "text-emerald-600"} />
            <Metric label="Savings rate" value={formatRate(periodRate)} />
          </div>
          <div className="rounded-lg border bg-white p-3">
            <h3 className="text-sm font-medium text-slate-900">
              {tab === "monthly" ? "Month-to-date comparison" : "Latest complete month vs. monthly average"}
            </h3>
            {isLoading && !lastSyncAt ? (
              <p role="status" className="mt-1 text-xs text-slate-600">Loading comparison…</p>
            ) : comparison.baseline && comparison.currentTotals && comparison.baselineTotals ? (
              <>
                <p className="mt-1 text-xs text-slate-600">
                  {formatDateRange(comparison.current, true)} vs. {formatDateRange(comparison.baseline, true)}
                  {tab === "annual" && ` (${comparison.months}-month average)`}
                </p>
                <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {(["income", "expense", "net", "savings rate"] as const).map((metric) => {
                    const current = comparison.currentTotals;
                    const baseline = comparison.baselineTotals;
                    if (!current || !baseline) return null;
                    const label = metric.charAt(0).toUpperCase() + metric.slice(1);
                    const isRate = metric === "savings rate";
                    const currentValue = isRate ? savingsRate(current) : current[metric];
                    const baseValue = isRate ? savingsRate(baseline) : baseline[metric];
                    const format = isRate ? formatRate : (value: number | null) => fmtUSD(value ?? 0);
                    const diff = currentValue != null && baseValue != null ? currentValue - baseValue : null;
                    const percentChange = diff !== null && baseValue ? diff / Math.abs(baseValue) : null;
                    return (
                      <div key={metric} className="text-sm">
                        <p className="text-xs text-slate-500">{label}</p>
                        <p className="tabular-nums">{format(currentValue)} vs. {format(baseValue)}</p>
                        {diff !== null && (
                          <p className="text-xs tabular-nums text-slate-600">
                            {isRate
                              ? `${diff > 0 ? "+" : ""}${(diff * 100).toFixed(1)} pp`
                              : percentChange !== null
                                ? `${diff > 0 ? "+" : ""}${percentFormatter(percentChange)}`
                                : `${diff > 0 ? "+" : ""}${fmtUSD(diff, 2)}`}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <p className="mt-1 text-xs text-slate-600">
                No recorded history for {tab === "monthly" ? "the prior period" : "a monthly average"}.
              </p>
            )}
          </div>
        </section>
      )}

      {/* KPI cards for Breakdown: show totals and top categories */}
      {tab === "breakdown" && (
        <section className="grid gap-3 sm:grid-cols-4">
          {(() => {
            const totalInc = totals.totalIncome;
            const totalExp = totals.totalExpense;
            const topIncome = [...incomeCats]
              .sort((a, b) => (b.amount || 0) - (a.amount || 0))
              .slice(0, 3);
            const topExpense = [...expenseCats]
              .sort((a, b) => (b.amount || 0) - (a.amount || 0))
              .slice(0, 3);

            return (
              <>
                {/* Income */}
                <div className="rounded-lg border bg-white p-3">
                  <div className="text-xs text-slate-500">Income</div>
                  <div className="text-lg font-semibold text-emerald-600">{fmtUSD(totalInc)}</div>
                  <div className="mt-1 space-y-0.5 text-xs text-slate-600">
                    {totalInc > 0 && topIncome.length > 0 ? (
                      topIncome.map((x) => (
                        <div key={x.category}>
                          {x.category}: {fmtUSD(x.amount)} ({percentFormatter(x.amount / totalInc)})
                        </div>
                      ))
                    ) : (
                      <div className="text-slate-500">No income</div>
                    )}
                  </div>
                </div>

                {/* Expense */}
                <div className="rounded-lg border bg-white p-3">
                  <div className="text-xs text-slate-500">Expense</div>
                  <div className="text-lg font-semibold text-rose-600">{fmtUSD(totalExp)}</div>
                  <div className="mt-1 space-y-0.5 text-xs text-slate-600">
                    {totalExp > 0 && topExpense.length > 0 ? (
                      topExpense.map((x) => (
                        <div key={x.category}>
                          {x.category}: {fmtUSD(x.amount)} ({percentFormatter(x.amount / totalExp)})
                        </div>
                      ))
                    ) : (
                      <div className="text-slate-500">No expenses</div>
                    )}
                  </div>
                </div>

                {/* Net */}
                <div className="rounded-lg border bg-white p-3">
                  <div className="text-xs text-slate-500">Net</div>
                  <div className={`text-lg font-semibold ${totals.net >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
                    {fmtUSD(totals.net)}
                  </div>
                </div>

                {/* Savings rate */}
                <div className="rounded-lg border bg-white p-3">
                  <div className="text-xs text-slate-500">Savings rate</div>
                  <div className={`text-lg font-semibold ${periodRate != null && periodRate >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
                    {periodRate == null ? "—" : percentFormatter(periodRate)}
                  </div>
                </div>
              </>
            );
          })()}
        </section>
      )}

      {/* Monthly Income */}
      {tab === "monthly" && hasIncomeData && (
        <>
          <div className="hidden md:block p-4 rounded-lg border bg-white">
            <h3 className="font-medium mb-2">Monthly total income</h3>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={series} margin={{ left: 16, right: 8, top: 8, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="month" />
                  <YAxis
                    width={Math.max(
                      MIN_Y_AXIS,
                      estimateYAxisWidthFromMax(
                        Math.max(0, ...series.map((p) => p.income || 0)),
                        fmtUSD,
                      ),
                    )}
                    tickFormatter={(v: number) => fmtUSD(v)}
                  />
                  <Tooltip formatter={formatTooltipValue} />
                  <Bar dataKey="income" fill={COL.income} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div className="md:hidden p-4 rounded-lg border bg-white">
            <h3 className="font-medium mb-2">Monthly total income</h3>
            {renderMobileList(
              mobileMonthlySeries.map((row) => ({
                id: `${row.id}-income`,
                label: row.label,
                value: row.income,
              })),
              {
                max: mobileMonthlyIncomeMax,
                getBarColor: () => COL.income,
                getValueClass: () => "text-emerald-600",
              },
            )}
          </div>
        </>
      )}

      {/* Monthly Expenses */}
      {tab === "monthly" && hasExpenseData && (
        <>
          <div className="hidden md:block p-4 rounded-lg border bg-white">
            <h3 className="font-medium mb-2">Monthly total expenses</h3>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={series} margin={{ left: 16, right: 8, top: 8, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="month" />
                  <YAxis
                    width={Math.max(
                      MIN_Y_AXIS,
                      estimateYAxisWidthFromMax(
                        Math.max(0, ...series.map((p) => p.expense || 0)),
                        fmtUSD,
                      ),
                    )}
                    tickFormatter={(v: number) => fmtUSD(v)}
                  />
                  <Tooltip formatter={formatTooltipValue} />
                  <Bar dataKey="expense" fill={COL.expense} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div className="md:hidden p-4 rounded-lg border bg-white">
            <h3 className="font-medium mb-2">Monthly total expenses</h3>
            {renderMobileList(
              mobileMonthlySeries.map((row) => ({
                id: `${row.id}-expense`,
                label: row.label,
                value: row.expense,
              })),
              {
                max: mobileMonthlyExpenseMax,
                getBarColor: () => COL.expense,
                getValueClass: () => "text-rose-600",
              },
            )}
          </div>
        </>
      )}

      {/* Monthly Net */}
      {tab === "monthly" && hasNetData && (
        <>
          <div className="hidden md:block p-4 rounded-lg border bg-white">
            <h3 className="font-medium mb-2">Monthly net</h3>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={series} margin={{ left: 16, right: 8, top: 8, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="month" />
                  <YAxis
                    width={Math.max(
                      MIN_Y_AXIS,
                      estimateYAxisWidthFromMax(
                        Math.max(0, ...series.map((p) => Math.abs(p.net || 0))),
                        fmtUSD,
                      ),
                    )}
                    tickFormatter={(v: number) => fmtUSD(v)}
                  />
                  <Tooltip formatter={formatTooltipValue} />
                  <Bar dataKey="net" fill={COL.net} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div className="md:hidden p-4 rounded-lg border bg-white">
            <h3 className="font-medium mb-2">Monthly net</h3>
            {renderMobileList(
              mobileMonthlySeries.map((row) => ({
                id: `${row.id}-net`,
                label: row.label,
                value: row.net,
              })),
              {
                max: mobileMonthlyNetMax,
                getBarColor: (value) => (value >= 0 ? COL.income : COL.expense),
                getValueClass: (value) =>
                  value > 0 ? "text-emerald-600" : value < 0 ? "text-rose-600" : "text-slate-600",
              },
            )}
          </div>
        </>
      )}

      {/* Annual Income */}
      {tab === "annual" && hasAnnualIncomeData && (
        <>
          <div className="hidden md:block p-4 rounded-lg border bg-white">
            <h3 className="font-medium mb-2">Annual total income</h3>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={annualSeries} margin={{ left: 16, right: 8, top: 8, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="year" />
                  <YAxis
                    width={Math.max(
                      MIN_Y_AXIS,
                      estimateYAxisWidthFromMax(
                        Math.max(0, ...annualSeries.map((p) => p.income || 0)),
                        fmtUSD,
                      ),
                    )}
                    tickFormatter={(v: number) => fmtUSD(v)}
                  />
                  <Tooltip formatter={formatTooltipValue} />
                  <Bar dataKey="income" fill={COL.income} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div className="md:hidden p-4 rounded-lg border bg-white">
            <h3 className="font-medium mb-2">Annual total income</h3>
            {renderMobileList(
              mobileAnnualSeries.map((row) => ({
                id: `${row.id}-income`,
                label: row.label,
                value: row.income,
              })),
              {
                max: mobileAnnualIncomeMax,
                getBarColor: () => COL.income,
                getValueClass: () => "text-emerald-600",
              },
            )}
          </div>
        </>
      )}

      {/* Annual Expenses */}
      {tab === "annual" && hasAnnualExpenseData && (
        <>
          <div className="hidden md:block p-4 rounded-lg border bg-white">
            <h3 className="font-medium mb-2">Annual total expenses</h3>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={annualSeries} margin={{ left: 16, right: 8, top: 8, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="year" />
                  <YAxis
                    width={Math.max(
                      MIN_Y_AXIS,
                      estimateYAxisWidthFromMax(
                        Math.max(0, ...annualSeries.map((p) => p.expense || 0)),
                        fmtUSD,
                      ),
                    )}
                    tickFormatter={(v: number) => fmtUSD(v)}
                  />
                  <Tooltip formatter={formatTooltipValue} />
                  <Bar dataKey="expense" fill={COL.expense} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div className="md:hidden p-4 rounded-lg border bg-white">
            <h3 className="font-medium mb-2">Annual total expenses</h3>
            {renderMobileList(
              mobileAnnualSeries.map((row) => ({
                id: `${row.id}-expense`,
                label: row.label,
                value: row.expense,
              })),
              {
                max: mobileAnnualExpenseMax,
                getBarColor: () => COL.expense,
                getValueClass: () => "text-rose-600",
              },
            )}
          </div>
        </>
      )}

      {/* Annual Net */}
      {tab === "annual" && hasAnnualNetData && (
        <>
          <div className="hidden md:block p-4 rounded-lg border bg-white">
            <h3 className="font-medium mb-2">Annual net</h3>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={annualSeries} margin={{ left: 16, right: 8, top: 8, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="year" />
                  <YAxis
                    width={Math.max(
                      MIN_Y_AXIS,
                      estimateYAxisWidthFromMax(
                        Math.max(0, ...annualSeries.map((p) => Math.abs(p.net || 0))),
                        fmtUSD,
                      ),
                    )}
                    tickFormatter={(v: number) => fmtUSD(v)}
                  />
                  <Tooltip formatter={formatTooltipValue} />
                  <Bar dataKey="net" fill={COL.net} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div className="md:hidden p-4 rounded-lg border bg-white">
            <h3 className="font-medium mb-2">Annual net</h3>
            {renderMobileList(
              mobileAnnualSeries.map((row) => ({
                id: `${row.id}-net`,
                label: row.label,
                value: row.net,
              })),
              {
                max: mobileAnnualNetMax,
                getBarColor: (value) => (value >= 0 ? COL.income : COL.expense),
                getValueClass: (value) =>
                  value > 0 ? "text-emerald-600" : value < 0 ? "text-rose-600" : "text-slate-600",
              },
            )}
          </div>
        </>
      )}

      {/* Annual Savings Rate */}
      {tab === "annual" && hasAnnualRateData && (
      <div className="p-4 rounded-lg border bg-white">
        <h3 className="font-medium mb-2">Annual savings rate</h3>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={annualRateData} margin={{ left: 16, right: 8, top: 8, bottom: 8 }}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="year" />
              <YAxis
                width={Math.max(
                  MIN_Y_AXIS,
                  estimateYAxisWidthFromMax(
                    Math.max(
                      0,
                      ...annualRateData.map((d) => (d.rate == null ? 0 : Math.abs(d.rate))),
                    ),
                    (n) => percentFormatter(n),
                  ),
                )}
                tickFormatter={(v: number) => percentFormatter(v)}
              />
              <Tooltip content={<RateTooltip />} />
              <Line
                type="monotone"
                dataKey="rate"
                stroke={COL.net}
                strokeWidth={2}
                dot={false}
                connectNulls
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
      )}

      {/* NEW: YoY cumulative net (YTD) */}
      {tab === "annual" && (
      <div className="p-4 rounded-lg border bg-white">
        <h3 className="font-medium mb-2">YoY cumulative net (YTD)</h3>
        <div className="text-xs text-neutral-500 mb-2">
          Category filter applies; date range is ignored for this comparison.
        </div>
        {hasYoyData ? (
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={yoyData} margin={{ left: 16, right: 8, top: 8, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="label" />
                <YAxis
                  width={Math.max(
                    MIN_Y_AXIS,
                    estimateYAxisWidthFromMax(
                      Math.max(
                        0,
                        ...yoyData
                          .map((d) => [d.thisYear, d.lastYear])
                          .flat()
                          .filter((x) => x != null)
                          .map((x) => Math.abs(x as number)),
                      ),
                      fmtUSD,
                    ),
                  )}
                  tickFormatter={(v: number) => fmtUSD(v)}
                />
                <Tooltip formatter={formatTooltipValue} />
                <Legend />
                <Line
                  type="monotone"
                  dataKey="thisYear"
                  name={`${new Date().getFullYear()} YTD`}
                  stroke={COL.net}
                  strokeWidth={2}
                  dot={false}
                  connectNulls={false}
                />
                <Line
                  type="monotone"
                  dataKey="lastYear"
                  name={`${new Date().getFullYear() - 1} (full)`}
                  stroke="#9ca3af"
                  strokeWidth={2}
                  strokeDasharray="5 5"
                  dot={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <div className="text-sm text-neutral-500">No data for selected filters.</div>
        )}
      </div>
      )}

      {/* Category breakdown (based on filters) */}
      {tab === "breakdown" && (
        <section className="grid gap-6 lg:grid-cols-2">
          {/* Income by category */}
          <div className="p-4 rounded-lg border bg-white">
            <h3 className="font-medium mb-2">Income by category</h3>
            {incomeCategoryRows.length === 0 ? (
              <div className="text-sm text-neutral-500">No data yet.</div>
            ) : (
              <>
                {(() => {
                  const { height, yAxisWidth } = getCategoryChartSizing(incomeCategoryRows);
                  return (
                    <div className="hidden md:block" style={{ height }}>
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          layout="vertical"
                          data={incomeCategoryRows.map((row) => ({
                            name: row.label,
                            amount: row.amount,
                          }))}
                          margin={{ left: 16, right: 16, top: 8, bottom: 8 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" />
                          <XAxis type="number" tickFormatter={(v: number) => fmtUSD(Number(v))} />
                          <YAxis type="category" dataKey="name" width={yAxisWidth} tick={{ fontSize: 12 }} />
                          <Tooltip formatter={formatTooltipValue} />
                          <Bar dataKey="amount" fill={COL.income} radius={[0, 4, 4, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  );
                })()}
                <div className="md:hidden">
                  {renderMobileList(
                    incomeCategoryRows.map((row) => ({
                      id: row.id,
                      label: row.label,
                      value: row.amount,
                    })),
                    {
                      max: incomeCategoryMax,
                      getBarColor: () => COL.income,
                      getValueClass: () => "text-emerald-600",
                    },
                  )}
                </div>
              </>
            )}
          </div>

          {/* Expense by category */}
          <div className="p-4 rounded-lg border bg-white">
            <h3 className="font-medium mb-2">Expense by category</h3>
            {expenseCategoryRows.length === 0 ? (
              <div className="text-sm text-neutral-500">No data yet.</div>
            ) : (
              <>
                {(() => {
                  const { height, yAxisWidth } = getCategoryChartSizing(expenseCategoryRows);
                  return (
                    <div className="hidden md:block" style={{ height }}>
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          layout="vertical"
                          data={expenseCategoryRows.map((row) => ({
                            name: row.label,
                            amount: row.amount,
                          }))}
                          margin={{ left: 16, right: 16, top: 8, bottom: 8 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" />
                          <XAxis type="number" tickFormatter={(v: number) => fmtUSD(Number(v))} />
                          <YAxis type="category" dataKey="name" width={yAxisWidth} tick={{ fontSize: 12 }} />
                          <Tooltip formatter={formatTooltipValue} />
                          <Bar dataKey="amount" fill={COL.expense} radius={[0, 4, 4, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  );
                })()}
                <div className="md:hidden">
                  {renderMobileList(
                    expenseCategoryRows.map((row) => ({
                      id: row.id,
                      label: row.label,
                      value: row.amount,
                    })),
                    {
                      max: expenseCategoryMax,
                      getBarColor: () => COL.expense,
                      getValueClass: () => "text-rose-600",
                    },
                  )}
                </div>
              </>
            )}
          </div>
        </section>
      )}
      {tab === "compare" && <ComparisonTab />}
    </div>
  );
}

// Collapsible mobile filter + tabs for Analytics
function MobileAnalyticsFilters({
  start,
  setStart,
  end,
  setEnd,
  categories,
  setCategories,
  getCategories,
  tab,
  setTab,
  quickRange,
  setQuickRange,
  applyQuickRange,
  onClearFilters,
}: {
  start: string;
  setStart: (v: string) => void;
  end: string;
  setEnd: (v: string) => void;
  categories: string[];
  setCategories: (v: string[]) => void;
  getCategories: () => { id: string; name: string; type: "income" | "expense" }[];
  tab: Tab;
  setTab: (t: Tab) => void;
  quickRange: QuickRangeKey | "custom";
  setQuickRange: (key: QuickRangeKey | "custom") => void;
  applyQuickRange: (key: QuickRangeKey) => void;
  onClearFilters: () => void;
}) {
  const [showFilterPanel, setShowFilterPanel] = useState(false);
  const showFilters = tab !== "compare";

  return (
    <div className="md:hidden sticky top-0 z-10 bg-white/90 backdrop-blur supports-[backdrop-filter]:bg-white/70 border-b py-2">
      <div className="flex gap-2 overflow-x-auto pb-2">
        {([
          ["monthly", "Monthly"],
          ["annual", "Annual"],
          ["breakdown", "Breakdown"],
          ["compare", "Comparison"],
        ] as Array<[Tab, string]>).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key as Tab)}
            className={`rounded-full border px-3 py-1 text-sm transition ${
              tab === key ? "bg-slate-900 text-white border-slate-900" : "bg-white text-slate-600 hover:bg-slate-50"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {showFilters && (
        <>
          <button
            className="mt-2 w-full rounded border bg-white px-3 py-2 text-left"
            onClick={() => setShowFilterPanel((v) => !v)}
          >
            {showFilterPanel ? "Hide filters" : "Show filters"}
          </button>
          {showFilterPanel && (
            <div className="mt-2 space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="date"
                  className="border rounded px-3 py-2"
                  value={start}
                  onChange={(e) => {
                    setQuickRange("custom");
                    setStart(e.target.value);
                  }}
                />
                <input
                  type="date"
                  className="border rounded px-3 py-2"
                  value={end}
                  onChange={(e) => {
                    setQuickRange("custom");
                    setEnd(e.target.value);
                  }}
                />
              </div>
              <div className="flex flex-wrap gap-2">
                {QUICK_RANGE_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => applyQuickRange(opt.key)}
                    className={`rounded-full border px-2.5 py-1 text-xs transition ${
                      quickRange === opt.key
                        ? "bg-slate-900 text-white border-slate-900"
                        : "bg-white text-slate-600 hover:bg-slate-50"
                    }`}
                    aria-pressed={quickRange === opt.key}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <CategorySelect
                multiple
                value={categories}
                onChange={setCategories}
                options={getCategories()}
                className="w-full"
                placeholder="All Categories"
              />
              <button
                type="button"
                onClick={() => {
                  onClearFilters();
                  setShowFilterPanel(false);
                }}
                className="w-full rounded border border-slate-200 px-3 py-2 text-sm text-slate-600 transition hover:bg-slate-50"
              >
                Clear filters
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
