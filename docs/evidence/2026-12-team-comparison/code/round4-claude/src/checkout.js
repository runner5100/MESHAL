// Cart total pipeline: subtotal -> discount -> tax.
//
// Tax is charged on the discounted subtotal, never on the raw subtotal.
// Money stays in decimal currency units; rounding to 2 decimals (half-up)
// happens at the discount step, the tax step and on the final total.
import { subtotal as cartSubtotal } from "./cart.js";
import { DISCOUNT_CODES, applyDiscount, roundMoney, validateCode } from "./discounts.js";
import { TAX_RATES, calculateTax } from "./tax.js";

// undefined, null or a whitespace-only string means "no code entered".
function hasCode(code) {
  if (code === undefined || code === null) return false;
  return !(typeof code === "string" && code.trim() === "");
}

/**
 * Compute the full cart total.
 * @param {Array<{price:number, qty:number}>} items
 * @param {object} options
 * @param {string} [options.code]    discount code entered by the customer (optional)
 * @param {string} options.region    tax region code, e.g. "US"
 * @param {Date}   [options.now]     current time, injectable for tests
 * @param {ReadonlyArray<object>} [options.catalog]  discount catalog (defaults to DISCOUNT_CODES)
 * @param {Record<string, number>} [options.rates]   tax rate table (defaults to TAX_RATES)
 * @returns {{subtotal:number, discount:number, discountedSubtotal:number, tax:number, total:number}}
 * @throws Error with err.code 'UNKNOWN_CODE', 'EXPIRED_CODE' or 'UNKNOWN_REGION'
 */
export function cartTotal(items, { code, region, now = new Date(), catalog = DISCOUNT_CODES, rates = TAX_RATES } = {}) {
  if (!Array.isArray(items)) {
    throw new TypeError("items must be an array");
  }
  const raw = cartSubtotal(items);
  const entry = hasCode(code) ? validateCode(code, now, catalog) : null;
  const { discount, discountedSubtotal } = applyDiscount(raw, entry);
  const tax = calculateTax(discountedSubtotal, region, rates);
  return {
    subtotal: roundMoney(raw),
    discount,
    discountedSubtotal,
    tax,
    total: roundMoney(discountedSubtotal + tax),
  };
}
