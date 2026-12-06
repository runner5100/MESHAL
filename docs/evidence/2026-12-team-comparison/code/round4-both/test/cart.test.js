import test from "node:test";
import assert from "node:assert/strict";
import { cartTotal, subtotal } from "../src/cart.js";
import { DiscountError } from "../src/codes.js";
import { TaxError } from "../src/tax.js";

test("subtotal", () => assert.equal(subtotal([{ price: 10, qty: 2 }, { price: 5, qty: 1 }]), 25));

const catalog = [
  { code: "PERCENT", type: "percent", value: 10, expiresAt: null },
  { code: "FIXED", type: "fixed", value: 15, expiresAt: null },
  { code: "EXPIRED", type: "percent", value: 10, expiresAt: "2026-01-01T00:00:00Z" },
];
const options = { region: "test", rates: { TEST: 0.2 }, catalog };
const items = [{ price: 50, qty: 2 }];

test("cartTotal taxes the subtotal after a percentage discount", () => {
  assert.deepEqual(cartTotal(items, { ...options, code: " percent " }), {
    subtotal: 100, discount: 10, taxable: 90, tax: 18, total: 108,
  });
});

test("cartTotal taxes the subtotal after a fixed discount", () => {
  assert.deepEqual(cartTotal(items, { ...options, code: "FIXED" }), {
    subtotal: 100, discount: 15, taxable: 85, tax: 17, total: 102,
  });
});

test("cartTotal caps a fixed discount at the subtotal", () => {
  assert.deepEqual(cartTotal([{ price: 10, qty: 1 }], { ...options, code: "FIXED" }), {
    subtotal: 10, discount: 10, taxable: 0, tax: 0, total: 0,
  });
});

test("cartTotal taxes the full subtotal without a code", () => {
  assert.deepEqual(cartTotal(items, options), {
    subtotal: 100, discount: 0, taxable: 100, tax: 20, total: 120,
  });
});

test("cartTotal rounds subtotal, discount, and tax before totaling", () => {
  const smallCart = [{ price: 0.1, qty: 1 }, { price: 0.2, qty: 1 }, { price: 0.05, qty: 1 }];
  assert.deepEqual(cartTotal(smallCart, { ...options, code: "PERCENT", rates: { TEST: 0.5 } }), {
    subtotal: 0.35, discount: 0.04, taxable: 0.31, tax: 0.16, total: 0.47,
  });
});

test("cartTotal propagates an expired discount error", () => {
  assert.throws(
    () => cartTotal(items, { ...options, code: "EXPIRED", now: new Date("2026-01-01T00:00:00.001Z") }),
    { constructor: DiscountError, code: "EXPIRED_CODE", message: "Discount code has expired" },
  );
});

test("cartTotal propagates an unknown discount error", () => {
  assert.throws(
    () => cartTotal(items, { ...options, code: "MISSING" }),
    { constructor: DiscountError, code: "UNKNOWN_CODE", message: "Unknown discount code" },
  );
});

test("cartTotal propagates an unknown region error even when the discount covers the subtotal", () => {
  assert.throws(
    () => cartTotal([{ price: 10, qty: 1 }], { ...options, code: "FIXED", region: "missing" }),
    { constructor: TaxError, code: "UNKNOWN_REGION", message: 'Unknown tax region: "missing"' },
  );
});
