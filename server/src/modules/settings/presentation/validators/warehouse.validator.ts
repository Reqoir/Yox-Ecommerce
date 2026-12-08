/**
 * @file warehouse.validator.ts
 * @layer Presentation › Validators
 */

import { z } from 'zod';

const INDIAN_PIN_REGEX = /^[1-9][0-9]{5}$/;
const PHONE_REGEX = /^[6-9][0-9]{9}$/;

export function normalizeIndianPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  return digits;
}

const trimmedString = (min: number, max: number, label: string) =>
  z
    .string({ error: `${label} is required` })
    .transform((v) => v.trim())
    .refine((v) => v.length >= min, { message: `${label} must be at least ${min} characters` })
    .refine((v) => v.length <= max, { message: `${label} must be at most ${max} characters` });

export const warehouseBaseSchema = z
  .object({
    displayName: trimmedString(2, 100, 'Warehouse display name'),
    pickupNickname: trimmedString(2, 64, 'Shiprocket pickup nickname').refine(
      (v) => /^[a-zA-Z0-9._\-\s]+$/.test(v),
      { message: 'Pickup nickname may only contain letters, numbers, spaces, dots, hyphens, and underscores' }
    ),
    companyName: trimmedString(2, 150, 'Company / legal name'),
    contactPerson: trimmedString(2, 100, 'Contact person'),
    contactPhone: z
      .string({ error: 'Contact number is required' })
      .transform((v) => normalizeIndianPhone(v.trim()))
      .refine((v) => PHONE_REGEX.test(v), {
        message: 'Contact number must be a valid 10-digit Indian mobile number',
      }),
    addressLine1: trimmedString(10, 200, 'Address line 1'),
    addressLine2: z
      .string()
      .optional()
      .default('')
      .transform((v) => v.trim())
      .refine((v) => v.length <= 200, { message: 'Address line 2 must be at most 200 characters' }),
    city: trimmedString(2, 80, 'City'),
    district: trimmedString(2, 80, 'District'),
    state: trimmedString(2, 80, 'State'),
    postalCode: z
      .string({ error: 'PIN code is required' })
      .transform((v) => v.trim())
      .refine((v) => INDIAN_PIN_REGEX.test(v), {
        message: 'PIN code must be a valid 6-digit Indian postal code',
      }),
    country: trimmedString(2, 60, 'Country').default('India'),
    isPrimary: z.boolean().optional().default(false),
    isActive: z.boolean().optional().default(true),
  })
  .strict();

export const createWarehouseSchema = warehouseBaseSchema;
export const updateWarehouseSchema = warehouseBaseSchema.partial().strict();
export const warehouseStatusSchema = z
  .object({
    isActive: z.boolean({ error: 'isActive boolean is required' }),
  })
  .strict();
