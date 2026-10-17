/**
 * Annual `amount` in `currency` as rounded annual USD, or null when either
 * is missing or the currency has no rate ({@link usdConverter}).
 */
export type UsdConversion = (
  amount: number | null | undefined,
  currency: string | null | undefined,
) => number | null;

/**
 * The conversion at `usdPerUnit` (what one unit of each currency, by
 * uppercase ISO code, is worth in USD): USD amounts are returned as they
 * are, rounded; a currency without a rate (none loaded yet, or unknown)
 * gives null. Not capped: an implausible result is for the caller to drop
 * (`isPlausibleUsd`). Pure, so the board index job converts with the
 * stored rates without `ExchangeRatesService` and its timers.
 */
export function usdConverter(
  usdPerUnit: ReadonlyMap<string, number>,
): UsdConversion {
  return (amount, currency) => {
    if (typeof amount !== 'number' || !Number.isFinite(amount)) {
      return null;
    }
    const code = currency?.trim().toUpperCase();
    const rate = code ? usdPerUnit.get(code) : undefined;
    if (rate === undefined) {
      return null;
    }
    return code === 'USD' ? Math.round(amount) : Math.round(amount * rate);
  };
}
