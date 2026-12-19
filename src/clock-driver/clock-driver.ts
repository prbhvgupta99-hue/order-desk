import type { Desk } from "../desk/desk.js";

/** How many Market Clock milliseconds pass per real millisecond. 0 is paused. Only 1× exists so far. */
export type Speed = 0 | 1 | 10 | 60 | 600;

export type ClockDriver = {
  /** Advances the desk to the Market Clock time that real elapsed time × speed has reached. */
  tick(): void;
  speed(): Speed;
};

export type ClockDriverOptions = {
  /** Real time in milliseconds. Only the server entry point passes the real clock. */
  now: () => number;
  desk: Pick<Desk, "advance" | "view">;
};

/**
 * Turns real elapsed time into advance targets. Speed lives here, not in the desk.
 * The driver keeps an anchor (a real time and the Market Clock time it matched) and
 * measures from it, so the target never depends on how often tick runs.
 */
export function createClockDriver({ now, desk }: ClockDriverOptions): ClockDriver {
  const speed: Speed = 1;
  const anchor = { real: now(), market: desk.view().marketClock };

  return {
    tick() {
      const target = anchor.market + (now() - anchor.real) * speed;
      if (target > desk.view().marketClock) desk.advance(target);
    },
    speed: () => speed,
  };
}
