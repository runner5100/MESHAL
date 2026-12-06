import assert from "node:assert/strict";
import test from "node:test";
import { calculateDiscount } from "../src/discount.js";

const expiresAt = 1_800_000_000_000;
const discounts = {
  HALF: { type: "percentage", basisPoints: 5_000 },
  SAVE: { type: "fixed", cents: 300, expiresAt },
};

test("calculates percentage and fixed discounts in cents", () => {
  assert.equal(calculateDiscount(1_000, "HALF", discounts), 500);
  assert.equal(calculateDiscount(1_000, "SAVE", discounts, expiresAt - 1), 300);
});

test("returns zero for an omitted or undefined code", () => {
  assert.equal(calculateDiscount(1_000), 0);
  assert.equal(calculateDiscount(1_000, undefined, discounts), 0);
});

test("rejects invalid subtotals with or without a discount code", () => {
  for (const subtotal of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, "100"]) {
    for (const code of [undefined, "HALF", "SAVE"]) {
      assert.throws(() => calculateDiscount(subtotal, code, discounts, expiresAt - 1), RangeError);
    }
  }
});

test("rejects unknown, blank, and non-string codes", () => {
  assert.throws(() => calculateDiscount(1_000, "HALF"), { code: "UNKNOWN_DISCOUNT_CODE" });
  const inherited = Object.create(discounts);
  for (const [code, definitions] of [
    ["MISSING", discounts],
    ["  ", discounts],
    [null, discounts],
    ["HALF", inherited],
  ]) {
    assert.throws(() => calculateDiscount(1_000, code, definitions), {
      code: "UNKNOWN_DISCOUNT_CODE",
    });
  }
});

test("matches codes case-insensitively and trims surrounding whitespace", () => {
  assert.equal(calculateDiscount(1_000, " \thAlF\n", discounts), 500);
});

test("accepts a valid code with no expiry at a later time", () => {
  assert.equal(calculateDiscount(1_000, "HALF", discounts, expiresAt + 1), 500);
});

test("rejects a code at and after its expiry timestamp", () => {
  for (const now of [expiresAt, expiresAt + 1]) {
    assert.throws(() => calculateDiscount(1_000, "SAVE", discounts, now), {
      code: "EXPIRED_DISCOUNT_CODE",
    });
  }
});

test("uses the system clock when no timestamp is supplied", () => {
  const definitions = { OLD: { type: "fixed", cents: 100, expiresAt: 0 } };
  assert.throws(() => calculateDiscount(1_000, "OLD", definitions), {
    code: "EXPIRED_DISCOUNT_CODE",
  });
});

test("rounds percentage discounts half up, including at large subtotals", () => {
  const definitions = {
    ...discounts,
    BELOW: { type: "percentage", basisPoints: 4_999 },
    ABOVE: { type: "percentage", basisPoints: 5_001 },
  };
  assert.equal(calculateDiscount(1, "BELOW", definitions), 0);
  assert.equal(calculateDiscount(1, "HALF", definitions), 1);
  assert.equal(calculateDiscount(1, "ABOVE", definitions), 1);
  assert.equal(calculateDiscount(Number.MAX_SAFE_INTEGER, "HALF", definitions), 2 ** 52);
});

test("caps discounts at the subtotal and accepts boundary values", () => {
  const definitions = {
    FULL: { type: "percentage", basisPoints: 10_000 },
    FREE: { type: "percentage", basisPoints: 0 },
    ZERO: { type: "fixed", cents: 0 },
    LARGE: { type: "fixed", cents: Number.MAX_SAFE_INTEGER },
  };
  assert.equal(calculateDiscount(200, "LARGE", definitions), 200);
  assert.equal(calculateDiscount(0, "LARGE", definitions), 0);
  assert.equal(calculateDiscount(200, "FULL", definitions), 200);
  assert.equal(calculateDiscount(200, "FREE", definitions), 0);
  assert.equal(calculateDiscount(200, "ZERO", definitions), 0);
});

test("rejects malformed definitions when selected", () => {
  for (const definition of [
    undefined,
    null,
    [],
    { type: "other", cents: 1 },
    { type: "fixed" },
    { type: "fixed", cents: "100" },
    { type: "fixed", cents: 1.5 },
    { type: "fixed", cents: -1 },
    { type: "fixed", cents: Number.MAX_SAFE_INTEGER + 1 },
    { type: "fixed", cents: 1, expiresAt: "0" },
    { type: "percentage", basisPoints: 10_001 },
    { type: "percentage", basisPoints: -1 },
    { type: "percentage", basisPoints: 0.5 },
  ]) {
    const definitions = { ...discounts, BAD: definition };
    assert.throws(() => calculateDiscount(1_000, "BAD", definitions), {
      code: "INVALID_DISCOUNT_DEFINITION",
    });
    assert.equal(calculateDiscount(1_000, "HALF", definitions), 500);
  }
});
