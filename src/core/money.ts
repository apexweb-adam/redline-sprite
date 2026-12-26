const AMOUNT = /^(\()?(-)?\s*([A-Z]{3}\s|[$\u20ac\u00a3])?\s*(-)?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(\s[A-Z]{3})?\s*\)?$/;

/** Parses "$1,008.00", "USD 1,008.00" or "1,008.00 USD" to 100800. Integer cents, so totals never drift. */
export function cents(value: string): number | null {
  const m = AMOUNT.exec(value.trim());
  if (!m) return null;
  const amount = Number(m[5]!.replaceAll(',', '')) * 100 + Number((m[6] ?? '0').padEnd(2, '0'));
  return m[1] || m[2] || m[4] ? -amount : amount;
}

export const currencyOf = (value: string) => {
  const m = AMOUNT.exec(value.trim());
  const code = (m?.[3] ?? m?.[7])?.trim();
  return code && (code.length === 3 ? `${code} ` : code);
};

export const money = (value: number, currency = '$') =>
  `${value < 0 ? '-' : ''}${currency}${(Math.abs(value) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
