/**
 * @file shipping-pricing.service.ts
 * @layer Application › Services
 *
 * Centralized, server-authoritative shipping pricing engine.
 * All monetary comparisons and calculations use integer paise (1 INR = 100 paise)
 * to eliminate floating-point rounding drift.
 *
 * Business Rule (consistent with Store Settings & storefront preview):
 *   - Eligible subtotal = net merchandise subtotal after product & coupon discounts (>= 0).
 *   - Explicit Shipping Modes:
 *       1) FREE_ALL: shipping is always ₹0 (FREE_ALL_ORDERS).
 *       2) FLAT_FEE: charges standardShippingFee on every order (FLAT_FEE_APPLIED, or ZERO_FEE_CONFIGURED if fee <= 0).
 *       3) FREE_ABOVE_THRESHOLD: ₹0 when eligibleSubtotal >= freeShippingThreshold (or threshold/fee <= 0), else standardShippingFee.
 *   - Backward compatibility for legacy store_config without shippingMode:
 *       - freeShippingThreshold > 0 && standardShippingFee > 0 -> FREE_ABOVE_THRESHOLD
 *       - otherwise -> FREE_ALL (preserves legacy freeShippingThreshold = 0 free shipping behavior)
 */

import { ValidationError } from '@core/domain/errors/validation.error';

export const MAX_FREE_SHIPPING_THRESHOLD_INR = 1_000_000;
export const MAX_STANDARD_SHIPPING_FEE_INR = 50_000;

export const SHIPPING_MODES = ['FREE_ALL', 'FREE_ABOVE_THRESHOLD', 'FLAT_FEE'] as const;
export type ShippingMode = (typeof SHIPPING_MODES)[number];

export interface ShippingConfig {
  shippingMode?: ShippingMode;
  freeShippingThreshold: number;
  standardShippingFee: number;
}

export type ShippingRuleApplied =
  | 'FREE_ALL_ORDERS'
  | 'FLAT_FEE_APPLIED'
  | 'FREE_THRESHOLD_MET'
  | 'STANDARD_FEE_APPLIED'
  | 'ZERO_FEE_CONFIGURED'
  | 'THRESHOLD_DISABLED';

export interface ShippingCalculationResult {
  shippingMode: ShippingMode;
  eligibleSubtotal: number;
  eligibleSubtotalPaise: number;
  shippingCharge: number;
  shippingChargePaise: number;
  freeShippingThreshold: number;
  standardShippingFee: number;
  isFreeShipping: boolean;
  remainingForFreeShipping: number;
  rule: ShippingRuleApplied;
}

export function toPaise(amountInr: number): number {
  if (!Number.isFinite(amountInr)) {
    throw new ValidationError('Monetary amount must be a finite number');
  }
  return Math.round(amountInr * 100);
}

export function fromPaise(amountPaise: number): number {
  if (!Number.isFinite(amountPaise)) {
    throw new ValidationError('Monetary amount in paise must be a finite number');
  }
  return Number((amountPaise / 100).toFixed(2));
}

export function resolveShippingMode(raw?: Partial<ShippingConfig> | null): ShippingMode {
  if (raw?.shippingMode !== undefined) {
    if (!SHIPPING_MODES.includes(raw.shippingMode)) {
      throw new ValidationError(
        `Invalid shippingMode: must be one of ${SHIPPING_MODES.join(', ')}`
      );
    }
    return raw.shippingMode;
  }
  const threshold = raw?.freeShippingThreshold ?? 0;
  const fee = raw?.standardShippingFee ?? 0;
  if (threshold > 0 && fee > 0) {
    return 'FREE_ABOVE_THRESHOLD';
  }
  return 'FREE_ALL';
}

export function normalizeShippingConfig(raw?: Partial<ShippingConfig> | null): Required<ShippingConfig> {
  const threshold = raw?.freeShippingThreshold ?? 0;
  const fee = raw?.standardShippingFee ?? 0;

  if (
    typeof threshold !== 'number' ||
    !Number.isFinite(threshold) ||
    threshold < 0 ||
    threshold > MAX_FREE_SHIPPING_THRESHOLD_INR
  ) {
    throw new ValidationError(
      `Invalid freeShippingThreshold: must be between 0 and ${MAX_FREE_SHIPPING_THRESHOLD_INR}`
    );
  }

  if (
    typeof fee !== 'number' ||
    !Number.isFinite(fee) ||
    fee < 0 ||
    fee > MAX_STANDARD_SHIPPING_FEE_INR
  ) {
    throw new ValidationError(
      `Invalid standardShippingFee: must be between 0 and ${MAX_STANDARD_SHIPPING_FEE_INR}`
    );
  }

  const shippingMode = resolveShippingMode(raw);

  return {
    shippingMode,
    freeShippingThreshold: fromPaise(toPaise(threshold)),
    standardShippingFee: fromPaise(toPaise(fee)),
  };
}

export function calculateShippingCharge(
  eligibleSubtotal: number,
  rawConfig?: Partial<ShippingConfig> | null
): ShippingCalculationResult {
  if (typeof eligibleSubtotal !== 'number' || !Number.isFinite(eligibleSubtotal) || eligibleSubtotal < 0) {
    throw new ValidationError('Eligible subtotal must be a finite non-negative number');
  }

  const config = normalizeShippingConfig(rawConfig);
  const subtotalPaise = toPaise(eligibleSubtotal);
  const thresholdPaise = toPaise(config.freeShippingThreshold);
  const feePaise = toPaise(config.standardShippingFee);

  if (config.shippingMode === 'FREE_ALL') {
    return {
      shippingMode: config.shippingMode,
      eligibleSubtotal: fromPaise(subtotalPaise),
      eligibleSubtotalPaise: subtotalPaise,
      shippingCharge: 0,
      shippingChargePaise: 0,
      freeShippingThreshold: config.freeShippingThreshold,
      standardShippingFee: config.standardShippingFee,
      isFreeShipping: true,
      remainingForFreeShipping: 0,
      rule: 'FREE_ALL_ORDERS',
    };
  }

  if (feePaise <= 0) {
    return {
      shippingMode: config.shippingMode,
      eligibleSubtotal: fromPaise(subtotalPaise),
      eligibleSubtotalPaise: subtotalPaise,
      shippingCharge: 0,
      shippingChargePaise: 0,
      freeShippingThreshold: config.freeShippingThreshold,
      standardShippingFee: config.standardShippingFee,
      isFreeShipping: true,
      remainingForFreeShipping: 0,
      rule: 'ZERO_FEE_CONFIGURED',
    };
  }

  if (config.shippingMode === 'FLAT_FEE') {
    return {
      shippingMode: config.shippingMode,
      eligibleSubtotal: fromPaise(subtotalPaise),
      eligibleSubtotalPaise: subtotalPaise,
      shippingCharge: fromPaise(feePaise),
      shippingChargePaise: feePaise,
      freeShippingThreshold: config.freeShippingThreshold,
      standardShippingFee: config.standardShippingFee,
      isFreeShipping: false,
      remainingForFreeShipping: 0,
      rule: 'FLAT_FEE_APPLIED',
    };
  }

  if (thresholdPaise <= 0) {
    return {
      shippingMode: config.shippingMode,
      eligibleSubtotal: fromPaise(subtotalPaise),
      eligibleSubtotalPaise: subtotalPaise,
      shippingCharge: 0,
      shippingChargePaise: 0,
      freeShippingThreshold: config.freeShippingThreshold,
      standardShippingFee: config.standardShippingFee,
      isFreeShipping: true,
      remainingForFreeShipping: 0,
      rule: 'THRESHOLD_DISABLED',
    };
  }

  if (subtotalPaise >= thresholdPaise) {
    return {
      shippingMode: config.shippingMode,
      eligibleSubtotal: fromPaise(subtotalPaise),
      eligibleSubtotalPaise: subtotalPaise,
      shippingCharge: 0,
      shippingChargePaise: 0,
      freeShippingThreshold: config.freeShippingThreshold,
      standardShippingFee: config.standardShippingFee,
      isFreeShipping: true,
      remainingForFreeShipping: 0,
      rule: 'FREE_THRESHOLD_MET',
    };
  }

  const remainingPaise = Math.max(0, thresholdPaise - subtotalPaise);
  return {
    shippingMode: config.shippingMode,
    eligibleSubtotal: fromPaise(subtotalPaise),
    eligibleSubtotalPaise: subtotalPaise,
    shippingCharge: fromPaise(feePaise),
    shippingChargePaise: feePaise,
    freeShippingThreshold: config.freeShippingThreshold,
    standardShippingFee: config.standardShippingFee,
    isFreeShipping: false,
    remainingForFreeShipping: fromPaise(remainingPaise),
    rule: 'STANDARD_FEE_APPLIED',
  };
}
