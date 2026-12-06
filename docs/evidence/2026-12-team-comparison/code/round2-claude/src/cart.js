// Shopping cart totals.
import { roundMoney } from "./money.js";
import { applyDiscount, findDiscount } from "./discounts.js";
import { calculateTax } from "./tax.js";

export function subtotal(items) {
  return items.reduce((s, i) => s + i.price * i.qty, 0);
}

/**
 * Full cart total: subtotal -> discount -> tax (tax is charged on the discounted subtotal).
 * @param {{ price: number, qty: number }[]} items
 * @param {{
 *   code?: string | null,
 *   region: string,
 *   now?: Date | string | number,
 *   codes?: Record<string, object>,
 *   rates?: Record<string, number>,
 * }} options
 *   code: discount code (undefined or null means no discount); region: tax region;
 *   now/codes: passed to findDiscount; rates: passed to the tax lookup
 * @returns {{ subtotal: number, discount: number, discountedSubtotal: number, tax: number, total: number }}
 *   all amounts rounded to 2 decimals; discount + discountedSubtotal === subtotal
 * @throws {DiscountError} UNKNOWN_CODE / EXPIRED_CODE / INVALID_DISCOUNT from the discount module
 * @throws {TaxError} UNKNOWN_REGION for a missing, empty or unknown region
 * @throws {TypeError} for an invalid subtotal (bad items), invalid `now` or invalid `rates`
 */
export function cartTotal(items, { code, region, now, codes, rates } = {}) {
  const base = roundMoney(subtotal(items));

  let definition = null;
  if (code !== undefined && code !== null) {
    const lookup = {};
    if (now !== undefined) lookup.now = now;
    if (codes !== undefined) lookup.codes = codes;
    definition = findDiscount(code, lookup);
  }
  const { discount, discountedSubtotal } = applyDiscount(base, definition);

  const tax = calculateTax(discountedSubtotal, region, rates === undefined ? {} : { rates });
  return {
    subtotal: base,
    discount,
    discountedSubtotal,
    tax,
    total: roundMoney(discountedSubtotal + tax),
  };
}
