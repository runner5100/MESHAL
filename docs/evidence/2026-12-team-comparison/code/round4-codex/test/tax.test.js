import test from "node:test";
import assert from "node:assert/strict";
import { taxAmount } from "../src/tax.js";

test("uses the configured rate for each exact region key", () => {
  const rates = { north: 5, NORTH: 8.25 };
  assert.equal(taxAmount(2000, "north", rates), 100);
  assert.equal(taxAmount(2000, "NORTH", rates), 165);
});

test("rounds tax to the nearest cent, with ties rounded up", () => {
  assert.equal(taxAmount(124, "region", { region: 2 }), 2);
  assert.equal(taxAmount(126, "region", { region: 2 }), 3);
  assert.equal(taxAmount(250, "region", { region: 64.6 }), 162);
});

test("returns zero for a configured zero rate or a zero taxable amount", () => {
  assert.equal(taxAmount(1000, "region", { region: 0 }), 0);
  assert.equal(taxAmount(0, "region", { region: 5 }), 0);
});

test("rejects unknown regions, including inherited keys", () => {
  const rates = { north: 5 };
  for (const region of ["North", "toString"]) {
    assert.throws(() => taxAmount(1000, region, rates), /Unknown tax region/);
  }
});

test("rejects invalid configured rates even for a zero taxable amount", () => {
  for (const rate of [NaN, Infinity, -Infinity, -1, 101, "5", null, undefined]) {
    assert.throws(() => taxAmount(0, "region", { region: rate }), /Invalid tax rate/);
  }
});
