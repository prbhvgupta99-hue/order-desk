/** Prices are whole cents throughout. */
export type Side = "buy" | "sell";

/**
 * An Order as the Trader submitted it. `quantity` and `limitPrice` are null when the Trader
 * entered no number (a blank box, or text that is not a number); the Rules explain that.
 */
export type Order =
  | { symbol: string; side: Side; quantity: number | null; orderType: "market" }
  | { symbol: string; side: Side; quantity: number | null; orderType: "limit"; limitPrice: number | null };

/** What Order Desk knows at the Order's Submitted At. */
export type Snapshot = {
  /** Every known Symbol, with its Last Price. */
  lastPrices: ReadonlyMap<string, number>;
  buyingPower: number;
  availableQuantity: ReadonlyMap<string, number>;
  /** Waiting sell interest per Symbol, best price first. */
  asks: ReadonlyMap<string, readonly { price: number; quantity: number }[]>;
  /** How many shares of each Symbol the Trader owns, before any holds. */
  holdings: ReadonlyMap<string, number>;
  /** Whether Submitted At falls inside Market Hours. */
  marketOpen: boolean;
};

export type RuleName =
  | "market-open"
  | "known-symbol"
  | "positive-whole-quantity"
  | "whole-cent-limit-price"
  | "price-band"
  | "buying-power"
  | "available-quantity";

export type Violation = { rule: RuleName; reason: string };

export type Verdict = { verdict: "Approved" } | { verdict: "Blocked"; violations: Violation[] };

export function judgeOrder(order: Order, snapshot: Snapshot): Verdict {
  const violations: Violation[] = [];
  const lastPrice = snapshot.lastPrices.get(order.symbol);

  if (!snapshot.marketOpen) {
    violations.push({
      rule: "market-open",
      reason: "The market is closed. Orders can be placed from 9:30 a.m. to 4:00 p.m. New York time, Monday to Friday.",
    });
  }

  if (lastPrice === undefined) {
    violations.push({ rule: "known-symbol", reason: `${order.symbol} is not a stock you can trade here.` });
  }

  const quantity = Number.isInteger(order.quantity) && order.quantity! > 0 ? order.quantity! : null;
  if (quantity === null) {
    violations.push({
      rule: "positive-whole-quantity",
      reason:
        order.quantity === null
          ? "Enter the number of shares as a whole number above 0."
          : `The number of shares must be a whole number above 0, but you entered ${order.quantity}.`,
    });
  }

  // A Limit Price in whole cents, or null for a Market Order.
  let limitPrice: number | null = null;
  if (order.orderType === "limit") {
    if (Number.isInteger(order.limitPrice)) limitPrice = order.limitPrice;
    else
      violations.push({
        rule: "whole-cent-limit-price",
        reason: "Enter the Limit Price in dollars and whole cents, for example 189.50.",
      });
  }

  if (lastPrice !== undefined && limitPrice !== null) {
    // Last Price ± 10%, edges included, rounded inward to whole cents.
    const low = Math.ceil((lastPrice * 9) / 10);
    const high = Math.floor((lastPrice * 11) / 10);
    if (limitPrice < low || limitPrice > high) {
      violations.push({
        rule: "price-band",
        reason:
          `Your price of ${dollars(limitPrice)} is too far from ${order.symbol}'s latest trade at ${dollars(lastPrice)}. ` +
          `Choose a price from ${dollars(low)} to ${dollars(high)}.`,
      });
    }
  }

  // Cost and Available Quantity cannot be judged for an unknown Symbol, an invalid Quantity or an invalid Limit Price.
  const canJudgeHoldingsAndCash =
    lastPrice !== undefined && quantity !== null && (order.orderType === "market" || limitPrice !== null);

  if (canJudgeHoldingsAndCash && order.side === "buy") {
    const cost = buyCost(order.symbol, quantity, limitPrice, snapshot);
    if (cost > snapshot.buyingPower) {
      violations.push({
        rule: "buying-power",
        reason: `This buy would cost ${dollars(cost)}, but you can spend only ${dollars(snapshot.buyingPower)} right now.`,
      });
    }
  }

  if (canJudgeHoldingsAndCash && order.side === "sell") {
    const available = snapshot.availableQuantity.get(order.symbol) ?? 0;
    if (quantity > available) {
      const holding = snapshot.holdings.get(order.symbol) ?? 0;
      violations.push({
        rule: "available-quantity",
        reason: availableQuantityReason(order.symbol, holding, available),
      });
    }
  }

  return violations.length === 0 ? { verdict: "Approved" } : { verdict: "Blocked", violations };
}

/** Why a sell does not fit: what is owned, what waiting sells already hold, and what is left. */
function availableQuantityReason(symbol: string, holding: number, available: number): string {
  const held = holding - available;
  if (holding === 0) return `You don't own any ${symbol}, so you can't sell it.`;
  if (held === 0) return `You own ${holding} ${symbol}, so you can sell at most ${available}.`;
  if (available === 0) {
    return `You own ${holding} ${symbol}, but all ${holding} are already in waiting sell Orders, so you can't sell any more.`;
  }
  return `You own ${holding} ${symbol}, but ${held} are already in waiting sell Orders, so you can sell at most ${available} more.`;
}

/** Whole cents as dollars, for example 123456 as "$1,234.56". */
function dollars(cents: number): string {
  const whole = Math.floor(cents / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `$${whole}.${(cents % 100).toString().padStart(2, "0")}`;
}

/** What a buy takes from Buying Power at Submitted At; `limitPrice` is null for a Market buy. */
function buyCost(symbol: string, quantity: number, limitPrice: number | null, snapshot: Snapshot): number {
  if (limitPrice !== null) return quantity * limitPrice;

  // A Market buy walks the asks, best price first, counting only what they can fill.
  let toFill = quantity;
  let cost = 0;
  for (const ask of snapshot.asks.get(symbol) ?? []) {
    if (toFill === 0) break;
    const filled = Math.min(toFill, ask.quantity);
    cost += filled * ask.price;
    toFill -= filled;
  }
  return cost;
}
