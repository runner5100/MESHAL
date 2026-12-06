function discountError(code, message) {
  return Object.assign(new Error(message), { code });
}

// Definitions are keyed by normalized code and may include expiresAt in epoch milliseconds.
// Percentage definitions use basisPoints. Fixed definitions use cents.
export function calculateDiscount(subtotalCents, code, discounts = {}, now = Date.now()) {
  if (!Number.isSafeInteger(subtotalCents) || subtotalCents < 0) {
    throw new RangeError("Subtotal must be a nonnegative safe integer in cents");
  }

  if (code === undefined) return 0;

  const normalizedCode = typeof code === "string" ? code.trim().toUpperCase() : "";
  if (!normalizedCode || !Object.hasOwn(discounts, normalizedCode)) {
    throw discountError("UNKNOWN_DISCOUNT_CODE", "Unknown discount code");
  }

  const definition = discounts[normalizedCode];
  if (!definition || typeof definition !== "object" || Array.isArray(definition)) {
    throw discountError("INVALID_DISCOUNT_DEFINITION", "Invalid discount definition");
  }

  const { type, basisPoints, cents, expiresAt } = definition;
  const value = type === "percentage" ? basisPoints : cents;
  if (
    (type !== "percentage" && type !== "fixed") ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    (type === "percentage" && value > 10_000) ||
    (expiresAt !== undefined && !Number.isSafeInteger(expiresAt))
  ) {
    throw discountError("INVALID_DISCOUNT_DEFINITION", "Invalid discount definition");
  }

  if (expiresAt !== undefined && now >= expiresAt) {
    throw discountError("EXPIRED_DISCOUNT_CODE", "Discount code has expired");
  }

  if (type === "fixed") return Math.min(value, subtotalCents);

  // Keep the product exact even when the subtotal is near MAX_SAFE_INTEGER.
  return Number((BigInt(subtotalCents) * BigInt(value) + 5_000n) / 10_000n);
}
