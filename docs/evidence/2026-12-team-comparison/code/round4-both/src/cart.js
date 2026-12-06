// Shopping cart totals.
import { findCode } from "./codes.js";
import { applyDiscount, DISCOUNT_TYPES, roundMoney } from "./discounts.js";
import { calculateTax, toDecimal } from "./tax.js";

export function subtotal(items) {
  return items.reduce((s, i) => s + i.price * i.qty, 0);
}

export function cartTotal(items, { code, region, now, catalog, rates } = {}) {
  const cartSubtotal = roundMoney(subtotal(items));
  const definition = code === undefined
    ? { type: DISCOUNT_TYPES.FIXED, value: 0 }
    : findCode(code, { now, catalog });
  const { discount, discounted: taxable } = applyDiscount(cartSubtotal, definition);
  const tax = calculateTax(taxable, region, { rates });

  // Add the rounded amounts in integer cents before converting back to Number.
  const taxableDecimal = toDecimal(taxable);
  const taxDecimal = toDecimal(tax);
  const cents = taxableDecimal.digits * 10n ** BigInt(2 - taxableDecimal.scale)
    + taxDecimal.digits * 10n ** BigInt(2 - taxDecimal.scale);
  const total = Number(`${cents}e-2`);

  return { subtotal: cartSubtotal, discount, taxable, tax, total };
}
