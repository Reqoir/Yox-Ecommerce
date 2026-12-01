/**
 * @file offer.dto.ts
 * @layer Application › DTOs
 */

import { z } from 'zod';
import { OfferType, DiscountType, OfferBanner } from '../../domain/entities/offer.entity';

export const offerListQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(50),
  search: z.string().trim().max(100, 'Search query cannot exceed 100 characters').optional(),
  isActive: z.union([z.string(), z.boolean()]).optional(),
  offerType: z.string().trim().max(50).optional(),
});

export type OfferListQueryDTO = z.infer<typeof offerListQuerySchema>;

export interface CreateOfferRequestDTO {
  title: string;
  description?: string | null;
  code?: string | null;
  offerType: OfferType;
  discountType: DiscountType;
  discountValue: number;
  minOrderValue?: number | null;
  maxDiscountAmount?: number | null;
  applicableProductIds?: string[];
  applicableCategoryIds?: string[];
  applicableBrandIds?: string[];
  isLimitedTime?: boolean;
  startDate?: string | Date | null;
  endDate?: string | Date | null;
  banner?: OfferBanner | null;
  badgeText?: string | null;
  badgeColor?: string | null;
  priority?: number;
  isActive?: boolean;
}

export interface UpdateOfferRequestDTO extends Partial<CreateOfferRequestDTO> {}

export interface OfferResponseDTO {
  id: string;
  title: string;
  description?: string | null;
  code?: string | null;
  offerType: OfferType;
  discountType: DiscountType;
  discountValue: number;
  minOrderValue?: number | null;
  maxDiscountAmount?: number | null;
  applicableProductIds: string[];
  applicableCategoryIds: string[];
  applicableBrandIds: string[];
  isLimitedTime: boolean;
  startDate?: Date | null;
  endDate?: Date | null;
  banner?: OfferBanner | null;
  badgeText?: string | null;
  badgeColor?: string | null;
  priority: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  // Computed fields
  isCurrentlyValid?: boolean;
  remainingSeconds?: number | null;
}

export interface ProductBestOfferDTO {
  productId: string;
  originalPrice: number;
  discountedPrice: number;
  discountAmount: number;
  discountPercentage: number;
  bestOffer: OfferResponseDTO | null;
  allApplicableOffers: OfferResponseDTO[];
}
