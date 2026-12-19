// The Order Desk page: plain JS, no framework. It only shows the snapshot and sends the Trader's actions.
"use strict";

const el = (id) => document.getElementById(id);

const money = (cents) =>
  (cents < 0 ? "-" : "") + "$" + (Math.abs(cents) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Display only: the server decides Market Hours; the page just writes the Market Clock in New York time.
const clockFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  weekday: "short", month: "short", day: "numeric",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
const clockText = (time) => clockFormat.format(time) + " ET";

// Which Symbol's tab is showing. Page state only; the server knows nothing of it.
let selected = "AAPL";

const esc = (text) => String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const orNone = (cents) => (cents === null ? "none" : money(cents));

function renderTabs(symbols, holdings) {
  el("tabs").innerHTML = symbols
    .map((s) => {
      const holding = holdings.find((h) => h.symbol === s.symbol);
      return '<button type="button" class="tab' + (s.symbol === selected ? " on" : "") + '" data-symbol="' + esc(s.symbol) + '">' +
        "<b>" + esc(s.symbol) + '</b> <span class="muted small">' + esc(s.name) + "</span> " + money(s.lastPrice) +
        (holding ? ' <span class="pill" title="You own ' + holding.quantity + '">' + holding.quantity + "</span>" : "") + "</button>";
    })
    .join("");
}

function renderHoldings(snapshot) {
  el("holdings").innerHTML = snapshot.holdings.length === 0
    ? 'Holdings: <span class="muted">none yet</span>'
    : "Holdings: " + snapshot.holdings.map((h) => "<b>" + h.quantity + " " + esc(h.symbol) + "</b> (" + money(h.value) + ")").join(" · ") +
      " · total <b>" + money(snapshot.holdingsTotal) + "</b>";
}

// --- Orders ---

const statusOf = (order) => (order.verdict === "Blocked" ? "Blocked" : order.status);
const pill = (text) => '<span class="pill ' + esc(text.split(" ")[0]) + '">' + esc(text) + "</span>";
const timeFormat = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
// A Blocked Order may have no Quantity or Limit Price (null: none was entered).
const orNotEntered = (value, show) => (value === null ? "?" : show(value));
const orderText = (order) =>
  esc(order.side) + " " + orNotEntered(order.quantity, esc) + " " + esc(order.symbol) + " " +
  (order.orderType === "limit" ? "@ " + orNotEntered(order.limitPrice, money) : "at market");
const fillsText = (order) =>
  order.verdict === "Approved" ? order.fills.map((f) => f.quantity + "@" + money(f.price)).join(", ") : "";
// Filled and Remaining Quantity; a Blocked Order has neither.
const quantities = (order) =>
  order.verdict === "Approved"
    ? { filled: order.filledQuantity, remaining: order.remainingQuantity, text: order.filledQuantity + " filled, " + order.remainingQuantity + " remaining" }
    : { filled: "", remaining: "", text: "" };
// A Cancel button on each Order that is still waiting (Open or Partially Filled).
const isWaiting = (order) => order.verdict === "Approved" && (order.status === "Open" || order.status === "Partially Filled");
const cancelButton = (order) =>
  isWaiting(order) ? '<button type="button" class="cancel" data-cancel="' + order.id + '">Cancel</button>' : "";
const violationsList = (order) =>
  order.verdict === "Blocked" ? '<ul class="violations bad small">' + order.violations.map((v) => "<li>" + esc(v.reason) + "</li>").join("") + "</ul>" : "";

function renderVerdict(order) {
  el("verdict").innerHTML = !order ? "" :
    "<p>" + pill(order.verdict) + " #" + order.id + " " + orderText(order) + "</p>" +
    (order.verdict === "Blocked" ? violationsList(order) : "<p>→ " + pill(order.status) +
      ' <span class="small">' + quantities(order).text + (order.fills.length ? " · " + fillsText(order) : "") + "</span></p>");
}

// The All Orders list is a <details> that is never re-rendered, only its contents, so it stays open across refreshes.
function renderOrders(snapshot) {
  const mine = snapshot.orders.filter((o) => o.symbol === selected);
  const holding = snapshot.holdings.find((h) => h.symbol === selected);
  el("symbol-orders").innerHTML =
    "<h3>" + esc(selected) + ": holding " + (holding ? holding.quantity + " (" + money(holding.value) + ")" : "0") + "</h3>" +
    (mine.length === 0 ? '<p class="muted">No Orders in ' + esc(selected) + " yet.</p>" :
      '<table class="orders"><thead><tr><th>#</th><th>Time</th><th>Order</th><th>Verdict / Status</th><th>Filled</th><th>Remaining</th><th>Fills</th><th></th></tr></thead><tbody>' +
      mine.map((o) =>
        "<tr><td>" + o.id + "</td><td>" + timeFormat.format(o.submittedAt) + "</td><td>" + orderText(o) + "</td><td>" +
        pill(statusOf(o)) + violationsList(o) + "</td><td>" + quantities(o).filled + "</td><td>" + quantities(o).remaining + "</td><td class=\"small\">" + fillsText(o) + "</td><td>" + cancelButton(o) + "</td></tr>").join("") +
      "</tbody></table>");
  el("all-orders").querySelector("summary").textContent = "All Orders (" + snapshot.orders.length + ")";
  el("all-orders-list").innerHTML = snapshot.orders.length === 0 ? '<p class="muted">No Orders yet.</p>' :
    '<table class="orders"><tbody>' +
    snapshot.orders.map((o) => "<tr><td>" + o.id + "</td><td>" + timeFormat.format(o.submittedAt) + "</td><td>" + orderText(o) + "</td><td>" + pill(statusOf(o)) + "</td><td class=\"small\">" + quantities(o).text + "</td><td>" + cancelButton(o) + "</td></tr>").join("") +
    "</tbody></table>";
}

function renderBook(symbols) {
  const s = symbols.find((x) => x.symbol === selected) || symbols[0];
  if (!s) return;
  // Asks above (highest on top), then the Last Price, then bids (best on top).
  const row = (side, level) =>
    '<tr class="' + (side === "Ask" ? "bad" : "ok") + '"><td>' + side + '</td><td><button type="button" class="price" data-price="' + level.price + '" title="Use as Limit Price">' + money(level.price) + "</button></td><td>" + level.quantity + "</td></tr>";
  el("book").innerHTML =
    "<h3>" + esc(s.symbol) + " Order Book <span class=\"muted small\">" + esc(s.name) + "</span></h3>" +
    '<table class="ladder"><thead><tr><th>Side</th><th>Price</th><th>Qty</th></tr></thead><tbody>' +
    s.asks.slice().reverse().map((l) => row("Ask", l)).join("") +
    '<tr class="last"><td colspan="3">Last <b>' + money(s.lastPrice) + "</b></td></tr>" +
    s.bids.map((l) => row("Bid", l)).join("") +
    "</tbody></table>" +
    '<p class="small">Best Bid <b>' + orNone(s.bestBid) + "</b> · Best Ask <b>" + orNone(s.bestAsk) + "</b></p>";
}

// Clicking a price in the book puts it into the Order form as the Limit Price.
el("book").addEventListener("click", (event) => {
  const button = event.target.closest("[data-price]");
  if (!button) return;
  orderForm.orderType.value = "limit";
  showLimitPriceBox();
  orderForm.limitPrice.value = (Number(button.dataset.price) / 100).toFixed(2);
  orderForm.quantity.focus();
});

el("tabs").addEventListener("click", (event) => {
  const tab = event.target.closest("[data-symbol]");
  if (!tab) return;
  selected = tab.dataset.symbol;
  renderVerdict(null);
  showError("order-error", "");
  showError("cancel-error", "");
  if (lastSnapshot) render(lastSnapshot);
});

let lastSnapshot = null;

function render(snapshot) {
  lastSnapshot = snapshot;
  renderTabs(snapshot.symbols, snapshot.holdings);
  renderBook(snapshot.symbols);
  renderHoldings(snapshot);
  renderOrders(snapshot);
  el("buy").textContent = "Buy " + selected;
  el("sell").textContent = "Sell " + selected;
  el("clock").textContent = clockText(snapshot.marketClock);
  el("badge").textContent = snapshot.marketOpen ? "Market open" : "Market closed";
  el("badge").className = "pill " + (snapshot.marketOpen ? "open" : "closed");
  // Speed buttons while open; "Jump to next open" in their place while closed.
  el("speed-buttons").hidden = !snapshot.marketOpen;
  el("jump").hidden = snapshot.marketOpen;
  for (const button of el("speed-buttons").querySelectorAll("button")) {
    button.classList.toggle("current", Number(button.dataset.speed) === snapshot.speed);
  }
  el("cash").textContent = money(snapshot.cash);
  el("held").textContent = money(snapshot.heldForWaitingBuys);
  el("buying-power").textContent = money(snapshot.buyingPower);
}

function showError(id, message) {
  el(id).textContent = message || "";
  el(id).hidden = !message;
}

// Set when Order Desk replies 503: a save failed and it is stopping. The page keeps the message and stops polling.
let stoppedMessage = null;
let poller;

async function api(method, path, body) {
  if (stoppedMessage) throw new Error(stoppedMessage);
  const response = await fetch(path, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (response.status === 503) {
    stoppedMessage = data.error || "Order Desk has stopped.";
    clearInterval(poller);
    showError("error", stoppedMessage);
  }
  if (!response.ok) throw new Error(data.error || "Order Desk replied " + response.status + ".");
  return data;
}

async function poll() {
  try {
    render(await api("GET", "/api/snapshot"));
    showError("error", "");
  } catch {
    showError("error", stoppedMessage ?? "Can't reach Order Desk. Is it still running?");
  }
}

/**
 * Dollars typed by the Trader, as cents. Anything not in whole cents is sent as is, so the Rules explain
 * what is wrong; a blank box or text that is not a number is NaN, which JSON sends as null (none entered).
 */
function toCents(text) {
  const clean = String(text).trim().replace(/[$,]/g, "");
  if (clean === "") return NaN;
  const match = /^(\d+)(?:\.(\d{0,2}))?$/.exec(clean);
  if (match) return Number(match[1]) * 100 + Number((match[2] || "").padEnd(2, "0"));
  return Number(clean) * 100;
}

function openDeposit(open) {
  el("deposit-drawer").hidden = !open;
  showError("deposit-error", "");
  if (open) el("deposit-form").amount.focus();
}

el("open-deposit").addEventListener("click", () => openDeposit(true));
el("close-deposit").addEventListener("click", () => openDeposit(false));
el("deposit-drawer").addEventListener("click", (event) => {
  if (event.target === el("deposit-drawer")) openDeposit(false);
});
el("deposit-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  try {
    render(await api("POST", "/api/deposits", { cents: toCents(form.amount.value) }));
    form.reset();
    openDeposit(false);
  } catch (error) {
    showError("deposit-error", error.message);
  }
});

async function clockControl(body) {
  try {
    render(await api("POST", "/api/clock", body));
    showError("error", "");
  } catch (error) {
    showError("error", error.message);
  }
}

el("speed-buttons").addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (button) clockControl({ speed: Number(button.dataset.speed) });
});
el("jump").addEventListener("click", () => clockControl({ jump: true }));

// The Limit Price box is hidden for a Market Order.
const orderForm = el("order-form");
function showLimitPriceBox() {
  el("limit-price-box").hidden = orderForm.orderType.value === "market";
}
orderForm.orderType.addEventListener("change", showLimitPriceBox);
showLimitPriceBox();

orderForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const orderType = orderForm.orderType.value;
  const quantityText = orderForm.quantity.value.trim();
  const order = {
    symbol: selected,
    side: event.submitter ? event.submitter.value : "buy",
    orderType,
    // Sent as typed, so the Rules explain a bad Quantity; null when blank or not a number.
    quantity: quantityText === "" || Number.isNaN(Number(quantityText)) ? null : Number(quantityText),
  };
  if (orderType === "limit") order.limitPrice = toCents(orderForm.limitPrice.value);
  try {
    const { order: kept, snapshot } = await api("POST", "/api/orders", order);
    showError("order-error", "");
    renderVerdict(kept);
    render(snapshot);
  } catch (error) {
    renderVerdict(null);
    showError("order-error", error.message);
  }
});

// Cancel, from the Symbol's Orders or the All Orders list. A failed cancel shows why, above the Orders.
async function cancelOrder(event) {
  const button = event.target.closest("[data-cancel]");
  if (!button) return;
  try {
    const { snapshot } = await api("POST", "/api/orders/" + button.dataset.cancel + "/cancel");
    showError("cancel-error", "");
    render(snapshot);
  } catch (error) {
    showError("cancel-error", error.message);
  }
}
el("symbol-orders").addEventListener("click", cancelOrder);
el("all-orders-list").addEventListener("click", cancelOrder);

poll();
poller = setInterval(poll, 1000);
