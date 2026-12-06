// Discount code catalog and validation.
//
// Codes are matched case-insensitively with surrounding whitespace trimmed.
// expiresAt is inclusive: a code is still valid at that exact instant.
// A code without expiresAt never expires.

/**
 * Launch catalog — DEFAULT VALUES pending owner confirmation.
 * The real codes, values and expiry dates have not been decided yet; edit
 * this list to change them. Each entry:
 *   code:      unique code, stored upper-case
 *   type:      'percent' (value is 0–100) or 'fixed' (value in currency units)
 *   value:     discount amount
 *   expiresAt: optional ISO 8601 timestamp; omit for a code that never expires
 */
export const DISCOUNT_CODES = Object.freeze([
  Object.freeze({ code: "WELCOME10", type: "percent", value: 10 }),
  Object.freeze({ code: "SAVE5", type: "fixed", value: 5 }),
  Object.freeze({ code: "NEWYEAR20", type: "percent", value: 20, expiresAt: "2027-01-31T23:59:59.999Z" }),
]);

function discountError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function normalize(code) {
  return code.trim().toUpperCase();
}

/**
 * Look up and validate a discount code.
 * @param {string} code  code entered by the customer
 * @param {Date} [now]   current time (injectable for tests)
 * @param {ReadonlyArray<{code:string,type:'percent'|'fixed',value:number,expiresAt?:string}>} [catalog]
 * @returns the matching catalog entry
 * @throws Error with err.code 'UNKNOWN_CODE' or 'EXPIRED_CODE'
 */
export function validateCode(code, now = new Date(), catalog = DISCOUNT_CODES) {
  if (typeof code !== "string" || code.trim() === "") {
    throw discountError("UNKNOWN_CODE", "Discount code is missing or not a string");
  }
  const wanted = normalize(code);
  const entry = catalog.find((e) => typeof e.code === "string" && normalize(e.code) === wanted);
  if (!entry) {
    throw discountError("UNKNOWN_CODE", `Unknown discount code: ${wanted}`);
  }
  if (entry.expiresAt !== undefined) {
    const expiry = Date.parse(entry.expiresAt);
    if (Number.isNaN(expiry)) {
      throw new TypeError(`Discount code ${entry.code} has an invalid expiresAt: ${entry.expiresAt}`);
    }
    const nowMs = now instanceof Date ? now.getTime() : NaN;
    if (Number.isNaN(nowMs)) {
      throw new TypeError("now must be a valid Date");
    }
    if (nowMs > expiry) {
      throw discountError("EXPIRED_CODE", `Discount code ${entry.code} expired at ${entry.expiresAt}`);
    }
  }
  return entry;
}

/**
 * Round half-up (ties away from zero) to 2 decimals.
 * Scaling first and trimming to 15 significant digits removes binary float
 * noise, so 1.005 rounds to 1.01 instead of 1.00.
 */
export function roundMoney(amount) {
  const sign = amount < 0 ? -1 : 1;
  const shifted = Number((Math.abs(amount) * 100).toPrecision(15));
  const rounded = (sign * Math.round(shifted)) / 100;
  return rounded === 0 ? 0 : rounded; // normalise -0
}

function invalidDiscount(ErrorType, message) {
  const err = new ErrorType(message);
  err.code = "INVALID_DISCOUNT";
  return err;
}

/**
 * Apply a percent or fixed-amount discount to a subtotal.
 * The subtotal is rounded to 2 decimals first and the discount is computed
 * from that amount, so the discount never exceeds it and the result is never < 0.
 * @param {number} subtotal  non-negative amount in currency units
 * @param {{type:'percent'|'fixed', value:number}|null|undefined} discount
 *        typically the entry returned by validateCode; null/undefined = no discount
 * @returns {{discount:number, discountedSubtotal:number}}
 * @throws TypeError/RangeError with err.code 'INVALID_DISCOUNT' for a bad discount;
 *         TypeError/RangeError for a non-numeric or negative subtotal
 */
export function applyDiscount(subtotal, discount) {
  if (typeof subtotal !== "number" || !Number.isFinite(subtotal)) {
    throw new TypeError(`subtotal must be a finite number, got ${String(subtotal)}`);
  }
  if (subtotal < 0) {
    throw new RangeError(`subtotal must not be negative, got ${subtotal}`);
  }
  const base = roundMoney(subtotal);
  if (discount === null || discount === undefined) {
    return { discount: 0, discountedSubtotal: base };
  }
  if (typeof discount !== "object") {
    throw invalidDiscount(TypeError, "discount must be an object with type and value");
  }
  const { type, value } = discount;
  if (type !== "percent" && type !== "fixed") {
    throw invalidDiscount(TypeError, `unknown discount type: ${String(type)}`);
  }
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw invalidDiscount(TypeError, `discount value must be a finite number, got ${String(value)}`);
  }
  if (value < 0) {
    throw invalidDiscount(RangeError, `discount value must not be negative, got ${value}`);
  }
  let amount;
  if (type === "percent") {
    if (value > 100) {
      throw invalidDiscount(RangeError, `percent discount must be between 0 and 100, got ${value}`);
    }
    amount = roundMoney((base * value) / 100);
  } else {
    amount = roundMoney(Math.min(value, base));
  }
  return { discount: amount, discountedSubtotal: Math.max(0, roundMoney(base - amount)) };
}
