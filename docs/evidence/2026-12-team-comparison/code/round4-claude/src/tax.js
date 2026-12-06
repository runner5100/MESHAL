// Regional tax calculation.
//
// PLACEHOLDER RATES: the values below are NOT confirmed tax rates. They are
// stand-ins until the owner confirms the regions sold to and the legally
// applicable rate for each (or names a tax source/service). Edit this table
// only; calculateTax() reads it by default and accepts an injected table.
export const TAX_RATES = Object.freeze({
  US: 0.07, // placeholder, unconfirmed
  CA: 0.13, // placeholder, unconfirmed
  GB: 0.2, // placeholder, unconfirmed
  DE: 0.19, // placeholder, unconfirmed
});

function unknownRegion(region) {
  const err = new Error(`Unknown tax region: ${JSON.stringify(region)}`);
  err.code = "UNKNOWN_REGION";
  return err;
}

function invalidAmount(ErrorType, message) {
  const err = new ErrorType(message);
  err.code = "INVALID_AMOUNT";
  return err;
}

// Case-insensitive lookup over the table's own keys only, so inherited
// names such as "constructor" never match.
function lookupRate(region, rates) {
  if (typeof region !== "string" || region.trim() === "") throw unknownRegion(region);
  const wanted = region.trim().toUpperCase();
  const key = Object.keys(rates).find((k) => k.toUpperCase() === wanted);
  if (key === undefined) throw unknownRegion(region);
  const rate = rates[key];
  if (typeof rate !== "number" || !Number.isFinite(rate) || rate < 0) {
    const err = new Error(`Invalid tax rate for region ${key}: ${rate}`);
    err.code = "INVALID_RATE";
    throw err;
  }
  return rate;
}

// Half-up rounding to 2 decimals for non-negative values. toPrecision(15)
// strips binary float noise (e.g. 0.8250000000000001), and the exponent shift
// avoids x * 100 errors (e.g. 1.005 * 100 === 100.49999999999999).
export function roundHalfUp2(x) {
  const clean = Number(x.toPrecision(15));
  const [mantissa, exp] = clean.toExponential().split("e");
  const shifted = Math.round(Number(`${mantissa}e${Number(exp) + 2}`));
  // Shift back the same way; String(shifted) may itself be in exponent form.
  const [m2, e2] = shifted.toExponential().split("e");
  return Number(`${m2}e${Number(e2) - 2}`);
}

export function calculateTax(amount, region, rates = TAX_RATES) {
  if (typeof amount !== "number" || !Number.isFinite(amount)) {
    throw invalidAmount(TypeError, `Amount must be a finite number, got ${String(amount)}`);
  }
  if (amount < 0) {
    throw invalidAmount(RangeError, `Amount must not be negative, got ${amount}`);
  }
  const rate = lookupRate(region, rates);
  if (amount === 0) return 0;
  return roundHalfUp2(amount * rate);
}
