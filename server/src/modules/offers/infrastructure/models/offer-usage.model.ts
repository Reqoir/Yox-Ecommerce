/**
 * @file offer-usage.model.ts
 * @layer Infrastructure › Models
 *
 * Tracks atomic per-user offer redemptions to prevent TOCTOU concurrent
 * perUserLimit bypasses during checkout.
 */

import { Schema, model, Document } from 'mongoose';
import { baseSchemaOptions } from '@core/infrastructure/database/mongoose/base.schema';

export interface IOfferUsageDocument extends Document {
  offerId: string;
  userId: string;
  usedCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const offerUsageSchema = new Schema<IOfferUsageDocument>(
  {
    offerId: { type: String, required: true, index: true },
    userId: { type: String, required: true, index: true },
    usedCount: { type: Number, required: true, default: 0, min: 0 },
  },
  {
    ...(baseSchemaOptions as any),
    collection: 'offer_usages',
  }
);

offerUsageSchema.index({ offerId: 1, userId: 1 }, { unique: true });

export const OfferUsageModel = model<IOfferUsageDocument>('OfferUsage', offerUsageSchema);
