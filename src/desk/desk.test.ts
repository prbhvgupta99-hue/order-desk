import { describe, expect, it } from "vitest";
import { createDesk } from "./desk.js";

const at = (iso: string) => Date.parse(iso);
// Wednesday 2026-12-16; 09:30 New York is 14:30Z.
const open = at("2026-12-16T14:30:00Z");
const noBookOrders = { kind: "none" } as const;

describe("a new desk", () => {
  it("starts at startAt with no Cash", () => {
    const desk = createDesk({ startAt: open, bookOrders: noBookOrders });
    expect(desk.view()).toEqual({
      marketClock: open,
      marketOpen: true,
      cash: 0,
      heldForWaitingBuys: 0,
      buyingPower: 0,
    });
  });
});

describe("advance", () => {
  it("moves the Market Clock forward and reads Market Hours at the new time", () => {
    const desk = createDesk({ startAt: open, bookOrders: noBookOrders });
    desk.advance(at("2026-12-16T21:00:00Z"));
    expect(desk.view()).toMatchObject({ marketClock: at("2026-12-16T21:00:00Z"), marketOpen: false });
  });

  it("never moves the Market Clock backwards", () => {
    const desk = createDesk({ startAt: open, bookOrders: noBookOrders });
    desk.advance(open + 60_000);
    expect(() => desk.advance(open)).toThrow("The Market Clock only moves forward");
    expect(desk.view().marketClock).toBe(open + 60_000);
  });

  it("standing still is allowed", () => {
    const desk = createDesk({ startAt: open, bookOrders: noBookOrders });
    desk.advance(open);
    expect(desk.view().marketClock).toBe(open);
  });
});

describe("deposit", () => {
  it("adds to Cash and Buying Power, inside or outside Market Hours", () => {
    const desk = createDesk({ startAt: open, bookOrders: noBookOrders });
    desk.deposit(500_000);
    desk.advance(at("2026-12-19T15:00:00Z")); // Saturday
    desk.deposit(1);
    expect(desk.view()).toMatchObject({ cash: 500_001, heldForWaitingBuys: 0, buyingPower: 500_001 });
  });

  it.each([
    [0, "A Deposit must be a whole number of cents above 0, but it was 0 cents."],
    [-100, "A Deposit must be a whole number of cents above 0, but it was -100 cents."],
    [12.5, "A Deposit must be a whole number of cents above 0, but it was 12.5 cents."],
    [Number.NaN, "A Deposit must be a whole number of cents above 0, but it was NaN cents."],
  ])("refuses %s cents with a clear message and leaves Cash alone", (cents, message) => {
    const desk = createDesk({ startAt: open, bookOrders: noBookOrders });
    desk.deposit(1_000);
    expect(() => desk.deposit(cents)).toThrow(message);
    expect(desk.view().cash).toBe(1_000);
  });
});
