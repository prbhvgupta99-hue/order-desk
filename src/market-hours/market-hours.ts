/**
 * Market Hours and next open. This is the only code that knows America/New_York;
 * everywhere else, time is UTC epoch milliseconds (ADR 0003, ADR 0006).
 */

/** The Market Clock's time zone. The HTTP snapshot hands it to the page so the page never names it. */
export const MARKET_TIME_ZONE = "America/New_York";

const OPEN_MS = (9 * 60 + 30) * 60_000;
const CLOSE_MS = 16 * 60 * 60_000;

const newYork = new Intl.DateTimeFormat("en-US", {
  timeZone: MARKET_TIME_ZONE,
  hourCycle: "h23",
  weekday: "short",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

type NewYorkTime = { year: number; month: number; day: number; weekday: string; msOfDay: number };

function inNewYork(time: number): NewYorkTime {
  const parts: Record<string, string> = {};
  for (const { type, value } of newYork.formatToParts(time)) parts[type] = value;
  const msOfDay =
    ((Number(parts.hour) * 60 + Number(parts.minute)) * 60 + Number(parts.second)) * 1000 + mod(time, 1000);
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    weekday: parts.weekday ?? "",
    msOfDay,
  };
}

function mod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

function isWeekday(weekday: string): boolean {
  return weekday !== "Sat" && weekday !== "Sun";
}

/** True from 09:30:00 up to but not including 16:00:00 America/New_York, Monday to Friday. */
export function isMarketHours(time: number): boolean {
  const { weekday, msOfDay } = inNewYork(time);
  return isWeekday(weekday) && msOfDay >= OPEN_MS && msOfDay < CLOSE_MS;
}

/** The next 09:30:00 America/New_York on a weekday strictly after `time`. */
export function nextOpen(time: number): number {
  const { year, month, day } = inNewYork(time);
  for (let daysAhead = 0; ; daysAhead++) {
    const open = openOn(year, month, day + daysAhead);
    if (open > time && isWeekday(inNewYork(open).weekday)) return open;
  }
}

/** One session of Market Hours, 09:30 to 16:00. Daylight saving changes happen overnight, so it is always 6.5 hours. */
const SESSION_MS = CLOSE_MS - OPEN_MS;

/**
 * Milliseconds of Market Hours from `from` up to `to` (open time). The desk uses it to turn
 * Market Clock time into the open time that Book Orders count. 0 when `to` is not after `from`.
 */
export function openTimeBetween(from: number, to: number): number {
  let total = 0;
  // The open of the session `from` is in, or else the next one.
  let open = isMarketHours(from) ? nextOpen(from - SESSION_MS) : nextOpen(from);
  while (open < to) {
    total += Math.max(0, Math.min(open + SESSION_MS, to) - Math.max(open, from));
    open = nextOpen(open);
  }
  return total;
}

/**
 * The Market Clock time when `openMs` of Market Hours have passed since `from` (the inverse of
 * openTimeBetween). It is always inside Market Hours: a count that ends exactly at a close lands on the
 * next open, the first moment with that much open time behind it. The desk uses it to time Fills from Book Orders.
 */
export function afterOpenTime(from: number, openMs: number): number {
  let time = isMarketHours(from) ? from : nextOpen(from);
  let left = openMs;
  for (;;) {
    const close = nextOpen(time - SESSION_MS) + SESSION_MS;
    if (left < close - time) return time + left;
    left -= close - time;
    time = nextOpen(close);
  }
}

/**
 * 16:00:00 America/New_York on the New York calendar day of `time`: the close of the day.
 * The desk uses it to Expire waiting Orders at the close of the day they were submitted.
 */
export function closeOf(time: number): number {
  const { year, month, day } = inNewYork(time);
  return openOn(year, month, day) + SESSION_MS;
}

/** 09:30:00 America/New_York on a calendar date (day may run past the month's end). */
function openOn(year: number, month: number, day: number): number {
  // The same wall-clock reading as if New York were UTC, then corrected by New York's offset.
  const asIfUtc = Date.UTC(year, month - 1, day) + OPEN_MS;
  let instant = asIfUtc;
  for (let i = 0; i < 2; i++) {
    const offset = wallClockAsUtc(instant) - instant;
    instant = asIfUtc - offset;
  }
  return instant;
}

/** The New York wall-clock reading at `time`, written as if it were a UTC instant. */
function wallClockAsUtc(time: number): number {
  const { year, month, day, msOfDay } = inNewYork(time);
  return Date.UTC(year, month - 1, day) + msOfDay;
}
