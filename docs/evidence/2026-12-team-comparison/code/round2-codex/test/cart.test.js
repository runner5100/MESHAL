import test from "node:test";
import assert from "node:assert/strict";
import { calculateCartTotal, subtotal } from "../src/cart.js";

test("subtotal", () => assert.equal(subtotal([{ price: 10, qty: 2 }, { price: 5, qty: 1 }]), 25));

const items = [{ price: 40, qty: 2 }, { price: 20, qty: 1 }];
const discounts = {
  TEN: { type: "percentage", basisPoints: 1_000 },
  SAVE: { type: "fixed", cents: 1_525 },
  FREE: { type: "fixed", cents: 11_000 },
  OLD: { type: "fixed", cents: 500, expiresAt: 1_800_000_000_000 },
};
const options = { discounts, region: "CA", rates: { CA: 800 } };

test("applies a percentage discount before regional tax", () => {
  assert.deepEqual(calculateCartTotal(items, { ...options, discountCode: "TEN" }), {
    subtotal: 100, discount: 10, taxableSubtotal: 90, tax: 7.20, total: 97.20,
  });
});

test("applies a fixed discount before regional tax", () => {
  assert.deepEqual(calculateCartTotal(items, { ...options, discountCode: "SAVE" }), {
    subtotal: 100, discount: 15.25, taxableSubtotal: 84.75, tax: 6.78, total: 91.53,
  });
});

test("returns zero amounts for an empty cart", () => {
  const expected = { subtotal: 0, discount: 0, taxableSubtotal: 0, tax: 0, total: 0 };
  assert.deepEqual(calculateCartTotal([]), expected);
  assert.deepEqual(calculateCartTotal([], { ...options, discountCode: "TEN" }), expected);
});

test("taxes the full subtotal when the discount code is omitted", () => {
  assert.deepEqual(calculateCartTotal(items, options), {
    subtotal: 100, discount: 0, taxableSubtotal: 100, tax: 8, total: 108,
  });
});

test("applies the discount without tax when the region is omitted", () => {
  assert.deepEqual(calculateCartTotal(items, { discounts, discountCode: "TEN" }), {
    subtotal: 100, discount: 10, taxableSubtotal: 90, tax: 0, total: 90,
  });
});

test("charges no tax when the discount covers the entire subtotal", () => {
  assert.deepEqual(calculateCartTotal(items, { ...options, discountCode: "FREE" }), {
    subtotal: 100, discount: 100, taxableSubtotal: 0, tax: 0, total: 0,
  });
});

test("propagates unknown and expired discount code errors", () => {
  assert.throws(() => calculateCartTotal(items, { ...options, discountCode: "MISSING" }), {
    code: "UNKNOWN_DISCOUNT_CODE",
  });
  assert.throws(() => calculateCartTotal(items, {
    ...options, discountCode: "OLD", now: discounts.OLD.expiresAt,
  }), { code: "EXPIRED_DISCOUNT_CODE" });
});

test("propagates an unknown region error even at a zero taxable subtotal", () => {
  assert.throws(() => calculateCartTotal(items, {
    ...options, discountCode: "FREE", region: "MISSING",
  }), { code: "UNKNOWN_REGION" });
});

test("rejects a negative subtotal before rounding to cents", () => {
  assert.throws(() => calculateCartTotal([{ price: -0.001, qty: 1 }]), RangeError);
});
