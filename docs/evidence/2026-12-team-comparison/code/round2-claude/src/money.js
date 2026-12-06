// Money helpers. Amounts are plain JS numbers in major currency units.

// Shift the decimal point of a non-negative finite number by `places`
// using its decimal string form, so values like 1.005 (stored in binary as
// 1.00499999...) are scaled exactly as written instead of picking up
// floating-point error from a multiplication.
function shift(value, places) {
  const [mantissa, exponent = "0"] = String(value).split("e");
  return Number(`${mantissa}e${Number(exponent) + places}`);
}

/**
 * Round an amount to 2 decimals, rounding half away from zero.
 * roundMoney(1.005) === 1.01, roundMoney(-1.005) === -1.01.
 * @param {number} n
 * @returns {number}
 * @throws {TypeError} if n is not a finite number
 */
export function roundMoney(n) {
  if (typeof n !== "number" || !Number.isFinite(n)) {
    const shown = typeof n === "number" ? String(n) : typeof n;
    throw new TypeError(`roundMoney expects a finite number, got ${shown}`);
  }
  const sign = n < 0 ? -1 : 1;
  const rounded = shift(Math.round(shift(Math.abs(n), 2)), -2);
  // `+ 0` turns -0 (e.g. from -0.001) into 0.
  return sign * rounded + 0;
}
