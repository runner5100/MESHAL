import assert from "node:assert/strict";
import test from "node:test";
import CODES, { CODES as namedCatalog, DiscountError, findCode } from "../src/codes.js";

const percent = { code: "SAVE10", type: "percent", value: 10, expiresAt: null };
const fixed = {
  code: " Take5 ",
  type: "fixed",
  value: 5,
  expiresAt: "2030-01-01T00:00:00.000Z",
};
const catalog = [percent, fixed];

test("uses the default catalog when options are omitted", () => {
  assert.equal(CODES, namedCatalog);
  assert.deepEqual(findCode(" save10 "), percent);
  assert.deepEqual(findCode("take5"), { code: "TAKE5", type: "fixed", value: 5, expiresAt: null });
});

test("callers cannot change the default catalog or its lookup results", () => {
  const discount = findCode("save10");
  assert.throws(() => { discount.value = 100; }, TypeError);
  assert.throws(() => { CODES[0] = fixed; }, TypeError);
  assert.deepEqual(findCode("save10"), percent);
});

test("returns a matching definition regardless of case and surrounding spaces", () => {
  assert.equal(findCode("  save10\t", { catalog }), percent);
  assert.equal(findCode("TAKE5", { catalog, now: new Date("2029-12-31T23:59:59.999Z") }), fixed);
});

test("accepts a code at its exact expiry instant", () => {
  assert.equal(findCode("take5", { catalog, now: new Date(fixed.expiresAt) }), fixed);
});

test("uses the numeric time zone offset when comparing expiry instants", () => {
  const definition = { ...fixed, expiresAt: "2030-01-01T01:00:00+01:00" };
  const catalog = [definition];
  assert.equal(findCode("take5", { catalog, now: fixed.expiresAt }), definition);
  assert.throws(
    () => findCode("take5", { catalog, now: "2030-01-01T00:00:00.001Z" }),
    (error) => error instanceof DiscountError && error.code === "EXPIRED_CODE",
  );
});

test("accepts a code without an expiry after a dated code has expired", () => {
  assert.equal(findCode("SAVE10", { catalog, now: new Date("2031-01-01T00:00:00.000Z") }), percent);
});

test("rejects a code one millisecond after expiry", () => {
  assert.throws(
    () => findCode("take5", { catalog, now: new Date("2030-01-01T00:00:00.001Z") }),
    (error) => error instanceof DiscountError && error.code === "EXPIRED_CODE",
  );
});

test("rejects a code when the current time is invalid", () => {
  for (const input of ["save10", "take5"]) {
    assert.throws(
      () => findCode(input, { catalog, now: "not a date" }),
      { name: "TypeError", message: "Current time must be a valid date" },
    );
  }
});

test("rejects a code when its expiry is invalid or missing", () => {
  for (const expiresAt of [
    "2030-01-01",
    "2030-01-01T00:00:00",
    "Jan 1 2030",
    "2030-13-01T00:00:00Z",
    "2030-02-30T00:00:00Z",
    2030,
    undefined,
  ]) {
    assert.throws(
      () => findCode("take5", { catalog: [{ ...fixed, expiresAt }], now: fixed.expiresAt }),
      { name: "TypeError", message: "Discount code expiresAt must be an ISO timestamp with a time zone or null" },
    );
  }
});

test("rejects unknown, blank, and non-string inputs with a typed error", () => {
  for (const input of ["MISSING", "", " \t ", null, undefined, 42, ["SAVE10"]]) {
    assert.throws(
      () => findCode(input, { catalog }),
      (error) => error instanceof DiscountError && error.code === "UNKNOWN_CODE",
    );
  }
});
