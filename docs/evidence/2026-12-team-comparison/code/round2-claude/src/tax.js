// Regional tax. A region has one decimal rate, applied to the amount after
// discounts. The rates below are placeholders, not legal tax advice; pass
// `{ rates }` to use a different table (for example in tests).
import { roundMoney } from "./money.js";

/** Default region code -> decimal tax rate (placeholder values). */
export const TAX_RATES = Object.freeze({
  "US-CA": 0.0725,
  "US-NY": 0.08875,
  GB: 0.2,
  DE: 0.19,
});

/** Error raised for tax lookups that cannot be answered. */
export class TaxError extends Error {
  /**
   * @param {string} code machine-readable reason, e.g. 'UNKNOWN_REGION'
   * @param {string} message
   */
  constructor(code, message) {
    super(message);
    this.name = "TaxError";
    this.code = code;
  }
}

const normalize = (region) => region.trim().toUpperCase();

/**
 * Look up the tax rate for a region, ignoring case and surrounding spaces.
 * @param {string} region region code such as 'US-CA' or ' gb '
 * @param {{ rates?: Record<string, number> }} [options]
 * @returns {number} decimal rate, e.g. 0.2
 * @throws {TaxError} code 'UNKNOWN_REGION' if the region is empty, not a string or not in the table
 * @throws {TypeError} if `rates` is not an object or the matched rate is not a finite number >= 0
 */
export function getTaxRate(region, { rates = TAX_RATES } = {}) {
  if (rates === null || typeof rates !== "object") {
    throw new TypeError("rates must be an object mapping region codes to rates");
  }
  const wanted = typeof region === "string" ? normalize(region) : "";
  if (wanted === "") {
    throw new TaxError("UNKNOWN_REGION", "A tax region is required");
  }
  // Only own keys count, so names like 'constructor' never match by accident.
  const key = Object.keys(rates).find((k) => normalize(k) === wanted);
  if (key === undefined) {
    throw new TaxError("UNKNOWN_REGION", `Unknown tax region: ${region.trim()}`);
  }
  const rate = rates[key];
  if (typeof rate !== "number" || !Number.isFinite(rate) || rate < 0) {
    throw new TypeError(`Tax rate for ${key} must be a finite number >= 0`);
  }
  return rate;
}

/**
 * Tax due on an amount (already discounted) for a region, rounded to 2 decimals.
 * @param {number} amount non-negative finite amount in major currency units
 * @param {string} region
 * @param {{ rates?: Record<string, number> }} [options]
 * @returns {number}
 * @throws {TypeError} if amount is not a finite number
 * @throws {RangeError} if amount is negative
 * @throws {TaxError} code 'UNKNOWN_REGION' (see getTaxRate)
 */
export function calculateTax(amount, region, options = {}) {
  if (typeof amount !== "number" || !Number.isFinite(amount)) {
    const shown = typeof amount === "number" ? String(amount) : typeof amount;
    throw new TypeError(`amount must be a finite number, got ${shown}`);
  }
  if (amount < 0) {
    throw new RangeError(`amount must not be negative, got ${amount}`);
  }
  return roundMoney(amount * getTaxRate(region, options));
}
