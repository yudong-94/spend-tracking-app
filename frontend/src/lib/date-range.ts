export type QuickRangeKey = "all" | "this-month" | "last-30" | "ytd";

export type QuickRangeOption = {
  key: QuickRangeKey;
  label: string;
};

export const QUICK_RANGE_OPTIONS: QuickRangeOption[] = [
  { key: "all", label: "All time" },
  { key: "this-month", label: "This month" },
  { key: "last-30", label: "Last 30 days" },
  { key: "ytd", label: "Year to date" },
];

export function computeQuickRange(key: QuickRangeKey): { start: string; end: string } {
  const today = new Date();
  const end = toDateInputValue(today);

  if (key === "all") {
    return { start: "", end: "" };
  }

  if (key === "this-month") {
    const startDate = new Date(today.getFullYear(), today.getMonth(), 1);
    return { start: toDateInputValue(startDate), end };
  }

  if (key === "last-30") {
    const startDate = new Date(today);
    startDate.setDate(startDate.getDate() - 29);
    return { start: toDateInputValue(startDate), end };
  }

  if (key === "ytd") {
    const startDate = new Date(today.getFullYear(), 0, 1);
    return { start: toDateInputValue(startDate), end };
  }

  return { start: "", end: "" };
}

export function isQuickRangeKey(value: string | null | undefined): value is QuickRangeKey {
  return value === "all" || value === "this-month" || value === "last-30" || value === "ytd";
}

export function toDateInputValue(date: Date): string {
  const tzOffsetMs = date.getTimezoneOffset() * 60 * 1000;
  const local = new Date(date.getTime() - tzOffsetMs);
  return local.toISOString().slice(0, 10);
}

export function getMonthBounds(date: Date, offset = 0) {
  return {
    start: toDateInputValue(new Date(date.getFullYear(), date.getMonth() + offset, 1)),
    end: toDateInputValue(new Date(date.getFullYear(), date.getMonth() + offset + 1, 0)),
  };
}

export function getMonthToDateRanges(date: Date) {
  const current = getMonthBounds(date);
  const previous = getMonthBounds(date, -1);
  const today = toDateInputValue(date);
  const previousEnd = `${previous.start.slice(0, 7)}-${today.slice(8)}`;
  return {
    current: { start: current.start, end: today },
    previous: { start: previous.start, end: previousEnd < previous.end ? previousEnd : previous.end },
  };
}

export function getYearToDateRanges(date: Date) {
  const year = date.getFullYear();
  const month = date.getMonth();
  const previousDay = Math.min(date.getDate(), new Date(year - 1, month + 1, 0).getDate());
  return {
    current: { start: toDateInputValue(new Date(year, 0, 1)), end: toDateInputValue(date) },
    previous: {
      start: toDateInputValue(new Date(year - 1, 0, 1)),
      end: toDateInputValue(new Date(year - 1, month, previousDay)),
    },
  };
}

const shortDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
const datedYear = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

export function formatDateRange({ start, end }: { start: string; end: string }, withYear = false) {
  const formatter = withYear ? datedYear : shortDate;
  const first = formatter.format(new Date(start));
  return start === end ? first : `${first}–${formatter.format(new Date(end))}`;
}
