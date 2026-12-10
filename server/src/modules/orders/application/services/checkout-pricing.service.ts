/**
 * @file checkout-pricing.service.ts
 * @layer Application › Services
 *
 * SEC-CRIT-002: Authoritative server-side checkout pricing engine.
 * Always resolves live catalog pricing and active offer rules from MongoDB,
 * ignoring any client-supplied or stale cart item prices.
 */

import mongoose from 'mongoose';
import {
  ApplicationError,
  ConflictError,
} from '@core/application/errors/application.error';
import { NotFoundError } from '@core/domain/errors/not-found.error';
import { ValidationError } from '@core/domain/errors/validation.error';
import { IProductVariantRepository } from '../../../products/domain/repositories/product-variant.repository.interface';
import { ProductVariantRepository } from '../../../products/infrastructure/repositories/product-variant.repository';
import { IProductRepository } from '../../../products/domain/repositories/product.repository.interface';
import { ProductRepository } from '../../../products/infrastructure/repositories/product.repository';
import { IOfferRepository } from '../../../offers/domain/repositories/offer.repository.interface';
import { OfferRepository } from '../../../offers/infrastructure/repositories/offer.repository';
import { Offer } from '../../../offers/domain/entities/offer.entity';
import { SettingsModel } from '../../../settings/infrastructure/models/settings.model';
import { OrderModel } from '../../infrastructure/models/order.model';
import { OrderItemSnapshot } from '../../domain/entities/order.entity';
import {
  calculateShippingCharge,
  fromPaise,
  normalizeShippingConfig,
  toPaise,
  type ShippingMode,
  type ShippingRuleApplied,
} from './shipping-pricing.service';

export interface StoreCheckoutConfig {
  maintenanceMode: boolean;
  codEnabled: boolean;
  codMaxLimit: number;
  isTaxInclusive: boolean;
  taxRatePercent: number;
  shippingMode: ShippingMode;
  freeShippingThreshold: number;
  standardShippingFee: number;
}

export interface PricedCheckoutInputItem {
  variantId: string;
  quantity: unknown;
  price?: unknown;
  image?: string | null;
  imageUrl?: string | null;
}

export interface ClaimedOfferRecord {
  offerId: string;
  claimedGlobal: boolean;
  claimedPerUser: boolean;
}

export interface CheckoutPricingResult {
  items: OrderItemSnapshot[];
  subtotal: number;
  discount: number;
  eligibleShippingSubtotal: number;
  shippingCharge: number;
  tax: number;
  totalAmount: number;
  currency: string;
  pricingCalculatedAt: string;
  shippingConfigSnapshot: {
    shippingMode: ShippingMode;
    freeShippingThreshold: number;
    standardShippingFee: number;
    rule: ShippingRuleApplied;
  };
  couponId: string | null;
  appliedOfferIds: string[];
  offerPerUserLimits?: Record<string, number | null>;
  storeConfig: StoreCheckoutConfig;
}

export const DEFAULT_STORE_CHECKOUT_CONFIG: StoreCheckoutConfig = {
  maintenanceMode: false,
  codEnabled: true,
  codMaxLimit: 5000,
  isTaxInclusive: true,
  taxRatePercent: 18,
  shippingMode: 'FREE_ALL',
  freeShippingThreshold: 0,
  standardShippingFee: 0,
};

export async function loadStoreCheckoutConfig(
  customLoader?: () => Promise<Partial<StoreCheckoutConfig>>
): Promise<StoreCheckoutConfig> {
  if (customLoader) {
    const custom = await customLoader();
    const shipping = normalizeShippingConfig({
      shippingMode: custom.shippingMode,
      freeShippingThreshold: custom.freeShippingThreshold ?? DEFAULT_STORE_CHECKOUT_CONFIG.freeShippingThreshold,
      standardShippingFee: custom.standardShippingFee ?? DEFAULT_STORE_CHECKOUT_CONFIG.standardShippingFee,
    });
    return { ...DEFAULT_STORE_CHECKOUT_CONFIG, ...custom, ...shipping };
  }
  if (mongoose.connection.readyState !== 1) {
    return { ...DEFAULT_STORE_CHECKOUT_CONFIG };
  }
  try {
    const storeSetting = await SettingsModel.findOne({ key: 'store_config' }).lean();
    if (!storeSetting?.value) return { ...DEFAULT_STORE_CHECKOUT_CONFIG };
    const shipping = normalizeShippingConfig({
      shippingMode: storeSetting.value.shippingMode,
      freeShippingThreshold: typeof storeSetting.value.freeShippingThreshold === 'number' ? storeSetting.value.freeShippingThreshold : 0,
      standardShippingFee: typeof storeSetting.value.standardShippingFee === 'number' ? storeSetting.value.standardShippingFee : 0,
    });
    return {
      maintenanceMode: Boolean(storeSetting.value.maintenanceMode),
      codEnabled: typeof storeSetting.value.codEnabled === 'boolean' ? storeSetting.value.codEnabled : true,
      codMaxLimit: typeof storeSetting.value.codMaxLimit === 'number' ? storeSetting.value.codMaxLimit : 5000,
      isTaxInclusive: typeof storeSetting.value.isTaxInclusive === 'boolean' ? storeSetting.value.isTaxInclusive : true,
      taxRatePercent: typeof storeSetting.value.taxRatePercent === 'number' ? storeSetting.value.taxRatePercent : 18,
      ...shipping,
    };
  } catch {
    return { ...DEFAULT_STORE_CHECKOUT_CONFIG };
  }
}

export function computeAuthoritativeTotalsPaise(params: {
  subtotalPaise: number;
  discountPaise: number;
  storeConfig: StoreCheckoutConfig;
}) {
  const subtotalPaise = Math.max(0, Math.round(params.subtotalPaise));
  const discountPaise = Math.min(subtotalPaise, Math.max(0, Math.round(params.discountPaise)));
  const eligibleSubtotalPaise = Math.max(0, subtotalPaise - discountPaise);
  const eligibleShippingSubtotal = fromPaise(eligibleSubtotalPaise);

  const shippingResult = calculateShippingCharge(eligibleShippingSubtotal, {
    shippingMode: params.storeConfig.shippingMode,
    freeShippingThreshold: params.storeConfig.freeShippingThreshold,
    standardShippingFee: params.storeConfig.standardShippingFee,
  });

  const taxPaise = params.storeConfig.isTaxInclusive
    ? 0
    : Math.round((eligibleSubtotalPaise * params.storeConfig.taxRatePercent) / 100);
  const totalAmountPaise = Math.max(0, eligibleSubtotalPaise + shippingResult.shippingChargePaise + taxPaise);

  return {
    subtotalPaise,
    discountPaise,
    eligibleSubtotalPaise,
    taxPaise,
    totalAmountPaise,
    subtotal: fromPaise(subtotalPaise),
    discount: fromPaise(discountPaise),
    eligibleShippingSubtotal,
    shippingResult,
    tax: fromPaise(taxPaise),
    totalAmount: fromPaise(totalAmountPaise),
  };
}

/**
 * Releases both global usageLimit and per-user usage claims for all offers
 * attached to a cancelled or failed order.
 */
export async function releaseOrderOfferClaims(
  offerRepo: IOfferRepository | undefined,
  order: { userId?: string | null; couponId?: string | null; appliedOfferIds?: string[] | null } | null | undefined
): Promise<void> {
  if (!offerRepo || !order) return;
  const offerIds = Array.from(
    new Set([
      ...(Array.isArray(order.appliedOfferIds) ? order.appliedOfferIds : []),
      ...(order.couponId ? [String(order.couponId)] : []),
    ].filter((id): id is string => typeof id === 'string' && id.trim().length > 0))
  );
  for (const offerId of offerIds) {
    if (offerRepo.atomicDecrementUsage) {
      await offerRepo.atomicDecrementUsage(offerId).catch(() => undefined);
    }
    if (order.userId && offerRepo.atomicReleaseForUser) {
      await offerRepo.atomicReleaseForUser(offerId, String(order.userId)).catch(() => undefined);
    }
  }
}

/**
 * Mirrors the storefront offer engine (client `calculateBestOffer` and
 * `GetBestOfferForProductUseCase`): picks the single best currently-valid offer
 * scoped to the product / category / brand (or storewide) and returns the
 * per-unit discount, so the amount charged equals the price the customer saw.
 */
export function resolveAutomaticOfferDiscount(
  basePrice: number,
  product: { productId: string; categoryId?: string | null; brandId?: string | null },
  offers: Offer[],
  now: Date = new Date()
): { unitDiscount: number; offer: Offer | null } {
  if (!Number.isFinite(basePrice) || basePrice <= 0 || offers.length === 0) {
    return { unitDiscount: 0, offer: null };
  }

  let bestSavings = 0;
  let bestOffer: Offer | null = null;

  for (const offer of offers) {
    if (!offer.isCurrentlyValid(now)) continue;
    const isStorewide =
      offer.applicableProductIds.length === 0 &&
      offer.applicableCategoryIds.length === 0 &&
      offer.applicableBrandIds.length === 0;
    const matches =
      isStorewide ||
      offer.applicableProductIds.includes(product.productId) ||
      (!!product.categoryId && offer.applicableCategoryIds.includes(product.categoryId)) ||
      (!!product.brandId && offer.applicableBrandIds.includes(product.brandId));
    if (!matches) continue;

    let savings =
      offer.discountType === 'PERCENTAGE'
        ? (basePrice * Math.max(0, Math.min(100, offer.discountValue))) / 100
        : Math.max(0, offer.discountValue);
    if (offer.discountType === 'PERCENTAGE' && offer.maxDiscountAmount && savings > offer.maxDiscountAmount) {
      savings = offer.maxDiscountAmount;
    }
    savings = Math.min(savings, basePrice);

    if (savings > bestSavings) {
      bestSavings = savings;
      bestOffer = offer;
    }
  }

  if (!bestOffer || bestSavings <= 0) return { unitDiscount: 0, offer: null };

  // Storefront rounds the displayed offer price to whole rupees.
  const discountedUnit = Math.max(0, Math.round(basePrice - bestSavings));
  return { unitDiscount: Number((basePrice - discountedUnit).toFixed(2)), offer: bestOffer };
}

/**
 * Loads currently active offers for automatic storefront pricing.
 * Returns [] when the database is not connected or the lookup fails.
 */
export async function loadActiveOffersSafe(offerRepo?: IOfferRepository): Promise<Offer[]> {
  try {
    const repo = offerRepo ?? (mongoose.connection.readyState === 1 ? new OfferRepository() : undefined);
    if (!repo || typeof repo.findActive !== 'function') return [];
    return (await repo.findActive(new Date())) || [];
  } catch {
    return [];
  }
}

export interface CheckoutPricingDependencies {
  variantRepo?: IProductVariantRepository;
  productRepo?: IProductRepository;
  offerRepo?: IOfferRepository;
  getStoreConfig?: () => Promise<Partial<StoreCheckoutConfig>>;
  countUserCouponUsage?: (userId: string, couponId: string) => Promise<number>;
}

export class CheckoutPricingService {
  private readonly variantRepo: IProductVariantRepository;
  private readonly injectedProductRepo?: IProductRepository;
  private readonly injectedOfferRepo?: IOfferRepository;
  private lazyProductRepo?: IProductRepository;
  private lazyOfferRepo?: IOfferRepository;
  private readonly customGetStoreConfig?: () => Promise<Partial<StoreCheckoutConfig>>;
  private readonly customCountUserCouponUsage?: (userId: string, couponId: string) => Promise<number>;

  constructor(deps: CheckoutPricingDependencies = {}) {
    this.variantRepo = deps.variantRepo ?? new ProductVariantRepository();
    this.injectedProductRepo = deps.productRepo;
    this.injectedOfferRepo = deps.offerRepo;
    this.customGetStoreConfig = deps.getStoreConfig;
    this.customCountUserCouponUsage = deps.countUserCouponUsage;
  }

  /**
   * Repositories are resolved lazily: services are constructed at module load,
   * usually before MongoDB has connected, so an eager readyState check would
   * permanently disable product checks, coupons and automatic offers.
   */
  private get productRepo(): IProductRepository | undefined {
    if (this.injectedProductRepo) return this.injectedProductRepo;
    if (!this.lazyProductRepo && mongoose.connection.readyState === 1) {
      this.lazyProductRepo = new ProductRepository();
    }
    return this.lazyProductRepo;
  }

  private get offerRepo(): IOfferRepository | undefined {
    if (this.injectedOfferRepo) return this.injectedOfferRepo;
    if (!this.lazyOfferRepo && mongoose.connection.readyState === 1) {
      this.lazyOfferRepo = new OfferRepository();
    }
    return this.lazyOfferRepo;
  }

  private async loadAutomaticOffers(): Promise<Offer[]> {
    const repo = this.offerRepo;
    if (!repo) return [];
    return loadActiveOffersSafe(repo);
  }

  public async loadStoreConfig(): Promise<StoreCheckoutConfig> {
    return loadStoreCheckoutConfig(this.customGetStoreConfig);
  }

  public async calculateCheckoutPricing(input: {
    userId: string;
    items: PricedCheckoutInputItem[];
    couponId?: string | null;
  }): Promise<CheckoutPricingResult> {
    const storeConfig = await this.loadStoreConfig();
    if (storeConfig.maintenanceMode) {
      throw new ApplicationError(
        'The store is currently undergoing scheduled maintenance. Order placement is temporarily paused. Please check back shortly.',
        'MAINTENANCE_MODE'
      );
    }

    if (!Array.isArray(input.items) || input.items.length === 0) {
      throw new ValidationError('At least one checkout item is required');
    }

    interface ResolvedLine {
      snapshot: OrderItemSnapshot;
      productId: string;
      categoryId?: string | null;
      brandId?: string | null;
      autoOfferId?: string | null;
    }

    const resolvedLines: ResolvedLine[] = [];
    const rawAutomaticOffers = await this.loadAutomaticOffers();
    const eligibleAutomaticOffers: Offer[] = [];

    for (const offer of rawAutomaticOffers) {
      if (!offer.isCurrentlyValid()) continue;
      if (offer.usageLimit != null && offer.usedCount >= offer.usageLimit) continue;
      if (offer.perUserLimit != null) {
        if (offer.perUserLimit <= 0) continue;
        if (offer.id) {
          const userUsage = await this.getUserCouponUsage(input.userId, offer.id);
          if (userUsage >= offer.perUserLimit) continue;
        }
      }
      eligibleAutomaticOffers.push(offer);
    }

    const remainingOfferUnits = new Map<string, number>();
    for (const offer of eligibleAutomaticOffers) {
      if (offer.id && offer.maxQuantityPerOrder != null) {
        remainingOfferUnits.set(offer.id, Math.max(0, offer.maxQuantityPerOrder));
      }
    }
    const appliedOfferIdSet = new Set<string>();
    const offerPerUserLimits: Record<string, number | null> = {};

    for (const rawItem of input.items) {
      if (!rawItem.variantId || typeof rawItem.variantId !== 'string') {
        throw new ValidationError('Each checkout item must specify a valid variantId');
      }

      const qty = typeof rawItem.quantity === 'number' ? rawItem.quantity : Number(rawItem.quantity);
      if (!Number.isInteger(qty) || qty < 1 || qty > 100) {
        throw new ValidationError('Item quantity must be a positive integer between 1 and 100');
      }

      // Reject explicitly malformed/negative client-supplied prices (never trust them even when valid)
      if (rawItem.price !== undefined && rawItem.price !== null) {
        const clientPrice = Number(rawItem.price);
        if (!Number.isFinite(clientPrice) || clientPrice <= 0) {
          throw new ValidationError('Invalid client price supplied');
        }
      }

      const variant = await this.variantRepo.findById(rawItem.variantId);
      if (!variant) {
        throw new NotFoundError(`Product variant ${rawItem.variantId} no longer exists`);
      }
      if (!variant.isActive) {
        throw new ConflictError(`"${variant.title || 'Item'}" is currently unavailable`);
      }
      if (!Number.isFinite(variant.price) || variant.price < 0) {
        throw new ConflictError(`"${variant.title || 'Item'}" has invalid catalog pricing`);
      }
      if (variant.stock < qty) {
        throw new ConflictError(
          `Insufficient stock for "${variant.title || 'item'}". Available: ${variant.stock}, Requested: ${qty}`
        );
      }

      let productName = variant.title || 'Product';
      let categoryId: string | null = null;
      let brandId: string | null = null;
      let fallbackImage: string | null = null;

      if (this.productRepo && variant.productId) {
        const product = await this.productRepo.findById(variant.productId);
        if (product) {
          if (!product.isActive) {
            throw new ConflictError(`Product "${product.name}" is currently unavailable`);
          }
          productName = product.name || productName;
          categoryId = product.categoryId || null;
          brandId = product.brandId || null;
          fallbackImage = product.thumbnail || null;
        }
      }

      // Authoritative unit price ALWAYS comes from database catalog
      const unitPrice = Number(Number(variant.price).toFixed(2));
      const lineSubtotal = Number((unitPrice * qty).toFixed(2));
      const displayName = variant.color ? `${variant.title || productName} - ${variant.color}` : productName;

      // Automatic storefront offer (respecting global usageLimit, perUserLimit, and optional maxQuantityPerOrder)
      const lineCandidateOffers = eligibleAutomaticOffers.filter((offer) => {
        if (!offer.id || offer.maxQuantityPerOrder == null) return true;
        return (remainingOfferUnits.get(offer.id) ?? 0) > 0;
      });
      const auto = resolveAutomaticOfferDiscount(
        unitPrice,
        { productId: variant.productId, categoryId, brandId },
        lineCandidateOffers
      );

      let discountableQty = qty;
      if (auto.offer && auto.offer.id && auto.offer.maxQuantityPerOrder != null) {
        const rem = remainingOfferUnits.get(auto.offer.id) ?? 0;
        discountableQty = Math.max(0, Math.min(qty, rem));
        remainingOfferUnits.set(auto.offer.id, Math.max(0, rem - discountableQty));
      }

      const autoLineDiscount = Number(Math.min(lineSubtotal, auto.unitDiscount * discountableQty).toFixed(2));
      const appliedAutoOfferId = autoLineDiscount > 0 && auto.offer?.id ? auto.offer.id : null;
      if (appliedAutoOfferId && auto.offer) {
        appliedOfferIdSet.add(appliedAutoOfferId);
        offerPerUserLimits[appliedAutoOfferId] = auto.offer.perUserLimit ?? null;
      }

      resolvedLines.push({
        productId: variant.productId,
        categoryId,
        brandId,
        autoOfferId: appliedAutoOfferId,
        snapshot: {
          productId: variant.productId,
          variantId: variant.id,
          productName: displayName,
          sku: variant.sku,
          size: variant.size,
          color: variant.color,
          quantity: qty,
          unitPrice,
          discount: autoLineDiscount,
          subtotal: lineSubtotal,
          weight: variant.weight ?? null,
          imageUrl: (variant as any).images?.[0] || rawItem.image || rawItem.imageUrl || fallbackImage || null,
        },
      });
    }

    const subtotal = Number(
      resolvedLines.reduce((sum, line) => sum + line.snapshot.subtotal, 0).toFixed(2)
    );

    const automaticDiscount = Number(
      resolvedLines.reduce((sum, line) => sum + line.snapshot.discount, 0).toFixed(2)
    );
    const netOf = (line: ResolvedLine) =>
      Number(Math.max(0, line.snapshot.subtotal - line.snapshot.discount).toFixed(2));

    let couponDiscount = 0;
    let validatedCouponId: string | null = null;

    if (input.couponId && typeof input.couponId === 'string' && input.couponId.trim().length > 0) {
      const couponKey = input.couponId.trim();
      const offer = await this.resolveOffer(couponKey);
      if (!offer) {
        throw new ValidationError('Invalid coupon or offer code');
      }
      if (!offer.isCurrentlyValid()) {
        throw new ValidationError('This coupon has expired or is no longer active');
      }
      if (offer.usageLimit != null && offer.usedCount >= offer.usageLimit) {
        throw new ValidationError('This coupon has reached its maximum usage limit');
      }
      if (offer.perUserLimit != null) {
        if (offer.perUserLimit <= 0) {
          throw new ValidationError('This coupon is no longer available');
        }
        const userUsage = await this.getUserCouponUsage(input.userId, offer.id || couponKey);
        if (userUsage >= offer.perUserLimit) {
          throw new ValidationError('You have already reached the per-user usage limit for this coupon');
        }
      }

      const hasScope =
        offer.applicableProductIds.length > 0 ||
        offer.applicableCategoryIds.length > 0 ||
        offer.applicableBrandIds.length > 0;

      const scopedLines = hasScope
        ? resolvedLines.filter(
            (l) =>
              offer.applicableProductIds.includes(l.productId) ||
              (l.categoryId ? offer.applicableCategoryIds.includes(l.categoryId) : false) ||
              (l.brandId ? offer.applicableBrandIds.includes(l.brandId) : false)
          )
        : resolvedLines;
      // Never stack the same offer twice on a line it already discounts automatically
      const eligibleLines = scopedLines.filter((l) => !offer.id || l.autoOfferId !== offer.id);

      let couponRemainingUnits = offer.maxQuantityPerOrder != null ? offer.maxQuantityPerOrder : Infinity;
      const lineEligibleNets = eligibleLines.map((line) => {
        const lineNet = netOf(line);
        if (!Number.isFinite(couponRemainingUnits)) return lineNet;
        const lineQty = Math.max(1, line.snapshot.quantity || 1);
        const cappedQty = Math.max(0, Math.min(lineQty, couponRemainingUnits));
        couponRemainingUnits = Math.max(0, couponRemainingUnits - cappedQty);
        return Number(((lineNet * cappedQty) / lineQty).toFixed(2));
      });

      // Coupons apply to the amount still payable after automatic offers (and maxQuantityPerOrder if configured)
      const eligibleSubtotal = Number(
        lineEligibleNets.reduce((sum, net) => sum + net, 0).toFixed(2)
      );

      if (eligibleSubtotal <= 0) {
        throw new ValidationError('This coupon is not applicable to any item in your order');
      }
      if (offer.minOrderValue != null && eligibleSubtotal < offer.minOrderValue) {
        throw new ValidationError(
          `Minimum order value of ₹${offer.minOrderValue} is required to apply this coupon`
        );
      }

      let rawDiscount = 0;
      if (offer.discountType === 'PERCENTAGE') {
        const pct = Math.max(0, Math.min(100, offer.discountValue));
        rawDiscount = (eligibleSubtotal * pct) / 100;
      } else {
        rawDiscount = Math.max(0, offer.discountValue);
      }

      if (offer.maxDiscountAmount != null && offer.maxDiscountAmount > 0) {
        rawDiscount = Math.min(rawDiscount, offer.maxDiscountAmount);
      }

      couponDiscount = Number(Math.max(0, Math.min(eligibleSubtotal, rawDiscount)).toFixed(2));
      validatedCouponId = offer.id || couponKey;
      if (validatedCouponId) {
        offerPerUserLimits[validatedCouponId] = offer.perUserLimit ?? null;
      }

      // Proportionally allocate the coupon on top of any automatic line discount
      if (couponDiscount > 0 && eligibleLines.length > 0) {
        let allocated = 0;
        eligibleLines.forEach((line, index) => {
          const share =
            index === eligibleLines.length - 1
              ? Number(Math.max(0, couponDiscount - allocated).toFixed(2))
              : Number(((lineEligibleNets[index] / eligibleSubtotal) * couponDiscount).toFixed(2));
          allocated = Number((allocated + share).toFixed(2));
          line.snapshot.discount = Number(Math.min(line.snapshot.subtotal, line.snapshot.discount + share).toFixed(2));
        });
      }
    }

    const totals = computeAuthoritativeTotalsPaise({
      subtotalPaise: toPaise(subtotal),
      discountPaise: toPaise(automaticDiscount + couponDiscount),
      storeConfig,
    });

    return {
      items: resolvedLines.map((l) => l.snapshot),
      subtotal: totals.subtotal,
      discount: totals.discount,
      eligibleShippingSubtotal: totals.eligibleShippingSubtotal,
      shippingCharge: totals.shippingResult.shippingCharge,
      tax: totals.tax,
      totalAmount: totals.totalAmount,
      currency: 'INR',
      pricingCalculatedAt: new Date().toISOString(),
      shippingConfigSnapshot: {
        shippingMode: totals.shippingResult.shippingMode,
        freeShippingThreshold: totals.shippingResult.freeShippingThreshold,
        standardShippingFee: totals.shippingResult.standardShippingFee,
        rule: totals.shippingResult.rule,
      },
      couponId: validatedCouponId,
      appliedOfferIds: Array.from(appliedOfferIdSet),
      offerPerUserLimits,
      storeConfig,
    };
  }

  private async resolveOffer(couponKey: string): Promise<Offer | null> {
    if (!this.offerRepo) return null;
    if (mongoose.Types.ObjectId.isValid(couponKey)) {
      const byId = await this.offerRepo.findById(couponKey);
      if (byId) return byId;
    }
    return this.offerRepo.findByCode(couponKey);
  }

  private async getUserCouponUsage(userId: string, couponId: string): Promise<number> {
    if (this.customCountUserCouponUsage) {
      return this.customCountUserCouponUsage(userId, couponId);
    }
    if (this.offerRepo?.getUserUsageCount && mongoose.connection.readyState === 1) {
      return this.offerRepo.getUserUsageCount(couponId, userId);
    }
    if (mongoose.connection.readyState !== 1) return 0;
    return OrderModel.countDocuments({
      userId,
      orderStatus: { $ne: 'CANCELLED' },
      paymentStatus: { $ne: 'FAILED' },
      $or: [{ couponId }, { appliedOfferIds: couponId }],
    }).exec();
  }

  public async atomicClaimCoupon(
    offerId: string | null | undefined,
    options?: { userId?: string | null; perUserLimit?: number | null }
  ): Promise<boolean> {
    if (!offerId || !this.offerRepo) {
      return false;
    }

    let perUserLimit = options?.perUserLimit;
    if (perUserLimit === undefined && options?.userId && this.offerRepo.atomicClaimForUser) {
      const found = await this.offerRepo.findById(offerId).catch(() => null);
      perUserLimit = found?.perUserLimit ?? null;
    }

    let perUserClaimed = false;
    if (options?.userId && perUserLimit != null && this.offerRepo.atomicClaimForUser) {
      perUserClaimed = await this.offerRepo.atomicClaimForUser(offerId, options.userId, perUserLimit);
      if (!perUserClaimed) {
        throw new ValidationError('You have already reached the per-user usage limit for this offer');
      }
    }

    if (this.offerRepo.atomicIncrementUsage) {
      const updated = await this.offerRepo.atomicIncrementUsage(offerId);
      if (!updated) {
        if (perUserClaimed && options?.userId && this.offerRepo.atomicReleaseForUser) {
          await this.offerRepo.atomicReleaseForUser(offerId, options.userId).catch(() => undefined);
        }
        throw new ValidationError('This coupon has reached its maximum usage limit or is no longer active');
      }
      return true;
    }

    return perUserClaimed;
  }

  public async releaseCouponClaim(offerId: string | null | undefined, userId?: string | null): Promise<void> {
    if (!offerId || !this.offerRepo) {
      return;
    }
    if (this.offerRepo.atomicDecrementUsage) {
      await this.offerRepo.atomicDecrementUsage(offerId).catch(() => undefined);
    }
    if (userId && this.offerRepo.atomicReleaseForUser) {
      await this.offerRepo.atomicReleaseForUser(offerId, userId).catch(() => undefined);
    }
  }

  /**
   * Atomically claims all offers used in a checkout pricing result (both promo coupon
   * and any automatic storefront offers), rolling back prior claims if any offer fails.
   */
  public async atomicClaimCheckoutOffers(
    userId: string,
    pricing: Pick<CheckoutPricingResult, 'couponId' | 'appliedOfferIds' | 'offerPerUserLimits'>
  ): Promise<ClaimedOfferRecord[]> {
    if (!this.offerRepo) return [];

    const offerIds = Array.from(
      new Set([
        ...(pricing.appliedOfferIds || []),
        ...(pricing.couponId ? [pricing.couponId] : []),
      ].filter((id): id is string => typeof id === 'string' && id.trim().length > 0))
    );

    const claimed: ClaimedOfferRecord[] = [];
    try {
      for (const offerId of offerIds) {
        let perUserLimit = pricing.offerPerUserLimits?.[offerId];
        if (perUserLimit === undefined && this.offerRepo.findById) {
          const found = await this.offerRepo.findById(offerId).catch(() => null);
          perUserLimit = found?.perUserLimit ?? null;
        }

        let claimedPerUser = false;
        if (perUserLimit != null && userId && this.offerRepo.atomicClaimForUser) {
          claimedPerUser = await this.offerRepo.atomicClaimForUser(offerId, userId, perUserLimit);
          if (!claimedPerUser) {
            throw new ConflictError('You have already reached the per-user usage limit for an offer in your cart.');
          }
        }

        let claimedGlobal = false;
        if (this.offerRepo.atomicIncrementUsage) {
          const updated = await this.offerRepo.atomicIncrementUsage(offerId);
          if (!updated) {
            if (claimedPerUser && userId && this.offerRepo.atomicReleaseForUser) {
              await this.offerRepo.atomicReleaseForUser(offerId, userId).catch(() => undefined);
            }
            throw new ConflictError(
              'An offer or coupon in your order has just reached its usage limit. Please review your updated price.'
            );
          }
          claimedGlobal = true;
        }

        if (claimedGlobal || claimedPerUser) {
          claimed.push({ offerId, claimedGlobal, claimedPerUser });
        }
      }
      return claimed;
    } catch (error) {
      await this.releaseCheckoutOfferClaims({ userId, claimedOffers: claimed });
      throw error;
    }
  }

  public async releaseCheckoutOfferClaims(params: {
    userId?: string | null;
    couponId?: string | null;
    appliedOfferIds?: string[] | null;
    claimedOffers?: ClaimedOfferRecord[];
  }): Promise<void> {
    if (!this.offerRepo) return;

    if (params.claimedOffers && params.claimedOffers.length > 0) {
      for (const record of params.claimedOffers) {
        if (record.claimedGlobal && this.offerRepo.atomicDecrementUsage) {
          await this.offerRepo.atomicDecrementUsage(record.offerId).catch(() => undefined);
        }
        if (record.claimedPerUser && params.userId && this.offerRepo.atomicReleaseForUser) {
          await this.offerRepo.atomicReleaseForUser(record.offerId, params.userId).catch(() => undefined);
        }
      }
      return;
    }

    const offerIds = Array.from(
      new Set([
        ...(params.appliedOfferIds || []),
        ...(params.couponId ? [params.couponId] : []),
      ].filter((id): id is string => typeof id === 'string' && id.trim().length > 0))
    );

    for (const offerId of offerIds) {
      if (this.offerRepo.atomicDecrementUsage) {
        await this.offerRepo.atomicDecrementUsage(offerId).catch(() => undefined);
      }
      if (params.userId && this.offerRepo.atomicReleaseForUser) {
        await this.offerRepo.atomicReleaseForUser(offerId, params.userId).catch(() => undefined);
      }
    }
  }
}
