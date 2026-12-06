// Codes are keyed by their exact spelling. Amounts are percentages or fixed cents.
export function discountAmount(subtotalCents, code, discountCodes, nowMs) {
  if (!discountCodes || !Object.hasOwn(discountCodes, code)) {
    throw new Error(`Unknown discount code: ${code}`);
  }

  const { type, amount, expiresAtMs } = discountCodes[code] ?? {};
  if (expiresAtMs !== undefined && expiresAtMs <= nowMs) {
    throw new Error(`Expired discount code: ${code}`);
  }

  if (type !== "percent" && type !== "fixed") {
    throw new Error(`Invalid discount type for code: ${code}`);
  }

  if (
    !Number.isFinite(amount) ||
    amount < 0 ||
    (type === "percent" && amount > 100) ||
    (type === "fixed" && !Number.isInteger(amount))
  ) {
    throw new Error(`Invalid discount amount for code: ${code}`);
  }

  if (type === "fixed") {
    return Math.min(subtotalCents, amount);
  }

  // Use the configured decimal digits so binary floating-point cannot round a
  // half-cent down. The additional two decimal places convert percent to a ratio.
  const [coefficient, exponent = "0"] = amount.toString().split("e");
  const [whole, fraction = ""] = coefficient.split(".");
  const numerator = BigInt(subtotalCents) * BigInt(whole + fraction);
  const denominator = 10n ** BigInt(fraction.length + 2 - Number(exponent));
  return Number((numerator + denominator / 2n) / denominator);
}
