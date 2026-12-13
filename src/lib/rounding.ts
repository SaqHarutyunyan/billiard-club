export type RoundingMode = 'nearest' | 'up' | 'down';

export type RoundingSettings = {
  rounding_enabled: boolean;
  rounding_increment: number;
  rounding_mode: RoundingMode;
};

export const DEFAULT_ROUNDING: RoundingSettings = {
  rounding_enabled: false,
  rounding_increment: 10,
  rounding_mode: 'nearest',
};

/**
 * Apply cash rounding to a raw total.
 * Returns the rounded payable amount.
 */
export function roundTotal(rawTotal: number, settings: RoundingSettings): number {
  if (!settings.rounding_enabled || settings.rounding_increment <= 0) {
    return Math.round(rawTotal);
  }
  const inc = settings.rounding_increment;
  switch (settings.rounding_mode) {
    case 'up':
      return Math.ceil(rawTotal / inc) * inc;
    case 'down':
      return Math.floor(rawTotal / inc) * inc;
    case 'nearest':
    default:
      return Math.round(rawTotal / inc) * inc;
  }
}

/**
 * Fixed bucket rounding for billiard session costs only.
 * r = cost % 1000, base = cost - r:
 *   r 0-299 -> base; r 300-699 -> base + 500; r 700-999 -> base + 1000
 * Examples: 299->0, 300->500, 700->1000, 1299->1000, 1300->1500, 1700->2000.
 * Must mirror the SQL round_session_cost() exactly.
 */
export function roundSessionCost(cost: number): number {
  if (!Number.isFinite(cost) || cost <= 0) return 0;
  const base = Math.floor(cost / 1000) * 1000;
  const r = cost - base;
  if (r < 300) return base;
  if (r < 700) return base + 500;
  return base + 1000;
}

/**
 * The difference between the rounded payable and the raw total.
 * Positive = customer pays more, negative = customer pays less.
 */
export function roundingAdjustment(rawTotal: number, settings: RoundingSettings): number {
  return roundTotal(rawTotal, settings) - Math.round(rawTotal);
}
