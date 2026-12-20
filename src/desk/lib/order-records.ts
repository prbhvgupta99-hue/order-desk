import type { Side } from "../../rules/judge-order.js";
import type { ApprovedRecord, OrderRecord } from "./desk-types.js";

/** The reason every refused Deposit gives, with what was sent (`shown`); the HTTP layer uses it too. */
export const depositRefusal = (shown: string) =>
  `A Deposit must be a whole number of cents above 0, but it was ${shown}.`;

/** Shares a Fill adds to its Holding: its Quantity for a buy, minus its Quantity for a sell. */
export const sharesIn = (fill: { side: Side; quantity: number }) =>
  fill.side === "buy" ? fill.quantity : -fill.quantity;

/** An Open or Partially Filled Order, still waiting in a book. The page uses it too, for its Cancel buttons. */
export function isWaiting(order: OrderRecord): order is ApprovedRecord {
  return order.verdict === "Approved" && (order.status === "Open" || order.status === "Partially Filled");
}

/** Why an Order is not waiting, in plain words; null while it is Open or Partially Filled. */
export function notWaiting(order: OrderRecord): string | null {
  if (order.verdict === "Blocked") return "it was Blocked, so it never waited.";
  switch (order.status) {
    case "Open":
    case "Partially Filled":
      return null;
    case "Filled":
      return "it has already filled, so nothing is waiting.";
    case "Cancelled":
      return "it was already cancelled.";
    case "Expired":
      return "it has already expired.";
  }
}

/** A copy, so the view never shares the desk's own records. */
export function copyOrder(order: OrderRecord): OrderRecord {
  if (order.verdict === "Blocked") return { ...order, violations: order.violations.map((v) => ({ ...v })) };
  return { ...order, fills: order.fills.map((f) => ({ ...f })) };
}
