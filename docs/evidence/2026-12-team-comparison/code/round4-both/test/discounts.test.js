import test from "node:test";
import assert from "node:assert/strict";
import { applyDiscount, roundMoney, DISCOUNT_TYPES, MAX_PERCENT, MAX_AMOUNT } from "../src/discounts.js";

test("applyDiscount: percent code", () => {
  assert.deepEqual(applyDiscount(100, { type: "percent", value: 10 }), { discount: 10, discounted: 90 });
});

test("applyDiscount: fixed code", () => {
  assert.deepEqual(applyDiscount(100, { type: "fixed", value: 15 }), { discount: 15, discounted: 85 });
});

test("applyDiscount: fixed larger than subtotal is capped at the subtotal", () => {
  assert.deepEqual(applyDiscount(20, { type: "fixed", value: 50 }), { discount: 20, discounted: 0 });
  assert.deepEqual(applyDiscount(0, { type: "fixed", value: 5 }), { discount: 0, discounted: 0 });
  assert.deepEqual(applyDiscount(0.01, { type: "fixed", value: 0.015 }), { discount: 0.01, discounted: 0 });
  // Huge fixed values cap, they do not overflow to NaN/TypeError.
  assert.deepEqual(applyDiscount(20, { type: "fixed", value: Number.MAX_VALUE }), { discount: 20, discounted: 0 });
  assert.deepEqual(applyDiscount(20, { type: "fixed", value: 1e300 }), { discount: 20, discounted: 0 });
  assert.deepEqual(applyDiscount(MAX_AMOUNT, { type: "fixed", value: Number.MAX_VALUE }), {
    discount: MAX_AMOUNT,
    discounted: 0,
  });
});

test("applyDiscount: boundary values 0% and 100%, fixed 0", () => {
  assert.deepEqual(applyDiscount(49.99, { type: "percent", value: 0 }), { discount: 0, discounted: 49.99 });
  assert.deepEqual(applyDiscount(49.99, { type: "percent", value: MAX_PERCENT }), { discount: 49.99, discounted: 0 });
  assert.deepEqual(applyDiscount(49.99, { type: "fixed", value: 0 }), { discount: 0, discounted: 49.99 });
});

test("applyDiscount: rounds to 2 decimals half-up", () => {
  assert.deepEqual(applyDiscount(19.99, { type: "percent", value: 10 }), { discount: 2, discounted: 17.99 });
  // 15% of 10.10 = 1.515 -> 1.52 (half-up, not banker's or float-truncated)
  assert.deepEqual(applyDiscount(10.1, { type: "percent", value: 15 }), { discount: 1.52, discounted: 8.58 });
  // Fixed values with fractions of a cent are rounded half-up.
  assert.deepEqual(applyDiscount(10, { type: "fixed", value: 3.333 }), { discount: 3.33, discounted: 6.67 });
  assert.deepEqual(applyDiscount(10, { type: "fixed", value: 0.015 }), { discount: 0.02, discounted: 9.98 });
  assert.deepEqual(applyDiscount(10, { type: "fixed", value: 1.005 }), { discount: 1.01, discounted: 8.99 });
});

test("applyDiscount: exact half-cent percent results round up (no float drift)", () => {
  // 90% of 0.35 = 0.315 exactly; float math gives 0.31499999999999995.
  assert.deepEqual(applyDiscount(0.35, { type: "percent", value: 90 }), { discount: 0.32, discounted: 0.03 });
  // 50% of 0.01 = 0.005 -> 0.01
  assert.deepEqual(applyDiscount(0.01, { type: "percent", value: 50 }), { discount: 0.01, discounted: 0 });
  // Fractional percent: 12.5% of 0.84 = 0.105 -> 0.11
  assert.deepEqual(applyDiscount(0.84, { type: "percent", value: 12.5 }), { discount: 0.11, discounted: 0.73 });
  // 33.333% of 1.5 = 0.4999995 -> 0.50; 7% of 1.05 = 0.0735 -> 0.07
  assert.deepEqual(applyDiscount(1.5, { type: "percent", value: 33.333 }), { discount: 0.5, discounted: 1 });
  assert.deepEqual(applyDiscount(1.05, { type: "percent", value: 7 }), { discount: 0.07, discounted: 0.98 });
  // Tiny percent written with an exponent.
  assert.deepEqual(applyDiscount(100, { type: "percent", value: 1e-7 }), { discount: 0, discounted: 100 });
  // Exhaustive check against integer-cent math: every amount up to 5.00, every whole percent.
  for (let cents = 0; cents <= 500; cents++) {
    for (let pct = 0; pct <= 100; pct++) {
      const expected = Math.floor((cents * pct * 2 + 100) / 200);
      const { discount, discounted } = applyDiscount(cents / 100, { type: "percent", value: pct });
      assert.equal(Math.round(discount * 100), expected, `${pct}% of ${cents / 100}`);
      assert.equal(Math.round(discounted * 100), cents - expected, `${pct}% of ${cents / 100}`);
    }
  }
});

test("applyDiscount: fixed half-cent values round half-up, cap at whole-cent subtotals", () => {
  // Every subtotal up to 2.00 and every fixed value in mils up to 2.500.
  for (let cents = 0; cents <= 200; cents++) {
    for (let mils = 0; mils <= 2500; mils += 5) {
      const expected = Math.min(Math.floor((mils * 2 + 10) / 20), cents);
      const { discount, discounted } = applyDiscount(cents / 100, { type: "fixed", value: mils / 1000 });
      const label = `fixed ${mils / 1000} off ${cents / 100}`;
      assert.equal(Math.round(discount * 100), expected, label);
      assert.equal(Math.round(discounted * 100), cents - expected, label);
    }
  }
});

test("applyDiscount: subtotal must be whole cents", () => {
  // A fractional-cent subtotal cannot satisfy both half-up rounding and the cap, so it is rejected.
  assert.throws(() => applyDiscount(0.015, { type: "fixed", value: 1 }), RangeError);
  assert.throws(() => applyDiscount(0.014, { type: "percent", value: 40 }), RangeError);
  assert.throws(() => applyDiscount(19.999, { type: "percent", value: 10 }), RangeError);
  assert.throws(() => applyDiscount(1e-7, { type: "fixed", value: 0 }), RangeError);
  // Float sums carry noise: round them first.
  assert.throws(() => applyDiscount(0.1 + 0.2, { type: "fixed", value: 0.1 }), RangeError);
  assert.deepEqual(applyDiscount(roundMoney(0.1 + 0.2), { type: "fixed", value: 0.1 }), { discount: 0.1, discounted: 0.2 });
  // Whole-cent amounts written with trailing zeros or exponents are fine.
  assert.deepEqual(applyDiscount(1.1, { type: "percent", value: 50 }), { discount: 0.55, discounted: 0.55 });
  assert.deepEqual(applyDiscount(1e3, { type: "percent", value: 50 }), { discount: 500, discounted: 500 });
});

test("applyDiscount: subtotal range keeps cents exact", () => {
  assert.equal(MAX_AMOUNT, 9999999999999.99);
  assert.deepEqual(applyDiscount(MAX_AMOUNT, { type: "fixed", value: 0.01 }), {
    discount: 0.01,
    discounted: 9999999999999.98,
  });
  assert.deepEqual(applyDiscount(MAX_AMOUNT, { type: "percent", value: 50 }), {
    discount: 5000000000000,
    discounted: 4999999999999.99,
  });
  // Above the range a Number can no longer hold every cent, so it is rejected.
  assert.throws(() => applyDiscount(1e13, { type: "fixed", value: 0.01 }), RangeError);
  assert.throws(() => applyDiscount(1000000000000000, { type: "fixed", value: 0.01 }), RangeError);
  assert.throws(() => applyDiscount(Number.MAX_VALUE, { type: "fixed", value: 1 }), RangeError);
  // discount + discounted reconstructs the subtotal exactly across the range.
  const subtotals = [MAX_AMOUNT, 1234567890123.45, 9007199254.99, 123456.78, 0.07];
  for (const subtotal of subtotals) {
    for (const discount of [
      { type: "fixed", value: 0.01 },
      { type: "fixed", value: 0.005 },
      { type: "percent", value: 1 },
      { type: "percent", value: 33.333 },
      { type: "percent", value: 99.99 },
    ]) {
      const result = applyDiscount(subtotal, discount);
      const back = BigInt(Math.round(result.discount * 100)) + BigInt(Math.round(result.discounted * 100));
      assert.equal(back, BigInt(Math.round(subtotal * 100)), `${JSON.stringify(discount)} off ${subtotal}`);
      assert.equal(roundMoney(result.discount), result.discount);
      assert.equal(roundMoney(result.discounted), result.discounted);
    }
  }
});

test("applyDiscount: invalid percent values throw RangeError", () => {
  assert.throws(() => applyDiscount(100, { type: "percent", value: -1 }), RangeError);
  assert.throws(() => applyDiscount(100, { type: "percent", value: 100.01 }), RangeError);
});

test("applyDiscount: negative fixed value throws RangeError", () => {
  assert.throws(() => applyDiscount(100, { type: "fixed", value: -5 }), RangeError);
});

test("applyDiscount: unknown type throws TypeError", () => {
  assert.throws(() => applyDiscount(100, { type: "bogo", value: 5 }), TypeError);
  assert.throws(() => applyDiscount(100, { value: 5 }), TypeError);
  // Object/symbol types whose string conversion throws still give a TypeError.
  const hostile = { toString() { throw new Error("boom"); }, valueOf() { throw new Error("boom"); } };
  assert.throws(() => applyDiscount(100, { type: hostile, value: 5 }), TypeError);
  assert.throws(() => applyDiscount(100, { type: Object.create(null), value: 5 }), TypeError);
  assert.throws(() => applyDiscount(100, { type: Symbol("percent"), value: 5 }), TypeError);
  assert.throws(() => applyDiscount(100, { type: "percent", value: hostile }), TypeError);
  assert.throws(() => applyDiscount(hostile, { type: "fixed", value: 1 }), TypeError);
  assert.throws(() => roundMoney(hostile), TypeError);
});

test("applyDiscount: malformed input throws", () => {
  assert.throws(() => applyDiscount(100, null), TypeError);
  assert.throws(() => applyDiscount(100, "10%"), TypeError);
  assert.throws(() => applyDiscount(100, { type: "percent", value: "10" }), TypeError);
  assert.throws(() => applyDiscount(100, { type: "fixed", value: NaN }), TypeError);
  assert.throws(() => applyDiscount("100", { type: "fixed", value: 1 }), TypeError);
  assert.throws(() => applyDiscount(Infinity, { type: "fixed", value: 1 }), TypeError);
  assert.throws(() => applyDiscount(-1, { type: "fixed", value: 1 }), RangeError);
});

test("roundMoney: half-up to 2 decimals", () => {
  assert.equal(roundMoney(1.005), 1.01);
  assert.equal(roundMoney(1.004), 1);
  assert.equal(roundMoney(2.675), 2.68);
  assert.equal(roundMoney(1.999), 2);
  assert.equal(roundMoney(0), 0);
  assert.equal(roundMoney(-1.005), -1.01);
  assert.ok(Object.is(roundMoney(-0.001), 0));
  assert.equal(roundMoney(1e-7), 0);
  assert.equal(roundMoney(0.315), 0.32);
  assert.equal(roundMoney(0.1 + 0.2), 0.3);
  assert.equal(roundMoney(Number.MAX_VALUE), Number.MAX_VALUE);
  assert.equal(roundMoney(1e21), 1e21);
  assert.throws(() => roundMoney(NaN), TypeError);
  assert.throws(() => roundMoney("1"), TypeError);
});

test("DISCOUNT_TYPES is frozen and lists both types", () => {
  assert.deepEqual({ ...DISCOUNT_TYPES }, { PERCENT: "percent", FIXED: "fixed" });
  assert.ok(Object.isFrozen(DISCOUNT_TYPES));
});
