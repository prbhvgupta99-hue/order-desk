import { describe, expect, it } from "vitest";
import { afterOpenTime, closeOf, isMarketHours, nextOpen, openTimeBetween } from "./market-hours.js";

const at = (iso: string) => Date.parse(iso);

// Wednesday 2026-12-16, New York is on EST (UTC-5), so 09:30 is 14:30Z.
describe("isMarketHours on a weekday", () => {
  it("is closed at 09:29:59", () => {
    expect(isMarketHours(at("2026-12-16T14:29:59Z"))).toBe(false);
  });
  it("is open at 09:30:00", () => {
    expect(isMarketHours(at("2026-12-16T14:30:00Z"))).toBe(true);
  });
  it("is open at 15:59:59", () => {
    expect(isMarketHours(at("2026-12-16T20:59:59Z"))).toBe(true);
  });
  it("is closed at 16:00:00", () => {
    expect(isMarketHours(at("2026-12-16T21:00:00Z"))).toBe(false);
  });
});

describe("isMarketHours across weekends", () => {
  it("is closed on Saturday at 10:00", () => {
    expect(isMarketHours(at("2026-12-19T15:00:00Z"))).toBe(false);
  });
  it("is closed on Sunday at 10:00", () => {
    expect(isMarketHours(at("2026-12-20T15:00:00Z"))).toBe(false);
  });
  it("is open on Monday at 09:30:00", () => {
    expect(isMarketHours(at("2026-12-21T14:30:00Z"))).toBe(true);
  });
});

// Daylight saving starts on Sunday 2026-03-08 and ends on Sunday 2026-11-01.
describe("isMarketHours across daylight saving changes", () => {
  it("opens at 14:30Z on the Friday before daylight saving starts (EST)", () => {
    expect(isMarketHours(at("2026-03-06T14:29:59Z"))).toBe(false);
    expect(isMarketHours(at("2026-03-06T14:30:00Z"))).toBe(true);
  });
  it("opens at 13:30Z and closes at 20:00Z on the Monday after daylight saving starts (EDT)", () => {
    expect(isMarketHours(at("2026-03-09T13:29:59Z"))).toBe(false);
    expect(isMarketHours(at("2026-03-09T13:30:00Z"))).toBe(true);
    expect(isMarketHours(at("2026-03-09T19:59:59Z"))).toBe(true);
    expect(isMarketHours(at("2026-03-09T20:00:00Z"))).toBe(false);
  });
  it("closes at 20:00Z on the Friday before daylight saving ends (EDT)", () => {
    expect(isMarketHours(at("2026-10-30T19:59:59Z"))).toBe(true);
    expect(isMarketHours(at("2026-10-30T20:00:00Z"))).toBe(false);
  });
  it("opens at 14:30Z on the Monday after daylight saving ends (EST)", () => {
    expect(isMarketHours(at("2026-11-02T14:29:59Z"))).toBe(false);
    expect(isMarketHours(at("2026-11-02T14:30:00Z"))).toBe(true);
  });
});

describe("nextOpen", () => {
  it("is 09:30:00 the same day from before the open", () => {
    expect(nextOpen(at("2026-12-16T14:29:59Z"))).toBe(at("2026-12-16T14:30:00Z"));
  });
  it("is the next day's 09:30:00 from the close at 16:00:00", () => {
    expect(nextOpen(at("2026-12-16T21:00:00Z"))).toBe(at("2026-12-17T14:30:00Z"));
  });
  it("is the next day's 09:30:00 from late evening, after midnight UTC", () => {
    expect(nextOpen(at("2026-12-17T03:00:00Z"))).toBe(at("2026-12-17T14:30:00Z"));
  });
  it("is strictly after the time, so from 09:30:00 exactly it is the next day's open", () => {
    expect(nextOpen(at("2026-12-16T14:30:00Z"))).toBe(at("2026-12-17T14:30:00Z"));
  });
  it("skips the weekend from Friday's close", () => {
    expect(nextOpen(at("2026-12-18T21:00:00Z"))).toBe(at("2026-12-21T14:30:00Z"));
  });
  it("skips the weekend from Saturday and from Sunday", () => {
    expect(nextOpen(at("2026-12-19T15:00:00Z"))).toBe(at("2026-12-21T14:30:00Z"));
    expect(nextOpen(at("2026-12-20T23:00:00Z"))).toBe(at("2026-12-21T14:30:00Z"));
  });
  it("crosses the start of daylight saving: Friday EST close to Monday EDT open", () => {
    expect(nextOpen(at("2026-03-06T21:00:00Z"))).toBe(at("2026-03-09T13:30:00Z"));
  });
  it("crosses the end of daylight saving: Friday EDT close to Monday EST open", () => {
    expect(nextOpen(at("2026-10-30T20:00:00Z"))).toBe(at("2026-11-02T14:30:00Z"));
  });
  it("gives a time inside Market Hours", () => {
    expect(isMarketHours(nextOpen(at("2026-10-31T12:00:00Z")))).toBe(true);
  });
});

const HOUR = 3_600_000;

describe("openTimeBetween", () => {
  it("counts only the Market Hours part of a span on one day", () => {
    // Wednesday 09:00 to 10:00 New York.
    expect(openTimeBetween(at("2026-12-16T14:00:00Z"), at("2026-12-16T15:00:00Z"))).toBe(0.5 * HOUR);
  });
  it("is 6.5 hours from one open to the next day's open", () => {
    expect(openTimeBetween(at("2026-12-16T14:30:00Z"), at("2026-12-17T14:30:00Z"))).toBe(6.5 * HOUR);
  });
  it("counts the close as the end: 15:59:59 to 16:00:00 is one second, and 16:00:00 to 20:00 is none", () => {
    expect(openTimeBetween(at("2026-12-16T20:59:59Z"), at("2026-12-16T21:00:00Z"))).toBe(1000);
    expect(openTimeBetween(at("2026-12-16T21:00:00Z"), at("2026-12-17T01:00:00Z"))).toBe(0);
  });
  it("skips the weekend: Friday 15:00 to Monday 10:00 is 1.5 hours", () => {
    expect(openTimeBetween(at("2026-12-18T20:00:00Z"), at("2026-12-21T15:00:00Z"))).toBe(1.5 * HOUR);
  });
  it("is 6.5 hours a day across the start of daylight saving: Friday 15:00 EST to Monday 10:00 EDT", () => {
    expect(openTimeBetween(at("2026-03-06T20:00:00Z"), at("2026-03-09T14:00:00Z"))).toBe(1.5 * HOUR);
  });
  it("is 6.5 hours a day across the end of daylight saving: Friday 15:00 EDT to Monday 10:00 EST", () => {
    expect(openTimeBetween(at("2026-10-30T19:00:00Z"), at("2026-11-02T15:00:00Z"))).toBe(1.5 * HOUR);
  });
  it("is 0 for an empty or backwards span", () => {
    expect(openTimeBetween(at("2026-12-16T15:00:00Z"), at("2026-12-16T15:00:00Z"))).toBe(0);
    expect(openTimeBetween(at("2026-12-16T16:00:00Z"), at("2026-12-16T15:00:00Z"))).toBe(0);
  });
});

describe("afterOpenTime", () => {
  const open = at("2026-12-16T14:30:00Z"); // Wednesday 09:30
  const MINUTE = 60_000;

  it("counts forward inside the same session", () => {
    expect(afterOpenTime(open, 90 * MINUTE)).toBe(at("2026-12-16T16:00:00Z"));
  });
  it("with nothing to count, stays at a time inside Market Hours", () => {
    expect(afterOpenTime(at("2026-12-16T15:00:00Z"), 0)).toBe(at("2026-12-16T15:00:00Z"));
  });
  it("from closed time, starts counting at the next open", () => {
    expect(afterOpenTime(at("2026-12-19T15:00:00Z"), 0)).toBe(at("2026-12-21T14:30:00Z")); // Saturday → Monday 09:30
    expect(afterOpenTime(at("2026-12-16T21:00:00Z"), MINUTE)).toBe(at("2026-12-17T14:31:00Z"));
  });
  it("a count that ends exactly at the close lands on the next open", () => {
    expect(afterOpenTime(open, 390 * MINUTE)).toBe(at("2026-12-17T14:30:00Z"));
    expect(afterOpenTime(open, 390 * MINUTE - 1)).toBe(at("2026-12-16T20:59:59.999Z"));
  });
  it("skips nights and weekends", () => {
    // Friday 15:50 plus 20 minutes of Market Hours is Monday 09:40.
    expect(afterOpenTime(at("2026-12-18T20:50:00Z"), 20 * MINUTE)).toBe(at("2026-12-21T14:40:00Z"));
  });
  it("is the inverse of openTimeBetween", () => {
    const from = at("2026-12-16T18:12:34Z");
    const to = afterOpenTime(from, 1000 * MINUTE + 17);
    expect(openTimeBetween(from, to)).toBe(1000 * MINUTE + 17);
  });
  it("keeps the session at 6.5 hours across the daylight saving change", () => {
    // Friday 2026-03-06 15:00 EST plus 90 minutes is Monday 2026-03-09 10:00 EDT (14:00Z).
    expect(afterOpenTime(at("2026-03-06T20:00:00Z"), 90 * MINUTE)).toBe(at("2026-03-09T14:00:00Z"));
  });
});

describe("closeOf", () => {
  it("is 16:00:00 New York on the same day, from the open and from just before the close (EST)", () => {
    expect(closeOf(at("2026-12-16T14:30:00Z"))).toBe(at("2026-12-16T21:00:00Z"));
    expect(closeOf(at("2026-12-16T20:59:59.999Z"))).toBe(at("2026-12-16T21:00:00Z"));
  });
  it("is 20:00Z on a day on daylight saving time (EDT)", () => {
    expect(closeOf(at("2026-03-09T13:30:00Z"))).toBe(at("2026-03-09T20:00:00Z"));
    expect(closeOf(at("2026-10-30T19:00:00Z"))).toBe(at("2026-10-30T20:00:00Z"));
  });
  it("goes by the New York date, not the UTC date", () => {
    // 2026-12-16 23:30 New York is already the 17th in UTC.
    expect(closeOf(at("2026-12-17T04:30:00Z"))).toBe(at("2026-12-16T21:00:00Z"));
  });
});
