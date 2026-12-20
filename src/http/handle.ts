import { createClockDriver, SPEEDS, type Speed } from "../clock-driver/clock-driver.js";
import { depositRefusal, type Desk, type DeskView, type OrderRecord } from "../desk/desk.js";
import { MARKET_TIME_ZONE } from "../market-hours/market-hours.js";
import type { Order } from "../rules/judge-order.js";

export type HttpRequest = { method: string; path: string; body?: string };
export type HttpResponse = { status: number; body: unknown };

/** What GET /api/snapshot serves: the desk's view, the clock driver's speed, and the time zone the page writes Market Clock times in. */
export type DeskSnapshot = DeskView & { speed: number; timeZone: string };

export type HandlerOptions = {
  /** The desk to serve. From now on only the handler moves its Market Clock: don't call desk.advance elsewhere. */
  desk: Desk;
  /** Real time in milliseconds, for the clock driver the handler makes. Only the server entry point passes the real clock. */
  now: () => number;
  /** Saves the desk. Every route that changes the desk, and every clock tick, awaits it (before replying). */
  save: () => void | Promise<void>;
  /** Called once, with the error, when a save fails, so the entry point can stop Order Desk (ADR 0007). */
  onSaveFailed?: (error: Error) => void;
};

export type Handler = {
  handle(request: HttpRequest): Promise<HttpResponse>;
  /** The clock tick: advances the desk to now and saves. After a failed save it does nothing. */
  tick(): Promise<void>;
};

/** A request the Trader got wrong: replied to with 400 and the message. */
class BadRequest extends Error {}

/** The desk changed but could not be saved: replied to with 503 from then on, and Order Desk stops (ADR 0007). */
class SaveFailed extends Error {}

/**
 * The HTTP layer as plain functions, so it is tested without a port. Before each Trader
 * action it advances the desk to now (driver.tick()), and it saves before it replies.
 * Once a save has failed, every request gets that error, so the page shows why Order Desk stopped.
 */
export function createHandler({ desk, now, save, onSaveFailed }: HandlerOptions): Handler {
  const driver = createClockDriver({ now, desk, marketClock: desk.view().marketClock });
  const snapshot = (): DeskSnapshot => ({ ...desk.view(), speed: driver.speed(), timeZone: MARKET_TIME_ZONE });
  let saveFailed: SaveFailed | null = null;

  async function saveOrStop() {
    try {
      await save();
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      saveFailed = new SaveFailed(
        `Order Desk could not save the desk, so it has stopped to keep what you see from getting ahead of what is saved. ${why}`,
      );
      onSaveFailed?.(saveFailed);
      throw saveFailed;
    }
  }

  /** Runs a Trader action at now and saves (see runAndSave), then replies with the new snapshot. */
  async function runAndReplyWithSnapshot(action: () => void): Promise<HttpResponse> {
    await runAndSave(action);
    return { status: 200, body: snapshot() };
  }

  /** Runs a Trader action on one Order at now and saves, then replies with that Order and the new snapshot. */
  async function runAndReplyWithOrder(action: () => OrderRecord): Promise<HttpResponse> {
    const order = await runAndSave(action);
    return { status: 200, body: { order, snapshot: snapshot() } };
  }

  /** Advances the desk to now, runs the Trader action (its errors become a 400), then saves. */
  async function runAndSave<T>(action: () => T): Promise<T> {
    driver.tick();
    let result: T;
    try {
      result = action();
    } catch (error) {
      if (error instanceof Error) throw new BadRequest(error.message);
      throw error;
    }
    await saveOrStop();
    return result;
  }

  const routes: Record<string, (request: HttpRequest) => Promise<HttpResponse>> = {
    "GET /api/snapshot": async () => ({ status: 200, body: snapshot() }),
    "POST /api/deposits": async (request) => {
      const { cents } = jsonObject(request.body);
      return runAndReplyWithSnapshot(() => desk.deposit(centsField(cents)));
    },
    "POST /api/orders": async (request) => {
      const order = orderFields(jsonObject(request.body));
      return runAndReplyWithOrder(() => desk.submitOrder(order));
    },
    "POST /api/clock": async (request) => {
      const control = clockControl(jsonObject(request.body));
      return runAndReplyWithSnapshot(() => (control === "jump" ? driver.jumpToNextOpen() : driver.setSpeed(control)));
    },
  };

  /** POST /api/orders/:id/cancel, where :id is an Order id. */
  async function cancelRoute(orderId: number): Promise<HttpResponse> {
    return runAndReplyWithOrder(() => desk.cancel(orderId));
  }

  async function handle(request: HttpRequest): Promise<HttpResponse> {
    if (saveFailed) return { status: 503, body: { error: saveFailed.message } };
    const cancelMatch = request.method === "POST" ? /^\/api\/orders\/(\d+)\/cancel$/.exec(request.path) : null;
    const route = cancelMatch ? () => cancelRoute(Number(cancelMatch[1])) : routes[`${request.method} ${request.path}`];
    if (!route) return { status: 404, body: { error: `There is no ${request.method} ${request.path}.` } };
    try {
      return await route(request);
    } catch (error) {
      if (error instanceof BadRequest) return { status: 400, body: { error: error.message } };
      if (error instanceof SaveFailed) return { status: 503, body: { error: error.message } };
      throw error;
    }
  }

  async function tick() {
    if (saveFailed) return;
    driver.tick();
    try {
      await saveOrStop();
    } catch {
      // saveFailed is set: every request now gets the error.
    }
  }

  return { handle, tick };
}

function jsonObject(body: string | undefined): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body ?? "");
  } catch {
    throw new BadRequest("The request body must be JSON.");
  }
  if (typeof parsed !== "object" || parsed === null) throw new BadRequest("The request body must be a JSON object.");
  return parsed as Record<string, unknown>;
}

/** Numbers go on to the desk, which owns the Deposit rule; anything else is refused in the same words. */
function centsField(cents: unknown): number {
  if (typeof cents === "number") return cents;
  throw new BadRequest(depositRefusal(cents === undefined ? "missing" : `${JSON.stringify(cents)} cents`));
}

/**
 * The shape of an Order. Only a structurally broken body is refused here. Whether the Order may
 * trade (known Symbol, whole Quantity, Limit Price in whole cents, Price Band) is for the Rules,
 * which keep it in Order History as Blocked. A Quantity or Limit Price left out counts as none entered.
 */
function orderFields({ symbol, side, orderType, quantity, limitPrice }: Record<string, unknown>): Order {
  if (typeof symbol !== "string" || symbol === "") throw new BadRequest("Choose a Symbol for the Order.");
  if (side !== "buy" && side !== "sell") throw new BadRequest("The Order must be a buy or a sell.");
  if (orderType !== "market" && orderType !== "limit")
    throw new BadRequest("The Order must be a Limit Order or a Market Order.");
  const shares = numberOrNull(quantity, "The Quantity must be sent as a number, or null when none was entered.");
  if (orderType === "market") {
    // A Limit Price here means the client thinks it set a price cap; a Market Order fills at any price.
    if (limitPrice !== undefined && limitPrice !== null)
      throw new BadRequest("A Market Order has no Limit Price. Send it as a Limit Order to set one.");
    return { symbol, side, orderType, quantity: shares };
  }
  const cents = numberOrNull(
    limitPrice,
    "The Limit Price must be sent as a number of cents, or null when none was entered.",
  );
  return { symbol, side, orderType, quantity: shares, limitPrice: cents };
}

function numberOrNull(value: unknown, refusal: string): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "number") return value;
  throw new BadRequest(refusal);
}

/** A clock control body is either { speed } or { jump: true }, never both. */
function clockControl({ speed, jump }: Record<string, unknown>): Speed | "jump" {
  if ((speed === undefined) === (jump === undefined) || (jump !== undefined && jump !== true)) {
    throw new BadRequest("Send either a speed or jump: true.");
  }
  if (jump === true) return "jump";
  const known = SPEEDS.find((s) => s === speed);
  if (known === undefined) {
    throw new BadRequest(`The speed must be ${SPEED_CHOICES}, but it was ${JSON.stringify(speed)}.`);
  }
  return known;
}

/** The speeds in words, for example "0 (paused), 1, 10, 60 or 600". */
const SPEED_CHOICES = (() => {
  const words = SPEEDS.map((s) => (s === 0 ? "0 (paused)" : String(s)));
  return `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`;
})();
