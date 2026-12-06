import { getMonthBounds, getMonthToDateRanges, toDateInputValue } from "./date-range";

type DateRange = { start: string; end: string };
type Entry = { date: string; type: "income" | "expense"; category: string; amount: number };
type Totals = { income: number; expense: number; net: number };

function sumPeriod(entries: Entry[], { start, end }: DateRange): Totals {
  let income = 0;
  let expense = 0;
  for (const entry of entries) {
    if (entry.date < start || entry.date > end) continue;
    if (entry.type === "income") income += entry.amount;
    else expense += entry.amount;
  }
  return { income, expense, net: income - expense };
}

export function getMonthlyComparison(
  entries: Entry[],
  categories: string[],
  cutoff: Date,
  mode: "monthly" | "annual",
  today: Date,
) {
  const firstDate = entries.reduce(
    (first, entry) => (!first || entry.date < first ? entry.date : first),
    "",
  );
  const matching = categories.length
    ? entries.filter((entry) => categories.includes(entry.category))
    : entries;

  if (mode === "monthly") {
    const { current, previous } = getMonthToDateRanges(cutoff);
    return {
      current,
      currentTotals: sumPeriod(matching, current),
      baseline: firstDate && firstDate <= previous.end ? previous : null,
      baselineTotals: firstDate && firstDate <= previous.end ? sumPeriod(matching, previous) : null,
      months: 1,
    };
  }

  const month = getMonthBounds(cutoff);
  const currentOffset = month.end === toDateInputValue(cutoff) && month.end < toDateInputValue(today)
    ? 0
    : -1;
  const current = getMonthBounds(cutoff, currentOffset);
  const months = Array.from({ length: 12 }, (_, index) =>
    getMonthBounds(cutoff, currentOffset - 12 + index),
  ).filter((range) => firstDate && range.end >= firstDate);
  const baseline = months.length ? { start: months[0].start, end: months[months.length - 1].end } : null;
  const totals = baseline ? sumPeriod(matching, baseline) : null;
  return {
    current,
    currentTotals: firstDate && firstDate <= current.end ? sumPeriod(matching, current) : null,
    baseline,
    baselineTotals: totals
      ? {
          income: totals.income / months.length,
          expense: totals.expense / months.length,
          net: totals.net / months.length,
        }
      : null,
    months: months.length,
  };
}
