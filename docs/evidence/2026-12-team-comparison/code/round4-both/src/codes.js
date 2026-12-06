/**
 * @typedef {Readonly<{code: string, type: "percent" | "fixed", value: number, expiresAt: string | null}>} DiscountDefinition
 */

const EXPIRY_TIMESTAMP = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

// Default codes and amounts pending launch catalog approval.
/** @type {readonly DiscountDefinition[]} */
export const CODES = Object.freeze([
  Object.freeze({ code: "SAVE10", type: "percent", value: 10, expiresAt: null }),
  Object.freeze({ code: "TAKE5", type: "fixed", value: 5, expiresAt: null }),
]);

export default CODES;

export class DiscountError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "DiscountError";
    this.code = code;
  }
}

/**
 * Returns the catalog definition for a code, including at its exact expiry instant.
 * Expiry timestamps require seconds and a UTC designator or numeric offset.
 * Fractional seconds can have up to three digits.
 * @param {unknown} input
 * @param {{now?: Date | string | number, catalog?: readonly DiscountDefinition[]}} [options]
 * @returns {DiscountDefinition}
 * @throws {DiscountError} If the code is unknown or expired.
 * @throws {TypeError} If the current time or the matching code's expiry is invalid.
 */
export function findCode(input, { now = new Date(), catalog = CODES } = {}) {
  const normalized = typeof input === "string" ? input.trim().toUpperCase() : "";
  if (!normalized) {
    throw new DiscountError("UNKNOWN_CODE", "Unknown discount code");
  }

  const discount = catalog.find(({ code }) => code.trim().toUpperCase() === normalized);
  if (!discount) {
    throw new DiscountError("UNKNOWN_CODE", "Unknown discount code");
  }

  const currentTime = new Date(now).getTime();
  if (!Number.isFinite(currentTime)) {
    throw new TypeError("Current time must be a valid date");
  }

  const { expiresAt } = discount;
  if (expiresAt === null) {
    return discount;
  }

  const timestamp = typeof expiresAt === "string" ? EXPIRY_TIMESTAMP.exec(expiresAt) : null;
  const expiryTime = timestamp ? Date.parse(expiresAt) : NaN;
  if (!Number.isFinite(expiryTime) || new Date(timestamp[1]).toISOString().slice(0, 10) !== timestamp[1]) {
    throw new TypeError("Discount code expiresAt must be an ISO timestamp with a time zone or null");
  }
  if (expiryTime < currentTime) {
    throw new DiscountError("EXPIRED_CODE", "Discount code has expired");
  }

  return discount;
}
