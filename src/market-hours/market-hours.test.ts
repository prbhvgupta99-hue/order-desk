import { describe, expect, it } from "vitest";
import { isMarketHours, nextOpen, openTimeBetween } from "./market-hours.js";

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
