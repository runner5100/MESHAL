import test from "node:test";
import assert from "node:assert/strict";
import { DISCOUNT_CODES, DiscountError, applyDiscount, findDiscount, normalizeCode } from "../src/discounts.js";

const NOW = new Date("2026-06-01T12:00:00Z");
const CODES = {
  TEN: { type: "percent", value: 10 },
  FIVEOFF: { type: "fixed", value: 5, expiresAt: "2026-07-01T00:00:00Z" },
  OLD: { type: "percent", value: 50, expiresAt: "2026-01-01T00:00:00Z" },
  edge: { type: "fixed", value: 1, expiresAt: "2026-06-01T12:00:00Z" },
  BROKEN: { type: "fixed", value: 1, expiresAt: "not a date" },
};

function assertDiscountError(fn, code) {
  assert.throws(fn, (err) => err instanceof DiscountError && err.code === code && err.name === "DiscountError");
}

test("DISCOUNT_CODES entries have a valid shape", () => {
  const entries = Object.entries(DISCOUNT_CODES);
  assert.ok(entries.length > 0);
  for (const [key, def] of entries) {
    assert.equal(key, normalizeCode(key));
    assert.ok(def.type === "percent" || def.type === "fixed");
    assert.equal(typeof def.value, "number");
    assert.ok(def.value > 0);
    if (def.type === "percent") assert.ok(def.value <= 100);
    if (def.expiresAt !== undefined) assert.ok(Number.isFinite(Date.parse(def.expiresAt)));
  }
  assert.ok(Object.isFrozen(DISCOUNT_CODES));
});

test("findDiscount uses the default catalog when codes is not injected", () => {
  assert.deepEqual(findDiscount("welcome10", { now: NOW }), { type: "percent", value: 10 });
});

test("findDiscount defaults now to the real clock and codes to the catalog", () => {
  // WELCOME10 has no expiresAt, so the result does not depend on the current date.
  assert.equal(findDiscount(" Welcome10 "), DISCOUNT_CODES.WELCOME10);
  assertDiscountError(() => findDiscount("NOT-A-CODE"), "UNKNOWN_CODE");
});

test("DiscountError carries a code and is an Error", () => {
  const err = new DiscountError("UNKNOWN_CODE", "msg");
  assert.ok(err instanceof Error);
  assert.equal(err.code, "UNKNOWN_CODE");
  assert.equal(err.message, "msg");
});

test("normalizeCode trims, upper-cases and rejects unusable input", () => {
  assert.equal(normalizeCode("  ten \n"), "TEN");
  assert.equal(normalizeCode(""), null);
  assert.equal(normalizeCode("   "), null);
  assert.equal(normalizeCode(null), null);
  assert.equal(normalizeCode(42), null);
});

test("findDiscount matches ignoring case and surrounding spaces", () => {
  assert.equal(findDiscount("  ten  ", { now: NOW, codes: CODES }), CODES.TEN);
  assert.equal(findDiscount("FiveOff", { now: NOW, codes: CODES }), CODES.FIVEOFF);
});

test("findDiscount matches catalog keys stored in a different case", () => {
  assert.equal(findDiscount("EDGE", { now: new Date("2026-05-01T00:00:00Z"), codes: CODES }), CODES.edge);
});

test("a code with no expiresAt never expires", () => {
  assert.equal(findDiscount("ten", { now: new Date("9999-01-01T00:00:00Z"), codes: CODES }), CODES.TEN);
});

test("unknown code throws UNKNOWN_CODE", () => {
  assertDiscountError(() => findDiscount("NOPE", { now: NOW, codes: CODES }), "UNKNOWN_CODE");
});

test("inherited object properties are not treated as codes", () => {
  assertDiscountError(() => findDiscount("constructor", { now: NOW, codes: CODES }), "UNKNOWN_CODE");
  assertDiscountError(() => findDiscount("__proto__", { now: NOW, codes: CODES }), "UNKNOWN_CODE");
});

test("empty, blank, null and non-string codes throw UNKNOWN_CODE", () => {
  for (const bad of ["", "   ", null, undefined, 10, {}, []]) {
    assertDiscountError(() => findDiscount(bad, { now: NOW, codes: CODES }), "UNKNOWN_CODE");
  }
});

test("a code expired before now throws EXPIRED_CODE", () => {
  assertDiscountError(() => findDiscount("old", { now: NOW, codes: CODES }), "EXPIRED_CODE");
});

test("a code is expired exactly at expiresAt and valid one millisecond before", () => {
  assertDiscountError(() => findDiscount("edge", { now: NOW, codes: CODES }), "EXPIRED_CODE");
  const before = new Date(NOW.getTime() - 1);
  assert.equal(findDiscount("edge", { now: before, codes: CODES }), CODES.edge);
});

test("now can be a Date, an ISO string or epoch milliseconds", () => {
  assert.equal(findDiscount("fiveoff", { now: "2026-06-30T23:59:59Z", codes: CODES }), CODES.FIVEOFF);
  assert.equal(findDiscount("fiveoff", { now: Date.parse("2026-06-30T00:00:00Z"), codes: CODES }), CODES.FIVEOFF);
  assertDiscountError(() => findDiscount("fiveoff", { now: "2026-07-01T00:00:00Z", codes: CODES }), "EXPIRED_CODE");
});

test("an invalid now throws TypeError", () => {
  assert.throws(() => findDiscount("fiveoff", { now: "garbage", codes: CODES }), TypeError);
});

test("an unparseable expiresAt fails closed as EXPIRED_CODE", () => {
  assertDiscountError(() => findDiscount("broken", { now: NOW, codes: CODES }), "EXPIRED_CODE");
});

test("applyDiscount: a percent discount takes subtotal * value / 100 off", () => {
  assert.deepEqual(applyDiscount(25, { type: "percent", value: 10 }), { discount: 2.5, discountedSubtotal: 22.5 });
  assert.deepEqual(applyDiscount(25, { type: "percent", value: 0 }), { discount: 0, discountedSubtotal: 25 });
  assert.deepEqual(applyDiscount(25, { type: "percent", value: 100 }), { discount: 25, discountedSubtotal: 0 });
});

test("applyDiscount: a fixed discount takes value off", () => {
  assert.deepEqual(applyDiscount(25, { type: "fixed", value: 5 }), { discount: 5, discountedSubtotal: 20 });
  assert.deepEqual(applyDiscount(25, { type: "fixed", value: 0 }), { discount: 0, discountedSubtotal: 25 });
});

test("applyDiscount: the discount is capped at the subtotal and the total is never negative", () => {
  assert.deepEqual(applyDiscount(25, { type: "fixed", value: 50 }), { discount: 25, discountedSubtotal: 0 });
  assert.deepEqual(applyDiscount(25, { type: "fixed", value: 25 }), { discount: 25, discountedSubtotal: 0 });
  assert.deepEqual(applyDiscount(0, { type: "fixed", value: 5 }), { discount: 0, discountedSubtotal: 0 });
});

test("applyDiscount: both values are rounded through roundMoney", () => {
  // 15% of 9.99 = 1.4985 -> 1.50; 9.99 - 1.50 = 8.49
  assert.deepEqual(applyDiscount(9.99, { type: "percent", value: 15 }), { discount: 1.5, discountedSubtotal: 8.49 });
  // 33% of 10.05 = 3.3165 -> 3.32; 10.05 - 3.32 = 6.73 with no float noise
  assert.deepEqual(applyDiscount(10.05, { type: "percent", value: 33 }), { discount: 3.32, discountedSubtotal: 6.73 });
  // 0.3 - 0.1 float noise is rounded away
  assert.deepEqual(applyDiscount(0.3, { type: "fixed", value: 0.1 }), { discount: 0.1, discountedSubtotal: 0.2 });
  // half away from zero on the discount itself
  assert.deepEqual(applyDiscount(10, { type: "fixed", value: 1.005 }), { discount: 1.01, discountedSubtotal: 8.99 });
});

test("applyDiscount: a null or undefined discount returns the subtotal unchanged", () => {
  assert.deepEqual(applyDiscount(25, null), { discount: 0, discountedSubtotal: 25 });
  assert.deepEqual(applyDiscount(25, undefined), { discount: 0, discountedSubtotal: 25 });
  assert.deepEqual(applyDiscount(12.34), { discount: 0, discountedSubtotal: 12.34 });
});

test("applyDiscount: a percent outside 0-100 throws INVALID_DISCOUNT", () => {
  assertDiscountError(() => applyDiscount(25, { type: "percent", value: -1 }), "INVALID_DISCOUNT");
  assertDiscountError(() => applyDiscount(25, { type: "percent", value: 100.01 }), "INVALID_DISCOUNT");
});

test("applyDiscount: a negative fixed value throws INVALID_DISCOUNT", () => {
  assertDiscountError(() => applyDiscount(25, { type: "fixed", value: -5 }), "INVALID_DISCOUNT");
  assertDiscountError(() => applyDiscount(25, { type: "fixed", value: -0.01 }), "INVALID_DISCOUNT");
});

test("applyDiscount: an unknown type or non-finite value throws INVALID_DISCOUNT", () => {
  for (const bad of [
    { type: "bogo", value: 5 },
    { value: 5 },
    { type: "fixed", value: "5" },
    { type: "percent", value: NaN },
    { type: "fixed", value: Infinity },
    { type: "fixed" },
    {},
  ]) {
    assertDiscountError(() => applyDiscount(25, bad), "INVALID_DISCOUNT");
  }
});

test("applyDiscount works with definitions returned by findDiscount", () => {
  assert.deepEqual(applyDiscount(25, findDiscount("welcome10", { now: NOW })), { discount: 2.5, discountedSubtotal: 22.5 });
  assert.deepEqual(applyDiscount(3, findDiscount("save5", { now: NOW })), { discount: 3, discountedSubtotal: 0 });
});

test("applyDiscount: an invalid subtotal throws TypeError", () => {
  for (const bad of [-1, NaN, Infinity, "25", null, undefined]) {
    assert.throws(() => applyDiscount(bad, { type: "fixed", value: 1 }), TypeError);
  }
});
