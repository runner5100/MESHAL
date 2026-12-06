// Discount math for cart codes.
//
// A discount is a plain object: { type: 'percent' | 'fixed', value: number }.
//   - percent: value is a percentage in the inclusive range 0–100.
//   - fixed:   value is a non-negative amount in the cart currency.
// Only one discount applies per cart (codes do not stack).
//
// Monetary policy:
//   - The subtotal is a money amount: a whole number of cents between 0 and
//     MAX_AMOUNT. Fractions of a cent (e.g. 0.015, or a float sum such as
//     0.1 + 0.2) are rejected with a RangeError; callers round first, e.g. with
//     roundMoney(). MAX_AMOUNT keeps every cent amount at 15 significant digits
//     or fewer, so each result is exactly representable as a Number and
//     discount + discounted === subtotal always holds.
//   - The discount is rounded to 2 decimals, half-up, and capped at the
//     subtotal, so the payable balance is never below zero.
//
// Arithmetic is done on exact decimals (BigInt) taken from each number's
// shortest decimal form, so binary float artefacts such as
// 0.35 * 90 / 100 === 0.31499999999999995 never change a rounding decision.

export const DISCOUNT_TYPES = Object.freeze({ PERCENT: "percent", FIXED: "fixed" });
export const MAX_PERCENT = 100;
/** Largest accepted subtotal: 15 significant digits keep cents exact in a Number. */
export const MAX_AMOUNT = 9_999_999_999_999.99;

function pow10(n) {
  return 10n ** BigInt(n);
}

// Describe any value for an error message without ever invoking user code
// (an object's toString/valueOf may throw or have side effects).
function describe(value) {
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") return String(value);
  if (value === null || value === undefined) return String(value);
  return `a value of type ${typeof value}`;
}

function assertFiniteNumber(value, name) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number, got ${describe(value)}`);
  }
}

// Exact decimal form of a finite number: |value| === digits * 10^-scale.
// Uses the shortest round-tripping string JS prints (e.g. "0.315", "1e-7",
// "1.7976931348623157e+308"), i.e. the decimal the caller actually wrote.
function toDecimal(value) {
  const text = String(value);
  const negative = text.startsWith("-");
  const [mantissa, exponent = "0"] = (negative ? text.slice(1) : text).split("e");
  const [whole, fraction = ""] = mantissa.split(".");
  return {
    negative,
    digits: BigInt(whole + fraction),
    scale: fraction.length - Number(exponent),
  };
}

// numerator / denominator rounded half-up, for non-negative BigInts.
function divideHalfUp(numerator, denominator) {
  return (numerator * 2n + denominator) / (denominator * 2n);
}

// Magnitude of a decimal, rounded half-up to whole cents.
function magnitudeToCents({ digits, scale }) {
  return scale <= 2 ? digits * pow10(2 - scale) : divideHalfUp(digits, pow10(scale - 2));
}

function centsToNumber(cents) {
  return Number(`${cents}e-2`);
}

// Validate a subtotal and return it as exact integer cents.
function subtotalToCents(subtotal) {
  assertFiniteNumber(subtotal, "Subtotal");
  if (subtotal < 0) {
    throw new RangeError(`Subtotal must not be negative, got ${subtotal}`);
  }
  if (subtotal > MAX_AMOUNT) {
    throw new RangeError(`Subtotal must not exceed ${MAX_AMOUNT}, got ${subtotal}`);
  }
  const { digits, scale } = toDecimal(subtotal);
  if (scale > 2 && digits % pow10(scale - 2) !== 0n) {
    throw new RangeError(`Subtotal must be a whole number of cents, got ${subtotal}; round it first with roundMoney()`);
  }
  return scale <= 2 ? digits * pow10(2 - scale) : digits / pow10(scale - 2);
}

/**
 * Round a money amount to 2 decimals, half-up (half away from zero for negatives).
 * Works on the exact decimal value, so 1.005 -> 1.01 and 2.675 -> 2.68.
 * @param {number} amount
 * @returns {number}
 */
export function roundMoney(amount) {
  assertFiniteNumber(amount, "Amount");
  const decimal = toDecimal(amount);
  const cents = magnitudeToCents(decimal);
  // Never return -0 for tiny negatives that round to zero.
  if (cents === 0n) return 0;
  return (decimal.negative ? -1 : 1) * centsToNumber(cents);
}

/**
 * Apply a single discount to a subtotal.
 * @param {number} subtotal Cart subtotal: a whole number of cents from 0 to MAX_AMOUNT.
 * @param {{type: 'percent'|'fixed', value: number}} discount
 * @returns {{discount: number, discounted: number}} the amount taken off and the new subtotal
 * @throws {TypeError} for a non-numeric subtotal/value, a missing discount or an unknown type
 * @throws {RangeError} for a subtotal that is negative, above MAX_AMOUNT or not whole cents,
 *   a percent outside 0–100 or a negative fixed value
 */
export function applyDiscount(subtotal, discount) {
  const baseCents = subtotalToCents(subtotal);
  if (discount === null || typeof discount !== "object") {
    throw new TypeError("Discount must be an object like { type, value }");
  }
  const { type, value } = discount;
  assertFiniteNumber(value, "Discount value");

  let amountCents;
  if (type === DISCOUNT_TYPES.PERCENT) {
    if (value < 0 || value > MAX_PERCENT) {
      throw new RangeError(`Percent discount must be between 0 and ${MAX_PERCENT}, got ${value}`);
    }
    // baseCents * value / 100 kept exact, then half-up to cents. It never
    // exceeds baseCents because value <= 100 and baseCents is whole.
    const pct = toDecimal(value);
    // (pct.scale is never negative here: String(v) has no exponent for v >= 1e-6
    // and only negative exponents below it.)
    amountCents = divideHalfUp(baseCents * pct.digits, pow10(pct.scale + 2));
  } else if (type === DISCOUNT_TYPES.FIXED) {
    if (value < 0) {
      throw new RangeError(`Fixed discount must not be negative, got ${value}`);
    }
    // Half-up to cents, then capped at the subtotal. The subtotal is whole
    // cents, so the cap never conflicts with half-up rounding.
    amountCents = magnitudeToCents(toDecimal(value));
    if (amountCents > baseCents) amountCents = baseCents;
  } else {
    throw new TypeError(`Unknown discount type: ${describe(type)}`);
  }

  return {
    discount: centsToNumber(amountCents),
    discounted: centsToNumber(baseCents - amountCents),
  };
}
