import test from "node:test";
import assert from "node:assert/strict";
import { calculateTotals, subtotal } from "../src/cart.js";

const items = [{ price: 10, qty: 2 }, { price: 5, qty: 1 }];
const discountCodes = {
  SAVE20: { type: "percent", amount: 20 },
  FIXED: { type: "fixed", amount: 350 },
  FREE: { type: "fixed", amount: 3000 },
  EXPIRED: { type: "percent", amount: 20, expiresAtMs: 1000 },
};
const taxRates = { north: 10 };

test("subtotal", () => assert.equal(subtotal([{ price: 10, qty: 2 }, { price: 5, qty: 1 }]), 25));

test("applies regional tax after a percentage discount", () => {
  assert.deepEqual(
    calculateTotals(items, { code: "SAVE20", region: "north", discountCodes, taxRates }),
    { subtotal: 25, discount: 5, tax: 2, total: 22 },
  );
});

test("applies a fixed discount in cents before calculating tax", () => {
  assert.deepEqual(
    calculateTotals(items, { code: "FIXED", region: "north", discountCodes, taxRates }),
    { subtotal: 25, discount: 3.5, tax: 2.15, total: 23.65 },
  );
});

test("caps a fixed discount at the subtotal and charges zero tax", () => {
  assert.deepEqual(
    calculateTotals(items, { code: "FREE", region: "north", discountCodes, taxRates }),
    { subtotal: 25, discount: 25, tax: 0, total: 0 },
  );
});

test("returns zero totals for an empty cart with valid selections", () => {
  assert.deepEqual(
    calculateTotals([], { code: "SAVE20", region: "north", discountCodes, taxRates }),
    { subtotal: 0, discount: 0, tax: 0, total: 0 },
  );
});

test("allows the code and region to be omitted independently", () => {
  assert.deepEqual(calculateTotals(items), { subtotal: 25, discount: 0, tax: 0, total: 25 });
  assert.deepEqual(
    calculateTotals(items, { region: "north", taxRates }),
    { subtotal: 25, discount: 0, tax: 2.5, total: 27.5 },
  );
  assert.deepEqual(
    calculateTotals(items, { code: "SAVE20", discountCodes }),
    { subtotal: 25, discount: 5, tax: 0, total: 20 },
  );
});

test("rounds the subtotal, discount, and tax half up to cents", () => {
  const fractionalItems = [{ price: 0.125, qty: 2 }, { price: 0.755, qty: 1 }];
  assert.equal(subtotal(fractionalItems), 1.005);
  assert.deepEqual(
    calculateTotals(fractionalItems, {
      code: "HALF",
      discountCodes: { HALF: { type: "percent", amount: 50 } },
      region: "north",
      taxRates: { north: 5 },
    }),
    { subtotal: 1.01, discount: 0.51, tax: 0.03, total: 0.53 },
  );
});

test("rejects unknown and expired discount codes", () => {
  assert.throws(
    () => calculateTotals(items, { code: "MISSING", discountCodes }),
    /Unknown discount code: MISSING/,
  );
  assert.throws(
    () => calculateTotals(items, { code: "EXPIRED", discountCodes, nowMs: 1000 }),
    /Expired discount code: EXPIRED/,
  );
});

test("rejects unknown regions even when the taxable amount is zero", () => {
  assert.throws(
    () => calculateTotals([], { region: "south", taxRates }),
    /Unknown tax region: south/,
  );
  assert.throws(
    () => calculateTotals(items, { region: "south" }),
    /Unknown tax region: south/,
  );
});
