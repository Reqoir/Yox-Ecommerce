import {
  calculateShippingCharge,
  fromPaise,
  normalizeShippingConfig,
  toPaise,
  MAX_FREE_SHIPPING_THRESHOLD_INR,
  MAX_STANDARD_SHIPPING_FEE_INR,
} from '../shipping-pricing.service';
import { CheckoutPricingService } from '../checkout-pricing.service';
import { PlaceOrderUseCase } from '../../use-cases/order.use-cases';
import { CreateRazorpayOrderUseCase } from '../../../../payments/application/use-cases/payment.use-cases';
import { storeConfigSchema } from '../../../../settings/presentation/validators/settings.validator';
import { ConflictError, ForbiddenError } from '@core/application/errors/application.error';
import { ValidationError } from '@core/domain/errors/validation.error';
import { NotificationService } from '../../../../notifications/application/services/notification.service';

jest.spyOn(NotificationService, 'getInstance').mockReturnValue({
  notify: jest.fn(async () => {}),
} as any);

describe('ShippingPricingService — Unit & Boundary Tests', () => {
  const cfg = { freeShippingThreshold: 699, standardShippingFee: 99 };

  it.each([
    [100, 99, 'STANDARD_FEE_APPLIED'],
    [498, 99, 'STANDARD_FEE_APPLIED'],
    [698, 99, 'STANDARD_FEE_APPLIED'],
    [698.99, 99, 'STANDARD_FEE_APPLIED'],
    [699, 0, 'FREE_THRESHOLD_MET'],
    [700, 0, 'FREE_THRESHOLD_MET'],
    [1500, 0, 'FREE_THRESHOLD_MET'],
    [999999.99, 0, 'FREE_THRESHOLD_MET'],
  ])('calculates shipping for ₹%s as ₹%s (%s)', (subtotal, expectedFee, expectedRule) => {
    const res = calculateShippingCharge(subtotal, cfg);
    expect(res.shippingCharge).toBe(expectedFee);
    expect(res.shippingChargePaise).toBe(expectedFee * 100);
    expect(res.rule).toBe(expectedRule);
    expect(res.isFreeShipping).toBe(expectedFee === 0);
  });

  it('returns ₹0 when standardShippingFee is 0 or threshold is disabled (0)', () => {
    expect(calculateShippingCharge(250, { shippingMode: 'FREE_ABOVE_THRESHOLD', freeShippingThreshold: 699, standardShippingFee: 0 }).rule).toBe('ZERO_FEE_CONFIGURED');
    expect(calculateShippingCharge(250, { shippingMode: 'FREE_ABOVE_THRESHOLD', freeShippingThreshold: 699, standardShippingFee: 0 }).shippingCharge).toBe(0);
    expect(calculateShippingCharge(250, { shippingMode: 'FREE_ABOVE_THRESHOLD', freeShippingThreshold: 0, standardShippingFee: 99 }).rule).toBe('THRESHOLD_DISABLED');
    expect(calculateShippingCharge(250, { shippingMode: 'FREE_ABOVE_THRESHOLD', freeShippingThreshold: 0, standardShippingFee: 99 }).shippingCharge).toBe(0);
    // Legacy inference when shippingMode is omitted treats threshold=0 or fee=0 as FREE_ALL
    expect(calculateShippingCharge(250, { freeShippingThreshold: 0, standardShippingFee: 99 }).rule).toBe('FREE_ALL_ORDERS');
  });

  it('handles integer paise conversions accurately for decimal amounts', () => {
    expect(toPaise(698.99)).toBe(69899);
    expect(fromPaise(69899)).toBe(698.99);
    expect(calculateShippingCharge(499.5, cfg).remainingForFreeShipping).toBe(199.5);
  });

  it('rejects negative, NaN, Infinity, and out-of-range settings or subtotals', () => {
    expect(() => calculateShippingCharge(-1, cfg)).toThrow(ValidationError);
    expect(() => calculateShippingCharge(Number.NaN, cfg)).toThrow(ValidationError);
    expect(() => calculateShippingCharge(Number.POSITIVE_INFINITY, cfg)).toThrow(ValidationError);
    expect(() => normalizeShippingConfig({ freeShippingThreshold: -10, standardShippingFee: 99 })).toThrow(ValidationError);
    expect(() => normalizeShippingConfig({ freeShippingThreshold: 699, standardShippingFee: -1 })).toThrow(ValidationError);
    expect(() => normalizeShippingConfig({ freeShippingThreshold: Number.NaN, standardShippingFee: 99 })).toThrow(ValidationError);
    expect(() => normalizeShippingConfig({ freeShippingThreshold: MAX_FREE_SHIPPING_THRESHOLD_INR + 1, standardShippingFee: 99 })).toThrow(ValidationError);
    expect(() => normalizeShippingConfig({ freeShippingThreshold: 699, standardShippingFee: MAX_STANDARD_SHIPPING_FEE_INR + 1 })).toThrow(ValidationError);
  });

  it('validates admin storeConfigSchema strictly for shipping fields', () => {
    expect(storeConfigSchema.safeParse({ freeShippingThreshold: 699, standardShippingFee: 99 }).success).toBe(true);
    expect(storeConfigSchema.safeParse({ freeShippingThreshold: -1 }).success).toBe(false);
    expect(storeConfigSchema.safeParse({ standardShippingFee: -5 }).success).toBe(false);
    expect(storeConfigSchema.safeParse({ freeShippingThreshold: Number.NaN }).success).toBe(false);
    expect(storeConfigSchema.safeParse({ standardShippingFee: 999999 }).success).toBe(false);
    expect(storeConfigSchema.safeParse({ freeShippingThreshold: 699, unexpectedField: 1 }).success).toBe(false);
  });
});

describe('Authoritative Shipping across Checkout, COD & Razorpay — Security & E2E Tests', () => {
  function makeDeps(options?: { threshold?: number; fee?: number; variantPrice?: number; addressOwner?: string }) {
    const threshold = options?.threshold ?? 699;
    const fee = options?.fee ?? 99;
    const variantPrice = options?.variantPrice ?? 499;
    const addressOwner = options?.addressOwner ?? 'user-1';

    const variantRepo: any = {
      findById: jest.fn(async (id: string) => ({
        id,
        productId: 'prod-1',
        title: 'Oxford Shirt',
        sku: 'OXF-1',
        color: 'White',
        size: 'M',
        price: variantPrice,
        stock: 20,
        isActive: true,
        images: ['/images/products/shirts/shirt-1.webp'],
      })),
    };
    const productRepo: any = {
      findById: jest.fn(async () => ({
        id: 'prod-1',
        name: 'Oxford Shirt',
        categoryId: 'cat-1',
        brandId: 'brand-1',
        isActive: true,
        thumbnail: '/images/products/shirts/shirt-1.webp',
      })),
    };
    const offerRepo: any = {
      findActiveOffers: jest.fn(async () => []),
      findById: jest.fn(async () => null),
    };
    const pricingService = new CheckoutPricingService({
      variantRepo,
      productRepo,
      offerRepo,
      getStoreConfig: async () => ({
        maintenanceMode: false,
        codEnabled: true,
        codMaxLimit: 5000,
        isTaxInclusive: true,
        taxRatePercent: 18,
        freeShippingThreshold: threshold,
        standardShippingFee: fee,
      }),
    });

    const savedOrders: any[] = [];
    const orderRepo: any = {
      save: jest.fn(async (order: any) => {
        savedOrders.push(order);
        return order;
      }),
    };
    const cartRepo: any = {
      findByUserId: jest.fn(async () => ({ items: [{ variantId: 'var-1', quantity: 1 }], couponId: null, clear: jest.fn() })),
      save: jest.fn(async (c: any) => c),
      clearCart: jest.fn(async () => {}),
    };
    const addressRepo: any = {
      findById: jest.fn(async () => ({
        id: 'addr-1',
        userId: addressOwner,
        fullName: 'Test Customer',
        phone: '9876543210',
        street: '100 Marine Drive',
        city: 'Mumbai',
        state: 'Maharashtra',
        country: 'India',
        zipCode: '400001',
      })),
    };
    const atomicStockService: any = {
      reserveOrderItems: jest.fn(async () => {}),
      releaseOrderItems: jest.fn(async () => {}),
    };
    const razorpayService: any = {
      createGatewayOrder: jest.fn(async ({ amountInPaise }: any) => ({
        id: 'rzp_order_test_1',
        amount: amountInPaise,
        currency: 'INR',
      })),
    };
    const paymentRepo: any = { save: jest.fn(async (p: any) => p) };

    return {
      pricingService,
      orderRepo,
      cartRepo,
      addressRepo,
      atomicStockService,
      razorpayService,
      paymentRepo,
      savedOrders,
      variantRepo,
      inventoryRepo: {} as any,
      stockLogRepo: {} as any,
    };
  }

  it('charges ₹99 shipping below ₹699, ₹0 at ₹699, and ₹0 above ₹699, ignoring client-supplied price', async () => {
    const below = makeDeps({ variantPrice: 499 });
    const rBelow = await below.pricingService.calculateCheckoutPricing({
      userId: 'user-1',
      items: [{ variantId: 'var-1', quantity: 1, price: 1 }], // attempted price manipulation
    });
    expect(rBelow.subtotal).toBe(499);
    expect(rBelow.shippingCharge).toBe(99);
    expect(rBelow.totalAmount).toBe(598);

    const exact = makeDeps({ variantPrice: 699 });
    const rExact = await exact.pricingService.calculateCheckoutPricing({
      userId: 'user-1',
      items: [{ variantId: 'var-1', quantity: 1 }],
    });
    expect(rExact.shippingCharge).toBe(0);
    expect(rExact.totalAmount).toBe(699);

    const above = makeDeps({ variantPrice: 999 });
    const rAbove = await above.pricingService.calculateCheckoutPricing({
      userId: 'user-1',
      items: [{ variantId: 'var-1', quantity: 1 }],
    });
    expect(rAbove.shippingCharge).toBe(0);
    expect(rAbove.totalAmount).toBe(999);
  });

  it('persists shippingCharge and pricingSnapshot on COD orders and rejects stale expectedTotalAmount / expectedShippingCharge', async () => {
    const deps = makeDeps({ variantPrice: 499, threshold: 699, fee: 99 });
    const placeOrder = new PlaceOrderUseCase(
      deps.orderRepo,
      deps.cartRepo,
      deps.variantRepo,
      deps.inventoryRepo,
      deps.stockLogRepo,
      deps.addressRepo,
      deps.pricingService,
      deps.atomicStockService
    );

    // Attack: client claims shipping is 0 / total is 499
    await expect(
      placeOrder.execute({
        userId: 'user-1',
        data: {
          addressId: 'addr-1',
          paymentMethod: 'COD',
          shippingAddress: { fullName: 'T', phone: '9876543210', streetAddress: '100 St', city: 'Mumbai', state: 'MH', country: 'India', postalCode: '400001' },
          expectedShippingCharge: 0,
          expectedTotalAmount: 499,
        },
      })
    ).rejects.toThrow(ConflictError);

    // Legitimate COD order with ₹99 shipping
    const res = await placeOrder.execute({
      userId: 'user-1',
      data: {
        addressId: 'addr-1',
        paymentMethod: 'COD',
        shippingAddress: { fullName: 'T', phone: '9876543210', streetAddress: '100 St', city: 'Mumbai', state: 'MH', country: 'India', postalCode: '400001' },
        expectedShippingCharge: 99,
        expectedTotalAmount: 598,
      },
    });
    expect(res.shippingCharge).toBe(99);
    expect(res.totalAmount).toBe(598);
    expect(res.pricingSnapshot?.freeShippingThreshold).toBe(699);
    expect(res.pricingSnapshot?.standardShippingFee).toBe(99);
    expect(res.pricingSnapshot?.shippingRule).toBe('STANDARD_FEE_APPLIED');
  });

  it('rejects unauthorized addressId and invalid quantities', async () => {
    const deps = makeDeps({ addressOwner: 'other-user' });
    const placeOrder = new PlaceOrderUseCase(
      deps.orderRepo,
      deps.cartRepo,
      deps.variantRepo,
      deps.inventoryRepo,
      deps.stockLogRepo,
      deps.addressRepo,
      deps.pricingService,
      deps.atomicStockService
    );

    await expect(
      placeOrder.execute({
        userId: 'user-1',
        data: { addressId: 'addr-1', paymentMethod: 'COD' },
      })
    ).rejects.toThrow(ForbiddenError);

    await expect(
      deps.pricingService.calculateCheckoutPricing({
        userId: 'user-1',
        items: [{ variantId: 'var-1', quantity: 0 }],
      })
    ).rejects.toThrow(ValidationError);
  });

  it('creates Razorpay gateway order using exact backend paise including shipping, and rejects manipulated expected totals', async () => {
    const deps = makeDeps({ variantPrice: 499, threshold: 699, fee: 99 });
    const createRzp = new CreateRazorpayOrderUseCase(
      deps.orderRepo,
      deps.cartRepo,
      deps.variantRepo,
      deps.inventoryRepo,
      deps.stockLogRepo,
      deps.addressRepo,
      deps.razorpayService,
      deps.paymentRepo,
      deps.pricingService,
      deps.atomicStockService
    );

    // Attack: manipulated expectedTotalAmount
    await expect(
      createRzp.execute({
        userId: 'user-1',
        addressId: 'addr-1',
        expectedTotalAmount: 499,
        expectedShippingCharge: 0,
      })
    ).rejects.toThrow(ConflictError);

    // Legitimate Razorpay order: ₹499 + ₹99 = ₹598 -> 59800 paise
    const rzpRes = await createRzp.execute({
      userId: 'user-1',
      addressId: 'addr-1',
      expectedTotalAmount: 598,
      expectedShippingCharge: 99,
    });
    expect(rzpRes.amount).toBe(59800);
    expect(deps.razorpayService.createGatewayOrder).toHaveBeenCalledWith(
      expect.objectContaining({ amountInPaise: 59800 })
    );
    expect(deps.savedOrders[0].shippingCharge).toBe(99);
    expect(deps.savedOrders[0].totalAmount).toBe(598);
    expect(deps.savedOrders[0].pricingSnapshot?.standardShippingFee).toBe(99);
  });
});
