/**
 * @file offer-limits.spec.ts
 * @description Comprehensive tests for offer global limits, per-user limits,
 * per-order item quantity caps, concurrent claim race safety, fallback behavior,
 * and cancellation/payment-failure rollbacks across both automatic offers and coupons.
 */

import { Offer, OfferProps } from '../../../../offers/domain/entities/offer.entity';
import { createOfferSchema, updateOfferSchema } from '../../../../offers/application/dtos/offer.dto';
import {
  CreateOfferUseCase,
  UpdateOfferUseCase,
} from '../../../../offers/application/use-cases/offer.use-cases';
import { IOfferRepository } from '../../../../offers/domain/repositories/offer.repository.interface';
import { ProductVariant } from '../../../../products/domain/entities/product-variant.entity';
import { CheckoutPricingService } from '../checkout-pricing.service';
import { Order } from '../../../domain/entities/order.entity';
import { PlaceOrderUseCase, CancelOrderUseCase } from '../../use-cases/order.use-cases';
import {
  CreateRazorpayOrderUseCase,
  RecordPaymentFailureUseCase,
} from '../../../../payments/application/use-cases/payment.use-cases';
import { HandleRazorpayWebhookUseCase } from '../../../../payments/application/use-cases/razorpay-webhook.use-case';
import { AuditLogService } from '../../../../audit-logs/application/services/audit-log.service';
import { NotificationService } from '../../../../notifications/application/services/notification.service';

function makeOffer(overrides: Partial<OfferProps> = {}): Offer {
  return Offer.reconstitute({
    id: overrides.id ?? 'offer-1',
    title: overrides.title ?? 'Flash Deal',
    description: null,
    code: overrides.code ?? null,
    offerType: overrides.offerType ?? 'CELEBRATION',
    discountType: overrides.discountType ?? 'PERCENTAGE',
    discountValue: overrides.discountValue ?? 20,
    minOrderValue: overrides.minOrderValue ?? null,
    maxDiscountAmount: overrides.maxDiscountAmount ?? null,
    applicableProductIds: overrides.applicableProductIds ?? [],
    applicableCategoryIds: overrides.applicableCategoryIds ?? [],
    applicableBrandIds: overrides.applicableBrandIds ?? [],
    isLimitedTime: false,
    startDate: null,
    endDate: null,
    banner: null,
    badgeText: null,
    badgeColor: null,
    priority: overrides.priority ?? 10,
    isActive: overrides.isActive ?? true,
    usageLimit: overrides.usageLimit ?? null,
    usedCount: overrides.usedCount ?? 0,
    perUserLimit: overrides.perUserLimit ?? null,
    maxQuantityPerOrder: overrides.maxQuantityPerOrder ?? null,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
}

function makeVariant(id: string, price = 1000, stock = 50, productId = 'prod-1'): ProductVariant {
  return ProductVariant.reconstitute({
    id,
    productId,
    sku: `SKU-${id}`,
    title: `Product ${id}`,
    color: 'Black',
    size: 'M',
    price,
    stock,
    lowStockThreshold: 5,
    weight: 300,
    images: [],
    isDefault: true,
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
}

function createInMemoryOfferRepo(initialOffers: Offer[] = []) {
  const offers = new Map<string, Offer>();
  const userUsage = new Map<string, number>();

  for (const o of initialOffers) {
    offers.set(o.id, o);
  }

  const keyFor = (offerId: string, userId: string) => `${offerId}::${userId}`;

  const repo: IOfferRepository = {
    save: jest.fn(async (offer: Offer) => {
      const id = offer.id || `offer-${offers.size + 1}`;
      const persisted = Offer.reconstitute({ ...offer.toJSON(), id });
      offers.set(id, persisted);
      return persisted;
    }),
    findById: jest.fn(async (id: string) => {
      const o = offers.get(id);
      return o ? Offer.reconstitute(o.toJSON()) : null;
    }),
    findByCode: jest.fn(async (code: string) => {
      for (const o of offers.values()) {
        if (o.code && o.code.toUpperCase() === code.trim().toUpperCase()) {
          return Offer.reconstitute(o.toJSON());
        }
      }
      return null;
    }),
    findAll: jest.fn(async () => ({
      data: Array.from(offers.values()),
      total: offers.size,
    })),
    findActive: jest.fn(async () =>
      Array.from(offers.values()).filter((o) => o.isCurrentlyValid())
    ),
    findBanners: jest.fn(async () =>
      Array.from(offers.values()).filter((o) => o.isCurrentlyValid() && o.banner?.showOnHome)
    ),
    findOffersForProduct: jest.fn(async (productId: string) =>
      Array.from(offers.values()).filter(
        (o) =>
          o.isCurrentlyValid() &&
          (o.applicableProductIds.includes(productId) ||
            (o.applicableProductIds.length === 0 &&
              o.applicableCategoryIds.length === 0 &&
              o.applicableBrandIds.length === 0))
      )
    ),
    atomicIncrementUsage: jest.fn(async (offerId: string) => {
      const o = offers.get(offerId);
      if (!o || !o.isActive) return null;
      if (o.usageLimit != null && o.usedCount >= o.usageLimit) return null;
      const updated = Offer.reconstitute({
        ...o.toJSON(),
        usedCount: o.usedCount + 1,
        updatedAt: new Date(),
      });
      offers.set(offerId, updated);
      return updated;
    }),
    atomicDecrementUsage: jest.fn(async (offerId: string) => {
      const o = offers.get(offerId);
      if (!o || o.usedCount <= 0) return;
      offers.set(
        offerId,
        Offer.reconstitute({
          ...o.toJSON(),
          usedCount: o.usedCount - 1,
          updatedAt: new Date(),
        })
      );
    }),
    atomicClaimForUser: jest.fn(async (offerId: string, userId: string, perUserLimit: number) => {
      const current = userUsage.get(keyFor(offerId, userId)) ?? 0;
      if (current >= perUserLimit) return false;
      userUsage.set(keyFor(offerId, userId), current + 1);
      return true;
    }),
    atomicReleaseForUser: jest.fn(async (offerId: string, userId: string) => {
      const current = userUsage.get(keyFor(offerId, userId)) ?? 0;
      if (current > 0) userUsage.set(keyFor(offerId, userId), current - 1);
    }),
    getUserUsageCount: jest.fn(async (offerId: string, userId: string) => {
      return userUsage.get(keyFor(offerId, userId)) ?? 0;
    }),
    delete: jest.fn(async (id: string) => offers.delete(id)),
  };

  return { repo, offers, userUsage };
}

describe('Offer Limits, Per-User Caps, Multi-Qty Guard & Rollback', () => {
  beforeEach(() => {
    jest.spyOn(NotificationService, 'getInstance').mockReturnValue({ notify: jest.fn() } as any);
    jest.spyOn(AuditLogService, 'getInstance').mockReturnValue({ record: jest.fn() } as any);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('DTO Validation & Admin Create/Update Use Cases', () => {
    it('validates and persists usageLimit, perUserLimit, and maxQuantityPerOrder without clobbering usedCount', async () => {
      const parsed = createOfferSchema.parse({
        title: 'VIP Diwali Sale',
        offerType: 'CELEBRATION',
        discountType: 'PERCENTAGE',
        discountValue: 25,
        usageLimit: 100,
        perUserLimit: 2,
        maxQuantityPerOrder: 3,
      });

      expect(parsed.usageLimit).toBe(100);
      expect(parsed.perUserLimit).toBe(2);
      expect(parsed.maxQuantityPerOrder).toBe(3);

      // Nullable inputs clear limits cleanly without coercing null to 0
      const cleared = updateOfferSchema.parse({
        usageLimit: null,
        perUserLimit: '',
        maxQuantityPerOrder: null,
      });
      expect(cleared.usageLimit).toBeNull();
      expect(cleared.perUserLimit).toBeNull();
      expect(cleared.maxQuantityPerOrder).toBeNull();

      const { repo } = createInMemoryOfferRepo();
      const createUC = new CreateOfferUseCase(repo);
      const created = await createUC.execute(parsed as any);

      expect(created.usageLimit).toBe(100);
      expect(created.perUserLimit).toBe(2);
      expect(created.maxQuantityPerOrder).toBe(3);
      expect(created.usedCount).toBe(0);

      // Simulate 5 redemptions
      for (let i = 0; i < 5; i++) {
        await repo.atomicIncrementUsage!(created.id);
      }

      const updateUC = new UpdateOfferUseCase(repo);
      const updated = await updateUC.execute({
        id: created.id,
        data: { usageLimit: 50, perUserLimit: 1, maxQuantityPerOrder: 2 },
      });
      expect(updated.usageLimit).toBe(50);
      expect(updated.perUserLimit).toBe(1);
      expect(updated.maxQuantityPerOrder).toBe(2);
      expect(updated.usedCount).toBe(5);
    });
  });

  describe('CheckoutPricingService Limit Enforcement', () => {
    const storeConfig = async () => ({
      maintenanceMode: false,
      codEnabled: true,
      codMaxLimit: 50000,
      isTaxInclusive: true,
      taxRatePercent: 18,
      shippingMode: 'FREE_ALL' as const,
    });

    it('excludes globally exhausted automatic offers and falls back to the next valid offer', async () => {
      const exhausted = makeOffer({ id: 'o-exhausted', discountValue: 50, usageLimit: 5, usedCount: 5 });
      const fallback = makeOffer({ id: 'o-fallback', discountValue: 10, usageLimit: 50, usedCount: 1 });
      expect(exhausted.isCurrentlyValid()).toBe(false);

      const { repo } = createInMemoryOfferRepo([exhausted, fallback]);
      const pricing = new CheckoutPricingService({
        variantRepo: { findById: jest.fn(async () => makeVariant('v1', 1000)) } as any,
        offerRepo: repo,
        getStoreConfig: storeConfig,
      });

      const quote = await pricing.calculateCheckoutPricing({
        userId: 'user-1',
        items: [{ variantId: 'v1', quantity: 1 }],
      });

      expect(quote.discount).toBe(100);
      expect(quote.totalAmount).toBe(900);
      expect(quote.appliedOfferIds).toEqual(['o-fallback']);
    });

    it('skips automatic offers whose perUserLimit the customer already exhausted and uses fallback', async () => {
      const vipOnce = makeOffer({ id: 'o-vip', discountValue: 30, perUserLimit: 1 });
      const regular = makeOffer({ id: 'o-reg', discountValue: 10, perUserLimit: null });

      const { repo } = createInMemoryOfferRepo([vipOnce, regular]);
      const pricing = new CheckoutPricingService({
        variantRepo: { findById: jest.fn(async () => makeVariant('v1', 1000)) } as any,
        offerRepo: repo,
        getStoreConfig: storeConfig,
        countUserCouponUsage: jest.fn(async (_uid: string, offerId: string) =>
          offerId === 'o-vip' ? 1 : 0
        ),
      });

      const quote = await pricing.calculateCheckoutPricing({
        userId: 'user-1',
        items: [{ variantId: 'v1', quantity: 1 }],
      });

      expect(quote.discount).toBe(100);
      expect(quote.appliedOfferIds).toEqual(['o-reg']);
    });

    it('caps discounted units across single and multi-variant cart lines when maxQuantityPerOrder is set', async () => {
      const limitedQtyOffer = makeOffer({
        id: 'o-qtycap',
        discountType: 'PERCENTAGE',
        discountValue: 50,
        maxQuantityPerOrder: 2,
      });

      const variants = new Map<string, ProductVariant>([
        ['v-size-m', makeVariant('v-size-m', 1000, 50, 'prod-1')],
        ['v-size-l', makeVariant('v-size-l', 1000, 50, 'prod-1')],
      ]);

      const { repo } = createInMemoryOfferRepo([limitedQtyOffer]);
      const pricing = new CheckoutPricingService({
        variantRepo: { findById: jest.fn(async (id: string) => variants.get(id) ?? null) } as any,
        offerRepo: repo,
        getStoreConfig: storeConfig,
      });

      // Buying 5 units in one line only discounts 2 units (2 * 500 = 1000)
      const singleLine = await pricing.calculateCheckoutPricing({
        userId: 'user-1',
        items: [{ variantId: 'v-size-m', quantity: 5 }],
      });
      expect(singleLine.subtotal).toBe(5000);
      expect(singleLine.discount).toBe(1000);
      expect(singleLine.totalAmount).toBe(4000);

      // Buying Size M x 2 + Size L x 2 shares the global maxQuantityPerOrder=2 cap across lines!
      const splitLines = await pricing.calculateCheckoutPricing({
        userId: 'user-1',
        items: [
          { variantId: 'v-size-m', quantity: 2 },
          { variantId: 'v-size-l', quantity: 2 },
        ],
      });
      expect(splitLines.subtotal).toBe(4000);
      expect(splitLines.discount).toBe(1000);
      expect(splitLines.items[0].discount).toBe(1000);
      expect(splitLines.items[1].discount).toBe(0);
    });

    it('also applies maxQuantityPerOrder cap to promo coupons', async () => {
      const coupon = makeOffer({
        id: 'cpn-limited',
        code: 'MAX2',
        offerType: 'PRODUCT',
        discountType: 'PERCENTAGE',
        discountValue: 50,
        maxQuantityPerOrder: 2,
        applicableProductIds: ['prod-1'],
      });
      const { repo } = createInMemoryOfferRepo([coupon]);
      const pricing = new CheckoutPricingService({
        variantRepo: { findById: jest.fn(async () => makeVariant('v1', 1000, 50, 'prod-1')) } as any,
        offerRepo: repo,
        getStoreConfig: storeConfig,
      });

      // Prevent automatic offer matching by passing custom productRepo/none? Wait: offerRepo.findActive returns coupon above
      // because code isn't excluded there; notice calculateCheckoutPricing skips stacking the SAME offer twice, so make auto empty:
      (repo.findActive as jest.Mock).mockResolvedValueOnce([]);

      const quoted = await pricing.calculateCheckoutPricing({
        userId: 'user-1',
        items: [{ variantId: 'v1', quantity: 5 }],
        couponId: 'MAX2',
      });

      expect(quoted.subtotal).toBe(5000);
      expect(quoted.discount).toBe(1000); // 50% of 2 units only = 1000
      expect(quoted.couponId).toBe('cpn-limited');
    });
  });

  describe('Concurrent Atomic Claims, PlaceOrder, Cancel & Razorpay Failure Rollback', () => {
    const buildHarness = (initialOffers: Offer[]) => {
      const { repo: offerRepo, offers, userUsage } = createInMemoryOfferRepo(initialOffers);
      const variants = new Map<string, ProductVariant>([['v1', makeVariant('v1', 1000, 100, 'prod-1')]]);
      const orders = new Map<string, Order>();

      const variantRepo: any = {
        findById: jest.fn(async (id: string) => variants.get(id) ?? null),
        save: jest.fn(async (v: ProductVariant) => {
          variants.set(v.id, v);
          return v;
        }),
        atomicDeductStock: jest.fn(async (id: string, qty: number) => {
          const v = variants.get(id);
          if (!v || v.stock < qty) return null;
          const updated = makeVariant(id, v.price, v.stock - qty, v.productId);
          variants.set(id, updated);
          return updated;
        }),
        atomicReleaseStock: jest.fn(async (id: string, qty: number) => {
          const v = variants.get(id);
          if (!v) return null;
          const updated = makeVariant(id, v.price, v.stock + qty, v.productId);
          variants.set(id, updated);
          return updated;
        }),
      };

      const orderRepo: any = {
        save: jest.fn(async (o: Order) => {
          const id = o.id || `ord-${orders.size + 1}`;
          const saved = Order.reconstitute({ ...o.toJSON(), id });
          orders.set(id, saved);
          return saved;
        }),
        findById: jest.fn(async (id: string) => {
          const o = orders.get(id);
          return o ? Order.reconstitute(o.toJSON()) : null;
        }),
        atomicCancelOrder: jest.fn(async (id: string, params: any) => {
          const existing = orders.get(id);
          if (!existing || existing.orderStatus === 'CANCELLED') return null;
          existing.cancel(params);
          orders.set(id, existing);
          return existing;
        }),
        atomicMarkPaymentFailed: jest.fn(async (id: string, reason: string) => {
          const existing = orders.get(id);
          if (!existing || existing.paymentStatus !== 'PENDING') return null;
          existing.updatePaymentStatus('FAILED');
          existing.cancel({ reason, isAdmin: true });
          orders.set(id, existing);
          return existing;
        }),
      };

      const cartRepo: any = {
        findByUserId: jest.fn(async () => ({ items: [{ variantId: 'v1', quantity: 1 }], clear: jest.fn() })),
        save: jest.fn(async () => undefined),
      };

      const addressRepo: any = {
        findById: jest.fn(async (id: string) => ({
          id,
          userId: null,
          fullName: 'Test User',
          phone: '9876543210',
          street: '12 MG Road',
          city: 'Bengaluru',
          state: 'Karnataka',
          country: 'India',
          zipCode: '560001',
        })),
      };

      const inventoryRepo: any = { findByVariantId: jest.fn(async () => null), save: jest.fn() };
      const stockLogRepo: any = { save: jest.fn() };

      const pricingService = new CheckoutPricingService({
        variantRepo,
        offerRepo,
        getStoreConfig: async () => ({
          maintenanceMode: false,
          codEnabled: true,
          codMaxLimit: 50000,
          isTaxInclusive: true,
          taxRatePercent: 18,
          shippingMode: 'FREE_ALL',
        }),
      });

      const placeOrderUC = new PlaceOrderUseCase(
        orderRepo,
        cartRepo,
        variantRepo,
        inventoryRepo,
        stockLogRepo,
        addressRepo,
        pricingService
      );

      const cancelOrderUC = new CancelOrderUseCase(
        orderRepo,
        variantRepo,
        inventoryRepo,
        stockLogRepo,
        { findByOrderId: jest.fn(async () => null) } as any,
        offerRepo
      );

      return {
        offerRepo,
        offers,
        userUsage,
        variants,
        orders,
        variantRepo,
        orderRepo,
        cartRepo,
        inventoryRepo,
        stockLogRepo,
        addressRepo,
        pricingService,
        placeOrderUC,
        cancelOrderUC,
      };
    };

    it('blocks concurrent perUserLimit=1 automatic offer double-claims and rolls back loser stock', async () => {
      const autoPerUser = makeOffer({
        id: 'auto-1',
        discountValue: 30,
        usageLimit: 100,
        perUserLimit: 1,
      });
      const h = buildHarness([autoPerUser]);

      const [r1, r2] = await Promise.allSettled([
        h.placeOrderUC.execute({
          userId: 'user-race',
          data: {
            paymentMethod: 'COD',
            addressId: 'addr-1',
            directBuyItem: { variantId: 'v1', quantity: 1 },
          },
        }),
        h.placeOrderUC.execute({
          userId: 'user-race',
          data: {
            paymentMethod: 'COD',
            addressId: 'addr-1',
            directBuyItem: { variantId: 'v1', quantity: 1 },
          },
        }),
      ]);

      const fulfilled = [r1, r2].filter((r): r is PromiseFulfilledResult<any> => r.status === 'fulfilled');
      const rejected = [r1, r2].filter((r): r is PromiseRejectedResult => r.status === 'rejected');

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(fulfilled[0].value.appliedOfferIds).toEqual(['auto-1']);
      expect(fulfilled[0].value.totalAmount).toBe(700);
      expect(h.offers.get('auto-1')!.usedCount).toBe(1);
      expect(h.userUsage.get('auto-1::user-race')).toBe(1);
      expect(h.variants.get('v1')!.stock).toBe(99);
    });

    it('releases both automatic offer and coupon claims on order cancellation so user can order again', async () => {
      const autoOffer = makeOffer({ id: 'auto-2', discountValue: 20, usageLimit: 10, perUserLimit: 1 });
      const coupon = makeOffer({
        id: 'cpn-2',
        code: 'EXTRA50',
        offerType: 'PRODUCT',
        discountType: 'FLAT',
        discountValue: 50,
        usageLimit: 10,
        perUserLimit: 1,
        applicableProductIds: ['prod-1'],
      });
      const h = buildHarness([autoOffer, coupon]);

      const order = await h.placeOrderUC.execute({
        userId: 'user-cancel',
        data: {
          paymentMethod: 'COD',
          addressId: 'addr-1',
          couponId: 'EXTRA50',
          directBuyItem: { variantId: 'v1', quantity: 1 },
        },
      });

      expect(order.appliedOfferIds).toEqual(['auto-2']);
      expect(order.couponId).toBe('cpn-2');
      expect(h.offers.get('auto-2')!.usedCount).toBe(1);
      expect(h.offers.get('cpn-2')!.usedCount).toBe(1);
      expect(h.userUsage.get('auto-2::user-cancel')).toBe(1);
      expect(h.userUsage.get('cpn-2::user-cancel')).toBe(1);

      await h.cancelOrderUC.execute({
        id: order.id,
        userId: 'user-cancel',
        data: { reason: 'Changed mind' },
      });

      expect(h.offers.get('auto-2')!.usedCount).toBe(0);
      expect(h.offers.get('cpn-2')!.usedCount).toBe(0);
      expect(h.userUsage.get('auto-2::user-cancel')).toBe(0);
      expect(h.userUsage.get('cpn-2::user-cancel')).toBe(0);

      // Customer can place the order again cleanly after cancellation released their per-user quota
      const reclaimedOrder = await h.placeOrderUC.execute({
        userId: 'user-cancel',
        data: {
          paymentMethod: 'COD',
          addressId: 'addr-1',
          couponId: 'EXTRA50',
          directBuyItem: { variantId: 'v1', quantity: 1 },
        },
      });
      expect(reclaimedOrder.appliedOfferIds).toEqual(['auto-2']);
      expect(reclaimedOrder.couponId).toBe('cpn-2');
      expect(h.offers.get('auto-2')!.usedCount).toBe(1);
      expect(h.userUsage.get('auto-2::user-cancel')).toBe(1);
    });

    it('rolls back automatic offer claims when Razorpay gateway creation fails or payment fails', async () => {
      const autoOffer = makeOffer({ id: 'auto-rzp', discountValue: 25, usageLimit: 5, perUserLimit: 1 });
      const h = buildHarness([autoOffer]);

      const failingGateway: any = {
        createGatewayOrder: jest.fn(async () => {
          throw new Error('Gateway down');
        }),
      };

      const createRzpUC = new CreateRazorpayOrderUseCase(
        h.orderRepo,
        h.cartRepo,
        h.variantRepo,
        h.inventoryRepo,
        h.stockLogRepo,
        h.addressRepo,
        failingGateway,
        { save: jest.fn(), atomicMarkFailed: jest.fn() } as any,
        h.pricingService,
        undefined,
        h.offerRepo
      );

      await expect(
        createRzpUC.execute({
          userId: 'user-rzp',
          addressId: 'addr-1',
          directBuyItem: { variantId: 'v1', quantity: 1 },
        })
      ).rejects.toThrow('Gateway down');

      // Gateway error rolled back offer claim + per-user usage + stock
      expect(h.offers.get('auto-rzp')!.usedCount).toBe(0);
      expect(h.userUsage.get('auto-rzp::user-rzp')).toBe(0);
      expect(h.variants.get('v1')!.stock).toBe(100);

      // Now succeed gateway creation, then record payment failure
      failingGateway.createGatewayOrder.mockResolvedValueOnce({
        id: 'rzp_ord_1',
        amount: 75000,
        currency: 'INR',
      });

      const rzpRes = await createRzpUC.execute({
        userId: 'user-rzp',
        addressId: 'addr-1',
        directBuyItem: { variantId: 'v1', quantity: 1 },
      });

      expect(h.offers.get('auto-rzp')!.usedCount).toBe(1);
      expect(h.userUsage.get('auto-rzp::user-rzp')).toBe(1);

      const failUC = new RecordPaymentFailureUseCase(
        h.orderRepo,
        h.variantRepo,
        h.inventoryRepo,
        h.stockLogRepo,
        undefined,
        undefined,
        h.offerRepo
      );

      await failUC.execute({ userId: 'user-rzp', orderId: rzpRes.orderId, reason: 'Cancelled by user' });
      expect(h.offers.get('auto-rzp')!.usedCount).toBe(0);
      expect(h.userUsage.get('auto-rzp::user-rzp')).toBe(0);
    });

    it('releases appliedOfferIds via Razorpay webhook payment.failed', async () => {
      const autoOffer = makeOffer({ id: 'auto-wh', discountValue: 15, usageLimit: 3, perUserLimit: 1 });
      const h = buildHarness([autoOffer]);
      await h.offerRepo.atomicClaimForUser!('auto-wh', 'user-wh', 1);
      await h.offerRepo.atomicIncrementUsage!('auto-wh');

      const pendingOrder = await h.orderRepo.save(
        Order.create({
          orderNumber: 'YOX-2026-888888',
          userId: 'user-wh',
          couponId: null,
          appliedOfferIds: ['auto-wh'],
          paymentId: null,
          subtotal: 1000,
          discount: 150,
          shippingCharge: 0,
          tax: 0,
          totalAmount: 850,
          paymentMethod: 'RAZORPAY',
          paymentStatus: 'PENDING',
          orderStatus: 'PLACED',
          shippingAddress: {
            fullName: 'WH User',
            phone: '9876543210',
            streetAddress: '1 Road',
            city: 'BLR',
            state: 'KA',
            country: 'India',
            postalCode: '560001',
          },
          items: [
            {
              productId: 'prod-1',
              variantId: 'v1',
              productName: 'Shirt',
              sku: 'SKU-v1',
              quantity: 1,
              unitPrice: 1000,
              discount: 150,
              subtotal: 1000,
            },
          ],
        })
      );

      const webhookUC = new HandleRazorpayWebhookUseCase(
        h.orderRepo,
        h.cartRepo,
        {
          findByGatewayOrderId: jest.fn(async () => ({ orderId: pendingOrder.id })),
          atomicMarkFailed: jest.fn(),
        } as any,
        { findByGatewayRefundId: jest.fn(async () => null) } as any,
        h.variantRepo,
        h.inventoryRepo,
        h.stockLogRepo,
        { verifyWebhookSignature: () => true } as any,
        undefined,
        {
          recordIfNew: jest.fn(async () => true),
          markProcessed: jest.fn(),
        },
        h.offerRepo
      );

      const raw = Buffer.from(
        JSON.stringify({
          event: 'payment.failed',
          payload: {
            payment: {
              entity: {
                id: 'pay_fail_1',
                order_id: 'rzp_ord_fail_1',
                error_description: 'Bank declined',
              },
            },
          },
        })
      );

      const res = await webhookUC.execute({ rawBody: raw, signature: 'sig', eventIdHeader: 'evt_fail_1' });
      expect(res.received).toBe(true);
      expect(h.offers.get('auto-wh')!.usedCount).toBe(0);
      expect(h.userUsage.get('auto-wh::user-wh')).toBe(0);
    });
  });
});
