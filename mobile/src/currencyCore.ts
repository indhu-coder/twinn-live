/**
 * Regional currency estimates. INR is the canonical auction
 * currency: every bid, order and settlement is in ₹. Other
 * currencies are display estimates only, converted with the
 * static approximate rates below (no live FX feed, works offline).
 */
export const RATES_DATE = "17 Dec 2026";

export type CurrencyCode =
  | "INR" | "USD" | "EUR" | "GBP" | "AED" | "SGD" | "AUD" | "JPY";

export type CurrencyInfo = {
  code: CurrencyCode;
  label: string;
  locale: string;
  /** Approximate ₹ per 1 unit of this currency. */
  inrPerUnit: number;
};

export const CURRENCIES: CurrencyInfo[] = [
  { code: "INR", label: "Indian Rupee", locale: "en-IN", inrPerUnit: 1 },
  { code: "USD", label: "US Dollar", locale: "en-US", inrPerUnit: 89 },
  { code: "EUR", label: "Euro", locale: "de-DE", inrPerUnit: 103 },
  { code: "GBP", label: "British Pound", locale: "en-GB", inrPerUnit: 118 },
  { code: "AED", label: "UAE Dirham", locale: "en-AE", inrPerUnit: 24.2 },
  // en-US locale on purpose: en-SG/en-AU render a bare "$", which is
  // indistinguishable from USD in an estimate line. en-US renders
  // "SGD 12.36" and "A$12.36", so the currency is never ambiguous.
  { code: "SGD", label: "Singapore Dollar", locale: "en-US", inrPerUnit: 69 },
  { code: "AUD", label: "Australian Dollar", locale: "en-US", inrPerUnit: 58 },
  { code: "JPY", label: "Japanese Yen", locale: "ja-JP", inrPerUnit: 0.57 },
];

export function currencyInfo(code: string): CurrencyInfo {
  return CURRENCIES.find((c) => c.code === code) ?? CURRENCIES[0];
}

export function isCurrencyCode(value: string): value is CurrencyCode {
  return CURRENCIES.some((c) => c.code === value);
}

/** Format an amount already expressed in `code` units. */
export function formatInCurrency(amount: number, code: CurrencyCode): string {
  const info = currencyInfo(code);
  try {
    return new Intl.NumberFormat(info.locale, {
      style: "currency",
      currency: code,
    }).format(amount);
  } catch {
    return `${code} ${amount.toFixed(code === "JPY" ? 0 : 2)}`;
  }
}

/** ₹ amount -> estimate string in selected currency, e.g. "≈ $12.36". */
export function estimateLabel(inrAmount: number, code: CurrencyCode): string | null {
  if (code === "INR" || !Number.isFinite(inrAmount)) return null;
  const info = currencyInfo(code);
  return `≈ ${formatInCurrency(inrAmount / info.inrPerUnit, code)}`;
}

/** Minor-unit decimal places: JPY has none, everything else has 2. */
export function currencyDecimals(code: CurrencyCode): number {
  return code === "JPY" ? 0 : 2;
}

/**
 * Round an entered amount to the currency's minor unit, so the
 * amount converted is exactly the amount displayed back (typing
 * ¥1930.5 or $12.999 must not convert a different value than shown).
 */
export function quantizeAmount(amount: number, code: CurrencyCode): number {
  const factor = 10 ** currencyDecimals(code);
  return Math.round(amount * factor) / factor;
}

/**
 * Smallest amount in `code` that reaches the ₹ next minimum,
 * rounded UP to the minor unit. Used for the custom-bid placeholder
 * ("$12.36 or more"): rounding to nearest instead put the suggested
 * amount below the minimum for SGD/GBP and a full increment above
 * it for USD/EUR/AUD/JPY.
 */
export function minimumInCurrency(
  nextMinimumCents: number,
  code: CurrencyCode,
): number {
  const info = currencyInfo(code);
  const factor = 10 ** currencyDecimals(code);
  return Math.ceil((nextMinimumCents / 100 / info.inrPerUnit) * factor) / factor;
}

/**
 * Convert a custom bid entered in the selected currency back to
 * INR cents, rounded UP to a whole increment step above the next
 * minimum. An amount that lands within ₹2 of the minimum (the
 * rounding residue of typing the suggested foreign minimum, e.g.
 * $12.36 for a ₹1,100 minimum) snaps to the minimum instead of
 * jumping a whole increment or failing as too low. Amounts further
 * below the minimum return their converted value (< minimum) so
 * the caller can show a truthful below-minimum message; they must
 * never be submitted.
 */
export function customBidToInrCents(
  enteredAmount: number,
  code: CurrencyCode,
  nextMinimumCents: number,
  incrementCents: number,
): number {
  const info = currencyInfo(code);
  const rawCents = quantizeAmount(enteredAmount, code) * info.inrPerUnit * 100;
  if (!Number.isFinite(rawCents) || rawCents <= 0) return NaN;
  const step = incrementCents > 0 ? incrementCents : 100;
  const snapCents = code === "INR" ? 0 : 200;
  if (Math.abs(rawCents - nextMinimumCents) <= snapCents) {
    return nextMinimumCents;
  }
  if (rawCents < nextMinimumCents) return Math.round(rawCents);
  const stepsAbove = Math.ceil((rawCents - nextMinimumCents) / step - 1e-9);
  return nextMinimumCents + stepsAbove * step;
}

/** Suggest a currency from a BCP-47 locale tag, e.g. "en-AE" -> AED. */
export function currencyForLocale(locale: string): CurrencyCode {
  const region = (locale.split("-")[1] ?? "").toUpperCase();
  const byRegion: Record<string, CurrencyCode> = {
    IN: "INR", US: "USD", GB: "GBP", AE: "AED",
    SG: "SGD", AU: "AUD", JP: "JPY",
    DE: "EUR", FR: "EUR", ES: "EUR", IT: "EUR", NL: "EUR",
    IE: "EUR", PT: "EUR", AT: "EUR", BE: "EUR", FI: "EUR",
  };
  return byRegion[region] ?? "INR";
}
