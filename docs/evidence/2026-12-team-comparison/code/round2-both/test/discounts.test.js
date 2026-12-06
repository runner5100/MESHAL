import test from "node:test";
import assert from "node:assert/strict";
import { DISCOUNT_CODES, DiscountError, MAX_SUBTOTAL, applyDiscount, validateDiscountCode } from "../src/discounts.js";

const NOW = new Date("2026-01-01T00:00:00Z");

// ISO 8601 date, or date-time with an explicit offset (Z or ±hh:mm).
const ISO_8601 = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2}))?$/;

const isDiscountError = (code) => (err) =>
  err instanceof DiscountError && err.name === "DiscountError" && err.code === code;

test("catalog has a percent, a fixed and an expired code with valid shapes", () => {
  assert.ok(DISCOUNT_CODES.some((d) => d.type === "percent" && !d.expiresAt));
  assert.ok(DISCOUNT_CODES.some((d) => d.type === "fixed"));
  assert.ok(DISCOUNT_CODES.some((d) => d.expiresAt && Date.parse(d.expiresAt) < NOW.getTime()));
  for (const d of DISCOUNT_CODES) {
    assert.equal(typeof d.code, "string");
    assert.ok(["percent", "fixed"].includes(d.type));
    assert.ok(typeof d.value === "number" && d.value >= 0);
    if (d.type === "percent") assert.ok(d.value <= 100);
    if (d.expiresAt !== undefined) {
      assert.equal(typeof d.expiresAt, "string");
      assert.match(d.expiresAt, ISO_8601, `${d.code} expiresAt is not ISO 8601`);
      assert.ok(!Number.isNaN(Date.parse(d.expiresAt)));
    }
  }
  assert.ok(Object.isFrozen(DISCOUNT_CODES));
});

test("returns the matching percent and fixed discounts", () => {
  assert.deepEqual(validateDiscountCode("SAVE10", NOW), { code: "SAVE10", type: "percent", value: 10 });
  assert.deepEqual(validateDiscountCode("WELCOME5", NOW), { code: "WELCOME5", type: "fixed", value: 5 });
});

test("ISO 8601 pattern used by the catalog check rejects non-ISO dates", () => {
  assert.match("2025-09-01", ISO_8601);
  assert.match("2025-09-01T00:00:00Z", ISO_8601);
  assert.match("2025-09-01T00:00:00.000+02:00", ISO_8601);
  for (const bad of ["09/01/2025", "Sep 1 2025", "2025-09-01 00:00:00", "2025-09-01T00:00:00", "1756684800000"]) {
    assert.doesNotMatch(bad, ISO_8601, bad);
  }
});

test("defaults now to the current clock time", (t) => {
  const catalog = [{ code: "CLOCK", type: "fixed", value: 2, expiresAt: "2026-03-15T09:30:00Z" }];
  const expiry = Date.parse(catalog[0].expiresAt);
  t.mock.timers.enable({ apis: ["Date"], now: expiry });
  // Exactly at expiry: still valid when now is omitted.
  assert.equal(validateDiscountCode("clock", undefined, catalog).code, "CLOCK");
  // Advancing the clock by 1ms makes the same call fail, so the default reads the clock on every call.
  t.mock.timers.tick(1);
  assert.throws(() => validateDiscountCode("clock", undefined, catalog), isDiscountError("EXPIRED_CODE"));
  // Moving the clock back before expiry makes it valid again.
  t.mock.timers.setTime(expiry - 60_000);
  assert.equal(validateDiscountCode("clock", undefined, catalog).code, "CLOCK");
});

test("default catalog and default time work with the real clock", () => {
  assert.equal(validateDiscountCode("SAVE10").code, "SAVE10");
  // SUMMER20 expired in 2025, so it is expired against the real current time.
  assert.throws(() => validateDiscountCode("SUMMER20"), isDiscountError("EXPIRED_CODE"));
});

test("matching is case-insensitive and trims whitespace", () => {
  assert.equal(validateDiscountCode("  save10 ", NOW).code, "SAVE10");
  assert.equal(validateDiscountCode("\tWeLcOmE5\n", NOW).code, "WELCOME5");
});

test("unknown code throws UNKNOWN_CODE", () => {
  assert.throws(() => validateDiscountCode("NOPE", NOW), isDiscountError("UNKNOWN_CODE"));
});

test("empty, whitespace-only, null and non-string codes throw UNKNOWN_CODE", () => {
  for (const bad of ["", "   ", null, undefined, 10, {}, ["SAVE10"]]) {
    assert.throws(() => validateDiscountCode(bad, NOW), isDiscountError("UNKNOWN_CODE"), String(bad));
  }
});

test("expired catalog code throws EXPIRED_CODE", () => {
  assert.throws(() => validateDiscountCode("summer20", NOW), isDiscountError("EXPIRED_CODE"));
});

test("expiry boundary: valid at exactly expiresAt, expired 1ms later", () => {
  const catalog = [{ code: "EDGE", type: "fixed", value: 3, expiresAt: "2026-06-30T12:00:00Z" }];
  const at = new Date("2026-06-30T12:00:00Z");
  assert.equal(validateDiscountCode("edge", at, catalog).code, "EDGE");
  assert.equal(validateDiscountCode("edge", new Date(at.getTime() - 1), catalog).code, "EDGE");
  assert.throws(
    () => validateDiscountCode("edge", new Date(at.getTime() + 1), catalog),
    isDiscountError("EXPIRED_CODE"),
  );
});

test("expiry compares UTC instants regardless of offset notation", () => {
  const catalog = [{ code: "TZ", type: "percent", value: 5, expiresAt: "2026-06-30T14:00:00+02:00" }];
  assert.equal(validateDiscountCode("TZ", new Date("2026-06-30T12:00:00Z"), catalog).code, "TZ");
  assert.throws(
    () => validateDiscountCode("TZ", new Date("2026-06-30T12:00:00.001Z"), catalog),
    isDiscountError("EXPIRED_CODE"),
  );
});

test("an injected catalog replaces the default one", () => {
  const catalog = [{ code: "Custom50", type: "percent", value: 50 }];
  assert.equal(validateDiscountCode("CUSTOM50", NOW, catalog), catalog[0]);
  assert.throws(() => validateDiscountCode("SAVE10", NOW, catalog), isDiscountError("UNKNOWN_CODE"));
});

test("invalid now or malformed expiresAt is a programming error (TypeError)", () => {
  assert.throws(() => validateDiscountCode("SAVE10", new Date("nope")), TypeError);
  assert.throws(() => validateDiscountCode("SAVE10", "2026-01-01"), TypeError);
  const catalog = [{ code: "BAD", type: "fixed", value: 1, expiresAt: "not-a-date" }];
  assert.throws(() => validateDiscountCode("BAD", NOW, catalog), TypeError);
});

test("applyDiscount: percent discount (10% of 25)", () => {
  assert.deepEqual(applyDiscount(25, { type: "percent", value: 10 }), { discount: 2.5, total: 22.5 });
});

test("applyDiscount: fixed discount (5 off 25)", () => {
  assert.deepEqual(applyDiscount(25, { type: "fixed", value: 5 }), { discount: 5, total: 20 });
});

test("applyDiscount: fixed discount larger than subtotal is capped, total is 0", () => {
  assert.deepEqual(applyDiscount(3, { type: "fixed", value: 5 }), { discount: 3, total: 0 });
  assert.deepEqual(applyDiscount(5, { type: "fixed", value: 5 }), { discount: 5, total: 0 });
  // Floating-point subtotal (0.1 + 0.2) must not leave a tiny positive or negative total.
  assert.deepEqual(applyDiscount(0.1 + 0.2, { type: "fixed", value: 1 }), { discount: 0.3, total: 0 });
});

test("applyDiscount: subtotal of 0 gives zero discount and zero total", () => {
  assert.deepEqual(applyDiscount(0, { type: "percent", value: 10 }), { discount: 0, total: 0 });
  assert.deepEqual(applyDiscount(0, { type: "fixed", value: 5 }), { discount: 0, total: 0 });
});

test("applyDiscount: results are rounded to 2 decimals", () => {
  // 15% of 19.99 = 2.9985 -> 3.00; total 16.99
  assert.deepEqual(applyDiscount(19.99, { type: "percent", value: 15 }), { discount: 3, total: 16.99 });
  // 33% of 10 = 3.3; total 6.7 without float noise
  assert.deepEqual(applyDiscount(10, { type: "percent", value: 33 }), { discount: 3.3, total: 6.7 });
  // A half cent rounds up even though 1.005 is stored as 1.00499...
  assert.deepEqual(applyDiscount(10, { type: "fixed", value: 1.005 }), { discount: 1.01, total: 8.99 });
  assert.deepEqual(applyDiscount(0.1 + 0.2, { type: "percent", value: 0 }), { discount: 0, total: 0.3 });
});

test("applyDiscount: half-cent amounts round up on their written decimal value", () => {
  // 4.015 is stored as 4.01499999..., and adding Number.EPSILON does not fix it.
  assert.deepEqual(applyDiscount(10, { type: "fixed", value: 4.015 }), { discount: 4.02, total: 5.98 });
  assert.deepEqual(applyDiscount(100, { type: "fixed", value: 8.675 }), { discount: 8.68, total: 91.32 });
  assert.deepEqual(applyDiscount(1000, { type: "fixed", value: 123.445 }), { discount: 123.45, total: 876.55 });
  // 50% of 0.01 is exactly half a cent.
  assert.deepEqual(applyDiscount(0.01, { type: "percent", value: 50 }), { discount: 0.01, total: 0 });
  // Just below half a cent rounds down; tiny amounts in exponent notation are handled.
  assert.deepEqual(applyDiscount(10, { type: "fixed", value: 4.0149 }), { discount: 4.01, total: 5.99 });
  assert.deepEqual(applyDiscount(10, { type: "fixed", value: 1e-7 }), { discount: 0, total: 10 });
  assert.deepEqual(applyDiscount(1e-7, { type: "percent", value: 100 }), { discount: 0, total: 0 });
});

test("applyDiscount: percentages are computed exactly, not in binary floating point", () => {
  // 90% of 0.35 is exactly 0.315 -> 0.32 (floating point gives 0.31499999... -> 0.31).
  assert.deepEqual(applyDiscount(0.35, { type: "percent", value: 90 }), { discount: 0.32, total: 0.03 });
  // 50% of 1.15 is exactly 0.575 -> 0.58 (floating point gives 0.57499999...).
  assert.deepEqual(applyDiscount(1.15, { type: "percent", value: 50 }), { discount: 0.58, total: 0.57 });
  // 12.5% of 0.2 is exactly 0.025 -> 0.03.
  assert.deepEqual(applyDiscount(0.2, { type: "percent", value: 12.5 }), { discount: 0.03, total: 0.17 });
  // Every half-cent percentage of a cent amount rounds up.
  for (let cents = 1; cents <= 500; cents++) {
    const subtotal = cents / 100;
    for (const value of [10, 15, 30, 50, 70, 90]) {
      const exactCentHundredths = cents * value; // exact discount in hundredths of a cent
      const expectedCents = Math.floor((exactCentHundredths + 50) / 100);
      const { discount, total } = applyDiscount(subtotal, { type: "percent", value });
      assert.equal(discount, expectedCents / 100, `${value}% of ${subtotal}`);
      assert.equal(total, (cents - expectedCents) / 100, `${value}% of ${subtotal}`);
    }
  }
});

test("applyDiscount: negative zero inputs never produce a negative-zero result", () => {
  const cases = [
    [0, { type: "fixed", value: -0 }],
    [25, { type: "fixed", value: -0 }],
    [-0, { type: "percent", value: 10 }],
    [-0, { type: "fixed", value: 5 }],
    [0, { type: "percent", value: -0 }],
  ];
  for (const [subtotal, discount] of cases) {
    const result = applyDiscount(subtotal, discount);
    assert.ok(Object.is(result.discount, 0), `discount for ${JSON.stringify(discount)}`);
    assert.ok(!Object.is(result.total, -0), `total for ${JSON.stringify(discount)}`);
  }
  assert.deepEqual(applyDiscount(0, { type: "fixed", value: -0 }), { discount: 0, total: 0 });
  assert.deepEqual(applyDiscount(-0, { type: "percent", value: 10 }), { discount: 0, total: 0 });
  assert.deepEqual(applyDiscount(25, { type: "fixed", value: -0 }), { discount: 0, total: 25 });
});

test("applyDiscount: subtotal above MAX_SUBTOTAL throws RangeError", () => {
  assert.equal(MAX_SUBTOTAL, 1e13);
  // Regression: at 1e14 a 0.01 and a 0.02 discount used to return the same total (99999999999999.98).
  assert.throws(() => applyDiscount(1e14, { type: "fixed", value: 0.01 }), RangeError);
  assert.throws(() => applyDiscount(MAX_SUBTOTAL + 0.01, { type: "fixed", value: 0 }), RangeError);
  assert.throws(() => applyDiscount(Number.MAX_VALUE, { type: "percent", value: 10 }), RangeError);
});

test("applyDiscount: every cent stays distinct and exact up to MAX_SUBTOTAL", () => {
  // At the boundary, each fixed discount from 0.00 to 1.00 gives a different, exactly-written total.
  // Write a BigInt count of cents the way String(number) does: no trailing fractional zeros.
  const formatCents = (cents) => {
    const units = cents / 100n;
    const frac = String(cents % 100n).padStart(2, "0").replace(/0+$/, "");
    return frac ? `${units}.${frac}` : `${units}`;
  };
  const maxCents = BigInt(MAX_SUBTOTAL) * 100n;
  const totals = new Set();
  for (let c = 0; c <= 100; c++) {
    const value = c / 100;
    const { discount, total } = applyDiscount(MAX_SUBTOTAL, { type: "fixed", value });
    assert.equal(discount, value);
    assert.equal(String(total), formatCents(maxCents - BigInt(c)), `${value} off ${MAX_SUBTOTAL}`);
    totals.add(total);
  }
  assert.equal(totals.size, 101);
  assert.deepEqual(applyDiscount(MAX_SUBTOTAL, { type: "fixed", value: 0.01 }), {
    discount: 0.01,
    total: 9999999999999.99,
  });
  assert.deepEqual(applyDiscount(MAX_SUBTOTAL - 0.01, { type: "fixed", value: 0.01 }), {
    discount: 0.01,
    total: 9999999999999.98,
  });
  assert.deepEqual(applyDiscount(MAX_SUBTOTAL, { type: "percent", value: 100 }), { discount: MAX_SUBTOTAL, total: 0 });
  assert.deepEqual(applyDiscount(MAX_SUBTOTAL, { type: "percent", value: 33 }), {
    discount: 3300000000000,
    total: 6700000000000,
  });
  // A fixed value far beyond the limit is still capped at the subtotal.
  assert.deepEqual(applyDiscount(MAX_SUBTOTAL, { type: "fixed", value: Number.MAX_VALUE }), {
    discount: MAX_SUBTOTAL,
    total: 0,
  });
  // Large non-integer amounts still round to cents.
  assert.deepEqual(applyDiscount(1e12 + 0.125, { type: "fixed", value: 0 }), { discount: 0, total: 1e12 + 0.13 });
});

test("applyDiscount: hostile type or discount objects throw TypeError, never a plain Error", () => {
  const hostileType = {
    toString() {
      throw new Error("boom");
    },
    valueOf() {
      throw new Error("boom");
    },
  };
  const hostileTypes = [hostileType, Symbol("percent"), Object.create(null), 10, ["percent"]];
  for (const type of hostileTypes) {
    assert.throws(() => applyDiscount(25, { type, value: 5 }), TypeError);
  }
  const throwingGetter = {
    get type() {
      throw new Error("boom");
    },
    value: 5,
  };
  assert.throws(() => applyDiscount(25, throwingGetter), TypeError);
  const throwingProxy = new Proxy({}, {
    get() {
      throw new Error("boom");
    },
  });
  assert.throws(() => applyDiscount(25, throwingProxy), TypeError);
});

test("applyDiscount: boundary values 0 and 100 percent and 0 fixed are allowed", () => {
  assert.deepEqual(applyDiscount(25, { type: "percent", value: 0 }), { discount: 0, total: 25 });
  assert.deepEqual(applyDiscount(25, { type: "percent", value: 100 }), { discount: 25, total: 0 });
  assert.deepEqual(applyDiscount(25, { type: "fixed", value: 0 }), { discount: 0, total: 25 });
});

test("applyDiscount: works with catalog entries from validateDiscountCode", () => {
  assert.deepEqual(applyDiscount(25, validateDiscountCode("save10", NOW)), { discount: 2.5, total: 22.5 });
  assert.deepEqual(applyDiscount(25, validateDiscountCode("welcome5", NOW)), { discount: 5, total: 20 });
});

test("applyDiscount: percent outside 0-100 throws RangeError", () => {
  for (const value of [-1, -0.01, 100.01, 150]) {
    assert.throws(() => applyDiscount(25, { type: "percent", value }), RangeError, String(value));
  }
});

test("applyDiscount: negative fixed value throws RangeError", () => {
  assert.throws(() => applyDiscount(25, { type: "fixed", value: -5 }), RangeError);
  assert.throws(() => applyDiscount(25, { type: "fixed", value: -0.01 }), RangeError);
});

test("applyDiscount: unknown or missing type throws TypeError", () => {
  for (const type of ["bogo", "PERCENT", "", undefined, null]) {
    assert.throws(() => applyDiscount(25, { type, value: 5 }), TypeError, String(type));
  }
});

test("applyDiscount: non-numeric or non-finite discount value throws TypeError", () => {
  for (const value of ["10", NaN, Infinity, null, undefined]) {
    assert.throws(() => applyDiscount(25, { type: "percent", value }), TypeError, String(value));
  }
});

test("applyDiscount: missing or non-object discount throws TypeError", () => {
  for (const discount of [null, undefined, "SAVE10", 10]) {
    assert.throws(() => applyDiscount(25, discount), TypeError, String(discount));
  }
});

test("applyDiscount: invalid subtotal throws (TypeError for non-number, RangeError for negative)", () => {
  for (const subtotal of ["25", NaN, Infinity, null, undefined]) {
    assert.throws(() => applyDiscount(subtotal, { type: "fixed", value: 5 }), TypeError, String(subtotal));
  }
  assert.throws(() => applyDiscount(-1, { type: "fixed", value: 5 }), RangeError);
});
