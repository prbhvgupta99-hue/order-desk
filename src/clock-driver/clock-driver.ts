import type { Desk } from "../desk/desk.js";
import { nextOpen } from "../market-hours/market-hours.js";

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
  desk: Pick<Desk, "advance" | "view">;
};

/**
 * Turns real elapsed time into advance targets. Speed lives here, not in the desk.
 * The driver keeps an anchor (a real time and the Market Clock time it matched) and
 * measures from it, so the target never depends on how often tick runs. Changing the
 * speed first ticks at the old speed, then moves the anchor to now.
 */
export function createClockDriver({ now, desk }: ClockDriverOptions): ClockDriver {
  let speed: Speed = 1;
  let anchor = { real: now(), market: desk.view().marketClock };

  function tick() {
    if (speed === 0) return;
    const target = anchor.market + (now() - anchor.real) * speed;
    if (target > desk.view().marketClock) desk.advance(target);
  }

  function reanchor() {
    anchor = { real: now(), market: desk.view().marketClock };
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
      const { marketClock, marketOpen } = desk.view();
      if (marketOpen) {
        throw new Error(
          "The market is open, so there is nothing to jump over. Jump to next open only works while the market is closed.",
        );
      }
      desk.advance(nextOpen(marketClock));
      reanchor();
    },
  };
}
