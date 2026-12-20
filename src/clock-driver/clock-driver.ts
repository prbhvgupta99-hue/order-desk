import type { Desk } from "../desk/desk.js";
import { isMarketHours, nextOpen } from "../market-hours/market-hours.js";

/** The speeds the Trader can pick: how many Market Clock milliseconds pass per real millisecond. 0 is paused. */
export const SPEEDS = [0, 1, 10, 60, 600] as const;

export type Speed = (typeof SPEEDS)[number];

export type ClockDriver = {
  /** Advances the desk to the Market Clock time that real elapsed time × speed has reached. Paused gives no target. */
  tick(): void;
  speed(): Speed;
  /** Changes the speed from now on. Time already passed counts at the old speed. */
  setSpeed(speed: Speed): void;
  /** Advances the desk straight to the next open, skipping only closed time. Throws while the market is open. */
  jumpToNextOpen(): void;
};

export type ClockDriverOptions = {
  /** Real time in milliseconds. Only the server entry point passes the real clock. */
  now: () => number;
  /**
   * The desk to move. Only the driver may move its Market Clock from now on (Trader actions don't move it),
   * so the driver always knows the time without asking the desk.
   */
  desk: Pick<Desk, "advance">;
  /** The desk's Market Clock when the driver is made. */
  marketClock: number;
};

/**
 * Turns real elapsed time into advance targets. Speed lives here, not in the desk.
 * The driver keeps an anchor (a real time and the Market Clock time it matched) and
 * measures from it, so the target never depends on how often tick runs. Changing the
 * speed first ticks at the old speed, then moves the anchor to now.
 */
export function createClockDriver({ now, desk, marketClock: start }: ClockDriverOptions): ClockDriver {
  let speed: Speed = 1;
  let marketClock = start;
  let anchor = { real: now(), market: marketClock };

  function advance(to: number) {
    desk.advance(to);
    marketClock = to;
  }

  function tick() {
    if (speed === 0) return;
    const target = anchor.market + (now() - anchor.real) * speed;
    if (target > marketClock) advance(target);
  }

  function reanchor() {
    anchor = { real: now(), market: marketClock };
  }

  return {
    tick,
    speed: () => speed,
    setSpeed(next) {
      tick();
      reanchor();
      speed = next;
    },
    jumpToNextOpen() {
      tick();
      if (isMarketHours(marketClock)) {
        throw new Error(
          "The market is open, so there is nothing to jump over. Jump to next open only works while the market is closed.",
        );
      }
      advance(nextOpen(marketClock));
      reanchor();
    },
  };
}
