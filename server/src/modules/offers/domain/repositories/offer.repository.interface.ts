/**
 * @file offer.repository.interface.ts
 * @layer Domain › Repositories
 */

import { Offer } from '../entities/offer.entity';

export interface IOfferRepository {
  save(offer: Offer): Promise<Offer>;
  findById(id: string): Promise<Offer | null>;
  findByCode(code: string): Promise<Offer | null>;
  findAll(query?: Record<string, any>): Promise<{ data: Offer[]; total: number }>;
  findActive(now?: Date): Promise<Offer[]>;
  findBanners(now?: Date): Promise<Offer[]>;
  findOffersForProduct(productId: string, categoryId?: string | null, brandId?: string | null, now?: Date): Promise<Offer[]>;
  atomicIncrementUsage?(offerId: string): Promise<Offer | null>;
  atomicDecrementUsage?(offerId: string): Promise<void>;
  atomicClaimForUser?(offerId: string, userId: string, perUserLimit: number): Promise<boolean>;
  atomicReleaseForUser?(offerId: string, userId: string): Promise<void>;
  getUserUsageCount?(offerId: string, userId: string): Promise<number>;
  delete(id: string): Promise<boolean>;
}
