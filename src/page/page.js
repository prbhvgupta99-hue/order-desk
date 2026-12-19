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

function renderTabs(symbols) {
  el("tabs").innerHTML = symbols
    .map((s) =>
      '<button type="button" class="tab' + (s.symbol === selected ? " on" : "") + '" data-symbol="' + esc(s.symbol) + '">' +
      "<b>" + esc(s.symbol) + '</b> <span class="muted small">' + esc(s.name) + "</span> " + money(s.lastPrice) + "</button>")
    .join("");
}

function renderBook(symbols) {
  const s = symbols.find((x) => x.symbol === selected) || symbols[0];
  if (!s) return;
  // Asks above (highest on top), then the Last Price, then bids (best on top).
  const row = (side, level) =>
    '<tr class="' + (side === "Ask" ? "bad" : "ok") + '"><td>' + side + "</td><td>" + money(level.price) + "</td><td>" + level.quantity + "</td></tr>";
  el("book").innerHTML =
    "<h3>" + esc(s.symbol) + " Order Book <span class=\"muted small\">" + esc(s.name) + "</span></h3>" +
    '<table class="ladder"><thead><tr><th>Side</th><th>Price</th><th>Qty</th></tr></thead><tbody>' +
    s.asks.slice().reverse().map((l) => row("Ask", l)).join("") +
    '<tr class="last"><td colspan="3">Last <b>' + money(s.lastPrice) + "</b></td></tr>" +
    s.bids.map((l) => row("Bid", l)).join("") +
    "</tbody></table>" +
    '<p class="small">Best Bid <b>' + orNone(s.bestBid) + "</b> · Best Ask <b>" + orNone(s.bestAsk) + "</b></p>";
}

el("tabs").addEventListener("click", (event) => {
  const tab = event.target.closest("[data-symbol]");
  if (!tab) return;
  selected = tab.dataset.symbol;
  if (lastSnapshot) render(lastSnapshot);
});

let lastSnapshot = null;

function render(snapshot) {
  lastSnapshot = snapshot;
  renderTabs(snapshot.symbols);
  renderBook(snapshot.symbols);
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

async function api(method, path, body) {
  const response = await fetch(path, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Order Desk replied " + response.status + ".");
  return data;
}

async function poll() {
  try {
    render(await api("GET", "/api/snapshot"));
    showError("error", "");
  } catch {
    showError("error", "Can't reach Order Desk. Is it still running?");
  }
}

/** Dollars typed by the Trader, as cents. Anything not in whole cents is sent as is, so the desk explains what is wrong. */
function toCents(text) {
  const clean = String(text).trim().replace(/[$,]/g, "");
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

poll();
setInterval(poll, 1000);
