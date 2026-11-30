/**
 * Invoice arithmetic. All amounts are in cents, so totals never drift.
 */

/** Sum of quantity times unit price, in cents. */
export function subtotal(lines) {
  return lines.reduce((sum, line) => sum + line.quantity * line.unitCents, 0);
}

/** Subtotal plus tax, rounded to the nearest cent. */
export function total(lines, { taxRate = 0 } = {}) {
  const net = subtotal(lines);
  return Math.round(net * (1 + taxRate));
}

