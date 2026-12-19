import { SPEEDS, type ClockDriver, type Speed } from "../clock-driver/clock-driver.js";
import type { Desk, DeskView } from "../desk/desk.js";

export type HttpRequest = { method: string; path: string; body?: string };
export type HttpResponse = { status: number; body: unknown };

/** What GET /api/snapshot serves: the desk's view plus the clock driver's speed. */
export type DeskSnapshot = DeskView & { speed: number };

export type HandlerOptions = {
  desk: Desk;
  driver: ClockDriver;
  /** Saves the desk. Every route that changes the desk awaits it before replying. */
  save: () => void | Promise<void>;
};

/** A request the Trader got wrong: replied to with 400 and the message. */
class BadRequest extends Error {}

/**
 * The HTTP layer as a plain function, so it is tested without a port. Before each Trader
 * action it advances the desk to now (driver.tick()), and it saves before it replies.
 */
export function createHandler({ desk, driver, save }: HandlerOptions): (request: HttpRequest) => Promise<HttpResponse> {
  const snapshot = (): DeskSnapshot => ({ ...desk.view(), speed: driver.speed() });

  /** Runs a Trader action at now, saves, and replies with the new snapshot. */
  async function traderAction(action: () => void): Promise<HttpResponse> {
    driver.tick();
    try {
      action();
    } catch (error) {
      if (error instanceof Error) throw new BadRequest(error.message);
      throw error;
    }
    await save();
    return { status: 200, body: snapshot() };
  }

  const routes: Record<string, (request: HttpRequest) => Promise<HttpResponse>> = {
    "GET /api/snapshot": async () => ({ status: 200, body: snapshot() }),
    "POST /api/deposits": async (request) => {
      const { cents } = jsonObject(request.body);
      return traderAction(() => desk.deposit(centsField(cents)));
    },
    "POST /api/clock": async (request) => {
      const control = clockControl(jsonObject(request.body));
      return traderAction(() => (control === "jump" ? driver.jumpToNextOpen() : driver.setSpeed(control)));
    },
  };

  return async (request) => {
    const route = routes[`${request.method} ${request.path}`];
    if (!route) return { status: 404, body: { error: `There is no ${request.method} ${request.path}.` } };
    try {
      return await route(request);
    } catch (error) {
      if (error instanceof BadRequest) return { status: 400, body: { error: error.message } };
      throw error;
    }
  };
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
  const shown = cents === undefined ? "missing" : `${JSON.stringify(cents)} cents`;
  throw new BadRequest(`A Deposit must be a whole number of cents above 0, but it was ${shown}.`);
}

/** A clock control body is either { speed } or { jump: true }, never both. */
function clockControl({ speed, jump }: Record<string, unknown>): Speed | "jump" {
  if ((speed === undefined) === (jump === undefined) || (jump !== undefined && jump !== true)) {
    throw new BadRequest("Send either a speed or jump: true.");
  }
  if (jump === true) return "jump";
  const known = SPEEDS.find((s) => s === speed);
  if (known === undefined) {
    throw new BadRequest(`The speed must be 0 (paused), 1, 10, 60 or 600, but it was ${JSON.stringify(speed)}.`);
  }
  return known;
}
