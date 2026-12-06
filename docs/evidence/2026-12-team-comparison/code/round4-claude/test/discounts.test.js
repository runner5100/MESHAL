import test from "node:test";
import assert from "node:assert/strict";
import { DISCOUNT_CODES, applyDiscount, roundMoney, validateCode } from "../src/discounts.js";

const NOW = new Date("2026-06-15T12:00:00.000Z");
const CATALOG = [
  { code: "TENOFF", type: "percent", value: 10 },
  { code: "FIVE", type: "fixed", value: 5, expiresAt: "2026-06-15T12:00:00.000Z" },
  { code: "OLD", type: "fixed", value: 3, expiresAt: "2026-01-01T00:00:00.000Z" },
  { code: "BAD", type: "fixed", value: 3, expiresAt: "not-a-date" },
];

const hasCode = (code) => (err) => err instanceof Error && err.code === code;

test("DISCOUNT_CODES entries have the required shape", () => {
  assert.ok(DISCOUNT_CODES.length > 0);
  const seen = new Set();
  for (const e of DISCOUNT_CODES) {
    assert.equal(typeof e.code, "string");
    assert.equal(e.code, e.code.trim().toUpperCase());
    assert.ok(!seen.has(e.code), `duplicate code ${e.code}`);
    seen.add(e.code);
    assert.ok(e.type === "percent" || e.type === "fixed");
    assert.ok(Number.isFinite(e.value) && e.value >= 0);
    if (e.type === "percent") assert.ok(e.value <= 100);
    if (e.expiresAt !== undefined) assert.ok(!Number.isNaN(Date.parse(e.expiresAt)));
  }
});

test("validateCode uses the default catalog", () => {
  const first = DISCOUNT_CODES.find((e) => e.expiresAt === undefined);
  assert.equal(validateCode(first.code), first);
});

test("valid code returns the matching entry", () => {
  assert.equal(validateCode("TENOFF", NOW, CATALOG), CATALOG[0]);
});

test("matching ignores case and surrounding whitespace", () => {
  assert.equal(validateCode("  tenOff\t", NOW, CATALOG), CATALOG[0]);
  assert.equal(validateCode("five", NOW, CATALOG), CATALOG[1]);
});

test("unknown code throws UNKNOWN_CODE", () => {
  assert.throws(() => validateCode("NOPE", NOW, CATALOG), hasCode("UNKNOWN_CODE"));
  assert.throws(() => validateCode("TEN OFF", NOW, CATALOG), hasCode("UNKNOWN_CODE"));
});

test("empty or non-string input throws UNKNOWN_CODE", () => {
  for (const bad of ["", "   ", undefined, null, 42, {}, ["TENOFF"]]) {
    assert.throws(() => validateCode(bad, NOW, CATALOG), hasCode("UNKNOWN_CODE"), String(bad));
  }
});

test("expired code throws EXPIRED_CODE", () => {
  assert.throws(() => validateCode("OLD", NOW, CATALOG), hasCode("EXPIRED_CODE"));
});

test("code is valid at the exact expiresAt instant and expired 1ms later", () => {
  assert.equal(validateCode("FIVE", new Date("2026-06-15T12:00:00.000Z"), CATALOG), CATALOG[1]);
  assert.throws(
    () => validateCode("FIVE", new Date("2026-06-15T12:00:00.001Z"), CATALOG),
    hasCode("EXPIRED_CODE"),
  );
});

test("code without expiresAt never expires", () => {
  assert.equal(validateCode("TENOFF", new Date("9999-12-31T23:59:59.999Z"), CATALOG), CATALOG[0]);
});

test("invalid expiresAt or invalid now throws TypeError", () => {
  assert.throws(() => validateCode("BAD", NOW, CATALOG), TypeError);
  assert.throws(() => validateCode("FIVE", new Date("invalid"), CATALOG), TypeError);
  assert.throws(() => validateCode("FIVE", "2026-01-01", CATALOG), TypeError);
});

// ---- applyDiscount ----

const invalid = (Type) => (err) => err instanceof Type && err.code === "INVALID_DISCOUNT";

test("percent 10 on 25 gives 2.5 off, 22.5 left", () => {
  assert.deepEqual(applyDiscount(25, { type: "percent", value: 10 }), { discount: 2.5, discountedSubtotal: 22.5 });
});

test("fixed 5 on 25 gives 5 off, 20 left", () => {
  assert.deepEqual(applyDiscount(25, { type: "fixed", value: 5 }), { discount: 5, discountedSubtotal: 20 });
});

test("fixed discount larger than the subtotal is capped at the subtotal", () => {
  assert.deepEqual(applyDiscount(3.5, { type: "fixed", value: 10 }), { discount: 3.5, discountedSubtotal: 0 });
  assert.deepEqual(applyDiscount(0, { type: "fixed", value: 5 }), { discount: 0, discountedSubtotal: 0 });
  assert.deepEqual(applyDiscount(5, { type: "fixed", value: 5 }), { discount: 5, discountedSubtotal: 0 });
});

test("percent boundaries 0 and 100 are accepted", () => {
  assert.deepEqual(applyDiscount(25, { type: "percent", value: 0 }), { discount: 0, discountedSubtotal: 25 });
  assert.deepEqual(applyDiscount(25, { type: "percent", value: 100 }), { discount: 25, discountedSubtotal: 0 });
  assert.deepEqual(applyDiscount(0.005, { type: "percent", value: 100 }), { discount: 0.01, discountedSubtotal: 0 });
});

test("null or undefined discount returns the subtotal unchanged with discount 0", () => {
  assert.deepEqual(applyDiscount(25, null), { discount: 0, discountedSubtotal: 25 });
  assert.deepEqual(applyDiscount(25, undefined), { discount: 0, discountedSubtotal: 25 });
  assert.deepEqual(applyDiscount(19.99), { discount: 0, discountedSubtotal: 19.99 });
});

test("results are rounded half-up to 2 decimals", () => {
  // 10% of 10.05 = 1.005 -> 1.01 (naive float rounding gives 1.00)
  assert.deepEqual(applyDiscount(10.05, { type: "percent", value: 10 }), { discount: 1.01, discountedSubtotal: 9.04 });
  // 33% of 19.99 = 6.5967 -> 6.60
  assert.deepEqual(applyDiscount(19.99, { type: "percent", value: 33 }), { discount: 6.6, discountedSubtotal: 13.39 });
  // float noise from subtotal() is cleaned: 0.1 + 0.2 = 0.30000000000000004
  assert.deepEqual(applyDiscount(0.1 + 0.2, null), { discount: 0, discountedSubtotal: 0.3 });
  assert.deepEqual(applyDiscount(10, { type: "fixed", value: 2.345 }), { discount: 2.35, discountedSubtotal: 7.65 });
});

test("works with the entry returned by validateCode", () => {
  assert.deepEqual(applyDiscount(40, validateCode("tenoff", NOW, CATALOG)), { discount: 4, discountedSubtotal: 36 });
});

test("unknown discount type throws INVALID_DISCOUNT", () => {
  for (const type of ["bogus", "PERCENT", undefined, null, 1]) {
    assert.throws(() => applyDiscount(25, { type, value: 5 }), invalid(TypeError), String(type));
  }
});

test("percent outside 0-100 throws INVALID_DISCOUNT", () => {
  assert.throws(() => applyDiscount(25, { type: "percent", value: 100.01 }), invalid(RangeError));
  assert.throws(() => applyDiscount(25, { type: "percent", value: 150 }), invalid(RangeError));
  assert.throws(() => applyDiscount(25, { type: "percent", value: -1 }), invalid(RangeError));
});

test("negative value throws INVALID_DISCOUNT", () => {
  assert.throws(() => applyDiscount(25, { type: "fixed", value: -5 }), invalid(RangeError));
  assert.throws(() => applyDiscount(25, { type: "fixed", value: -0.01 }), invalid(RangeError));
});

test("non-numeric value throws INVALID_DISCOUNT", () => {
  for (const value of ["5", NaN, Infinity, -Infinity, null, undefined, {}]) {
    assert.throws(() => applyDiscount(25, { type: "fixed", value }), invalid(TypeError), String(value));
    assert.throws(() => applyDiscount(25, { type: "percent", value }), invalid(TypeError), String(value));
  }
});

test("non-object discount throws INVALID_DISCOUNT", () => {
  for (const d of ["WELCOME10", 10, true]) {
    assert.throws(() => applyDiscount(25, d), invalid(TypeError), String(d));
  }
});

test("invalid subtotal throws", () => {
  for (const s of ["25", NaN, Infinity, null, undefined]) {
    assert.throws(() => applyDiscount(s, null), TypeError, String(s));
  }
  assert.throws(() => applyDiscount(-0.01, null), RangeError);
});

test("roundMoney rounds half-up and normalises -0", () => {
  assert.equal(roundMoney(1.005), 1.01);
  assert.equal(roundMoney(2.675), 2.68);
  assert.equal(roundMoney(1.004), 1);
  assert.equal(roundMoney(-1.005), -1.01);
  assert.ok(Object.is(roundMoney(-0.001), 0));
});
