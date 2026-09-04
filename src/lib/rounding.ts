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
 * The difference between the rounded payable and the raw total.
 * Positive = customer pays more, negative = customer pays less.
 */
export function roundingAdjustment(rawTotal: number, settings: RoundingSettings): number {
  return roundTotal(rawTotal, settings) - Math.round(rawTotal);
}
