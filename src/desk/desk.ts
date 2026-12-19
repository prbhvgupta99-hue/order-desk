import { isMarketHours } from "../market-hours/market-hours.js";

/** Where Book Orders come from. Ticket #17 gives this its shape (a seeded generator or a scripted list). */
export type BookOrderSource = unknown;

export type DeskOptions = { startAt: number; bookOrders: BookOrderSource };

/** Plain, ordered data for the page. Money is whole cents; time is UTC epoch milliseconds. */
export type DeskView = {
  marketClock: number;
  marketOpen: boolean;
  cash: number;
  heldForWaitingBuys: number;
  buyingPower: number;
};

export type Desk = {
  /** Runs the market up to toMarketTime. The Market Clock only moves forward. */
  advance(toMarketTime: number): void;
  /** Puts money in at the desk's current Market Clock time. Throws unless cents is a whole number above 0. */
  deposit(cents: number): void;
  view(): DeskView;
};

/** One line in the Ledger. Fills join Deposits in a later ticket. */
type LedgerEntry = { kind: "deposit"; at: number; cents: number };

export function createDesk({ startAt }: DeskOptions): Desk {
  let marketClock = startAt;
  const ledger: LedgerEntry[] = [];
  // Cash is worked out from the Ledger, never stored (ADR 0001).
  const cash = () => ledger.reduce((sum, entry) => sum + entry.cents, 0);
  return {
    advance(toMarketTime) {
      if (toMarketTime < marketClock) {
        throw new Error(
          `The Market Clock only moves forward: it is at ${new Date(marketClock).toISOString()}, so it can't go to ${new Date(toMarketTime).toISOString()}.`,
        );
      }
      marketClock = toMarketTime;
    },

    deposit(cents) {
      if (!Number.isInteger(cents) || cents <= 0) {
        throw new Error(`A Deposit must be a whole number of cents above 0, but it was ${cents} cents.`);
      }
      ledger.push({ kind: "deposit", at: marketClock, cents });
    },
    view() {
      const heldForWaitingBuys = 0;
      return {
        marketClock,
        marketOpen: isMarketHours(marketClock),
        cash: cash(),
        heldForWaitingBuys,
        buyingPower: cash() - heldForWaitingBuys,
      };
    },
  };
}
