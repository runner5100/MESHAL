export function taxAmount(taxableCents, region, taxRates) {
  if (!Object.hasOwn(taxRates, region)) {
    throw new Error(`Unknown tax region: ${region}`);
  }

  const rate = taxRates[region];
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
    throw new RangeError(`Invalid tax rate for region: ${region}`);
  }

  // Use the rate's decimal representation to keep half-cent ties exact.
  const [mantissa, exponent = "0"] = rate.toString().split("e");
  const [whole, fraction = ""] = mantissa.split(".");
  const numerator = BigInt(taxableCents) * BigInt(whole + fraction);
  const denominator = 10n ** BigInt(2 + fraction.length - Number(exponent));
  const half = denominator / 2n;
  return Number((numerator + (numerator < 0n ? -half : half)) / denominator);
}
