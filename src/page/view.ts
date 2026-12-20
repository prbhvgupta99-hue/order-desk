// What the page shows, as HTML strings built from the snapshot. No DOM here, so it is tested in Node; page.ts puts it on the page.
import { isWaiting, type OrderRecord, type SymbolView } from "../desk/desk.js";
import type { DeskSnapshot } from "../http/handle.js";

export function money(cents: number): string {
  const dollars = (Math.abs(cents) / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return (cents < 0 ? "-" : "") + "$" + dollars;
}

const orNone = (cents: number | null) => (cents === null ? "none" : money(cents));

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (text: unknown) => String(text).replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);

/** Market Clock times written in the time zone the server sends (snapshot.timeZone); the page never names one itself. */
export type TimeFormats = { clock(time: number): string; time(time: number): string; fillTime(time: number): string };

export function timeFormats(timeZone: string): TimeFormats {
  const clock = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    timeZoneName: "short",
  });
  const time = new Intl.DateTimeFormat("en-US", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const fillTime = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  return { clock: (t) => clock.format(t), time: (t) => time.format(t), fillTime: (t) => fillTime.format(t) };
}

export function tabsHtml({ symbols, holdings }: DeskSnapshot, selected: string): string {
  return symbols
    .map((s) => {
      const holding = holdings.find((h) => h.symbol === s.symbol);
      return (
        '<button type="button" class="tab' +
        (s.symbol === selected ? " on" : "") +
        '" data-symbol="' +
        esc(s.symbol) +
        '">' +
        "<b>" +
        esc(s.symbol) +
        '</b> <span class="muted small">' +
        esc(s.name) +
        "</span> " +
        money(s.lastPrice) +
        (holding
          ? ' <span class="pill" title="You own ' + holding.quantity + '">' + holding.quantity + "</span>"
          : "") +
        "</button>"
      );
    })
    .join("");
}

export function holdingsHtml({ holdings, holdingsTotal }: DeskSnapshot): string {
  return holdings.length === 0
    ? 'Holdings: <span class="muted">none yet</span>'
    : "Holdings: " +
        holdings.map((h) => "<b>" + h.quantity + " " + esc(h.symbol) + "</b> (" + money(h.value) + ")").join(" · ") +
        " · total <b>" +
        money(holdingsTotal) +
        "</b>";
}

// --- Orders ---

const statusOf = (order: OrderRecord) => (order.verdict === "Blocked" ? "Blocked" : order.status);
const pill = (text: string) => '<span class="pill ' + esc(text.split(" ")[0]) + '">' + esc(text) + "</span>";
// A Blocked Order may have no Quantity or Limit Price (null: none was entered).
const orNotEntered = (value: number | null | undefined, show: (value: number) => string) =>
  value === null || value === undefined ? "?" : show(value);

export const orderText = (order: OrderRecord) =>
  esc(order.side) +
  " " +
  orNotEntered(order.quantity, esc) +
  " " +
  esc(order.symbol) +
  " " +
  (order.orderType === "limit" ? "@ " + orNotEntered(order.limitPrice, money) : "at market");

/** Each Fill with its Quantity, price and time. */
export const fillsText = (order: OrderRecord, formats: TimeFormats) =>
  order.verdict === "Approved"
    ? order.fills.map((f) => f.quantity + "@" + money(f.price) + " at " + formats.fillTime(f.at)).join(", ")
    : "";

/** Filled and Remaining Quantity; a Blocked Order has neither. */
export const quantities = (order: OrderRecord) =>
  order.verdict === "Approved"
    ? {
        filled: String(order.filledQuantity),
        remaining: String(order.remainingQuantity),
        text: order.filledQuantity + " filled, " + order.remainingQuantity + " remaining",
      }
    : { filled: "", remaining: "", text: "" };

/** A Cancel button on each Order that is still waiting (Open or Partially Filled). */
const cancelButton = (order: OrderRecord) =>
  isWaiting(order) ? '<button type="button" class="cancel" data-cancel="' + order.id + '">Cancel</button>' : "";

const violationsList = (order: OrderRecord) =>
  order.verdict === "Blocked"
    ? '<ul class="violations bad small">' +
      order.violations.map((v) => "<li>" + esc(v.reason) + "</li>").join("") +
      "</ul>"
    : "";

/** Quantities, then the Fills if there are any. */
const progressText = (order: OrderRecord, formats: TimeFormats) =>
  quantities(order).text +
  (order.verdict === "Approved" && order.fills.length ? " · " + fillsText(order, formats) : "");

export function verdictHtml(order: OrderRecord | null, formats: TimeFormats): string {
  if (!order) return "";
  return (
    "<p>" +
    pill(order.verdict) +
    " #" +
    order.id +
    " " +
    orderText(order) +
    "</p>" +
    (order.verdict === "Blocked"
      ? violationsList(order)
      : "<p>→ " + pill(order.status) + ' <span class="small">' + progressText(order, formats) + "</span></p>")
  );
}

export function symbolOrdersHtml({ orders, holdings }: DeskSnapshot, selected: string, formats: TimeFormats): string {
  const mine = orders.filter((o) => o.symbol === selected);
  const holding = holdings.find((h) => h.symbol === selected);
  return (
    "<h3>" +
    esc(selected) +
    ": holding " +
    (holding ? holding.quantity + " (" + money(holding.value) + ")" : "0") +
    "</h3>" +
    (mine.length === 0
      ? '<p class="muted">No Orders in ' + esc(selected) + " yet.</p>"
      : '<table class="orders"><thead><tr><th>#</th><th>Time</th><th>Order</th><th>Verdict / Status</th><th>Filled</th><th>Remaining</th><th>Fills</th><th></th></tr></thead><tbody>' +
        mine
          .map(
            (o) =>
              "<tr><td>" +
              o.id +
              "</td><td>" +
              formats.time(o.submittedAt) +
              "</td><td>" +
              orderText(o) +
              "</td><td>" +
              pill(statusOf(o)) +
              violationsList(o) +
              "</td><td>" +
              quantities(o).filled +
              "</td><td>" +
              quantities(o).remaining +
              '</td><td class="small">' +
              fillsText(o, formats) +
              "</td><td>" +
              cancelButton(o) +
              "</td></tr>",
          )
          .join("") +
        "</tbody></table>")
  );
}

export function allOrdersHtml({ orders }: DeskSnapshot, formats: TimeFormats): string {
  return orders.length === 0
    ? '<p class="muted">No Orders yet.</p>'
    : '<table class="orders"><tbody>' +
        orders
          .map(
            (o) =>
              "<tr><td>" +
              o.id +
              "</td><td>" +
              formats.time(o.submittedAt) +
              "</td><td>" +
              orderText(o) +
              "</td><td>" +
              pill(statusOf(o)) +
              violationsList(o) +
              '</td><td class="small">' +
              progressText(o, formats) +
              "</td><td>" +
              cancelButton(o) +
              "</td></tr>",
          )
          .join("") +
        "</tbody></table>";
}

/** Asks above (highest on top), then the Last Price, then bids (best on top). Each price is a button that fills the Limit Price box. */
export function bookHtml(s: SymbolView): string {
  const row = (side: "Ask" | "Bid", level: { price: number; quantity: number }) =>
    '<tr class="' +
    (side === "Ask" ? "bad" : "ok") +
    '"><td>' +
    side +
    '</td><td><button type="button" class="price" data-price="' +
    level.price +
    '" title="Use as Limit Price">' +
    money(level.price) +
    "</button></td><td>" +
    level.quantity +
    "</td></tr>";
  return (
    "<h3>" +
    esc(s.symbol) +
    ' Order Book <span class="muted small">' +
    esc(s.name) +
    "</span></h3>" +
    '<table class="ladder"><thead><tr><th>Side</th><th>Price</th><th>Qty</th></tr></thead><tbody>' +
    s.asks
      .slice()
      .reverse()
      .map((l) => row("Ask", l))
      .join("") +
    '<tr class="last"><td colspan="3">Last <b>' +
    money(s.lastPrice) +
    "</b></td></tr>" +
    s.bids.map((l) => row("Bid", l)).join("") +
    "</tbody></table>" +
    '<p class="small">Best Bid <b>' +
    orNone(s.bestBid) +
    "</b> · Best Ask <b>" +
    orNone(s.bestAsk) +
    "</b></p>"
  );
}

/**
 * Dollars typed by the Trader, as cents. Anything not in whole cents is sent as is, so the Rules explain
 * what is wrong; a blank box or text that is not a number is NaN, which JSON sends as null (none entered).
 */
export function toCents(text: string): number {
  const clean = text.trim().replace(/[$,]/g, "");
  if (clean === "") return NaN;
  const match = /^(\d+)(?:\.(\d{0,2}))?$/.exec(clean);
  if (match) return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return Number(clean) * 100;
}

/** The Quantity as typed, so the Rules explain a bad one; null when blank or not a number. */
export function quantityField(text: string): number | null {
  const clean = text.trim();
  return clean === "" || Number.isNaN(Number(clean)) ? null : Number(clean);
}
