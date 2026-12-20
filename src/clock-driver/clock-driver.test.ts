import { describe, expect, it } from "vitest";
import { createDesk, restoreDesk, scriptedBookOrders } from "../desk/desk.js";
import { createClockDriver } from "./clock-driver.js";

const open = Date.parse("2026-12-16T14:30:00Z");

function setup() {
  let realTime = 1_000_000;
  const desk = createDesk({ startAt: open, bookOrders: scriptedBookOrders([]) });
  const driver = createClockDriver({ now: () => realTime, desk, marketClock: desk.view().marketClock });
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

  it("on a restored desk, starts from the saved Market Clock however much real time passed while Order Desk was stopped", () => {
    const desk = createDesk({ startAt: open, bookOrders: scriptedBookOrders([]) });
    desk.advance(open + 5_000);
    const restored = restoreDesk(desk.toSaved(), { bookOrders: scriptedBookOrders([]) });
    let realTime = 10 * 24 * 3_600_000; // ten days later
    const driver = createClockDriver({ now: () => realTime, desk: restored, marketClock: restored.view().marketClock });
    driver.tick();
    expect(restored.view().marketClock).toBe(open + 5_000);
    realTime += 1_000;
    driver.tick();
    expect(restored.view().marketClock).toBe(open + 6_000);
  });

  it("keeps ticking at 1× outside Market Hours", () => {
    const close = Date.parse("2026-12-16T21:00:00Z");
    let realTime = 0;
    const desk = createDesk({ startAt: close, bookOrders: scriptedBookOrders([]) });
    const driver = createClockDriver({ now: () => realTime, desk, marketClock: desk.view().marketClock });
    realTime += 60_000;
    driver.tick();
    expect(desk.view()).toMatchObject({ marketClock: close + 60_000, marketOpen: false });
  });
});

describe("the clock driver's speeds", () => {
  it.each([10, 60, 600] as const)("at %i× moves the Market Clock that many times faster than real time", (speed) => {
    const { desk, driver, pass } = setup();
    driver.setSpeed(speed);
    pass(1_000);
    driver.tick();
    expect(desk.view().marketClock).toBe(open + speed * 1_000);
    expect(driver.speed()).toBe(speed);
  });

  it("paused gives no advance target", () => {
    let realTime = 0;
    const desk = createDesk({ startAt: open, bookOrders: scriptedBookOrders([]) });
    const targets: number[] = [];
    const driver = createClockDriver({
      now: () => realTime,
      desk: { advance: (to) => (targets.push(to), desk.advance(to)) },
      marketClock: open,
    });
    driver.setSpeed(0);
    realTime += 5_000;
    driver.tick();
    expect(targets).toEqual([]);
    expect(driver.speed()).toBe(0);
  });

  it("keeps the time already passed at the old speed when the speed changes", () => {
    const { desk, driver, pass } = setup();
    pass(1_000);
    driver.setSpeed(60);
    pass(1_000);
    driver.tick();
    expect(desk.view().marketClock).toBe(open + 1_000 + 60_000);
  });

  it("does not move the clock for real time spent paused", () => {
    const { desk, driver, pass } = setup();
    driver.setSpeed(0);
    pass(10_000);
    driver.setSpeed(10);
    pass(1_000);
    driver.tick();
    expect(desk.view().marketClock).toBe(open + 10_000);
  });
});

describe("Jump to next open", () => {
  // Wed 16 Dec 2026, 16:00 ET is 21:00 UTC; the next open is Thu 17 Dec 09:30 ET (14:30 UTC).
  const close = Date.parse("2026-12-16T21:00:00Z");
  const nextOpenAfterClose = Date.parse("2026-12-17T14:30:00Z");

  function closedSetup(startAt = close) {
    let realTime = 0;
    const desk = createDesk({ startAt, bookOrders: scriptedBookOrders([]) });
    const driver = createClockDriver({ now: () => realTime, desk, marketClock: desk.view().marketClock });
    return { desk, driver, pass: (ms: number) => (realTime += ms) };
  }

  it("moves the desk straight to the next open while the market is closed", () => {
    const { desk, driver } = closedSetup();
    driver.jumpToNextOpen();
    expect(desk.view()).toMatchObject({ marketClock: nextOpenAfterClose, marketOpen: true });
  });

  it("skips the weekend from a Friday close to Monday's open", () => {
    // Fri 18 Dec 2026 16:00 ET to Mon 21 Dec 09:30 ET.
    const { desk, driver } = closedSetup(Date.parse("2026-12-18T21:00:00Z"));
    driver.jumpToNextOpen();
    expect(desk.view().marketClock).toBe(Date.parse("2026-12-21T14:30:00Z"));
  });

  it("carries on from the open at the current speed, counting real time from the jump", () => {
    const { desk, driver, pass } = closedSetup();
    driver.setSpeed(10);
    pass(1_000);
    driver.jumpToNextOpen();
    pass(1_000);
    driver.tick();
    expect(desk.view().marketClock).toBe(nextOpenAfterClose + 10_000);
  });

  it("is an error while the market is open, and leaves the clock where it is", () => {
    const { desk, driver } = setup();
    expect(() => driver.jumpToNextOpen()).toThrow(
      "The market is open, so there is nothing to jump over. Jump to next open only works while the market is closed.",
    );
    expect(desk.view().marketClock).toBe(open);
  });
});
