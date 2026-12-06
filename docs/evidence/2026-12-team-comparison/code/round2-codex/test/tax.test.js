import test from "node:test";
import assert from "node:assert/strict";
import { calculateTax } from "../src/tax.js";

const rates = { CA: 725, NY: 400, OR: 0 };

test("calculates tax using the selected configured rate", () => {
  assert.equal(calculateTax(10_000, "CA", rates), 725);
  assert.equal(calculateTax(10_000, "NY", rates), 400);
});

test("accepts an explicit zero rate and a zero taxable amount", () => {
  assert.equal(calculateTax(10_000, "OR", rates), 0);
  assert.equal(calculateTax(0, "CA", rates), 0);
});

test("returns zero if the region is omitted or undefined", () => {
  assert.equal(calculateTax(10_000), 0);
  assert.equal(calculateTax(10_000, undefined, rates), 0);
});

test("rejects unknown, blank, and non-string regions", () => {
  for (const region of ["XX", "  ", null]) {
    assert.throws(() => calculateTax(10_000, region, { ...rates, "": 0 }), {
      code: "UNKNOWN_REGION",
    });
  }
  assert.throws(() => calculateTax(10_000, "CA", Object.create(rates)), {
    code: "UNKNOWN_REGION",
  });
  assert.throws(() => calculateTax(10_000, "CA"), { code: "UNKNOWN_REGION" });
});

test("normalizes case and surrounding whitespace in supplied regions", () => {
  assert.equal(calculateTax(10_000, "  cA\t", rates), 725);
});

test("rounds tax half up to the nearest cent", () => {
  const halfRate = { CA: 5_000 };
  assert.equal(calculateTax(12, "CA", { CA: 400 }), 0);
  assert.equal(calculateTax(1, "CA", halfRate), 1);
  assert.equal(calculateTax(13, "CA", { CA: 400 }), 1);
  assert.equal(calculateTax(Number.MAX_SAFE_INTEGER, "CA", halfRate), 4_503_599_627_370_496);
  assert.equal(calculateTax(Number.MAX_SAFE_INTEGER, "CA", { CA: 10_000 }), Number.MAX_SAFE_INTEGER);
});

test("rejects malformed selected rates, including for a zero taxable amount", () => {
  for (const rate of [-1, 0.5, 10_001, NaN, Infinity, "725", null, undefined]) {
    assert.throws(() => calculateTax(0, "CA", { CA: rate }), RangeError);
  }
  assert.equal(calculateTax(10_000, "CA", { CA: 725, NY: "invalid" }), 725);
});

test("rejects taxable amounts outside the nonnegative safe-integer cents range", () => {
  for (const amount of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, "100"]) {
    assert.throws(() => calculateTax(amount, "CA", rates), RangeError);
  }
});
