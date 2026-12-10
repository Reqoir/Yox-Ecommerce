/**
 * @file offer.repository.ts
 * @layer Infrastructure › Repositories
 * 
 * Implements IOfferRepository using Mongoose.
 */

import { IOfferRepository } from '../../domain/repositories/offer.repository.interface';
import { Offer } from '../../domain/entities/offer.entity';
import { OfferModel, IOfferDocument } from '../models/offer.model';
import { OfferUsageModel } from '../models/offer-usage.model';
import { OrderModel } from '../../../orders/infrastructure/models/order.model';
import { invalidateCache } from '../../../../presentation/http/middleware/cache.middleware';
import { Types } from 'mongoose';
import { escapeRegex } from '@shared/utils/validation.helper';

const NOT_EXHAUSTED_FILTER = {
  $or: [
    { usageLimit: null },
    { usageLimit: { $exists: false } },
    { $expr: { $lt: [{ $ifNull: ['$usedCount', 0] }, '$usageLimit'] } },
  ],
};

export class OfferRepository implements IOfferRepository {
  private mapToDomain(doc: IOfferDocument): Offer {
    const data = doc.toObject();
    return Offer.reconstitute({
      id: data.id,
      title: data.title,
      description: data.description,
      code: data.code,
      offerType: data.offerType,
      discountType: data.discountType,
      discountValue: data.discountValue,
      minOrderValue: data.minOrderValue,
      maxDiscountAmount: data.maxDiscountAmount,
      applicableProductIds: data.applicableProductIds || [],
      applicableCategoryIds: data.applicableCategoryIds || [],
      applicableBrandIds: data.applicableBrandIds || [],
      isLimitedTime: data.isLimitedTime,
      startDate: data.startDate,
      endDate: data.endDate,
      banner: data.banner || null,
      badgeText: data.badgeText,
      badgeColor: data.badgeColor,
      priority: data.priority,
      isActive: data.isActive,
      usageLimit: data.usageLimit ?? null,
      usedCount: data.usedCount ?? 0,
      perUserLimit: data.perUserLimit ?? null,
      maxQuantityPerOrder: data.maxQuantityPerOrder ?? null,
      createdAt: data.createdAt,
      updatedAt: data.updatedAt,
    });
  }

  async save(offer: Offer): Promise<Offer> {
    const data = offer.toJSON();
    const { id, ...rest } = data;

    // Ensure dates are persisted as proper BSON Date objects
    if (rest.startDate !== undefined) {
      rest.startDate = rest.startDate ? new Date(rest.startDate) : null;
    }
    if (rest.endDate !== undefined) {
      rest.endDate = rest.endDate ? new Date(rest.endDate) : null;
    }

    if (id && Types.ObjectId.isValid(id)) {
      // Never allow ordinary metadata edits to overwrite live atomic usedCount counters
      const { usedCount: _usedCount, ...mutableFields } = rest as Record<string, any>;
      const updated = await OfferModel.findByIdAndUpdate(id, mutableFields, { new: true }).exec();
      if (!updated) throw new Error('Offer not found');
      return this.mapToDomain(updated);
    } else {
      const created = new OfferModel(rest);
      await created.save();
      return this.mapToDomain(created);
    }
  }

  async findById(id: string): Promise<Offer | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await OfferModel.findById(id).exec();
    return doc ? this.mapToDomain(doc) : null;
  }

  async findByCode(code: string): Promise<Offer | null> {
    if (!code) return null;
    const doc = await OfferModel.findOne({ code: code.trim().toUpperCase() }).exec();
    return doc ? this.mapToDomain(doc) : null;
  }

  async findAll(query: Record<string, any> = {}): Promise<{ data: Offer[]; total: number }> {
    const filter: any = {};

    if (query.isActive !== undefined) {
      filter.isActive = query.isActive === 'true' || query.isActive === true;
    }
    if (query.offerType) {
      filter.offerType = query.offerType;
    }
    if (query.search && typeof query.search === 'string') {
      const trimmed = query.search.trim();
      if (trimmed.length > 0) {
        const cleanSearch = escapeRegex(trimmed.slice(0, 100));
        filter.$or = [
          { title: { $regex: cleanSearch, $options: 'i' } },
          { code: { $regex: cleanSearch, $options: 'i' } },
          { description: { $regex: cleanSearch, $options: 'i' } },
        ];
      }
    }

    const limit = Math.min(Math.max(parseInt(query.limit) || 50, 1), 100);
    const page = Math.max(parseInt(query.page) || 1, 1);
    const skip = (page - 1) * limit;

    const [docs, total] = await Promise.all([
      OfferModel.find(filter).sort({ priority: -1, createdAt: -1 }).skip(skip).limit(limit).maxTimeMS(5000).exec(),
      OfferModel.countDocuments(filter).maxTimeMS(5000).exec(),
    ]);

    return {
      data: docs.map((d) => this.mapToDomain(d)),
      total,
    };
  }

  async findActive(now: Date = new Date()): Promise<Offer[]> {
    const nowIso = now.toISOString();
    const filter = {
      isActive: true,
      $and: [
        { $or: [{ startDate: null }, { startDate: { $lte: now } }, { startDate: { $lte: nowIso } }] },
        { $or: [{ endDate: null }, { endDate: { $gte: now } }, { endDate: { $gte: nowIso } }] },
        NOT_EXHAUSTED_FILTER,
      ],
    };

    const docs = await OfferModel.find(filter).sort({ priority: -1, createdAt: -1 }).exec();
    return docs.map((d) => this.mapToDomain(d));
  }

  async findBanners(now: Date = new Date()): Promise<Offer[]> {
    const nowIso = now.toISOString();
    const filter = {
      isActive: true,
      'banner.showOnHome': true,
      $and: [
        { $or: [{ startDate: null }, { startDate: { $lte: now } }, { startDate: { $lte: nowIso } }] },
        { $or: [{ endDate: null }, { endDate: { $gte: now } }, { endDate: { $gte: nowIso } }] },
        NOT_EXHAUSTED_FILTER,
      ],
    };

    const docs = await OfferModel.find(filter).sort({ priority: -1, createdAt: -1 }).exec();
    return docs.map((d) => this.mapToDomain(d));
  }

  async findOffersForProduct(
    productId: string,
    categoryId?: string | null,
    brandId?: string | null,
    now: Date = new Date()
  ): Promise<Offer[]> {
    const orConditions: any[] = [
      { applicableProductIds: productId },
      // Include storewide offers with no explicit entity scoping
      {
        applicableProductIds: { $size: 0 },
        applicableCategoryIds: { $size: 0 },
        applicableBrandIds: { $size: 0 },
      },
    ];

    if (categoryId) {
      orConditions.push({ applicableCategoryIds: categoryId });
    }
    if (brandId) {
      orConditions.push({ applicableBrandIds: brandId });
    }

    const nowIso = now.toISOString();
    const filter = {
      isActive: true,
      $and: [
        { $or: [{ startDate: null }, { startDate: { $lte: now } }, { startDate: { $lte: nowIso } }] },
        { $or: [{ endDate: null }, { endDate: { $gte: now } }, { endDate: { $gte: nowIso } }] },
        NOT_EXHAUSTED_FILTER,
        { $or: orConditions },
      ],
    };

    const docs = await OfferModel.find(filter).sort({ priority: -1, discountValue: -1 }).exec();
    return docs.map((d) => this.mapToDomain(d));
  }

  async atomicIncrementUsage(offerId: string): Promise<Offer | null> {
    if (!Types.ObjectId.isValid(offerId)) return null;
    const now = new Date();
    const doc = await OfferModel.findOneAndUpdate(
      {
        _id: offerId,
        isActive: true,
        $and: [
          { $or: [{ startDate: null }, { startDate: { $lte: now } }] },
          { $or: [{ endDate: null }, { endDate: { $gte: now } }] },
          NOT_EXHAUSTED_FILTER,
        ],
      },
      { $inc: { usedCount: 1 }, $set: { updatedAt: now } },
      { new: true }
    ).exec();
    if (doc) {
      invalidateCache('offers:*').catch(() => undefined);
    }
    return doc ? this.mapToDomain(doc) : null;
  }

  async atomicDecrementUsage(offerId: string): Promise<void> {
    if (!Types.ObjectId.isValid(offerId)) return;
    const doc = await OfferModel.findOneAndUpdate(
      { _id: offerId, usedCount: { $gt: 0 } },
      { $inc: { usedCount: -1 }, $set: { updatedAt: new Date() } }
    ).exec();
    if (doc) {
      invalidateCache('offers:*').catch(() => undefined);
    }
  }

  private async countLegacyUserOrders(offerId: string, userId: string): Promise<number> {
    return OrderModel.countDocuments({
      userId,
      orderStatus: { $ne: 'CANCELLED' },
      $or: [{ couponId: offerId }, { appliedOfferIds: offerId }],
    }).exec();
  }

  async getUserUsageCount(offerId: string, userId: string): Promise<number> {
    if (!offerId || !userId) return 0;
    const usageDoc = await OfferUsageModel.findOne({ offerId, userId }).lean().exec();
    if (usageDoc && typeof usageDoc.usedCount === 'number') {
      return usageDoc.usedCount;
    }
    return this.countLegacyUserOrders(offerId, userId);
  }

  async atomicClaimForUser(offerId: string, userId: string, perUserLimit: number): Promise<boolean> {
    if (!offerId || !userId || !Number.isFinite(perUserLimit) || perUserLimit <= 0) {
      return false;
    }
    const now = new Date();

    // Hot path: atomic conditional increment on existing ledger doc
    const updated = await OfferUsageModel.findOneAndUpdate(
      { offerId, userId, usedCount: { $lt: perUserLimit } },
      { $inc: { usedCount: 1 }, $set: { updatedAt: now } },
      { new: true }
    ).exec();
    if (updated) return true;

    // If the ledger doc already exists, the user has reached perUserLimit
    const existing = await OfferUsageModel.findOne({ offerId, userId }).lean().exec();
    if (existing) return false;

    // First-time ledger initialization (seed from legacy orders if any existed before ledger)
    const legacyCount = await this.countLegacyUserOrders(offerId, userId);
    if (legacyCount >= perUserLimit) {
      try {
        await OfferUsageModel.create({ offerId, userId, usedCount: legacyCount });
      } catch {}
      return false;
    }

    try {
      await OfferUsageModel.create({ offerId, userId, usedCount: legacyCount + 1 });
      return true;
    } catch (err: any) {
      // Concurrent first-time creation won E11000 unique index race — retry atomic bounded increment
      if (err?.code === 11000) {
        const raced = await OfferUsageModel.findOneAndUpdate(
          { offerId, userId, usedCount: { $lt: perUserLimit } },
          { $inc: { usedCount: 1 }, $set: { updatedAt: new Date() } },
          { new: true }
        ).exec();
        return Boolean(raced);
      }
      throw err;
    }
  }

  async atomicReleaseForUser(offerId: string, userId: string): Promise<void> {
    if (!offerId || !userId) return;
    await OfferUsageModel.findOneAndUpdate(
      { offerId, userId, usedCount: { $gt: 0 } },
      { $inc: { usedCount: -1 }, $set: { updatedAt: new Date() } }
    ).exec();
  }

  async delete(id: string): Promise<boolean> {
    if (!Types.ObjectId.isValid(id)) return false;
    const result = await OfferModel.findByIdAndDelete(id).exec();
    return result !== null;
  }
}
