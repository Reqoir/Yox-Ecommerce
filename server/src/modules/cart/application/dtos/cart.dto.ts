/**
 * @file cart.dto.ts
 * @layer Application
 * 
 * Data Transfer Objects for the Cart module.
 */

import { z } from 'zod';

export const AddCartItemSchema = z.object({
  variantId: z.string().min(1, "Variant ID is required"),
  quantity: z.number().int().positive("Quantity must be a positive integer"),
});

export type AddCartItemDTO = z.infer<typeof AddCartItemSchema>;

export const UpdateCartItemSchema = z.object({
  quantity: z.number().int().min(0, "Quantity must be at least 0"),
});

export type UpdateCartItemDTO = z.infer<typeof UpdateCartItemSchema>;

export interface CartItemResponseDTO {
  variantId: string;
  productId?: string;
  name?: string;
  slug?: string;
  image?: string;
  color?: string;
  size?: string;
  stock?: number;
  price: number;
  comparePrice?: number | null;
  quantity: number;
  subtotal: number;
  taxRatePercent?: number | null;
}

export interface CartResponseDTO {
  id: string;
  userId: string;
  items: CartItemResponseDTO[];
  totalItems: number;
  totalAmount: number;
  couponId?: string | null;
  discountAmount?: number | null;
  eligibleShippingSubtotal?: number;
  shippingMode?: 'FREE_ALL' | 'FREE_ABOVE_THRESHOLD' | 'FLAT_FEE';
  shippingFee?: number;
  freeShippingThreshold?: number;
  standardShippingFee?: number;
  remainingForFreeShipping?: number;
  taxAmount?: number;
  includedTaxAmount?: number;
  taxRatePercent?: number;
  isTaxInclusive?: boolean;
  finalAmount: number;
  createdAt: Date;
  updatedAt: Date;
}
