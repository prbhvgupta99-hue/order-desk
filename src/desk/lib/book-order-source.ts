import type { Side } from "../../rules/judge-order.js";
import type { BookOrder } from "../book-order-generator.js";

/** A resting Book Order at an exact price, for scripted sources in tests ("10 shares asked at $100.00 at 09:31"). */
export type PricedBookOrder = {
  symbol: string;
  /** Arrival, in open time (milliseconds of Market Hours since the desk's startAt). */
  at: number;
  side: Side;
  quantity: number;
  type: "resting";
  /** Whole cents. Moved back if it would cross the opposite best price. */
  price: number;
  /** How long it waits, in milliseconds of open time. */
  lifetime: number;
};

/** Anything a Book Order source can hand the desk: the generator's Book Orders, or exact-price ones. */
export type ScriptedBookOrder = BookOrder | PricedBookOrder;

/**
 * Where Book Orders come from (ADR 0006): the seeded generator in the server, a scripted list in tests.
 * It counts open time from the desk's startAt (0); Book Orders at 0 make the book at the first open.
 */
export type BookOrderSource = {
  /** Every Book Order after the last read, up to and including `openTime`, in arrival order. */
  readUntil(openTime: number): readonly ScriptedBookOrder[];
  /** The source's own state as plain JSON-safe data, saved inside the desk's snapshot. */
  toSaved(): unknown;
};

/** A Book Order source that hands out a fixed list (sorted by arrival, ties kept in list order). */
export function scriptedBookOrders(list: readonly ScriptedBookOrder[]): BookOrderSource {
  const queue = [...list].sort((a, b) => a.at - b.at);
  return {
    readUntil(openTime) {
      let n = 0;
      while (n < queue.length && queue[n]!.at <= openTime) n++;
      return queue.splice(0, n);
    },
    toSaved: () => structuredClone(queue),
  };
}
