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

export interface CheckoutPricingResult {
  items: OrderItemSnapshot[];
  subtotal: number;
  discount: number;
  eligibleShippingSubtotal: number;
  shippingCharge: number;
  tax: number;
  includedTaxAmount: number;
  taxRatePercent: number;
  isTaxInclusive: boolean;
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

export function allocateLineDiscountsPaise(subtotalPaise: number[], requestedDiscountPaise: number): number[] {
  const subtotals = subtotalPaise.map((value) => Math.max(0, Math.round(value)));
  const total = subtotals.reduce((sum, value) => sum + value, 0);
  const discount = Math.min(total, Math.max(0, Math.round(requestedDiscountPaise)));
  let remaining = discount;

  return subtotals.map((subtotal, index) => {
    if (discount === 0 || total === 0 || subtotal === 0) return 0;
    const share = index === subtotals.length - 1
      ? Math.min(subtotal, remaining)
      : Math.min(subtotal, remaining, Math.round((discount * subtotal) / total));
    remaining -= share;
    return share;
  });
}

export function computeAuthoritativeTotalsPaise(params: {
  subtotalPaise: number;
  discountPaise: number;
  storeConfig: StoreCheckoutConfig;
  taxableItems?: Array<{
    subtotalPaise: number;
    discountPaise?: number;
    taxRatePercent?: number | null;
  }>;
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

  const taxRatePercent = Math.max(0, Number(params.storeConfig.taxRatePercent) || 0);
  const isTaxInclusive = Boolean(params.storeConfig.isTaxInclusive);
  const taxableItemSubtotals = params.taxableItems?.map((item) => Math.max(0, Math.round(item.subtotalPaise))) || [];
  const hasExplicitLineDiscounts = Boolean(params.taxableItems?.length) &&
    params.taxableItems?.every((item) => typeof item.discountPaise === 'number');
  const allocatedDiscounts = hasExplicitLineDiscounts
    ? params.taxableItems!.map((item) => Math.max(0, Math.round(item.discountPaise || 0)))
    : allocateLineDiscountsPaise(taxableItemSubtotals, discountPaise);
  const taxBases = params.taxableItems?.length
    ? params.taxableItems.map((item, index) => ({
        amountPaise: Math.max(0, taxableItemSubtotals[index] - allocatedDiscounts[index]),
        ratePercent: Math.max(0, Number(item.taxRatePercent ?? taxRatePercent) || 0),
      }))
    : [{ amountPaise: eligibleSubtotalPaise, ratePercent: taxRatePercent }];
  const calculatedTaxPaise = taxBases.reduce((sum, item) =>
    sum + (isTaxInclusive
      ? item.ratePercent > 0 ? item.amountPaise - Math.round((item.amountPaise * 100) / (100 + item.ratePercent)) : 0
      : Math.round((item.amountPaise * item.ratePercent) / 100)), 0);
  const taxPaise = isTaxInclusive ? 0 : calculatedTaxPaise;
  const includedTaxPaise = isTaxInclusive ? calculatedTaxPaise : taxPaise;
  const totalAmountPaise = Math.max(0, eligibleSubtotalPaise + shippingResult.shippingChargePaise + taxPaise);

  return {
    subtotalPaise,
    discountPaise,
    eligibleSubtotalPaise,
    taxPaise,
    includedTaxPaise,
    totalAmountPaise,
    subtotal: fromPaise(subtotalPaise),
    discount: fromPaise(discountPaise),
    eligibleShippingSubtotal,
    shippingResult,
    tax: fromPaise(taxPaise),
    includedTaxAmount: fromPaise(includedTaxPaise),
    taxRatePercent,
    isTaxInclusive,
    totalAmount: fromPaise(totalAmountPaise),
  };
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
    const automaticOffers = await this.loadAutomaticOffers();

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
      let hsnCode: string | null = null;
      let productTaxRate: number | null = null;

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
          hsnCode = (product as any).hsnCode ?? null;
          productTaxRate = typeof (product as any).taxRatePercent === 'number' ? (product as any).taxRatePercent : null;
        }
      }

      // Authoritative unit price ALWAYS comes from database catalog
      const unitPrice = Number(Number(variant.price).toFixed(2));
      const lineSubtotal = Number((unitPrice * qty).toFixed(2));
      const displayName = variant.color ? `${variant.title || productName} - ${variant.color}` : productName;

      // Automatic storefront offer (the price shown on product, cart and checkout pages)
      const auto = resolveAutomaticOfferDiscount(
        unitPrice,
        { productId: variant.productId, categoryId, brandId },
        automaticOffers
      );
      const autoLineDiscount = Number(Math.min(lineSubtotal, auto.unitDiscount * qty).toFixed(2));

      resolvedLines.push({
        productId: variant.productId,
        categoryId,
        brandId,
        autoOfferId: auto.offer?.id ?? null,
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
          hsnCode,
          taxRatePercent: productTaxRate,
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

      // Coupons apply to the amount still payable after automatic offers
      const eligibleSubtotal = Number(
        eligibleLines.reduce((sum, line) => sum + netOf(line), 0).toFixed(2)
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

      // Proportionally allocate the coupon on top of any automatic line discount
      if (couponDiscount > 0 && eligibleLines.length > 0) {
        let allocated = 0;
        eligibleLines.forEach((line, index) => {
          const share =
            index === eligibleLines.length - 1
              ? Number(Math.max(0, couponDiscount - allocated).toFixed(2))
              : Number(((netOf(line) / eligibleSubtotal) * couponDiscount).toFixed(2));
          allocated = Number((allocated + share).toFixed(2));
          line.snapshot.discount = Number(Math.min(line.snapshot.subtotal, line.snapshot.discount + share).toFixed(2));
        });
      }
    }

    const totals = computeAuthoritativeTotalsPaise({
      subtotalPaise: toPaise(subtotal),
      discountPaise: toPaise(automaticDiscount + couponDiscount),
      storeConfig,
      taxableItems: resolvedLines.map((line) => ({
        subtotalPaise: toPaise(line.snapshot.subtotal),
        discountPaise: toPaise(line.snapshot.discount),
        taxRatePercent: line.snapshot.taxRatePercent,
      })),
    });

    return {
      items: resolvedLines.map((l) => l.snapshot),
      subtotal: totals.subtotal,
      discount: totals.discount,
      eligibleShippingSubtotal: totals.eligibleShippingSubtotal,
      shippingCharge: totals.shippingResult.shippingCharge,
      tax: totals.tax,
      includedTaxAmount: totals.includedTaxAmount,
      taxRatePercent: totals.taxRatePercent,
      isTaxInclusive: totals.isTaxInclusive,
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
    if (mongoose.connection.readyState !== 1) return 0;
    return OrderModel.countDocuments({
      userId,
      couponId,
      orderStatus: { $ne: 'CANCELLED' },
      paymentStatus: { $ne: 'FAILED' },
    }).exec();
  }

  public async atomicClaimCoupon(offerId: string | null | undefined): Promise<boolean> {
    if (!offerId || !this.offerRepo?.atomicIncrementUsage) {
      return false;
    }
    const updated = await this.offerRepo.atomicIncrementUsage(offerId);
    if (!updated) {
      throw new ValidationError('This coupon has reached its maximum usage limit or is no longer active');
    }
    return true;
  }

  public async releaseCouponClaim(offerId: string | null | undefined): Promise<void> {
    if (!offerId || !this.offerRepo?.atomicDecrementUsage) {
      return;
    }
    await this.offerRepo.atomicDecrementUsage(offerId).catch(() => undefined);
  }
}
