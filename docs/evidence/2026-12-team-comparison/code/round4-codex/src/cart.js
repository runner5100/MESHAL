// Shopping cart totals.
import { discountAmount } from "./discounts.js";
import { taxAmount } from "./tax.js";

export function subtotal(items) {
  return items.reduce((s, i) => s + i.price * i.qty, 0);
}

function decimalParts(value) {
  const [coefficient, exponent = "0"] = value.toString().split("e");
  const [whole, fraction = ""] = coefficient.split(".");
  return [BigInt(whole + fraction), fraction.length - Number(exponent)];
}

function subtotalInCents(items) {
  let amount = 0n;
  let scale = 2;

  // Sum the exact decimal line amounts before rounding the cart subtotal.
  for (const { price, qty } of items) {
    const [priceAmount, priceScale] = decimalParts(price);
    const [quantity, quantityScale] = decimalParts(qty);
    const lineScale = priceScale + quantityScale;
    const commonScale = Math.max(scale, lineScale);
    amount = amount * 10n ** BigInt(commonScale - scale)
      + priceAmount * quantity * 10n ** BigInt(commonScale - lineScale);
    scale = commonScale;
  }

  const divisor = 10n ** BigInt(scale - 2);
  const half = divisor / 2n;
  return Number((amount + (amount < 0n ? -half : half)) / divisor);
}

// Item prices and returned totals are in currency units. Fixed discount
// amounts are configured in cents, and percentage discounts and rates use 0–100.
export function calculateTotals(items, {
  code,
  region,
  discountCodes,
  taxRates,
  nowMs = Date.now(),
} = {}) {
  const subtotalCents = subtotalInCents(items);
  const discountCents = code === undefined
    ? 0
    : discountAmount(subtotalCents, code, discountCodes, nowMs);
  const taxableCents = subtotalCents - discountCents;
  const taxCents = region === undefined
    ? 0
    : taxAmount(taxableCents, region, taxRates ?? {});

  return {
    subtotal: subtotalCents / 100,
    discount: discountCents / 100,
    tax: taxCents / 100,
    total: (taxableCents + taxCents) / 100,
  };
}
