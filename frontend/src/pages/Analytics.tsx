import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import CategorySelect from "@/components/CategorySelect";
import ComparisonTab from "@/components/ComparisonTab";
import PageHeader from "@/components/PageHeader";
import { COL } from "@/lib/colors";
import { estimateYAxisWidthFromMax, percentFormatter } from "@/lib/chart";
import {
  QUICK_RANGE_OPTIONS,
  computeQuickRange,
  formatDateRange,
  getMonthBounds,
  isQuickRangeKey,
  toDateInputValue,
  type QuickRangeKey,
} from "@/lib/date-range";
import { fmtUSD } from "@/lib/format";
import { useDataCache, type Tx } from "@/state/data-cache";

type Tab = "trends" | "breakdown" | "compare";
type Interval = "month" | "year";
type Metric = "expense" | "income" | "net" | "rate";
type Range = { start: string; end: string };
type RangeKey = QuickRangeKey | "last-12-months" | "custom";
type View = Range & {
  categories: string[];
  tab: Tab;
  quickRange: RangeKey;
  interval: Interval;
  metric: Metric;
};
type Totals = { expense: number; income: number };
type TrendPoint = { label: string; period: Range; partial: boolean; value: number | null };

const STATE_KEY = "analytics-state-v1";
const rangeOptions = [
  { key: "last-12-months", label: "Last 12 months" },
  ...QUICK_RANGE_OPTIONS,
] as const;
const metrics = {
  expense: { label: "Spending", color: COL.expense },
  income: { label: "Income", color: COL.income },
  net: { label: "Net cash flow", color: COL.net },
  rate: { label: "Savings rate", color: COL.net },
} as const;
const metricKeys = ["expense", "income", "net", "rate"] as const;
const monthLabel = new Intl.DateTimeFormat(undefined, { month: "short", year: "2-digit", timeZone: "UTC" });
const compactUSD = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", notation: "compact" });
const panel = "min-w-0 rounded-lg border border-slate-200 bg-white p-4 sm:p-5";

function quickRangeBounds(key: Exclude<RangeKey, "custom">): Range {
  if (key !== "last-12-months") return computeQuickRange(key);
  const now = new Date();
  return { start: getMonthBounds(now, -11).start, end: toDateInputValue(now) };
}

function readInitialView(searchParams: URLSearchParams): View {
  const defaults: View = {
    ...quickRangeBounds("last-12-months"),
    quickRange: "last-12-months",
    categories: [],
    tab: "trends",
    interval: "month",
    metric: "expense",
  };
  try {
    if (typeof window !== "undefined") {
      const raw = localStorage.getItem(STATE_KEY);
      if (raw) {
        const saved = JSON.parse(raw) as Partial<Omit<View, "tab">> & { tab?: string };
        const savedTab: string | undefined = saved.tab;
        defaults.tab = savedTab === "breakdown" || savedTab === "compare" ? savedTab : "trends";
        defaults.interval = saved.interval === "year" || savedTab === "annual" ? "year" : "month";
        defaults.metric = saved.metric && metricKeys.includes(saved.metric) ? saved.metric : "expense";
        defaults.categories = Array.isArray(saved.categories) ? saved.categories : [];
        if (saved.quickRange === "custom") {
          Object.assign(defaults, { start: saved.start || "", end: saved.end || "", quickRange: "custom" });
        } else if (saved.quickRange === "last-12-months" || isQuickRangeKey(saved.quickRange)) {
          Object.assign(defaults, quickRangeBounds(saved.quickRange), { quickRange: saved.quickRange });
        }
      }
    }
  } catch (error) {
    console.debug("Unable to load analytics filters", error);
  }
  if (searchParams.get("tab") === "breakdown" && searchParams.get("range") === "ytd") {
    return { ...defaults, ...quickRangeBounds("ytd"), categories: [], tab: "breakdown", quickRange: "ytd" };
  }
  return defaults;
}

function periodTotals(rows: Tx[]): Totals {
  const totals = { expense: 0, income: 0 };
  for (const row of rows) totals[row.type] += row.amount;
  return totals;
}

function metricValue({ expense, income }: Totals, metric: Metric) {
  if (metric === "net") return income - expense;
  if (metric === "rate") return income > 0 ? (income - expense) / income : null;
  return metric === "income" ? income : expense;
}

function getTrendPoints(
  rows: Tx[],
  interval: Interval,
  metric: Metric,
  range: Range,
  firstDate: string,
): TrendPoint[] {
  if (!firstDate || range.end < firstDate || (range.start && range.end < range.start)) return [];
  const width = interval === "month" ? 7 : 4;
  const byPeriod = new Map<string, Totals>();
  for (const row of rows) {
    const key = row.date.slice(0, width);
    const totals = byPeriod.get(key) ?? { expense: 0, income: 0 };
    totals[row.type] += row.amount;
    byPeriod.set(key, totals);
  }

  const start = range.start || firstDate;
  const first = new Date(start + "T00:00:00");
  const last = new Date(range.end + "T00:00:00");
  if (!Number.isFinite(first.getTime()) || !Number.isFinite(last.getTime())) return [];

  const yearOffset = last.getFullYear() - first.getFullYear();
  const count = interval === "month" ? yearOffset * 12 + last.getMonth() - first.getMonth() + 1 : yearOffset + 1;
  return Array.from({ length: count }, (_, index) => {
    const year = first.getFullYear() + index;
    const bounds = interval === "month"
      ? getMonthBounds(first, index)
      : { start: toDateInputValue(new Date(year, 0, 1)), end: toDateInputValue(new Date(year, 11, 31)) };
    const period = {
      start: bounds.start < start ? start : bounds.start,
      end: bounds.end > range.end ? range.end : bounds.end,
    };
    if (period.start < firstDate && firstDate <= period.end) period.start = firstDate;
    const partial = period.start > bounds.start || period.end < bounds.end;
    const label = interval === "month" ? monthLabel.format(new Date(bounds.start)) : String(year);
    const totals = byPeriod.get(bounds.start.slice(0, width));
    return {
      label: partial ? label + "*" : label,
      period,
      partial,
      value: period.end < firstDate ? null : metricValue(totals ?? { expense: 0, income: 0 }, metric),
    };
  });
}

function TrendChart({ points, metric }: { points: TrendPoint[]; metric: Metric }) {
  const { label, color } = metrics[metric];
  const formatValue = metric === "rate" ? percentFormatter : (value: number) => fmtUSD(value, 2);
  const formatAxis = metric === "rate" ? percentFormatter : (value: number) => compactUSD.format(value);
  const hasData = points.some((point) => point.value !== null);
  const maxValue = Math.max(0, ...points.map((point) => Math.abs(point.value ?? 0)));
  const axis = { axisLine: false, tickLine: false, tickMargin: 8, tick: { fontSize: 12, fill: "#475569" } };
  return (
    <figure className={panel}>
      <figcaption className="font-semibold text-slate-900">{label} trend</figcaption>
      {hasData ? (
        <>
          <div className="mt-4 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={points} margin={{ left: 0, right: 12, top: 4, bottom: 4 }}>
                <CartesianGrid stroke={COL.grid} strokeDasharray="3 3" vertical={false} />
                <XAxis {...axis} dataKey="label" interval="preserveStartEnd" minTickGap={10} />
                <YAxis {...axis} width={estimateYAxisWidthFromMax(maxValue, formatAxis)} tickFormatter={formatAxis} />
                <Tooltip
                  cursor={{ fill: "#f1f5f9" }}
                  contentStyle={{ borderRadius: 8, borderColor: "#e2e8f0", fontSize: 12 }}
                  formatter={(value: number | string) => formatValue(Number(value))}
                  labelFormatter={(heading: string | number, payload: readonly { payload?: TrendPoint }[]) => {
                    const period = payload[0]?.payload?.period;
                    return period ? formatDateRange(period, true) : heading;
                  }}
                />
                <Bar dataKey="value" name={label} fill={color} radius={[4, 4, 4, 4]} maxBarSize={44}>
                  {points.map((point) => (
                    <Cell
                      key={point.period.start}
                      fillOpacity={point.partial ? 0.3 : 1}
                      stroke={point.partial ? color : undefined}
                      strokeDasharray={point.partial ? "3 2" : undefined}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          {points.some((point) => point.partial && point.value !== null) && (
            <p className="mt-2 text-xs text-slate-500">* Partial period</p>
          )}
          <ul className="sr-only">
            {points.map((point) => (
              <li key={point.period.start}>
                {formatDateRange(point.period, true)} {point.value === null ? "No data" : formatValue(point.value)}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="mt-2 text-sm text-slate-500">
          {metric === "rate" ? "Savings rate requires income in the selected period." : "No data for the selected period."}
        </p>
      )}
    </figure>
  );
}

function Breakdown({ rows, range, totals }: { rows: Tx[]; range: Range; totals: Totals }) {
  const groups = { expense: new Map<string, number>(), income: new Map<string, number>() };
  for (const row of rows) {
    const group = groups[row.type];
    group.set(row.category, (group.get(row.category) ?? 0) + row.amount);
  }
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      {(["expense", "income"] as const).map((kind) => (
        <section key={kind} className={panel}>
          <h3 className="font-semibold text-slate-900">{metrics[kind].label} by category</h3>
          <p className="mt-1 text-sm tabular-nums text-slate-600">{fmtUSD(totals[kind], 2)} total</p>
          {groups[kind].size > 0 ? (
            <ul className="mt-3 divide-y divide-slate-100">
              {[...groups[kind]].sort((a, b) => b[1] - a[1]).map(([category, amount]) => {
                const share = totals[kind] > 0 ? amount / totals[kind] : null;
                const query = new URLSearchParams({ type: kind, category, start: range.start, end: range.end });
                return (
                  <li key={category}>
                    <Link
                      to={"/transactions?" + query}
                      className="group flex items-center gap-2 rounded px-1 py-2.5 text-sm hover:bg-slate-50 focus-visible:outline-slate-500"
                    >
                      <span className="min-w-0 flex-1 break-words font-medium text-slate-700 group-hover:underline">{category.trim() || "Uncategorized"}</span>
                      <span className="shrink-0 tabular-nums text-slate-900">{fmtUSD(amount, 2)}</span>
                      <span className="w-12 shrink-0 text-right text-xs tabular-nums text-slate-500">
                        {share === null ? "—" : percentFormatter(share)}
                      </span>
                      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : <p className="mt-3 text-sm text-slate-500">No data for the selected period.</p>}
        </section>
      ))}
    </div>
  );
}

function choiceClass(selected: boolean) {
  return "rounded-full border px-3 py-1.5 text-sm " + (
    selected ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
  );
}

export default function Analytics() {
  const { txns, getCategories, refresh, isLoading, lastSyncAt } = useDataCache();
  const [searchParams] = useSearchParams();
  const [view, setView] = useState(() => readInitialView(searchParams));
  const [isRefreshing, setIsRefreshing] = useState(false);
  const { start, end, categories, tab, quickRange, interval, metric } = view;
  useEffect(() => {
    try {
      localStorage.setItem(STATE_KEY, JSON.stringify(view));
    } catch (error) {
      console.debug("Unable to persist analytics filters", error);
    }
  }, [view]);

  const today = toDateInputValue(new Date());
  const cutoff = end && end < today ? end : today;
  const firstDate = useMemo(() => txns.reduce(
    (first, row) => !first || row.date < first ? row.date : first, "",
  ), [txns]);
  const filtered = useMemo(() => txns.filter((row) =>
    (!start || row.date >= start) && row.date <= cutoff && (!categories.length || categories.includes(row.category)),
  ), [txns, start, cutoff, categories]);
  const totals = useMemo(() => periodTotals(filtered), [filtered]);
  const points = useMemo(
    () => tab === "trends" ? getTrendPoints(filtered, interval, metric, { start, end: cutoff }, firstDate) : [],
    [tab, filtered, interval, metric, start, cutoff, firstDate],
  );
  const invalidRange = Boolean(start && end && end < start);
  const applyRange = (key: Exclude<RangeKey, "custom">) =>
    setView((previous) => ({ ...previous, ...quickRangeBounds(key), quickRange: key }));
  const setDate = (bound: keyof Range, value: string) =>
    setView((previous) => ({ ...previous, [bound]: value, quickRange: "custom" }));
  const changeInterval = (next: Interval) => {
    setView((previous) => {
      if (previous.interval === next) return previous;
      if (next === "year" && previous.quickRange === "last-12-months") {
        return { ...previous, interval: next, ...quickRangeBounds("all"), quickRange: "all" };
      }
      return { ...previous, interval: next };
    });
  };

  async function onRefresh() {
    setIsRefreshing(true);
    try {
      await refresh();
    } finally {
      setIsRefreshing(false);
    }
  }

  return (
    <div className="space-y-5">
      {tab !== "compare" && (
        <PageHeader lastUpdated={lastSyncAt ?? null} onRefresh={onRefresh} isRefreshing={isRefreshing} />
      )}
      <nav aria-label="Analytics views" className="flex flex-wrap gap-2">
        {([["trends", "Trends"], ["breakdown", "Breakdown"], ["compare", "Compare"]] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={tab === key}
            className={choiceClass(tab === key)}
            onClick={() => setView((previous) => ({ ...previous, tab: key }))}
          >
            {label}
          </button>
        ))}
      </nav>
      {tab === "compare" ? <ComparisonTab /> : (
        <>
          <section aria-label="Analytics filters" className={panel}>
            <div className="flex flex-wrap gap-2">
              {rangeOptions.map(({ key, label }) => (
                <button key={key} type="button" aria-pressed={quickRange === key} onClick={() => applyRange(key)} className={choiceClass(quickRange === key)}>
                  {label}
                </button>
              ))}
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-[repeat(2,minmax(0,10rem))_minmax(0,16rem)]">
              <label className="grid gap-1 text-sm text-slate-700">
                Start
                <input type="date" value={start} className="min-w-0 rounded border border-slate-200 px-2 py-1.5" onChange={(e) => setDate("start", e.target.value)} />
              </label>
              <label className="grid gap-1 text-sm text-slate-700">
                End
                <input type="date" value={end} className="min-w-0 rounded border border-slate-200 px-2 py-1.5" onChange={(e) => setDate("end", e.target.value)} />
              </label>
              <div className="grid min-w-0 gap-1 text-sm text-slate-700">
                <span>Category</span>
                <CategorySelect multiple value={categories} onChange={(next) => setView((previous) => ({ ...previous, categories: next }))} options={getCategories()} className="w-full" placeholder="All categories" />
              </div>
            </div>
          </section>
          {invalidRange ? (
            <p role="alert" className="text-sm text-rose-700">End date must be on or after the start date.</p>
          ) : isLoading && !lastSyncAt ? (
            <p role="status" className="text-sm text-slate-500">Loading analytics…</p>
          ) : tab === "trends" ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div aria-label="Group trend by" role="group" className="flex gap-2">
                  {(["month", "year"] as const).map((key) => (
                    <button key={key} type="button" aria-pressed={interval === key} className={choiceClass(interval === key)} onClick={() => changeInterval(key)}>
                      {key === "month" ? "Month" : "Year"}
                    </button>
                  ))}
                </div>
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  Metric
                  <select className="rounded-md border border-slate-200 bg-white px-2 py-1.5" value={metric} onChange={(e) => setView((previous) => ({ ...previous, metric: e.target.value as Metric }))}>
                    {metricKeys.map((key) => <option key={key} value={key}>{metrics[key].label}</option>)}
                  </select>
                </label>
              </div>
              <TrendChart points={points} metric={metric} />
            </>
          ) : <Breakdown rows={filtered} range={{ start, end: cutoff }} totals={totals} />}
        </>
      )}
    </div>
  );
}
