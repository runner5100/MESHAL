// Discount code catalog and validation.

/**
 * Error thrown when a discount code cannot be applied.
 * `code` is a machine-readable reason: 'UNKNOWN_CODE' or 'EXPIRED_CODE'.
 */
export class DiscountError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "DiscountError";
    this.code = code;
  }
}

/**
 * Known discount codes.
 * - type 'percent': value is a percentage between 0 and 100.
 * - type 'fixed': value is an amount in the cart's currency.
 * - expiresAt (optional): ISO 8601 instant; the code is valid up to and including it.
 */
export const DISCOUNT_CODES = Object.freeze([
  Object.freeze({ code: "SAVE10", type: "percent", value: 10 }),
  Object.freeze({ code: "WELCOME5", type: "fixed", value: 5 }),
  Object.freeze({ code: "SUMMER20", type: "percent", value: 20, expiresAt: "2025-09-01T00:00:00Z" }),
]);

function normalize(code) {
  return code.trim().toUpperCase();
}

/**
 * Look up a discount code and check that it has not expired.
 * @param {string} code - user-entered code; case and surrounding whitespace are ignored
 * @param {Date} [now=new Date()] - the instant to check expiry against
 * @param {ReadonlyArray<{code: string, type: 'percent'|'fixed', value: number, expiresAt?: string}>} [catalog=DISCOUNT_CODES]
 * @returns the matching catalog entry
 * @throws {DiscountError} UNKNOWN_CODE or EXPIRED_CODE
 */
export function validateDiscountCode(code, now = new Date(), catalog = DISCOUNT_CODES) {
  if (typeof code !== "string" || code.trim() === "") {
    throw new DiscountError("UNKNOWN_CODE", "Discount code is empty or invalid");
  }
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new TypeError("now must be a valid Date");
  }
  const wanted = normalize(code);
  const discount = catalog.find((d) => typeof d.code === "string" && normalize(d.code) === wanted);
  if (!discount) {
    throw new DiscountError("UNKNOWN_CODE", `Unknown discount code: ${wanted}`);
  }
  if (discount.expiresAt !== undefined) {
    const expiresAt = Date.parse(discount.expiresAt);
    if (Number.isNaN(expiresAt)) {
      throw new TypeError(`Discount ${discount.code} has an invalid expiresAt: ${discount.expiresAt}`);
    }
    if (expiresAt < now.getTime()) {
      throw new DiscountError("EXPIRED_CODE", `Discount code ${discount.code} has expired`);
    }
  }
  return discount;
}

/**
 * Exact decimal helpers. A decimal is { n, s }, meaning n / 10^s, with n a non-negative BigInt and s >= 0.
 * A number is read from its shortest decimal string, so the arithmetic works on the written value
 * (4.015, not 4.01499999...) and has no binary floating-point error (90% of 0.35 is exactly 0.315).
 * The sign is dropped, so -0 reads as 0.
 */
function toDecimal(amount) {
  const [mantissa, exponent = "0"] = String(Math.abs(amount)).split("e");
  const [intPart, fracPart = ""] = mantissa.split(".");
  let n = BigInt(intPart + fracPart);
  let s = fracPart.length - Number(exponent);
  if (s < 0) {
    n *= 10n ** BigInt(-s);
    s = 0;
  }
  return { n, s };
}

/** The decimal's digits written at scale `s`, which must be at least its own scale. */
function rescale(dec, s) {
  return dec.n * 10n ** BigInt(s - dec.s);
}

/** The smaller of two decimals. */
function minDecimal(a, b) {
  const s = Math.max(a.s, b.s);
  return rescale(a, s) <= rescale(b, s) ? a : b;
}

/** Round a non-negative decimal half-up to whole cents, as a BigInt count of cents. */
function toCents(dec) {
  if (dec.s <= 2) return rescale(dec, 2);
  const divisor = 10n ** BigInt(dec.s - 2);
  const cents = dec.n / divisor;
  return (dec.n % divisor) * 2n >= divisor ? cents + 1n : cents;
}

/** The Number nearest to a non-negative count of cents (never -0). */
function centsToNumber(cents) {
  return Number(`${cents}e-2`);
}

/** Describe an unknown discount type for an error message without calling user-defined toString. */
function describeType(type) {
  if (typeof type === "string") return JSON.stringify(type);
  if (type === null) return "null";
  return typeof type;
}

/**
 * Largest subtotal applyDiscount accepts: 10 trillion currency units.
 * Results are returned as Numbers. Below 2^46 (about 7.04e13) adjacent Numbers are at most 1/128 apart,
 * less than a cent, so every whole-cent amount up to this limit has its own Number and reads back as the
 * same cents. Above 2^46 adjacent cents can share one Number (99999999999999.99 and 99999999999999.98 do),
 * which would silently change the payable total by a cent.
 */
export const MAX_SUBTOTAL = 1e13;

/**
 * Apply a percentage or fixed-amount discount to a subtotal.
 * A fixed discount larger than the subtotal is capped at the subtotal, so the total never goes below 0.
 * @param {number} subtotal - cart subtotal, from 0 to MAX_SUBTOTAL inclusive
 * @param {{type: 'percent'|'fixed', value: number}} discount - e.g. an entry returned by validateDiscountCode
 * @returns {{discount: number, total: number}} the amount taken off and the new total, both rounded to 2 decimals
 * @throws {TypeError} if subtotal or value is not a finite number, discount is not an object, or type is unknown
 * @throws {RangeError} if subtotal is negative or above MAX_SUBTOTAL, a percent value is outside 0–100,
 *   or a fixed value is negative
 */
export function applyDiscount(subtotal, discount) {
  if (typeof subtotal !== "number" || !Number.isFinite(subtotal)) {
    throw new TypeError("subtotal must be a finite number");
  }
  if (subtotal < 0) {
    throw new RangeError(`subtotal must not be negative: ${subtotal}`);
  }
  if (subtotal > MAX_SUBTOTAL) {
    throw new RangeError(`subtotal must not exceed ${MAX_SUBTOTAL}, the largest amount kept exact to the cent: ${subtotal}`);
  }
  if (discount === null || typeof discount !== "object") {
    throw new TypeError("discount must be an object with type and value");
  }
  let type;
  let value;
  try {
    ({ type, value } = discount);
  } catch (cause) {
    throw new TypeError("discount type and value could not be read", { cause });
  }
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError("discount value must be a finite number");
  }

  let raw;
  if (type === "percent") {
    if (value < 0 || value > 100) {
      throw new RangeError(`percent discount must be between 0 and 100: ${value}`);
    }
    // subtotal * value / 100, exactly: multiply the digits and add 2 to the scale.
    const s = toDecimal(subtotal);
    const v = toDecimal(value);
    raw = { n: s.n * v.n, s: s.s + v.s + 2 };
  } else if (type === "fixed") {
    if (value < 0) {
      throw new RangeError(`fixed discount must not be negative: ${value}`);
    }
    raw = toDecimal(value);
  } else {
    throw new TypeError(`Unknown discount type: ${describeType(type)}`);
  }

  // Cap the discount at the subtotal, then round it half-up to cents on its exact value.
  const sub = toDecimal(subtotal);
  const discountCents = toCents(minDecimal(raw, sub));
  // total = subtotal - discount, exact at the subtotal's scale (at least cents), floored at 0, then rounded.
  const scale = Math.max(sub.s, 2);
  const remainder = rescale(sub, scale) - discountCents * 10n ** BigInt(scale - 2);
  const totalCents = remainder > 0n ? toCents({ n: remainder, s: scale }) : 0n;
  return { discount: centsToNumber(discountCents), total: centsToNumber(totalCents) };
}
