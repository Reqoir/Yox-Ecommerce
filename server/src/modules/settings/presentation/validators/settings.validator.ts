/**
 * @file settings.validator.ts
 * @layer Presentation › Validators
 */

import { z } from 'zod';
import {
  MAX_FREE_SHIPPING_THRESHOLD_INR,
  MAX_STANDARD_SHIPPING_FEE_INR,
  SHIPPING_MODES,
} from '../../../orders/application/services/shipping-pricing.service';
import { getIndianStateCodeByName, hasValidGstinChecksum, isKnownIndianStateCode } from '../../../invoices/application/services/indian-states.util';

export const storeConfigSchema = z.object({
  storeName: z.string().min(1, 'Store name cannot be empty').max(100).optional(),
  legalName: z.string().trim().max(150).optional(),
  gstin: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .refine(
      (v) => v === '' || /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(v),
      { message: 'Invalid 15-character Indian GSTIN format' }
    )
    .refine((v) => v === '' || hasValidGstinChecksum(v), {
      message: 'GSTIN check character does not match the entered number',
    })
    .optional(),
  pan: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .refine((v) => v === '' || /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(v), {
      message: 'Invalid 10-character PAN format',
    })
    .optional(),
  sellerState: z.string().trim().max(80).optional(),
  sellerStateCode: z
    .string()
    .trim()
    .refine((v) => v === '' || /^[0-9]{2}$/.test(v), {
      message: 'Seller state code must be a 2-digit GST code (e.g. 32 for Kerala)',
    })
    .optional(),
  invoicePrefix: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .refine((v) => /^[A-Z0-9-]{2,12}$/.test(v), {
      message: 'Invoice prefix must be 2–12 uppercase letters, numbers, or hyphens',
    })
    .optional(),
  invoiceTerms: z.string().trim().max(500).optional(),
  authorizedSignatory: z.string().trim().max(100).optional(),
  tagline: z.string().max(200).optional(),
  supportEmail: z.string().email('Invalid support email address').optional(),
  supportPhone: z.string().max(30).optional(),
  storeAddress: z.string().max(300).optional(),
  currency: z.string().max(10).optional(),
  currencySymbol: z.string().max(10).optional(),

  // Shipping & Delivery
  shippingMode: z.enum(SHIPPING_MODES).optional(),
  freeShippingThreshold: z.number().finite('Free shipping threshold must be a finite number').min(0, 'Free shipping threshold must be >= 0').max(MAX_FREE_SHIPPING_THRESHOLD_INR).optional(),
  standardShippingFee: z.number().finite('Standard shipping fee must be a finite number').min(0, 'Standard shipping fee must be >= 0').max(MAX_STANDARD_SHIPPING_FEE_INR).optional(),
  estimatedDeliveryDaysMin: z.number().int().min(0).max(60).optional(),
  estimatedDeliveryDaysMax: z.number().int().min(0).max(60).optional(),
  deliveryPartner: z.string().max(100).optional(),

  // Payment & COD
  codEnabled: z.boolean().optional(),
  codMaxLimit: z.number().min(0, 'COD max limit must be >= 0').max(1000000).optional(),
  taxRatePercent: z.number().min(0).max(100).optional(),
  isTaxInclusive: z.boolean().optional(),

  // Returns & Refunds
  returnsEnabled: z.boolean().optional(),
  returnWindowDays: z.number().int().min(0).max(90).optional(),
  minEvidencePhotos: z.number().int().min(0).max(10).optional(),
  returnPolicyNotice: z.string().max(500).optional(),
  returnUsePrimaryWarehouse: z.boolean().optional(),
  returnPickupAddress: z
    .object({
      companyName: z.string().trim().min(2).max(150),
      contactPerson: z.string().trim().min(2).max(100),
      contactPhone: z.string().trim().min(10).max(15),
      addressLine1: z.string().trim().min(10).max(200),
      addressLine2: z.string().trim().max(200).optional().default(''),
      city: z.string().trim().min(2).max(80),
      district: z.string().trim().min(2).max(80).optional().default(''),
      state: z.string().trim().min(2).max(80),
      postalCode: z.string().trim().regex(/^[1-9][0-9]{5}$/, 'Invalid 6-digit Indian PIN code'),
      country: z.string().trim().min(2).max(60).default('India'),
    })
    .strict()
    .nullable()
    .optional(),

  // Announcement & Store Alerts
  announcementEnabled: z.boolean().optional(),
  announcementText: z.string().max(500).optional(),
  announcementLink: z.string().max(255).optional(),
  announcementBgColor: z.string().max(50).optional(),
  announcements: z.array(z.object({
    text: z.string().max(500),
    link: z.string().max(255).optional(),
  })).max(8).optional(),

  // Maintenance Mode
  maintenanceMode: z.boolean().optional(),
  maintenanceNotice: z.string().max(500).optional(),
}).strict().superRefine((val, ctx) => {
  const gstin = val.gstin?.trim().toUpperCase();
  const pan = val.pan?.trim().toUpperCase();
  const sellerStateCode = val.sellerStateCode?.trim();

  if (gstin && pan && gstin.slice(2, 12) !== pan) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['pan'],
      message: 'PAN must match the PAN embedded in the GSTIN',
    });
  }
  if (gstin && sellerStateCode && gstin.slice(0, 2) !== sellerStateCode) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['sellerStateCode'],
      message: 'Seller state code must match the first two characters of the GSTIN',
    });
  }
  if (sellerStateCode && !isKnownIndianStateCode(sellerStateCode)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['sellerStateCode'],
      message: 'Seller state code must identify a supported Indian state or union territory',
    });
  }
  const stateCodeForName = getIndianStateCodeByName(val.sellerState);
  if (sellerStateCode && stateCodeForName && sellerStateCode !== stateCodeForName) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['sellerStateCode'],
      message: 'Seller state code does not match the configured seller state',
    });
  }
  if (
    val.shippingMode === 'FREE_ABOVE_THRESHOLD' &&
    typeof val.freeShippingThreshold === 'number' &&
    val.freeShippingThreshold <= 0
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['freeShippingThreshold'],
      message: 'Free shipping threshold must be greater than 0 when shippingMode is FREE_ABOVE_THRESHOLD',
    });
  }
});

export const updateSettingBodySchema = z.object({
  value: z.union([z.record(z.string(), z.any()), z.string(), z.number(), z.boolean(), z.array(z.any())], {
    error: 'Setting value is required',
  }),
});
