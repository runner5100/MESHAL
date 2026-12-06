import test from "node:test";
import assert from "node:assert/strict";
import { discountAmount } from "../src/discounts.js";

const nowMs = 1_000;
const discountCodes = {
  PERCENT: { type: "percent", amount: 10, expiresAtMs: nowMs + 1 },
  FIXED: { type: "fixed", amount: 500 },
  FRACTIONAL: { type: "percent", amount: 1.005 },
  PAST: { type: "fixed", amount: 500, expiresAtMs: nowMs - 1 },
  NOW: { type: "fixed", amount: 500, expiresAtMs: nowMs },
};

test("rounds percentage discounts to the nearest cent, with half cents rounded up", () => {
  assert.equal(discountAmount(1_004, "PERCENT", discountCodes, nowMs), 100);
  assert.equal(discountAmount(1_005, "PERCENT", discountCodes, nowMs), 101);
  assert.equal(discountAmount(10_000, "FRACTIONAL", discountCodes, nowMs), 101);
});

test("applies fixed discounts up to the subtotal", () => {
  assert.equal(discountAmount(900, "FIXED", discountCodes, nowMs), 500);
  assert.equal(discountAmount(300, "FIXED", discountCodes, nowMs), 300);
});

test("valid discounts on a zero subtotal return zero", () => {
  assert.equal(discountAmount(0, "FIXED", discountCodes, nowMs), 0);
  assert.equal(discountAmount(0, "PERCENT", discountCodes, nowMs), 0);
});

test("rejects unknown codes, including case mismatches and inherited keys", () => {
  for (const code of ["MISSING", "fixed", "toString"]) {
    assert.throws(
      () => discountAmount(900, code, discountCodes, nowMs),
      { message: `Unknown discount code: ${code}` },
    );
  }
});

test("rejects codes that expire before or exactly at nowMs", () => {
  for (const code of ["PAST", "NOW"]) {
    assert.throws(
      () => discountAmount(900, code, discountCodes, nowMs),
      { message: `Expired discount code: ${code}` },
    );
  }
});

test("rejects unsupported discount types", () => {
  const codes = { INVALID: { type: "unsupported", amount: 10 } };
  assert.throws(
    () => discountAmount(900, "INVALID", codes, nowMs),
    { message: "Invalid discount type for code: INVALID" },
  );
});

test("rejects invalid amounts for each discount type", () => {
  const invalidAmounts = [NaN, Infinity, -Infinity, -1, "10", undefined];

  for (const [type, amounts] of [
    ["percent", [...invalidAmounts, 101]],
    ["fixed", [...invalidAmounts, 10.5]],
  ]) {
    for (const amount of amounts) {
      const codes = { INVALID: { type, amount } };
      assert.throws(
        () => discountAmount(900, "INVALID", codes, nowMs),
        { message: "Invalid discount amount for code: INVALID" },
        `${type} amount ${amount}`,
      );
    }
  }
});
