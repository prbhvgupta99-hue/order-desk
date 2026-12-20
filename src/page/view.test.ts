import { describe, expect, it } from "vitest";
import type { OrderRecord } from "../desk/desk.js";
import type { DeskSnapshot } from "../http/handle.js";
import {
  allOrdersHtml,
  esc,
  fillsText,
  money,
  orderText,
  quantityField,
  timeFormats,
  toCents,
  verdictHtml,
} from "./view.js";

// 2026-03-02 14:30:05 UTC is 09:30:05 in New York (EST).
const at = Date.UTC(2026, 2, 2, 14, 30, 5);
const formats = timeFormats("America/New_York");

const waiting: OrderRecord = {
  id: 1,
  submittedAt: at,
  symbol: "AAPL",
  side: "buy",
  orderType: "limit",
  lastPrice: 19_000,
  verdict: "Approved",
  quantity: 10,
  limitPrice: 18_990,
  status: "Partially Filled",
  filledQuantity: 4,
  remainingQuantity: 6,
  fills: [{ at, quantity: 4, price: 18_990 }],
};
const blocked: OrderRecord = {
  id: 2,
  submittedAt: at,
  symbol: "AAPL",
  side: "sell",
  orderType: "limit",
  lastPrice: 19_000,
  verdict: "Blocked",
  quantity: null,
  limitPrice: null,
  violations: [{ rule: "positive-whole-quantity", reason: "Enter the number of shares <as a whole number>." }],
};
const snapshotWith = (orders: OrderRecord[]) => ({ orders }) as DeskSnapshot;

describe("money", () => {
  it("writes cents as dollars with thousands separators", () => {
    expect(money(123_456_78)).toBe("$123,456.78");
    expect(money(5)).toBe("$0.05");
    expect(money(-250)).toBe("-$2.50");
  });
});

describe("esc", () => {
  it("escapes HTML", () => {
    expect(esc(`<b class="x">'&'</b>`)).toBe("&lt;b class=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/b&gt;");
  });
});

describe("toCents", () => {
  it.each([
    ["1000", 100_000],
    ["$1,234.5", 123_450],
    ["0.07", 7],
    [" 12.34 ", 1_234],
  ])("reads %j as %i cents", (text, cents) => expect(toCents(text)).toBe(cents));

  it("passes amounts not in whole cents on as they are, for the Rules to explain", () => {
    expect(toCents("1.234")).toBeCloseTo(123.4);
  });

  it("gives NaN (sent as null) for a blank box or text that is not a number", () => {
    expect(toCents("")).toBeNaN();
    expect(toCents("abc")).toBeNaN();
  });
});

describe("quantityField", () => {
  it("sends the Quantity as typed, or null when blank or not a number", () => {
    expect(quantityField(" 12 ")).toBe(12);
    expect(quantityField("1.5")).toBe(1.5);
    expect(quantityField("")).toBeNull();
    expect(quantityField("ten")).toBeNull();
  });
});

describe("timeFormats", () => {
  it("writes Market Clock times in the time zone it is given", () => {
    expect(formats.fillTime(at)).toBe("09:30:05");
    expect(formats.time(at)).toBe("09:30");
    expect(formats.clock(at)).toBe("Mon, Mar 2, 09:30:05 EST");
    expect(timeFormats("UTC").fillTime(at)).toBe("14:30:05");
  });
});

describe("Orders", () => {
  it("writes an Order, with ? for anything not entered", () => {
    expect(orderText(waiting)).toBe("buy 10 AAPL @ $189.90");
    expect(orderText(blocked)).toBe("sell ? AAPL @ ?");
  });

  it("shows each Fill's Quantity, price and time", () => {
    expect(fillsText(waiting, formats)).toBe("4@$189.90 at 09:30:05");
    expect(fillsText(blocked, formats)).toBe("");
  });

  it("shows a Blocked Order's Violations, escaped", () => {
    expect(verdictHtml(blocked, formats)).toContain("<li>Enter the number of shares &lt;as a whole number&gt;.</li>");
  });

  it("lists every Order in All Orders with its Violations, Fills and a Cancel button while it waits", () => {
    const html = allOrdersHtml(snapshotWith([blocked, waiting]), formats);
    expect(html).toContain("Enter the number of shares");
    expect(html).toContain("4 filled, 6 remaining · 4@$189.90 at 09:30:05");
    expect(html).toContain('data-cancel="1"');
    expect(html).not.toContain('data-cancel="2"');
  });
});
