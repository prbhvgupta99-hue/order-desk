// Shared helpers for the desk's tests. They build desks through the entry points, like any caller.
import { createDesk, scriptedBookOrders, type ScriptedBookOrder } from "../desk.js";

export const at = (iso: string) => Date.parse(iso);
// Wednesday 2026-12-16; 09:30 New York is 14:30Z.
export const open = at("2026-12-16T14:30:00Z");
export const noBookOrders = scriptedBookOrders([]);
export const MINUTE = 60_000;

const emptyBook = (symbol: string, name: string, lastPrice: number) => ({
  symbol,
  name,
  lastPrice,
  bestBid: null,
  bestAsk: null,
  bids: [],
  asks: [],
});
export const emptyBooks = [
  emptyBook("AAPL", "Apple", 19_000),
  emptyBook("MSFT", "Microsoft", 41_000),
  emptyBook("NVDA", "Nvidia", 12_000),
  emptyBook("KO", "Coca-Cola", 6_000),
  emptyBook("F", "Ford", 1_000),
];

/** A resting Book Order at an exact price; `atMinute` and `lifetimeMinutes` count minutes of Market Hours since startAt. */
export function resting(
  side: "buy" | "sell",
  quantity: number,
  price: number,
  atMinute = 0,
  lifetimeMinutes = 600,
  symbol = "AAPL",
): ScriptedBookOrder {
  return { symbol, at: atMinute * MINUTE, side, quantity, type: "resting", price, lifetime: lifetimeMinutes * MINUTE };
}
export const ask = (quantity: number, price: number, atMinute?: number, lifetimeMinutes?: number) =>
  resting("sell", quantity, price, atMinute, lifetimeMinutes);
export const bid = (quantity: number, price: number, atMinute?: number, lifetimeMinutes?: number) =>
  resting("buy", quantity, price, atMinute, lifetimeMinutes);
/** A Book Order that takes from the other side at once. */
export function marketable(
  side: "buy" | "sell",
  quantity: number,
  atMinute: number,
  symbol = "AAPL",
): ScriptedBookOrder {
  return { symbol, at: atMinute * MINUTE, side, quantity, type: "marketable" };
}

export function deskWith(bookOrders: ScriptedBookOrder[]) {
  return createDesk({ startAt: open, bookOrders: scriptedBookOrders(bookOrders) });
}
export const aapl = (desk: ReturnType<typeof createDesk>) => desk.view().symbols.find((s) => s.symbol === "AAPL");

export const limitBuy = (quantity: number, limitPrice: number, symbol = "AAPL") => ({
  symbol,
  side: "buy" as const,
  orderType: "limit" as const,
  quantity,
  limitPrice,
});
export const limitSell = (quantity: number, limitPrice: number, symbol = "AAPL") => ({
  symbol,
  side: "sell" as const,
  orderType: "limit" as const,
  quantity,
  limitPrice,
});
