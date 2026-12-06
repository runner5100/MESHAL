import test from "node:test";
import assert from "node:assert/strict";
import {
  TAX_RATES,
  TaxError,
  toDecimal,
  roundMoney,
  multiplyMoney,
  getTaxRate,
  calculateTax,
} from "../src/tax.js";

const isTaxError = (code) => (err) => err instanceof TaxError && err.code === code;

test("TAX_RATES maps region codes to finite non-negative decimal rates", () => {
  assert.ok(Object.keys(TAX_RATES).length > 0);
  for (const [code, rate] of Object.entries(TAX_RATES)) {
    assert.equal(code, code.toUpperCase());
    assert.ok(Number.isFinite(rate) && rate >= 0 && rate < 1, `${code}: ${rate}`);
  }
  assert.ok(Object.isFrozen(TAX_RATES));
});

test("TaxError carries name, code and message", () => {
  const err = new TaxError("UNKNOWN_REGION", "nope");
  assert.ok(err instanceof Error);
  assert.equal(err.name, "TaxError");
  assert.equal(err.code, "UNKNOWN_REGION");
  assert.equal(err.message, "nope");
});

test("roundMoney rounds half-up to 2 decimals without float noise", () => {
  assert.equal(roundMoney(1.005), 1.01);
  assert.equal(roundMoney(1.004), 1);
  assert.equal(roundMoney(0.125), 0.13);
  assert.equal(roundMoney(2.675), 2.68);
  assert.equal(roundMoney(10), 10);
  assert.equal(roundMoney(0), 0);
});

test("calculateTax(100, 'A') returns 100 * rate of A", () => {
  assert.equal(calculateTax(100, "A"), roundMoney(100 * TAX_RATES.A));
});

test("calculateTax uses an injected rates table and rounds half-up", () => {
  const rates = { X: 0.075, Y: 0 };
  assert.equal(calculateTax(100, "X", { rates }), 7.5);
  assert.equal(calculateTax(0.07, "X", { rates }), 0.01); // 0.00525 -> 0.01
  assert.equal(calculateTax(13.4, "X", { rates }), 1.01); // 1.005 -> 1.01
  assert.equal(calculateTax(999, "Y", { rates }), 0);
});

test("region lookup ignores case and surrounding spaces", () => {
  const rates = { de: 0.19 };
  assert.equal(calculateTax(100, "a"), calculateTax(100, "A"));
  assert.equal(calculateTax(100, "  DE ", { rates }), 19);
  assert.equal(getTaxRate("De", rates), 0.19);
});

test("amount of 0 gives tax 0", () => {
  assert.equal(calculateTax(0, "A"), 0);
});

test("unknown region throws TaxError UNKNOWN_REGION", () => {
  assert.throws(() => calculateTax(100, "ZZ"), isTaxError("UNKNOWN_REGION"));
  assert.throws(() => calculateTax(100, "A", { rates: {} }), isTaxError("UNKNOWN_REGION"));
  // Inherited object properties are not regions.
  assert.throws(() => calculateTax(100, "constructor"), isTaxError("UNKNOWN_REGION"));
});

test("non-string or blank region throws TaxError UNKNOWN_REGION", () => {
  for (const region of [undefined, null, 1, {}, "", "   "]) {
    assert.throws(() => calculateTax(100, region), isTaxError("UNKNOWN_REGION"), String(region));
  }
});

test("negative or non-finite amount throws RangeError", () => {
  for (const amount of [-0.01, -100, NaN, Infinity, -Infinity, "100", null, undefined]) {
    assert.throws(() => calculateTax(amount, "A"), RangeError, String(amount));
  }
});

test("amount is validated before region", () => {
  assert.throws(() => calculateTax(-1, "ZZ"), RangeError);
});

test("invalid rate in the table throws RangeError", () => {
  for (const bad of [-0.1, NaN, Infinity, "0.1", null]) {
    assert.throws(() => calculateTax(100, "A", { rates: { A: bad } }), RangeError, String(bad));
  }
});

test("toDecimal reads the shortest decimal form exactly, including exponents", () => {
  assert.deepEqual(toDecimal(0), { digits: 0n, scale: 0 });
  assert.deepEqual(toDecimal(-0), { digits: 0n, scale: 0 });
  assert.deepEqual(toDecimal(1.005), { digits: 1005n, scale: 3 });
  assert.deepEqual(toDecimal(42), { digits: 42n, scale: 0 });
  assert.deepEqual(toDecimal(1e-7), { digits: 1n, scale: 7 });
  assert.deepEqual(toDecimal(1.5e-7), { digits: 15n, scale: 8 });
  assert.deepEqual(toDecimal(1e21), { digits: 10n ** 21n, scale: 0 });
  assert.deepEqual(toDecimal(1.25e22), { digits: 125n * 10n ** 20n, scale: 0 });
  const max = toDecimal(Number.MAX_VALUE);
  assert.equal(max.scale, 0);
  assert.equal(max.digits, 17976931348623157n * 10n ** 292n);
});

test("toDecimal rejects negative, non-finite and non-number values", () => {
  for (const bad of [-1, -1e-9, NaN, Infinity, -Infinity, "1", null, undefined]) {
    assert.throws(() => toDecimal(bad), RangeError, String(bad));
  }
});

test("roundMoney: values just below, at and above a half-cent", () => {
  assert.equal(roundMoney(1.004999999999999), 1);
  assert.equal(roundMoney(1.005), 1.01);
  assert.equal(roundMoney(1.005000000000001), 1.01);
  assert.equal(roundMoney(1.0049), 1);
  assert.equal(roundMoney(0.005), 0.01);
  assert.equal(roundMoney(0.0049999), 0);
  assert.equal(roundMoney(1e-7), 0);
  assert.equal(roundMoney(5e-3), 0.01);
});

test("roundMoney handles very large values without overflow", () => {
  assert.equal(roundMoney(Number.MAX_VALUE), Number.MAX_VALUE);
  assert.equal(roundMoney(1e21), 1e21);
  assert.equal(roundMoney(123456789012.345), 123456789012.35);
});

test("multiplyMoney multiplies exactly in decimal and rounds half-up", () => {
  assert.equal(multiplyMoney(10.04999999999999, 0.1), 1); // 1.004999999999999
  assert.equal(multiplyMoney(10.05, 0.1), 1.01); // exactly 1.005
  assert.equal(multiplyMoney(10.05000000000001, 0.1), 1.01);
  assert.equal(multiplyMoney(0.1, 0.2), 0.02); // float would give 0.020000000000000004
  assert.equal(multiplyMoney(0, 0.2), 0);
  assert.equal(multiplyMoney(5, 0), 0);
});

test("multiplyMoney throws RangeError when the product is beyond the number range", () => {
  assert.throws(
    () => multiplyMoney(Number.MAX_VALUE, 2),
    (err) => err instanceof RangeError && /beyond the number range/.test(err.message),
  );
});

test("calculateTax near-tie: below, at and above a half-cent", () => {
  assert.equal(calculateTax(10.04999999999999, "A"), 1); // 1.004999999999999 -> 1.00
  assert.equal(calculateTax(10.05, "A"), 1.01); // 1.005 -> 1.01
  assert.equal(calculateTax(10.05000000000001, "A"), 1.01);
  const rates = { X: 0.075 };
  assert.equal(calculateTax(13.39999999999999, "X", { rates }), 1); // 1.00499999999999925
  assert.equal(calculateTax(13.4, "X", { rates }), 1.01); // exactly 1.005
});

test("calculateTax on a large finite amount stays finite (no overflow)", () => {
  assert.equal(calculateTax(1e300, "B"), 2e299);
  // The exact tax 1.7976931348623157e307 is returned as the nearest Number.
  assert.equal(calculateTax(Number.MAX_VALUE, "A"), 1.7976931348623157e307);
  assert.equal(calculateTax(1e15, "C"), 5e13);
});

test("calculateTax throws RangeError when the tax is beyond the number range", () => {
  assert.throws(
    () => calculateTax(Number.MAX_VALUE, "Z", { rates: { Z: 2 } }),
    (err) => err instanceof RangeError && /beyond the number range/.test(err.message),
  );
});

test("getTaxRate defaults to TAX_RATES", () => {
  assert.equal(getTaxRate("b"), TAX_RATES.B);
});

test("calculateTax is exact to the cent up to 15 significant digits", () => {
  assert.equal(calculateTax(9999999999999.99, "A"), 1000000000000); // 999999999999.999 -> up
  assert.equal(calculateTax(99999999999999.9, "A"), 9999999999999.99);
  assert.equal(calculateTax(1e15, "C"), 5e13);
});

test("calculateTax returns the nearest Number when exact cents exceed Number precision", () => {
  // Exact tax is 100000000000000.01; the nearest Number is 100000000000000.02.
  assert.equal(calculateTax(1000000000000000.1, "A"), 100000000000000.02);
  assert.equal(multiplyMoney(1000000000000000.1, 0.1), 100000000000000.02);
  assert.equal(roundMoney(123456789012345.67), 123456789012345.67);
});

test("conflicting injected keys for one region throw TypeError in either order", () => {
  const conflict = (err) =>
    err instanceof TypeError && /conflicting keys for region "A"/.test(err.message);
  assert.throws(() => calculateTax(100, "a", { rates: { a: 0.1, A: 0.2 } }), conflict);
  assert.throws(() => calculateTax(100, "a", { rates: { A: 0.2, a: 0.1 } }), conflict);
  assert.throws(() => getTaxRate("A", { " a": 0.1, A: 0.1 }), conflict);
  // Other regions in the same table still resolve.
  assert.equal(calculateTax(100, "b", { rates: { a: 0.1, A: 0.2, B: 0.05 } }), 5);
});

test("region values that cannot be stringified still throw TaxError UNKNOWN_REGION", () => {
  const nullProto = Object.create(null);
  const throwingToString = {
    toString() {
      throw new Error("boom");
    },
  };
  const proxy = new Proxy({}, {
    get() {
      throw new Error("trap");
    },
  });
  const regions = [nullProto, throwingToString, proxy, Symbol("A"), 10n, true, () => "A", ["A"]];
  for (const region of regions) {
    assert.throws(() => calculateTax(100, region), isTaxError("UNKNOWN_REGION"), typeof region);
  }
  const hasMessage = (message) => (err) => err instanceof TaxError && err.message === message;
  assert.throws(() => getTaxRate(nullProto), hasMessage("Unknown tax region: [object]"));
  assert.throws(() => getTaxRate(Symbol("x")), hasMessage("Unknown tax region: Symbol(x)"));
  assert.throws(() => getTaxRate(null), hasMessage("Unknown tax region: null"));
  assert.throws(() => getTaxRate(10n), hasMessage("Unknown tax region: 10"));
  assert.throws(() => getTaxRate("zz"), hasMessage('Unknown tax region: "zz"'));
});

test("error message falls back to the type when describing a value throws", () => {
  const original = Symbol.prototype.toString;
  Symbol.prototype.toString = () => {
    throw new Error("boom");
  };
  try {
    assert.throws(
      () => getTaxRate(Symbol("x")),
      (err) => err instanceof TaxError && err.message === "Unknown tax region: [symbol]",
    );
  } finally {
    Symbol.prototype.toString = original;
  }
});

test("amount values that cannot be stringified still throw RangeError", () => {
  const throwingValueOf = {
    valueOf() {
      throw new Error("x");
    },
  };
  for (const amount of [Object.create(null), Symbol("1"), 1n, throwingValueOf]) {
    assert.throws(() => calculateTax(amount, "A"), RangeError, typeof amount);
    assert.throws(() => toDecimal(amount), RangeError, typeof amount);
  }
});

test("invalid rate values that cannot be stringified throw RangeError", () => {
  assert.throws(
    () => calculateTax(100, "A", { rates: { A: Object.create(null) } }),
    (err) => err instanceof RangeError && err.message === 'Invalid tax rate for region "A": [object]',
  );
});

test("a rates table that is not an object throws TypeError", () => {
  for (const rates of [null, "A", 1]) {
    assert.throws(() => calculateTax(100, "A", { rates }), TypeError, String(rates));
  }
});
