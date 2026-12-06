import test from "node:test";
import assert from "node:assert/strict";
import { subtotal } from "../src/cart.js";
test("subtotal", () => assert.equal(subtotal([{ price: 10, qty: 2 }, { price: 5, qty: 1 }]), 25));

test("subtotal of an empty cart is 0", () => {
  assert.equal(subtotal([]), 0);
});

// subtotal() does not round: binary floating point gives 0.1 * 3 === 0.30000000000000004.
// Rounding to 2 decimals happens later (discount and tax steps), so here we only require
// the value to be within float noise of the exact decimal result.
const EPSILON = 1e-9;

test("subtotal with a decimal price and quantity (0.1 * 3)", () => {
  const result = subtotal([{ price: 0.1, qty: 3 }]);
  assert.ok(Math.abs(result - 0.3) < EPSILON, `expected ~0.3, got ${result}`);
  assert.equal(Number(result.toFixed(2)), 0.3);
});

test("subtotal summing several decimal-priced lines", () => {
  const result = subtotal([
    { price: 0.1, qty: 1 },
    { price: 0.2, qty: 1 },
    { price: 19.99, qty: 3 },
  ]);
  assert.ok(Math.abs(result - 60.27) < EPSILON, `expected ~60.27, got ${result}`);
  assert.equal(Number(result.toFixed(2)), 60.27);
});
