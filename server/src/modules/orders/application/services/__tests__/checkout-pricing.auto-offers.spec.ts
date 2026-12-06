import { Offer } from '../../../../offers/domain/entities/offer.entity';
import { ProductVariant } from '../../../../products/domain/entities/product-variant.entity';
import {
  CheckoutPricingService,
  resolveAutomaticOfferDiscount,
} from '../checkout-pricing.service';

function makeOffer(overrides: Record<string, any>): Offer {
  return Offer.reconstitute({
    id: 'off-1',
    title: 'Offer',
    offerType: 'CELEBRATION',
    discountType: 'PERCENTAGE',
    discountValue: 10,
    applicableProductIds: [],
    applicableCategoryIds: [],
    applicableBrandIds: [],
    isLimitedTime: false,
    priority: 1,
    isActive: true,
    ...overrides,
  } as any);
}

function makeVariant(id: string, price: number, productId = 'prod-1'): ProductVariant {
  return ProductVariant.reconstitute({
    id,
    productId,
    sku: `SKU-${id}`,
    title: 'Oxford Shirt',
    color: 'Navy',
    size: 'M',
    price,
    stock: 10,
    lowStockThreshold: 2,
    images: [],
    isDefault: true,
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
}

function makeService(variants: ProductVariant[], offers: Offer[]) {
  const byId = new Map(variants.map((v) => [v.id, v]));
  return new CheckoutPricingService({
    variantRepo: { findById: jest.fn(async (id: string) => byId.get(id) ?? null) } as any,
    productRepo: {
      findById: jest.fn(async (id: string) => ({
        id,
        name: 'Oxford Shirt',
        isActive: true,
        categoryId: 'cat-shirts',
        brandId: 'brand-yox',
        thumbnail: null,
      })),
    } as any,
    offerRepo: {
      findActive: jest.fn(async () => offers),
      findById: jest.fn(async (id: string) => offers.find((o) => o.id === id) ?? null),
      findByCode: jest.fn(async (code: string) => offers.find((o) => o.code === code) ?? null),
    } as any,
    getStoreConfig: async () => ({ maintenanceMode: false, isTaxInclusive: true }),
    countUserCouponUsage: async () => 0,
  });
}

describe('resolveAutomaticOfferDiscount', () => {
  it('picks the best matching offer and rounds the offer price like the storefront', () => {
    const offers = [
      makeOffer({ id: 'pct', discountValue: 15 }),
      makeOffer({ id: 'flat', discountType: 'FLAT', discountValue: 100, applicableCategoryIds: ['cat-shirts'] }),
    ];
    const res = resolveAutomaticOfferDiscount(999, { productId: 'p', categoryId: 'cat-shirts' }, offers);
    // 15% of 999 = 149.85 -> displayed price round(849.15) = 849 -> unit discount 150
    expect(res.offer?.id).toBe('pct');
    expect(res.unitDiscount).toBe(150);
  });

  it('ignores offers scoped to other products and expired offers', () => {
    const offers = [
      makeOffer({ id: 'other', applicableProductIds: ['someone-else'], discountValue: 50 }),
      makeOffer({ id: 'expired', endDate: new Date(Date.now() - 1000), discountValue: 50 }),
    ];
    expect(resolveAutomaticOfferDiscount(1000, { productId: 'p' }, offers).unitDiscount).toBe(0);
  });

  it('caps percentage discounts at maxDiscountAmount', () => {
    const offers = [makeOffer({ discountValue: 50, maxDiscountAmount: 200 })];
    expect(resolveAutomaticOfferDiscount(1000, { productId: 'p' }, offers).unitDiscount).toBe(200);
  });
});

describe('CheckoutPricingService automatic offers', () => {
  it('charges the advertised offer price (discount stored on the line)', async () => {
    const service = makeService(
      [makeVariant('v1', 1999), makeVariant('v2', 500, 'prod-2')],
      [makeOffer({ discountValue: 10 })]
    );
    const pricing = await service.calculateCheckoutPricing({
      userId: 'u1',
      items: [
        { variantId: 'v1', quantity: 2 },
        { variantId: 'v2', quantity: 1 },
      ],
    });

    // v1: 1999 -> round(1799.1)=1799 (200 off each); v2: 500 -> 450 (50 off)
    expect(pricing.subtotal).toBe(4498);
    expect(pricing.items[0].discount).toBe(400);
    expect(pricing.items[1].discount).toBe(50);
    expect(pricing.discount).toBe(450);
    expect(pricing.totalAmount).toBe(4048);
  });

  it('charges catalog price when no offer is active', async () => {
    const service = makeService([makeVariant('v1', 1999)], []);
    const pricing = await service.calculateCheckoutPricing({ userId: 'u1', items: [{ variantId: 'v1', quantity: 1 }] });
    expect(pricing.discount).toBe(0);
    expect(pricing.totalAmount).toBe(1999);
  });

  it('applies a coupon on the net amount and never stacks the same offer twice', async () => {
    const auto = makeOffer({ id: 'auto', discountValue: 10 });
    const coupon = makeOffer({ id: 'cpn', code: 'EXTRA100', discountType: 'FLAT', discountValue: 100 });
    const service = makeService([makeVariant('v1', 1000)], [auto, coupon]);

    // Best automatic offer is 10% (100) vs flat 100 -> tie keeps the first (auto)
    const withCoupon = await service.calculateCheckoutPricing({
      userId: 'u1',
      items: [{ variantId: 'v1', quantity: 1 }],
      couponId: 'EXTRA100',
    });
    expect(withCoupon.totalAmount).toBe(800);
    expect(withCoupon.items[0].discount).toBe(200);

    const sameOfferAsCoupon = makeService([makeVariant('v1', 1000)], [makeOffer({ id: 'only', code: 'TEN', discountValue: 10 })]);
    await expect(
      sameOfferAsCoupon.calculateCheckoutPricing({ userId: 'u1', items: [{ variantId: 'v1', quantity: 1 }], couponId: 'TEN' })
    ).rejects.toThrow(/not applicable/);
  });
});
