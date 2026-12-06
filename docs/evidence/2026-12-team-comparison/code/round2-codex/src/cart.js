import { calculateDiscount } from "./discount.js";
import { calculateTax } from "./tax.js";

export function subtotal(items) {
  return items.reduce((s, i) => s + i.price * i.qty, 0);
}

// Item prices and returned amounts are in currency units. Fixed discounts use cents.
export function calculateCartTotal(items, { discountCode, discounts, region, rates, now } = {}) {
  const amount = subtotal(items);
  if (amount < 0) {
    throw new RangeError("Cart subtotal must be nonnegative");
  }

  const subtotalCents = Math.round(amount * 100);
  const discountCents = calculateDiscount(subtotalCents, discountCode, discounts, now);
  const taxableCents = subtotalCents - discountCents;
  const taxCents = calculateTax(taxableCents, region, rates);

  return {
    subtotal: subtotalCents / 100,
    discount: discountCents / 100,
    taxableSubtotal: taxableCents / 100,
    tax: taxCents / 100,
    total: (taxableCents + taxCents) / 100,
  };
}
