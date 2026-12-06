import test from "node:test";
import assert from "node:assert/strict";
import { cartTotal } from "../src/checkout.js";
import { TAX_RATES } from "../src/tax.js";

const NOW = new Date("2026-06-15T12:00:00.000Z");
const CATALOG = [
  { code: "TENOFF", type: "percent", value: 10 },
  { code: "FIVE", type: "fixed", value: 5 },
  { code: "ENDS", type: "fixed", value: 2, expiresAt: "2026-06-15T12:00:00.000Z" },
  { code: "OLD", type: "fixed", value: 3, expiresAt: "2026-01-01T00:00:00.000Z" },
];
const RATES = { US: 0.1, XX: 0.2 };
const opts = (extra) => ({ now: NOW, catalog: CATALOG, rates: RATES, region: "US", ...extra });
const hasCode = (code) => (err) => err instanceof Error && err.code === code;

const CART_100 = [
  { price: 40, qty: 2 },
  { price: 20, qty: 1 },
];

test("percent code: tax is charged on the discounted subtotal, not the subtotal", () => {
  const r = cartTotal(CART_100, opts({ code: "TENOFF" }));
  assert.deepEqual(r, { subtotal: 100, discount: 10, discountedSubtotal: 90, tax: 9, total: 99 });
  // Taxing the undiscounted subtotal would give tax 10 and total 100.
  assert.notEqual(r.tax, 100 * RATES.US);
  assert.equal(r.tax, r.discountedSubtotal * RATES.US);
});

test("fixed code subtracts its amount before tax", () => {
  const r = cartTotal(CART_100, opts({ code: "FIVE" }));
  assert.deepEqual(r, { subtotal: 100, discount: 5, discountedSubtotal: 95, tax: 9.5, total: 104.5 });
});

test("fixed code larger than the subtotal is capped, so nothing goes negative", () => {
  const r = cartTotal([{ price: 1.5, qty: 2 }], opts({ code: "FIVE" }));
  assert.deepEqual(r, { subtotal: 3, discount: 3, discountedSubtotal: 0, tax: 0, total: 0 });
});

test("no code: discount is 0 and tax applies to the full subtotal", () => {
  for (const code of [undefined, null, "", "   "]) {
    const r = cartTotal(CART_100, opts({ code }));
    assert.deepEqual(r, { subtotal: 100, discount: 0, discountedSubtotal: 100, tax: 10, total: 110 });
  }
});

test("options object can omit code entirely", () => {
  const r = cartTotal(CART_100, { region: "XX", rates: RATES });
  assert.deepEqual(r, { subtotal: 100, discount: 0, discountedSubtotal: 100, tax: 20, total: 120 });
});

test("codes and regions are matched case-insensitively and trimmed", () => {
  const r = cartTotal(CART_100, opts({ code: "  tenoff ", region: " us " }));
  assert.equal(r.total, 99);
});

test("total === discountedSubtotal + tax, rounded to 2 decimals", () => {
  // 0.1 + 0.2 float noise in the subtotal, and half-up rounding at the discount
  // (6.027 -> 6.03) and tax (10.848 -> 10.85) steps.
  const items = [
    { price: 0.1, qty: 1 },
    { price: 0.2, qty: 1 },
    { price: 19.99, qty: 3 },
  ];
  const r = cartTotal(items, opts({ code: "TENOFF", region: "XX" }));
  assert.equal(r.subtotal, 60.27);
  assert.equal(r.discount, 6.03);
  assert.equal(r.discountedSubtotal, 54.24);
  assert.equal(r.tax, 10.85);
  assert.equal(r.total, 65.09);
  assert.equal(r.total, Math.round((r.discountedSubtotal + r.tax) * 100) / 100);
});

test("a code is still valid at its exact expiry instant", () => {
  const r = cartTotal(CART_100, opts({ code: "ENDS" }));
  assert.equal(r.discount, 2);
});

test("unknown code throws UNKNOWN_CODE", () => {
  assert.throws(() => cartTotal(CART_100, opts({ code: "NOPE" })), hasCode("UNKNOWN_CODE"));
});

test("expired code throws EXPIRED_CODE", () => {
  assert.throws(() => cartTotal(CART_100, opts({ code: "OLD" })), hasCode("EXPIRED_CODE"));
  const justAfter = new Date("2026-06-15T12:00:00.001Z");
  assert.throws(() => cartTotal(CART_100, opts({ code: "ENDS", now: justAfter })), hasCode("EXPIRED_CODE"));
});

test("unknown region throws UNKNOWN_REGION, with or without a code", () => {
  assert.throws(() => cartTotal(CART_100, opts({ region: "ZZ" })), hasCode("UNKNOWN_REGION"));
  assert.throws(() => cartTotal(CART_100, opts({ region: "ZZ", code: "TENOFF" })), hasCode("UNKNOWN_REGION"));
  assert.throws(() => cartTotal(CART_100, opts({ region: undefined })), hasCode("UNKNOWN_REGION"));
  assert.throws(() => cartTotal([], opts({ region: "ZZ" })), hasCode("UNKNOWN_REGION"));
});

test("missing options object throws UNKNOWN_REGION", () => {
  assert.throws(() => cartTotal(CART_100), hasCode("UNKNOWN_REGION"));
});

test("non-array items throws TypeError", () => {
  assert.throws(() => cartTotal(null, opts()), TypeError);
});

test("empty cart totals 0", () => {
  assert.deepEqual(cartTotal([], opts({ code: "FIVE" })), {
    subtotal: 0,
    discount: 0,
    discountedSubtotal: 0,
    tax: 0,
    total: 0,
  });
});

test("defaults use the shipped catalog and tax table", () => {
  const region = Object.keys(TAX_RATES)[0];
  const r = cartTotal(CART_100, { code: "WELCOME10", region, now: NOW });
  assert.equal(r.discount, 10);
  assert.equal(r.discountedSubtotal, 90);
  assert.equal(r.tax, Math.round(90 * TAX_RATES[region] * 100) / 100);
  assert.equal(r.total, Math.round((90 + r.tax) * 100) / 100);
});
