// Rates are integer basis points keyed by uppercase region identifier.
export function calculateTax(taxableCents, region, rates = {}) {
  if (!Number.isSafeInteger(taxableCents) || taxableCents < 0) {
    throw new RangeError("Taxable amount must be a nonnegative safe integer in cents");
  }

  if (region === undefined) {
    return 0;
  }

  const key = typeof region === "string" ? region.trim().toUpperCase() : "";
  if (key === "" || !Object.hasOwn(rates, key)) {
    throw Object.assign(new Error("Unknown tax region"), { code: "UNKNOWN_REGION" });
  }

  const rate = rates[key];
  if (!Number.isInteger(rate) || rate < 0 || rate > 10_000) {
    throw new RangeError(`Invalid tax rate for region ${key}`);
  }

  // Keep the product exact even when the taxable amount is near MAX_SAFE_INTEGER.
  return Number((BigInt(taxableCents) * BigInt(rate) + 5_000n) / 10_000n);
}
