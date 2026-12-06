import test from "node:test";
import assert from "node:assert/strict";
import { subtotal, cartTotal } from "../src/cart.js";
import { DiscountError } from "../src/discounts.js";
import { TaxError } from "../src/tax.js";
test("subtotal", () => assert.equal(subtotal([{ price: 10, qty: 2 }, { price: 5, qty: 1 }]), 25));

const rates = { TEST: 0.2, ZERO: 0 };
const codes = {
  TEN: { type: "percent", value: 10 },
  FIVE: { type: "fixed", value: 5 },
  BIG: { type: "fixed", value: 500 },
  OLD: { type: "percent", value: 50, expiresAt: "2026-01-01T00:00:00Z" },
  BROKEN: { type: "bogus", value: 10 },
};
const now = "2026-06-01T00:00:00Z";
const items = [{ price: 40, qty: 2 }, { price: 20, qty: 1 }]; // 100

test("cartTotal taxes the discounted subtotal", () => {
  assert.deepEqual(cartTotal(items, { code: "TEN", region: "TEST", rates, codes, now }), {
    subtotal: 100,
    discount: 10,
    discountedSubtotal: 90,
    tax: 18,
    total: 108,
  });
});

test("cartTotal applies a fixed code and matches codes case-insensitively", () => {
  assert.deepEqual(cartTotal(items, { code: " five ", region: "test", rates, codes, now }), {
    subtotal: 100,
    discount: 5,
    discountedSubtotal: 95,
    tax: 19,
    total: 114,
  });
});

test("cartTotal without a code applies no discount", () => {
  const expected = { subtotal: 100, discount: 0, discountedSubtotal: 100, tax: 20, total: 120 };
  assert.deepEqual(cartTotal(items, { region: "TEST", rates }), expected);
  assert.deepEqual(cartTotal(items, { code: null, region: "TEST", rates }), expected);
});

test("cartTotal caps a fixed discount at the subtotal so the total is not negative", () => {
  assert.deepEqual(cartTotal(items, { code: "BIG", region: "TEST", rates, codes, now }), {
    subtotal: 100,
    discount: 100,
    discountedSubtotal: 0,
    tax: 0,
    total: 0,
  });
});

test("cartTotal handles an empty cart and a zero tax rate", () => {
  assert.deepEqual(cartTotal([], { region: "ZERO", rates }), {
    subtotal: 0,
    discount: 0,
    discountedSubtotal: 0,
    tax: 0,
    total: 0,
  });
});

test("cartTotal rounds amounts to cents", () => {
  const r = cartTotal([{ price: 0.1, qty: 3 }], { code: "TEN", region: "TEST", rates, codes, now });
  assert.deepEqual(r, { subtotal: 0.3, discount: 0.03, discountedSubtotal: 0.27, tax: 0.05, total: 0.32 });
});

test("cartTotal uses the default catalog and tax table when none are passed", () => {
  const r = cartTotal(items, { code: "WELCOME10", region: "GB" });
  assert.deepEqual(r, { subtotal: 100, discount: 10, discountedSubtotal: 90, tax: 18, total: 108 });
});

test("cartTotal propagates DiscountError for unknown, empty, expired or invalid codes", () => {
  const opts = { region: "TEST", rates, codes, now };
  assert.throws(() => cartTotal(items, { ...opts, code: "NOPE" }), (e) => e instanceof DiscountError && e.code === "UNKNOWN_CODE");
  assert.throws(() => cartTotal(items, { ...opts, code: "" }), (e) => e instanceof DiscountError && e.code === "UNKNOWN_CODE");
  assert.throws(() => cartTotal(items, { ...opts, code: "OLD" }), (e) => e instanceof DiscountError && e.code === "EXPIRED_CODE");
  assert.throws(() => cartTotal(items, { ...opts, code: "BROKEN" }), (e) => e instanceof DiscountError && e.code === "INVALID_DISCOUNT");
});

test("cartTotal throws TaxError UNKNOWN_REGION for a missing or unknown region", () => {
  const isUnknownRegion = (e) => e instanceof TaxError && e.code === "UNKNOWN_REGION";
  assert.throws(() => cartTotal(items, { rates }), isUnknownRegion);
  assert.throws(() => cartTotal(items), isUnknownRegion);
  assert.throws(() => cartTotal(items, { region: "", rates }), isUnknownRegion);
  assert.throws(() => cartTotal(items, { region: "MARS", rates }), isUnknownRegion);
});

test("cartTotal throws TypeError for invalid items, now or rates", () => {
  assert.throws(() => cartTotal([{ price: "x", qty: 1 }], { region: "TEST", rates }), TypeError);
  assert.throws(() => cartTotal([{ price: -5, qty: 1 }], { region: "TEST", rates }), TypeError);
  assert.throws(() => cartTotal(items, { code: "OLD", region: "TEST", rates, codes, now: "not a date" }), TypeError);
  assert.throws(() => cartTotal(items, { region: "TEST", rates: { TEST: -1 } }), TypeError);
});
