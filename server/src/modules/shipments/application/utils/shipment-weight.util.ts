/**
 * @file shipment-weight.util.ts
 * @layer Application › Utils
 * @description Shared parcel weight calculator for courier APIs (Shiprocket expects kg,
 * whereas product variants store weight in grams).
 */

import mongoose from 'mongoose';
import { ProductVariantModel } from '../../../products/infrastructure/models/product-variant.model';

export interface WeightItemInput {
  variantId?: string | null;
  quantity?: number;
  weight?: number | null;
}

export interface WeightCalculationOptions {
  defaultItemWeightGrams?: number;
  minWeightKg?: number;
  defaultTotalWeightKg?: number;
}

const DEFAULT_ITEM_WEIGHT_GRAMS = 500;
const DEFAULT_MIN_WEIGHT_KG = 0.2;
const DEFAULT_TOTAL_WEIGHT_KG = 0.5;

/**
 * Computes total parcel weight in kilograms from order items (weights stored in grams).
 */
export function calculateWeightKgFromItems(
  items: WeightItemInput[],
  variantWeightMap: Map<string, number | null | undefined> = new Map(),
  options: WeightCalculationOptions = {},
): number {
  const defaultItemGrams = options.defaultItemWeightGrams ?? DEFAULT_ITEM_WEIGHT_GRAMS;
  const minWeightKg = options.minWeightKg ?? DEFAULT_MIN_WEIGHT_KG;
  const defaultTotalKg = options.defaultTotalWeightKg ?? DEFAULT_TOTAL_WEIGHT_KG;

  if (!Array.isArray(items) || items.length === 0) {
    return defaultTotalKg;
  }

  let totalGrams = 0;

  for (const item of items) {
    const qty = Math.max(1, Number(item.quantity) || 1);
    const snapGrams =
      typeof item.weight === 'number' && Number.isFinite(item.weight) && item.weight > 0
        ? item.weight
        : null;
    const catalogGrams =
      item.variantId && variantWeightMap.has(item.variantId)
        ? variantWeightMap.get(item.variantId)
        : null;
    const resolvedGrams =
      snapGrams ??
      (typeof catalogGrams === 'number' && Number.isFinite(catalogGrams) && catalogGrams > 0
        ? catalogGrams
        : defaultItemGrams);

    totalGrams += resolvedGrams * qty;
  }

  if (!Number.isFinite(totalGrams) || totalGrams <= 0) {
    return defaultTotalKg;
  }

  const totalKg = Number((totalGrams / 1000).toFixed(3));
  return Math.max(minWeightKg, totalKg);
}

/**
 * Resolves total parcel weight in kg, fetching missing variant weights from MongoDB in one batch.
 */
export async function resolveOrderWeightKg(
  items: WeightItemInput[],
  options: WeightCalculationOptions = {},
): Promise<number> {
  if (!Array.isArray(items) || items.length === 0) {
    return options.defaultTotalWeightKg ?? DEFAULT_TOTAL_WEIGHT_KG;
  }

  const missingVariantIds = Array.from(
    new Set(
      items
        .filter(
          (item) =>
            item.variantId &&
            !(typeof item.weight === 'number' && Number.isFinite(item.weight) && item.weight > 0),
        )
        .map((item) => item.variantId as string),
    ),
  );

  const variantWeightMap = new Map<string, number | null>();

  if (missingVariantIds.length > 0 && mongoose.connection.readyState === 1) {
    try {
      const validIds = missingVariantIds.filter((id) => mongoose.Types.ObjectId.isValid(id));
      if (validIds.length > 0) {
        const variants = await ProductVariantModel.find({ _id: { $in: validIds } })
          .select('weight')
          .lean();
        for (const v of variants as any[]) {
          variantWeightMap.set(
            v._id.toString(),
            typeof v.weight === 'number' ? v.weight : null,
          );
        }
      }
    } catch {
      // Fall back gracefully to default item weights if variant lookup fails
    }
  }

  return calculateWeightKgFromItems(items, variantWeightMap, options);
}
