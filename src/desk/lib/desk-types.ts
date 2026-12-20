// The desk's public shapes. desk.ts re-exports the ones callers use.
import type { Order, Side, Violation } from "../../rules/judge-order.js";
import type { BookOrderSource } from "./book-order-source.js";
import type { PriceLevel, SavedBook } from "./order-book.js";

/** One Symbol's Order Book as the page shows it. */
export type SymbolView = {
  symbol: string;
  name: string;
  lastPrice: number;
  bestBid: number | null;
  bestAsk: number | null;
  /** Best first, at most five. */
  bids: PriceLevel[];
  /** Best first, at most five. */
  asks: PriceLevel[];
};

export type DeskOptions = { startAt: number; bookOrders: BookOrderSource };

export type OrderStatus = "Open" | "Partially Filled" | "Filled" | "Cancelled" | "Expired";

/** One execution of part of an Order, at one price. */
export type Fill = { at: number; quantity: number; price: number };

/** An Order as Order History keeps it. */
export type OrderRecord = {
  /** Sequential, from 1. */
  id: number;
  submittedAt: number;
  symbol: string;
  side: Side;
  orderType: "market" | "limit";
  /** The Last Price the Order was judged against; null for an unknown Symbol. */
  lastPrice: number | null;
} & (
  | {
      verdict: "Blocked";
      /** As submitted: null when none was entered. */
      quantity: number | null;
      /** Limit Orders only, as submitted: null when none was entered. */
      limitPrice?: number | null;
      violations: Violation[];
    }
  | {
      verdict: "Approved";
      quantity: number;
      /** Limit Orders only. */
      limitPrice?: number;
      status: OrderStatus;
      filledQuantity: number;
      remainingQuantity: number;
      fills: Fill[];
    }
);

/** Plain, ordered data for the page. Money is whole cents; time is UTC epoch milliseconds. */
export type DeskView = {
  marketClock: number;
  marketOpen: boolean;
  cash: number;
  heldForWaitingBuys: number;
  buyingPower: number;
  /** Every Symbol the Trader owns, in Symbol order, valued at its Last Price. */
  holdings: { symbol: string; quantity: number; value: number }[];
  holdingsTotal: number;
  /** One per Symbol, in the fixed Symbol order. */
  symbols: SymbolView[];
  /** Order History, newest first. */
  orders: OrderRecord[];
};

export type Desk = {
  /** Runs the market up to toMarketTime. The Market Clock only moves forward. */
  advance(toMarketTime: number): void;
  /** Puts money in at the desk's current Market Clock time. Throws unless cents is a whole number above 0. */
  deposit(cents: number): void;
  /** Judges the Order by the Rules at the desk's current Market Clock time and keeps it in Order History. */
  submitOrder(order: Order): OrderRecord;
  /**
   * Stops what is still waiting of an Open or Partially Filled Order, at the desk's current Market Clock time:
   * it becomes Cancelled, keeps its earlier Fills and releases its holds. Throws for any other Order.
   */
  cancel(orderId: number): OrderRecord;
  view(): DeskView;
  /** Plain, JSON-safe facts only (ADR 0007); everything worked out from them is worked out again on restore. */
  toSaved(): SavedDesk;
};

/** Bumped whenever SavedDesk changes shape. A snapshot of another version is refused (no migrations). */
export const DESK_SAVE_VERSION = 2;

/** The desk's whole state as facts (ADR 0007): no Cash, Holdings, Buying Power, Available Quantity, Best Bid or Best Ask. */
export type SavedDesk = {
  version: number;
  marketClock: number;
  /** Open time at marketClock, and how far Book Orders have been read (open time). */
  openTime: number;
  readTo: number;
  /** The Market Clock and open time before the latest advance, that Book Order arrivals are timed from. */
  arrivalsFrom: { marketClock: number; openTime: number };
  /** The Book Order source's own state (for the generator: the seed, random state and each Symbol's Crowd Mood). */
  bookOrders: unknown;
  /** One per Symbol, in Symbol order, best first on each side. */
  books: ({ symbol: string } & SavedBook)[];
  /** Order History, oldest first. */
  orders: OrderRecord[];
  ledger: LedgerEntry[];
};

/** One line in the Ledger: a Deposit or a Fill of one of the Trader's Orders. */
export type LedgerEntry =
  | { kind: "deposit"; at: number; cents: number }
  | { kind: "fill"; at: number; orderId: number; symbol: string; side: Side; quantity: number; price: number };

/** An Approved Order's record, as the desk keeps and changes it. */
export type ApprovedRecord = Extract<OrderRecord, { verdict: "Approved" }>;
