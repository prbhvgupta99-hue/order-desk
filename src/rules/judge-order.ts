/** Prices are whole cents throughout. */
export type Side = "buy" | "sell";

export type Order =
  | { symbol: string; side: Side; quantity: number; orderType: "market" }
  | { symbol: string; side: Side; quantity: number; orderType: "limit"; limitPrice: number };

/** What Order Desk knows at the Order's Submitted At. */
export type Snapshot = {
  /** Every known Symbol, with its Last Price. */
  lastPrices: ReadonlyMap<string, number>;
  buyingPower: number;
  availableQuantity: ReadonlyMap<string, number>;
  /** Waiting sell interest per Symbol, best price first. */
  asks: ReadonlyMap<string, readonly { price: number; quantity: number }[]>;
};

export type RuleName = "known-symbol" | "positive-whole-quantity" | "price-band" | "buying-power" | "available-quantity";

export type Violation = { rule: RuleName; reason: string };

export type Verdict = { verdict: "Approved" } | { verdict: "Blocked"; violations: Violation[] };

export function judgeOrder(order: Order, snapshot: Snapshot): Verdict {
  const violations: Violation[] = [];
  const lastPrice = snapshot.lastPrices.get(order.symbol);

  if (lastPrice === undefined) {
    violations.push({ rule: "known-symbol", reason: `${order.symbol} is not a known Symbol` });
  }

  const quantityIsValid = Number.isInteger(order.quantity) && order.quantity > 0;
  if (!quantityIsValid) {
    violations.push({
      rule: "positive-whole-quantity",
      reason: `Quantity must be a whole number of shares above 0, got ${order.quantity}`,
    });
  }

  if (lastPrice !== undefined && order.orderType === "limit") {
    // Last Price ± 10%, edges included, rounded inward to whole cents.
    const low = Math.ceil((lastPrice * 9) / 10);
    const high = Math.floor((lastPrice * 11) / 10);
    if (order.limitPrice < low || order.limitPrice > high) {
      violations.push({
        rule: "price-band",
        reason: `Limit Price ${order.limitPrice} is outside the Price Band ${low} to ${high}`,
      });
    }
  }

  // Cost and Available Quantity cannot be judged for an unknown Symbol or an invalid Quantity.
  const canJudgeHoldingsAndCash = lastPrice !== undefined && quantityIsValid;

  if (canJudgeHoldingsAndCash && order.side === "buy") {
    const cost = buyCost(order, snapshot);
    if (cost > snapshot.buyingPower) {
      violations.push({
        rule: "buying-power",
        reason: `Cost ${cost} is more than Buying Power ${snapshot.buyingPower}`,
      });
    }
  }

  if (canJudgeHoldingsAndCash && order.side === "sell") {
    const available = snapshot.availableQuantity.get(order.symbol) ?? 0;
    if (order.quantity > available) {
      violations.push({
        rule: "available-quantity",
        reason: `Selling ${order.quantity} but only ${available} ${order.symbol} available`,
      });
    }
  }

  return violations.length === 0 ? { verdict: "Approved" } : { verdict: "Blocked", violations };
}

/** What a buy takes from Buying Power at Submitted At. */
function buyCost(order: Order, snapshot: Snapshot): number {
  if (order.orderType === "limit") return order.quantity * order.limitPrice;

  // A Market buy walks the asks, best price first, counting only what they can fill.
  let toFill = order.quantity;
  let cost = 0;
  for (const ask of snapshot.asks.get(order.symbol) ?? []) {
    if (toFill === 0) break;
    const filled = Math.min(toFill, ask.quantity);
    cost += filled * ask.price;
    toFill -= filled;
  }
  return cost;
}
