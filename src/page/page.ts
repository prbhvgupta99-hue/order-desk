// The Order Desk page: no framework. It only shows the snapshot and sends the Trader's actions.
// The server bundles this file (with view.ts) into /page.js; view.ts builds the HTML.
import type { OrderRecord } from "../desk/desk.js";
import type { DeskSnapshot } from "../http/handle.js";
import {
  allOrdersHtml,
  bookHtml,
  holdingsHtml,
  money,
  quantityField,
  symbolOrdersHtml,
  tabsHtml,
  timeFormats,
  toCents,
  verdictHtml,
  type TimeFormats,
} from "./view.js";

type OrderReply = { order: OrderRecord; snapshot: DeskSnapshot };

function el<T extends HTMLElement = HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`The page has no #${id}.`);
  return found as T;
}

function field<T extends HTMLInputElement | HTMLSelectElement = HTMLInputElement>(
  form: HTMLFormElement,
  name: string,
): T {
  return form.elements.namedItem(name) as T;
}

// Which Symbol's tab is showing. Page state only; the server knows nothing of it.
let selected = "AAPL";
let lastSnapshot: DeskSnapshot | null = null;
let formats: TimeFormats | null = null;
let formatsZone = "";

/** Formatters in the server's time zone, made again only if it changes. */
function formatsFor(timeZone: string): TimeFormats {
  if (!formats || formatsZone !== timeZone) {
    formats = timeFormats(timeZone);
    formatsZone = timeZone;
  }
  return formats;
}

function render(snapshot: DeskSnapshot) {
  lastSnapshot = snapshot;
  const times = formatsFor(snapshot.timeZone);
  el("tabs").innerHTML = tabsHtml(snapshot, selected);
  const symbol = snapshot.symbols.find((s) => s.symbol === selected) ?? snapshot.symbols[0];
  if (symbol) el("book").innerHTML = bookHtml(symbol);
  el("holdings").innerHTML = holdingsHtml(snapshot);
  el("symbol-orders").innerHTML = symbolOrdersHtml(snapshot, selected, times);
  // The All Orders list is a <details> that is never re-rendered, only its contents, so it stays open across refreshes.
  el("all-orders").querySelector("summary")!.textContent = "All Orders (" + snapshot.orders.length + ")";
  el("all-orders-list").innerHTML = allOrdersHtml(snapshot, times);
  el("buy").textContent = "Buy " + selected;
  el("sell").textContent = "Sell " + selected;
  el("clock").textContent = times.clock(snapshot.marketClock);
  el("badge").textContent = snapshot.marketOpen ? "Market open" : "Market closed";
  el("badge").className = "pill " + (snapshot.marketOpen ? "open" : "closed");
  // Speed buttons while open; "Jump to next open" in their place while closed.
  el("speed-buttons").hidden = !snapshot.marketOpen;
  el("jump").hidden = snapshot.marketOpen;
  for (const button of el("speed-buttons").querySelectorAll<HTMLButtonElement>("button")) {
    button.classList.toggle("current", Number(button.dataset.speed) === snapshot.speed);
  }
  el("cash").textContent = money(snapshot.cash);
  el("held").textContent = money(snapshot.heldForWaitingBuys);
  el("buying-power").textContent = money(snapshot.buyingPower);
}

function renderVerdict(order: OrderRecord | null) {
  el("verdict").innerHTML = lastSnapshot ? verdictHtml(order, formatsFor(lastSnapshot.timeZone)) : "";
}

function showError(id: string, message: string) {
  el(id).textContent = message;
  el(id).hidden = !message;
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

// Set when Order Desk replies 503: a save failed and it is stopping. The page keeps the message and stops polling.
let stoppedMessage: string | null = null;
let poller: ReturnType<typeof setInterval> | undefined;

async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  if (stoppedMessage) throw new Error(stoppedMessage);
  const response = await fetch(path, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = (await response.json()) as T & { error?: string };
  if (response.status === 503) {
    stoppedMessage = data.error ?? "Order Desk has stopped.";
    clearInterval(poller);
    showError("error", stoppedMessage);
  }
  if (!response.ok) throw new Error(data.error ?? "Order Desk replied " + response.status + ".");
  return data;
}

async function poll() {
  try {
    render(await api<DeskSnapshot>("GET", "/api/snapshot"));
    showError("error", "");
  } catch {
    showError("error", stoppedMessage ?? "Can't reach Order Desk. Is it still running?");
  }
}

// --- Book and tabs ---

const orderForm = el<HTMLFormElement>("order-form");

// The Limit Price box is hidden for a Market Order.
function showLimitPriceBox() {
  el("limit-price-box").hidden = field<HTMLSelectElement>(orderForm, "orderType").value === "market";
}

// Clicking a price in the book puts it into the Order form as the Limit Price.
el("book").addEventListener("click", (event) => {
  const button = (event.target as HTMLElement).closest<HTMLElement>("[data-price]");
  if (!button) return;
  field<HTMLSelectElement>(orderForm, "orderType").value = "limit";
  showLimitPriceBox();
  field(orderForm, "limitPrice").value = (Number(button.dataset.price) / 100).toFixed(2);
  field(orderForm, "quantity").focus();
});

el("tabs").addEventListener("click", (event) => {
  const tab = (event.target as HTMLElement).closest<HTMLElement>("[data-symbol]");
  if (!tab?.dataset.symbol) return;
  selected = tab.dataset.symbol;
  renderVerdict(null);
  showError("order-error", "");
  showError("cancel-error", "");
  if (lastSnapshot) render(lastSnapshot);
});

// --- Deposit ---

const depositForm = el<HTMLFormElement>("deposit-form");

function openDeposit(open: boolean) {
  el("deposit-drawer").hidden = !open;
  showError("deposit-error", "");
  if (open) field(depositForm, "amount").focus();
}

el("open-deposit").addEventListener("click", () => openDeposit(true));
el("close-deposit").addEventListener("click", () => openDeposit(false));
el("deposit-drawer").addEventListener("click", (event) => {
  if (event.target === el("deposit-drawer")) openDeposit(false);
});
depositForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    render(await api<DeskSnapshot>("POST", "/api/deposits", { cents: toCents(field(depositForm, "amount").value) }));
    depositForm.reset();
    openDeposit(false);
  } catch (error) {
    showError("deposit-error", errorMessage(error));
  }
});

// --- Clock ---

async function clockControl(body: { speed: number } | { jump: true }) {
  try {
    render(await api<DeskSnapshot>("POST", "/api/clock", body));
    showError("error", "");
  } catch (error) {
    showError("error", errorMessage(error));
  }
}

el("speed-buttons").addEventListener("click", (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button");
  if (button) void clockControl({ speed: Number(button.dataset.speed) });
});
el("jump").addEventListener("click", () => void clockControl({ jump: true }));

// --- Orders ---

field<HTMLSelectElement>(orderForm, "orderType").addEventListener("change", showLimitPriceBox);
showLimitPriceBox();

orderForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const orderType = field<HTMLSelectElement>(orderForm, "orderType").value;
  const submitter = event.submitter as HTMLButtonElement | null;
  const order: Record<string, unknown> = {
    symbol: selected,
    side: submitter?.value ?? "buy",
    orderType,
    quantity: quantityField(field(orderForm, "quantity").value),
  };
  if (orderType === "limit") order.limitPrice = toCents(field(orderForm, "limitPrice").value);
  try {
    const { order: kept, snapshot } = await api<OrderReply>("POST", "/api/orders", order);
    showError("order-error", "");
    render(snapshot);
    renderVerdict(kept);
  } catch (error) {
    renderVerdict(null);
    showError("order-error", errorMessage(error));
  }
});

// Cancel, from the Symbol's Orders or the All Orders list. A failed cancel shows why, above the Orders.
async function cancelOrder(event: Event) {
  const button = (event.target as HTMLElement).closest<HTMLElement>("[data-cancel]");
  if (!button) return;
  try {
    const { snapshot } = await api<OrderReply>("POST", "/api/orders/" + button.dataset.cancel + "/cancel");
    showError("cancel-error", "");
    render(snapshot);
  } catch (error) {
    showError("cancel-error", errorMessage(error));
  }
}
el("symbol-orders").addEventListener("click", cancelOrder);
el("all-orders-list").addEventListener("click", cancelOrder);

void poll();
poller = setInterval(() => void poll(), 1000);
