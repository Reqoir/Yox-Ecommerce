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

const safeHttpOrRelativeUrl = z
  .string()
  .trim()
  .max(1000)
  .refine(
    (val) =>
      val === '' ||
      val.startsWith('https://') ||
      val.startsWith('http://') ||
      val.startsWith('/'),
    'URL must be a valid http(s) URL or relative path'
  );

const offerBannerSchema = z.object({
  imageUrl: safeHttpOrRelativeUrl,
  mobileImageUrl: safeHttpOrRelativeUrl.optional().nullable(),
  title: z.string().trim().max(200).optional().nullable(),
  subtitle: z.string().trim().max(300).optional().nullable(),
  ctaText: z.string().trim().max(80).optional().nullable(),
  ctaLink: safeHttpOrRelativeUrl.optional().nullable(),
  showOnHome: z.boolean().default(false),
  position: z.enum(['HERO', 'BANNER_STRIP', 'EXCLUSIVE', 'POPUP']).default('HERO'),
});

const optionalNullableInt = (minVal: number) =>
  z.preprocess(
    (val) => (val === '' || val === null ? null : val === undefined ? undefined : Number(val)),
    z.number().finite().int().min(minVal).nullable().optional()
  );

const offerBaseSchema = z.object({
  title: z.string().trim().min(2, 'Offer title must be at least 2 characters').max(200),
  description: z.string().trim().max(1000).optional().nullable(),
  code: z.string().trim().max(50).optional().nullable(),
  offerType: z.enum(['PRODUCT', 'CATEGORY', 'BRAND', 'CELEBRATION', 'LIMITED_TIME']),
  discountType: z.enum(['PERCENTAGE', 'FLAT']),
  discountValue: z.coerce.number().finite().min(0, 'Discount value cannot be negative'),
  minOrderValue: z.coerce.number().finite().min(0).optional().nullable(),
  maxDiscountAmount: z.coerce.number().finite().min(0).optional().nullable(),
  applicableProductIds: z.array(z.string()).optional(),
  applicableCategoryIds: z.array(z.string()).optional(),
  applicableBrandIds: z.array(z.string()).optional(),
  isLimitedTime: z.boolean().optional(),
  startDate: z.union([z.string(), z.date()]).optional().nullable(),
  endDate: z.union([z.string(), z.date()]).optional().nullable(),
  banner: offerBannerSchema.optional().nullable(),
  badgeText: z.string().trim().max(50).optional().nullable(),
  badgeColor: z.string().trim().max(50).optional().nullable(),
  priority: z.coerce.number().int().min(0).max(10000).optional(),
  isActive: z.boolean().optional(),
  usageLimit: optionalNullableInt(0),
  perUserLimit: optionalNullableInt(0),
  maxQuantityPerOrder: optionalNullableInt(1),
});

export const createOfferSchema = offerBaseSchema.superRefine((data, ctx) => {
  if (data.discountType === 'PERCENTAGE' && data.discountValue > 100) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['discountValue'],
      message: 'Percentage discount cannot exceed 100%',
    });
  }
});

export const updateOfferSchema = offerBaseSchema.partial().superRefine((data, ctx) => {
  if (data.discountType === 'PERCENTAGE' && data.discountValue !== undefined && data.discountValue > 100) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['discountValue'],
      message: 'Percentage discount cannot exceed 100%',
    });
  }
});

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
  usageLimit?: number | null;
  perUserLimit?: number | null;
  maxQuantityPerOrder?: number | null;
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
  usageLimit?: number | null;
  usedCount: number;
  perUserLimit?: number | null;
  maxQuantityPerOrder?: number | null;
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
