import test from "node:test";
import assert from "node:assert/strict";
import { roundMoney } from "../src/money.js";

test("roundMoney rounds half away from zero for positive values", () => {
  assert.equal(roundMoney(1.005), 1.01);
  assert.equal(roundMoney(0.125), 0.13);
  assert.equal(roundMoney(1.004), 1);
  assert.equal(roundMoney(10.235), 10.24);
});

test("roundMoney rounds half away from zero for negative values", () => {
  assert.equal(roundMoney(-1.005), -1.01);
  assert.equal(roundMoney(-0.125), -0.13);
  assert.equal(roundMoney(-1.004), -1);
});

test("roundMoney keeps values that already have 2 or fewer decimals", () => {
  assert.equal(roundMoney(2.5), 2.5);
  assert.equal(roundMoney(25), 25);
  assert.equal(roundMoney(19.99), 19.99);
});

test("roundMoney returns 0 for zero and never -0", () => {
  assert.equal(roundMoney(0), 0);
  assert.ok(Object.is(roundMoney(-0), 0));
  assert.ok(Object.is(roundMoney(-0.001), 0));
});

test("roundMoney handles numbers written in exponent notation", () => {
  assert.equal(roundMoney(1e-7), 0);
  assert.equal(roundMoney(1e21), 1e21);
  assert.equal(roundMoney(-1e21), -1e21);
});

test("roundMoney throws TypeError for non-finite or non-number input", () => {
  for (const bad of [NaN, Infinity, -Infinity, "1.005", null, undefined, {}, 1n]) {
    assert.throws(() => roundMoney(bad), TypeError, `expected TypeError for ${String(bad)}`);
  }
});
