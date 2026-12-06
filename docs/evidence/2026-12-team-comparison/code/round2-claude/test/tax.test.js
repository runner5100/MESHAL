import test from "node:test";
import assert from "node:assert/strict";
import { TAX_RATES, TaxError, getTaxRate, calculateTax } from "../src/tax.js";

const unknownRegion = (err) => err instanceof TaxError && err.code === "UNKNOWN_REGION";

test("TAX_RATES maps region codes to decimal rates and is frozen", () => {
  assert.equal(TAX_RATES["US-CA"], 0.0725);
  assert.equal(TAX_RATES["US-NY"], 0.08875);
  assert.equal(TAX_RATES.GB, 0.2);
  assert.equal(TAX_RATES.DE, 0.19);
  for (const rate of Object.values(TAX_RATES)) {
    assert.ok(Number.isFinite(rate) && rate >= 0 && rate < 1);
  }
  assert.ok(Object.isFrozen(TAX_RATES));
});

test("TaxError carries a name, code and message", () => {
  const err = new TaxError("UNKNOWN_REGION", "nope");
  assert.ok(err instanceof Error);
  assert.equal(err.name, "TaxError");
  assert.equal(err.code, "UNKNOWN_REGION");
  assert.equal(err.message, "nope");
});

test("getTaxRate returns the default rate for a known region", () => {
  assert.equal(getTaxRate("GB"), 0.2);
  assert.equal(getTaxRate("US-CA"), 0.0725);
});

test("getTaxRate ignores case and surrounding spaces", () => {
  assert.equal(getTaxRate("  us-ny "), 0.08875);
  assert.equal(getTaxRate("\tde\n"), 0.19);
  assert.equal(getTaxRate("Gb"), 0.2);
});

test("getTaxRate uses injected rates, matching their keys case-insensitively", () => {
  const rates = { fr: 0.2, "Us-Tx": 0.0625, ZERO: 0 };
  assert.equal(getTaxRate("FR", { rates }), 0.2);
  assert.equal(getTaxRate(" us-tx ", { rates }), 0.0625);
  assert.equal(getTaxRate("zero", { rates }), 0);
  assert.throws(() => getTaxRate("GB", { rates }), unknownRegion);
});

test("getTaxRate throws UNKNOWN_REGION for an unknown region", () => {
  assert.throws(() => getTaxRate("XX"), unknownRegion);
  assert.throws(() => getTaxRate("US"), unknownRegion);
  assert.throws(() => getTaxRate("constructor"), unknownRegion);
  assert.throws(() => getTaxRate("__proto__"), unknownRegion);
  assert.throws(() => getTaxRate(" xx "), { message: "Unknown tax region: xx" });
});

test("getTaxRate throws UNKNOWN_REGION for an empty or missing region", () => {
  for (const bad of ["", "   ", undefined, null, 42, {}]) {
    assert.throws(() => getTaxRate(bad), unknownRegion, `expected UNKNOWN_REGION for ${String(bad)}`);
  }
});

test("getTaxRate throws TypeError when rates is not an object", () => {
  for (const bad of [null, "GB", 0.2]) {
    assert.throws(() => getTaxRate("GB", { rates: bad }), TypeError);
  }
});

test("getTaxRate throws TypeError when the matched rate is invalid", () => {
  for (const bad of [-0.1, NaN, Infinity, "0.2", null]) {
    assert.throws(() => getTaxRate("XX", { rates: { XX: bad } }), TypeError);
  }
});

test("calculateTax returns the rounded tax for the region", () => {
  assert.equal(calculateTax(100, "GB"), 20);
  assert.equal(calculateTax(10, "us-ca"), 0.73); // 0.725 rounds half up
  assert.equal(calculateTax(19.99, " US-NY "), 1.77); // 1.7741...
  assert.equal(calculateTax(0, "DE"), 0);
});

test("calculateTax uses injected rates", () => {
  assert.equal(calculateTax(50, "fr", { rates: { FR: 0.055 } }), 2.75);
  assert.throws(() => calculateTax(50, "GB", { rates: { FR: 0.055 } }), unknownRegion);
});

test("calculateTax throws UNKNOWN_REGION for an unknown or empty region", () => {
  assert.throws(() => calculateTax(10, "XX"), unknownRegion);
  assert.throws(() => calculateTax(10, ""), unknownRegion);
});

test("calculateTax throws TypeError for a non-finite or non-number amount", () => {
  for (const bad of [NaN, Infinity, -Infinity, "10", null, undefined]) {
    assert.throws(() => calculateTax(bad, "GB"), TypeError, `expected TypeError for ${String(bad)}`);
  }
});

test("calculateTax throws RangeError for a negative amount", () => {
  assert.throws(() => calculateTax(-0.01, "GB"), RangeError);
  assert.throws(() => calculateTax(-100, "GB"), RangeError);
});
