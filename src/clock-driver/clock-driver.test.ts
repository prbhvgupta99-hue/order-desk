import { describe, expect, it } from "vitest";
import { createDesk, scriptedBookOrders } from "../desk/desk.js";
import { createClockDriver } from "./clock-driver.js";

const open = Date.parse("2026-12-16T14:30:00Z");

function setup() {
  let realTime = 1_000_000;
  const desk = createDesk({ startAt: open, bookOrders: scriptedBookOrders([]) });
  const driver = createClockDriver({ now: () => realTime, desk });
  return { desk, driver, pass: (ms: number) => (realTime += ms) };
}

describe("the clock driver at 1×", () => {
  it("starts at 1×", () => {
    expect(setup().driver.speed()).toBe(1);
  });

  it("advances the desk by the real time that has passed", () => {
    const { desk, driver, pass } = setup();
    pass(1_500);
    driver.tick();
    expect(desk.view().marketClock).toBe(open + 1_500);
    pass(250);
    driver.tick();
    expect(desk.view().marketClock).toBe(open + 1_750);
  });

  it("leaves the desk where it is when no real time has passed", () => {
    const { desk, driver } = setup();
    driver.tick();
    expect(desk.view().marketClock).toBe(open);
  });

  it("counts real time from when the driver was made, whatever the gaps between ticks", () => {
    const { desk, driver, pass } = setup();
    pass(400);
    pass(600);
    driver.tick();
    driver.tick();
    expect(desk.view().marketClock).toBe(open + 1_000);
  });

  it("keeps ticking at 1× outside Market Hours", () => {
    const close = Date.parse("2026-12-16T21:00:00Z");
    let realTime = 0;
    const desk = createDesk({ startAt: close, bookOrders: scriptedBookOrders([]) });
    const driver = createClockDriver({ now: () => realTime, desk });
    realTime += 60_000;
    driver.tick();
    expect(desk.view()).toMatchObject({ marketClock: close + 60_000, marketOpen: false });
  });
});
