import test from "node:test";
import assert from "node:assert/strict";
import { TAX_RATES, calculateTax, roundHalfUp2 } from "../src/tax.js";

const rates = { XA: 0.1, xb: 0.125, ZERO: 0, R: 0.0825, BAD: "x" };

test("TAX_RATES maps region codes to decimal rates", () => {
  assert.ok(Object.keys(TAX_RATES).length > 0);
  for (const [code, rate] of Object.entries(TAX_RATES)) {
    assert.equal(typeof code, "string");
    assert.ok(Number.isFinite(rate) && rate >= 0 && rate < 1, `${code}: ${rate}`);
  }
  assert.ok(Object.isFrozen(TAX_RATES));
});

test("default table is used when no rates are injected", () => {
  const [code, rate] = Object.entries(TAX_RATES)[0];
  assert.equal(calculateTax(100, code), roundHalfUp2(100 * rate));
});

test("known region returns amount * rate", () => {
  assert.equal(calculateTax(100, "XA", rates), 10);
  assert.equal(calculateTax(19.99, "XA", rates), 2);
  assert.equal(calculateTax(50, "ZERO", rates), 0);
});

test("region lookup ignores case (input and table keys)", () => {
  assert.equal(calculateTax(100, "xa", rates), 10);
  assert.equal(calculateTax(100, "Xa", rates), 10);
  assert.equal(calculateTax(100, "XB", rates), 12.5);
  assert.equal(calculateTax(100, " xa ", rates), 10);
});

test("unknown or missing region throws UNKNOWN_REGION", () => {
  for (const region of ["QQ", "", "   ", undefined, null, 42, "constructor", "toString"]) {
    assert.throws(() => calculateTax(10, region, rates), { code: "UNKNOWN_REGION" }, String(region));
  }
  assert.throws(() => calculateTax(10), { code: "UNKNOWN_REGION" });
});

test("amount 0 gives tax 0", () => {
  assert.equal(calculateTax(0, "XA", rates), 0);
  assert.throws(() => calculateTax(0, "QQ", rates), { code: "UNKNOWN_REGION" });
});

test("negative or non-numeric amounts throw", () => {
  for (const amount of [-0.01, -100, "10", null, undefined, NaN, Infinity, -Infinity, {}]) {
    assert.throws(() => calculateTax(amount, "XA", rates), { code: "INVALID_AMOUNT" }, String(amount));
  }
});

test("invalid rate in the table throws INVALID_RATE", () => {
  assert.throws(() => calculateTax(10, "BAD", rates), { code: "INVALID_RATE" });
});

test("rounds half-up to 2 decimals", () => {
  assert.equal(calculateTax(1, "XB", rates), 0.13); // 0.125 -> 0.13
  assert.equal(calculateTax(10.05, "XA", rates), 1.01); // 1.005 -> 1.01 despite float noise
  assert.equal(calculateTax(0.04, "XA", rates), 0); // 0.004 -> 0.00
  assert.equal(calculateTax(0.05, "XA", rates), 0.01); // 0.005 -> 0.01
  assert.equal(calculateTax(10, "R", rates), 0.83); // 0.8250000000000001 -> 0.83
});

test("roundHalfUp2 handles float noise and tiny values", () => {
  assert.equal(roundHalfUp2(1.005), 1.01);
  assert.equal(roundHalfUp2(0.8250000000000001), 0.83);
  assert.equal(roundHalfUp2(2.675), 2.68);
  assert.equal(roundHalfUp2(1e-7), 0);
  assert.equal(roundHalfUp2(0), 0);
  assert.equal(roundHalfUp2(1234567.891), 1234567.89);
  assert.equal(roundHalfUp2(1e22), 1e22); // shifted value prints in exponent form
  assert.equal(calculateTax(1e21, "XA", rates), 1e20);
});
