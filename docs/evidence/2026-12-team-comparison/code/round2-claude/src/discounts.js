// Discount code catalog, lookup/validation, and applying a discount to a subtotal.
//
// A code definition is { type: 'percent' | 'fixed', value: number, expiresAt?: ISO string }.
// Codes match ignoring case and surrounding whitespace. A code is expired when
// `now` is at or after `expiresAt` (inclusive cutoff); no `expiresAt` means it never expires.

import { roundMoney } from "./money.js";

export class DiscountError extends Error {
  /**
   * @param {'UNKNOWN_CODE' | 'EXPIRED_CODE' | 'INVALID_DISCOUNT'} code machine-readable reason
   * @param {string} message human-readable description
   */
  constructor(code, message) {
    super(message);
    this.name = "DiscountError";
    this.code = code;
  }
}

// Static default catalog. Keys are stored in normalized (upper-case, trimmed) form.
export const DISCOUNT_CODES = Object.freeze({
  WELCOME10: Object.freeze({ type: "percent", value: 10 }),
  SAVE5: Object.freeze({ type: "fixed", value: 5 }),
  SUMMER20: Object.freeze({ type: "percent", value: 20, expiresAt: "2026-09-01T00:00:00Z" }),
});

/** Normalizes user input to the catalog key form, or returns null if it is not a usable code. */
export function normalizeCode(code) {
  if (typeof code !== "string") return null;
  const trimmed = code.trim();
  return trimmed === "" ? null : trimmed.toUpperCase();
}

function toTime(now) {
  const t = now instanceof Date ? now.getTime() : typeof now === "number" ? now : Date.parse(now);
  if (!Number.isFinite(t)) throw new TypeError(`Invalid "now": ${String(now)}`);
  return t;
}

/**
 * Looks up and validates a discount code.
 * @param {unknown} code the code the user entered
 * @param {{ now?: Date | string | number, codes?: Record<string, object> }} [options]
 *   now: current time (defaults to the real clock); codes: catalog (defaults to DISCOUNT_CODES)
 * @returns {{ type: 'percent' | 'fixed', value: number, expiresAt?: string }} the code definition
 * @throws {DiscountError} UNKNOWN_CODE for empty, non-string or unmatched codes; EXPIRED_CODE for expired codes
 */
export function findDiscount(code, { now = new Date(), codes = DISCOUNT_CODES } = {}) {
  const key = normalizeCode(code);
  if (key === null) throw new DiscountError("UNKNOWN_CODE", "Discount code is empty or not a string");

  let definition;
  for (const k of Object.keys(codes)) {
    if (normalizeCode(k) === key) {
      definition = codes[k];
      break;
    }
  }
  if (!definition) throw new DiscountError("UNKNOWN_CODE", `Unknown discount code: ${key}`);

  if (definition.expiresAt !== undefined && definition.expiresAt !== null) {
    const expires = Date.parse(definition.expiresAt);
    // An unparseable expiry fails closed: the code is treated as expired rather than valid forever.
    if (!Number.isFinite(expires) || expires <= toTime(now)) {
      throw new DiscountError("EXPIRED_CODE", `Discount code has expired: ${key}`);
    }
  }
  return definition;
}

/**
 * Applies a discount definition to a subtotal.
 * Percent discounts take subtotal * value / 100 off; fixed discounts take value off.
 * The discount is capped at the subtotal, so the result is never negative.
 * @param {number} subtotal non-negative amount in major currency units
 * @param {{ type: 'percent' | 'fixed', value: number } | null | undefined} discount
 * @returns {{ discount: number, discountedSubtotal: number }} both rounded with roundMoney
 * @throws {TypeError} if subtotal is not a finite, non-negative number
 * @throws {DiscountError} INVALID_DISCOUNT for an unknown type, a non-finite value,
 *   a percent outside 0-100 or a negative fixed value
 */
export function applyDiscount(subtotal, discount) {
  if (typeof subtotal !== "number" || !Number.isFinite(subtotal) || subtotal < 0) {
    throw new TypeError(`applyDiscount expects a finite, non-negative subtotal, got ${String(subtotal)}`);
  }
  const base = roundMoney(subtotal);
  if (discount === null || discount === undefined) {
    return { discount: 0, discountedSubtotal: base };
  }

  const { type, value } = discount;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new DiscountError("INVALID_DISCOUNT", `Discount value must be a finite number, got ${String(value)}`);
  }

  let raw;
  if (type === "percent") {
    if (value < 0 || value > 100) {
      throw new DiscountError("INVALID_DISCOUNT", `Percent discount must be between 0 and 100, got ${value}`);
    }
    raw = (base * value) / 100;
  } else if (type === "fixed") {
    if (value < 0) {
      throw new DiscountError("INVALID_DISCOUNT", `Fixed discount must not be negative, got ${value}`);
    }
    raw = value;
  } else {
    throw new DiscountError("INVALID_DISCOUNT", `Unknown discount type: ${String(type)}`);
  }

  const amount = Math.min(roundMoney(raw), base);
  return { discount: amount, discountedSubtotal: roundMoney(base - amount) };
}
