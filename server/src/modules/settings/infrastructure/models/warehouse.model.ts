/**
 * @file warehouse.model.ts
 * @layer Infrastructure › Models
 */

import { Schema, model, Document } from 'mongoose';

export type WarehouseVerificationStatus =
  | 'NOT_VERIFIED'
  | 'VERIFICATION_IN_PROGRESS'
  | 'VERIFIED'
  | 'VERIFICATION_FAILED'
  | 'CREDENTIALS_NOT_CONFIGURED'
  | 'VERIFICATION_UNAVAILABLE';

export interface IWarehouseDocument extends Document {
  displayName: string;
  pickupNickname: string;
  companyName: string;
  contactPerson: string;
  contactPhone: string;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  district: string;
  state: string;
  postalCode: string;
  country: string;
  isPrimary: boolean;
  isActive: boolean;
  verificationStatus: WarehouseVerificationStatus;
  lastVerifiedAt?: Date | null;
  verificationMessage?: string | null;
  verifiedShiprocketLocationId?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const warehouseSchema = new Schema<IWarehouseDocument>(
  {
    displayName: { type: String, required: true, trim: true, maxlength: 100 },
    pickupNickname: { type: String, required: true, trim: true, maxlength: 64, unique: true, index: true },
    companyName: { type: String, required: true, trim: true, maxlength: 150 },
    contactPerson: { type: String, required: true, trim: true, maxlength: 100 },
    contactPhone: { type: String, required: true, trim: true, maxlength: 15 },
    addressLine1: { type: String, required: true, trim: true, maxlength: 200 },
    addressLine2: { type: String, default: '', trim: true, maxlength: 200 },
    city: { type: String, required: true, trim: true, maxlength: 80 },
    district: { type: String, required: true, trim: true, maxlength: 80 },
    state: { type: String, required: true, trim: true, maxlength: 80 },
    postalCode: { type: String, required: true, trim: true, maxlength: 10 },
    country: { type: String, required: true, default: 'India', trim: true, maxlength: 60 },
    isPrimary: { type: Boolean, required: true, default: false },
    isActive: { type: Boolean, required: true, default: true, index: true },
    verificationStatus: {
      type: String,
      required: true,
      enum: [
        'NOT_VERIFIED',
        'VERIFICATION_IN_PROGRESS',
        'VERIFIED',
        'VERIFICATION_FAILED',
        'CREDENTIALS_NOT_CONFIGURED',
        'VERIFICATION_UNAVAILABLE',
      ],
      default: 'NOT_VERIFIED',
    },
    lastVerifiedAt: { type: Date, default: null },
    verificationMessage: { type: String, default: null, maxlength: 500 },
    verifiedShiprocketLocationId: { type: String, default: null, maxlength: 80 },
  },
  {
    timestamps: true,
  }
);

warehouseSchema.index(
  { isPrimary: 1 },
  {
    unique: true,
    partialFilterExpression: { isPrimary: true },
    name: 'uniq_primary_warehouse',
  }
);

export const WarehouseModel = model<IWarehouseDocument>('Warehouse', warehouseSchema);
