// Regional tax calculation.
//
// PLACEHOLDER RATES: the values in TAX_RATES are NOT real tax rates. They are
// labelled defaults until the owner (or their tax advisor) supplies the real
// regions and rates. Change them here; callers and tests can also inject their
// own table via the `rates` option.

/** Region code (upper-case) -> decimal tax rate (0.1 = 10%). PLACEHOLDER VALUES. */
export const TAX_RATES = Object.freeze({
  A: 0.1,
  B: 0.2,
  C: 0.05,
});

/** Error thrown for tax problems. `code` is a stable machine-readable value. */
export class TaxError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "TaxError";
    this.code = code;
  }
}

/**
 * Describe any value for an error message without ever throwing. String(x)
 * throws for null-prototype objects, objects whose toString/valueOf throw,
 * and some proxies, which would replace the intended error with a TypeError.
 */
function describe(value) {
  try {
    switch (typeof value) {
      case "string":
        return JSON.stringify(value);
      case "number":
      case "bigint":
      case "boolean":
      case "undefined":
        return String(value);
      case "symbol":
        return value.toString();
      default:
        return value === null ? "null" : `[${typeof value}]`;
    }
  } catch {
    return `[${typeof value}]`;
  }
}

/**
 * Parse a finite, non-negative number into an exact decimal { digits, scale }
 * meaning digits / 10^scale. The number is read through its shortest
 * round-trip decimal form (String(x)), so 1.005 is exactly 1.005 and
 * 10.04999999999999 stays below 10.05. Exponent forms such as 1e-7 or
 * 1.7976931348623157e+308 are supported.
 */
export function toDecimal(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new RangeError(`Expected a finite, non-negative number: ${describe(value)}`);
  }
  // -0 stringifies as "0", so every accepted value matches this pattern.
  const [, intPart, fracPart = "", exp = "0"] =
    /^(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(String(value));
  const scale = fracPart.length - Number(exp);
  const digits = BigInt(intPart + fracPart);
  return scale >= 0
    ? { digits, scale }
    : { digits: digits * 10n ** BigInt(-scale), scale: 0 };
}

/** Round an exact decimal { digits, scale } to whole cents (BigInt), half-up. */
function decimalToCents({ digits, scale }) {
  if (scale <= 2) return digits * 10n ** BigInt(2 - scale);
  const divisor = 10n ** BigInt(scale - 2);
  const cents = digits / divisor;
  return 2n * (digits % divisor) >= divisor ? cents + 1n : cents;
}

/**
 * Convert whole cents (BigInt) to a Number in currency units.
 *
 * Precision contract: the result is the Number nearest to the exact rounded
 * decimal (JavaScript's string-to-number conversion is correctly rounded).
 * For any value up to 9,999,999,999,999.99 (15 significant digits) that
 * Number is exactly the given cents; above it a Number cannot hold every
 * cent, so the nearest Number is returned, as with any Number arithmetic.
 * Throws RangeError only if the value is beyond the Number range.
 */
function centsToNumber(cents) {
  const units = cents / 100n;
  const rest = String(cents % 100n).padStart(2, "0");
  const result = Number(`${units}.${rest}`);
  if (!Number.isFinite(result)) {
    throw new RangeError(`Money value of ${cents} cents is beyond the number range`);
  }
  return result;
}

/**
 * Round a non-negative money value to 2 decimals, half-up, using exact
 * decimal arithmetic (nothing is scaled in floating point, so there is no
 * overflow and no near-tie error). 1.005 -> 1.01, 1.00499999999999 -> 1.
 * Returns the Number nearest to the rounded decimal (see centsToNumber).
 */
export function roundMoney(value) {
  return centsToNumber(decimalToCents(toDecimal(value)));
}

/**
 * Multiply two finite, non-negative numbers exactly in decimal and round the
 * product to 2 decimals, half-up, returning the Number nearest to that exact
 * result. Throws RangeError only if it is beyond the Number range.
 */
export function multiplyMoney(amount, rate) {
  const a = toDecimal(amount);
  const b = toDecimal(rate);
  return centsToNumber(decimalToCents({ digits: a.digits * b.digits, scale: a.scale + b.scale }));
}

/**
 * Look up the rate for a region, ignoring case and surrounding spaces.
 * Throws TaxError('UNKNOWN_REGION') if the region is not in the table,
 * TypeError if several keys of the table normalize to that region (e.g. "a"
 * and "A"), so the result never depends on key order, and RangeError if the
 * table holds an invalid rate for it.
 */
export function getTaxRate(region, rates = TAX_RATES) {
  if (typeof rates !== "object" || rates === null) {
    throw new TypeError(`Tax rates must be an object: ${describe(rates)}`);
  }
  if (typeof region !== "string" || region.trim() === "") {
    throw new TaxError("UNKNOWN_REGION", `Unknown tax region: ${describe(region)}`);
  }
  const wanted = region.trim().toUpperCase();
  const matches = Object.keys(rates).filter((k) => k.trim().toUpperCase() === wanted);
  if (matches.length === 0) {
    throw new TaxError("UNKNOWN_REGION", `Unknown tax region: ${describe(region)}`);
  }
  if (matches.length > 1) {
    throw new TypeError(
      `Tax rates table has conflicting keys for region ${describe(wanted)}: ${matches.map(describe).join(", ")}`,
    );
  }
  const [key] = matches;
  const rate = rates[key];
  if (typeof rate !== "number" || !Number.isFinite(rate) || rate < 0) {
    throw new RangeError(`Invalid tax rate for region ${describe(key)}: ${describe(rate)}`);
  }
  return rate;
}

/**
 * Tax owed on `amount` in `region`, rounded to 2 decimals half-up.
 * @param {number} amount  non-negative, finite taxable amount
 * @param {string} region  region code (case-insensitive)
 * @param {{rates?: Record<string, number>}} [options]  inject a rates table
 */
export function calculateTax(amount, region, { rates = TAX_RATES } = {}) {
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) {
    throw new RangeError(`Amount must be a finite, non-negative number: ${describe(amount)}`);
  }
  const rate = getTaxRate(region, rates);
  // Exact decimal product rounded half-up to cents; RangeError only if the
  // tax is beyond the Number range.
  return multiplyMoney(amount, rate);
}
