export interface Currency {
  code: string;
  name: string;
  locale: string;
}

export const CURRENCIES: Currency[] = [
  { code: 'INR', name: 'Indian rupee', locale: 'en-IN' },
  { code: 'USD', name: 'US dollar', locale: 'en-US' },
  { code: 'EUR', name: 'Euro', locale: 'en-IE' },
  { code: 'GBP', name: 'British pound', locale: 'en-GB' },
  { code: 'AED', name: 'UAE dirham', locale: 'en-AE' },
  { code: 'SGD', name: 'Singapore dollar', locale: 'en-SG' },
  { code: 'AUD', name: 'Australian dollar', locale: 'en-AU' },
  { code: 'CAD', name: 'Canadian dollar', locale: 'en-CA' },
  { code: 'JPY', name: 'Japanese yen', locale: 'ja-JP' },
];

const REGION_CURRENCY: Record<string, string> = {
  IN: 'INR',
  US: 'USD',
  GB: 'GBP',
  AE: 'AED',
  SG: 'SGD',
  AU: 'AUD',
  CA: 'CAD',
  JP: 'JPY',
  IE: 'EUR',
  DE: 'EUR',
  FR: 'EUR',
  ES: 'EUR',
  IT: 'EUR',
  NL: 'EUR',
};

/** Picks a currency from the device locale ("en-IN" -> INR). */
export function defaultCurrency(language: string | undefined): string {
  const region = language?.split('-')[1]?.toUpperCase();
  return (region && REGION_CURRENCY[region]) || 'INR';
}

/** An amount as typed into a field ("1,250", "₹ 99.5"); NaN when it is not a number. */
export function parseAmount(text: string): number {
  const value = Number(text.replace(/[,\s₹]/g, ''));
  return Number.isFinite(value) ? value : NaN;
}

function localeFor(code: string): string {
  return CURRENCIES.find((c) => c.code === code)?.locale ?? 'en-US';
}

const cache = new Map<string, Intl.NumberFormat>();

function formatter(code: string, fraction: number, compact: boolean): Intl.NumberFormat {
  const key = `${code}|${fraction}|${compact}`;
  let f = cache.get(key);
  if (!f) {
    f = new Intl.NumberFormat(localeFor(code), {
      style: 'currency',
      currency: code,
      minimumFractionDigits: compact ? 0 : fraction,
      maximumFractionDigits: compact ? 1 : fraction,
      notation: compact ? 'compact' : 'standard',
    });
    cache.set(key, f);
  }
  return f;
}

/** "₹1,430" for whole amounts, "₹99.50" otherwise. */
export function formatMoney(amount: number, code: string): string {
  const rounded = Math.round(amount * 100) / 100;
  const fraction = Number.isInteger(rounded) ? 0 : 2;
  return formatter(code, fraction, false).format(rounded);
}

/** Rounded to whole units; for totals and summaries. */
export function formatMoneyRound(amount: number, code: string): string {
  return formatter(code, 0, false).format(Math.round(amount));
}

/** "₹12K" - for chart axes only. */
export function formatMoneyCompact(amount: number, code: string): string {
  if (Math.abs(amount) < 10_000) return formatter(code, 0, false).format(Math.round(amount));
  return formatter(code, 0, true).format(amount);
}

export function currencySymbol(code: string): string {
  const parts = formatter(code, 0, false).formatToParts(0);
  return parts.find((p) => p.type === 'currency')?.value ?? code;
}
