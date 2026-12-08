import http from 'node:http';
import express from 'express';
import { CheckoutPricingService, computeAuthoritativeTotalsPaise, DEFAULT_STORE_CHECKOUT_CONFIG } from '../checkout-pricing.service';
import { PlaceOrderUseCase } from '../../use-cases/order.use-cases';
import { CreateRazorpayOrderUseCase } from '../../../../payments/application/use-cases/payment.use-cases';
import { QuoteCheckoutUseCase } from '../../../../checkout/application/use-cases/quote-checkout.use-case';
import { GetCheckoutSummaryUseCase } from '../../../../checkout/application/use-cases/get-checkout-summary.use-case';
import { GetCartUseCase } from '../../../../cart/application/use-cases/cart.use-cases';
import { Cart } from '../../../../cart/domain/entities/cart.entity';
import { Offer } from '../../../../offers/domain/entities/offer.entity';
import { SettingsController, sanitizeStoreConfigForResponse } from '../../../../settings/presentation/controllers/settings.controller';
import { SettingsModel } from '../../../../settings/infrastructure/models/settings.model';
import { AuditLogService } from '../../../../audit-logs/application/services/audit-log.service';
import { requirePermission } from '../../../../../presentation/http/middleware/require-permission.middleware';
import { NotificationService } from '../../../../notifications/application/services/notification.service';
import { ValidationError } from '@core/domain/errors/validation.error';
import { ConflictError } from '@core/application/errors/application.error';

jest.spyOn(NotificationService, 'getInstance').mockReturnValue({
  notify: jest.fn(async () => {}),
} as any);

describe('Store Settings Audit: COD Limits, Tax/GST Transparency & Settings Security', () => {
  function makeCheckoutDeps(opts: {
    variantPrice: number;
    codEnabled?: boolean;
    codMaxLimit?: number;
    isTaxInclusive?: boolean;
    taxRatePercent?: number;
    freeShippingThreshold?: number;
    standardShippingFee?: number;
    couponDiscount?: number;
    productTaxRatePercent?: number | null;
    hsnCode?: string | null;
  }) {
    const variantRepo: any = {
      findById: jest.fn(async (id: string) => ({
        id,
        productId: 'prod-1',
        title: 'Oxford Shirt',
        sku: 'OXF-1',
        color: 'White',
        size: 'M',
        price: opts.variantPrice,
        stock: 20,
        isActive: true,
        images: ['/images/products/shirts/shirt-1.webp'],
      })),
    };
    const productRepo: any = {
      findById: jest.fn(async () => ({
        id: 'prod-1',
        name: 'Oxford Shirt',
        slug: 'oxford-shirt',
        categoryId: 'cat-1',
        brandId: 'brand-1',
        isActive: true,
        thumbnail: '/images/products/shirts/shirt-1.webp',
        taxRatePercent: opts.productTaxRatePercent ?? null,
        hsnCode: opts.hsnCode ?? null,
      })),
    };
    const couponOffer = opts.couponDiscount
      ? Offer.reconstitute({
          id: 'coupon-1',
          title: 'Save Flat',
          code: 'SAVE100',
          offerType: 'CELEBRATION',
          discountType: 'FLAT',
          discountValue: opts.couponDiscount,
          applicableProductIds: [],
          applicableCategoryIds: [],
          applicableBrandIds: [],
          isLimitedTime: false,
          priority: 5,
          isActive: true,
        })
      : null;

    const offerRepo: any = {
      findActive: jest.fn(async () => []),
      findById: jest.fn(async (id: string) => (couponOffer && couponOffer.id === id ? couponOffer : null)),
      findByCode: jest.fn(async (code: string) => (couponOffer && couponOffer.code === code ? couponOffer : null)),
    };

    const getStoreConfig = async () => ({
      maintenanceMode: false,
      codEnabled: opts.codEnabled ?? true,
      codMaxLimit: opts.codMaxLimit ?? 2000,
      isTaxInclusive: opts.isTaxInclusive ?? true,
      taxRatePercent: opts.taxRatePercent ?? 18,
      shippingMode:
        (opts.freeShippingThreshold ?? 0) > 0 && (opts.standardShippingFee ?? 0) > 0
          ? ('FREE_ABOVE_THRESHOLD' as const)
          : ('FREE_ALL' as const),
      freeShippingThreshold: opts.freeShippingThreshold ?? 0,
      standardShippingFee: opts.standardShippingFee ?? 0,
    });

    const pricingService = new CheckoutPricingService({
      variantRepo,
      productRepo,
      offerRepo,
      getStoreConfig,
      countUserCouponUsage: async () => 0,
    });

    const cart = Cart.create({
      userId: 'user-1',
      items: [{ variantId: 'var-1', quantity: 1, price: opts.variantPrice, subtotal: opts.variantPrice }],
      couponId: couponOffer ? couponOffer.id : null,
      discountAmount: opts.couponDiscount ?? 0,
    });
    const cartRepo: any = {
      findByUserId: jest.fn(async () => cart),
      save: jest.fn(async (c: Cart) => c),
    };
    const orderRepo: any = {
      save: jest.fn(async (o: any) => o),
    };
    const addressRepo: any = {
      findById: jest.fn(async () => ({
        id: 'addr-1',
        userId: 'user-1',
        fullName: 'Test Customer',
        phone: '9876543210',
        street: '100 Marine Drive',
        city: 'Mumbai',
        state: 'MH',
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

    const placeOrder = new PlaceOrderUseCase(
      orderRepo,
      cartRepo,
      variantRepo,
      {} as any,
      {} as any,
      addressRepo,
      pricingService,
      atomicStockService
    );
    const createRazorpay = new CreateRazorpayOrderUseCase(
      orderRepo,
      cartRepo,
      variantRepo,
      {} as any,
      {} as any,
      addressRepo,
      razorpayService,
      paymentRepo,
      pricingService,
      atomicStockService
    );

    return {
      pricingService,
      placeOrder,
      createRazorpay,
      cartRepo,
      variantRepo,
      productRepo,
      offerRepo,
      getStoreConfig,
      razorpayService,
    };
  }

  describe('1. COD Maximum Order Value Enforcement', () => {
    it('allows COD at ₹1,999 and ₹2,000, and rejects COD at ₹2,001 when codMaxLimit is ₹2,000', async () => {
      const ok1999 = makeCheckoutDeps({ variantPrice: 1999, codMaxLimit: 2000 });
      const res1999 = await ok1999.placeOrder.execute({
        userId: 'user-1',
        data: { addressId: 'addr-1', paymentMethod: 'COD' },
      });
      expect(res1999.totalAmount).toBe(1999);

      const ok2000 = makeCheckoutDeps({ variantPrice: 2000, codMaxLimit: 2000 });
      const res2000 = await ok2000.placeOrder.execute({
        userId: 'user-1',
        data: { addressId: 'addr-1', paymentMethod: 'COD' },
      });
      expect(res2000.totalAmount).toBe(2000);

      const fail2001 = makeCheckoutDeps({ variantPrice: 2001, codMaxLimit: 2000 });
      await expect(
        fail2001.placeOrder.execute({
          userId: 'user-1',
          data: { addressId: 'addr-1', paymentMethod: 'COD' },
        })
      ).rejects.toThrow(/unavailable for orders above/i);
    });

    it('rejects ₹4,718.82 (₹3,999 + 18% exclusive GST) for COD when limit is ₹2,000 while Razorpay succeeds', async () => {
      const deps = makeCheckoutDeps({
        variantPrice: 3999,
        codMaxLimit: 2000,
        isTaxInclusive: false,
        taxRatePercent: 18,
      });

      const quote = await new QuoteCheckoutUseCase(deps.cartRepo, deps.pricingService).execute({ userId: 'user-1' });
      expect(quote.tax).toBe(719.82);
      expect(quote.totalAmount).toBe(4718.82);
      expect(quote.taxRatePercent).toBe(18);
      expect(quote.isTaxInclusive).toBe(false);

      // Direct COD bypass attempt rejected
      await expect(
        deps.placeOrder.execute({
          userId: 'user-1',
          data: { addressId: 'addr-1', paymentMethod: 'COD' },
        })
      ).rejects.toThrow(ValidationError);

      // Client-manipulated expectedTotalAmount rejected with 409 Conflict
      await expect(
        deps.placeOrder.execute({
          userId: 'user-1',
          data: {
            addressId: 'addr-1',
            paymentMethod: 'COD',
            expectedTotalAmount: 1999,
          },
        })
      ).rejects.toThrow(ConflictError);

      // Razorpay online payment remains unaffected and charges exact paise (471882)
      const rzp = await deps.createRazorpay.execute({
        userId: 'user-1',
        addressId: 'addr-1',
      });
      expect(rzp.amount).toBe(471882);
    });

    it('rejects COD when globally disabled and evaluates COD limit after coupons and shipping', async () => {
      const disabled = makeCheckoutDeps({ variantPrice: 499, codEnabled: false, codMaxLimit: 2000 });
      await expect(
        disabled.placeOrder.execute({
          userId: 'user-1',
          data: { addressId: 'addr-1', paymentMethod: 'COD' },
        })
      ).rejects.toThrow(/currently disabled/i);

      // ₹2,050 - ₹100 coupon = ₹1,950 <= ₹2,000 -> allowed
      const afterCoupon = makeCheckoutDeps({ variantPrice: 2050, couponDiscount: 100, codMaxLimit: 2000 });
      const resOk = await afterCoupon.placeOrder.execute({
        userId: 'user-1',
        data: { addressId: 'addr-1', paymentMethod: 'COD', couponId: 'SAVE100' },
      });
      expect(resOk.totalAmount).toBe(1950);

      // ₹1,950 + ₹99 shipping = ₹2,049 > ₹2,000 -> rejected
      const withShipping = makeCheckoutDeps({
        variantPrice: 1950,
        freeShippingThreshold: 2500,
        standardShippingFee: 99,
        codMaxLimit: 2000,
      });
      await expect(
        withShipping.placeOrder.execute({
          userId: 'user-1',
          data: { addressId: 'addr-1', paymentMethod: 'COD' },
        })
      ).rejects.toThrow(/unavailable for orders above/i);
    });
  });

  describe('2. Tax & GST Consistency Across Cart, Summary, Quote & Order Snapshot', () => {
    it('applies each product GST rate before calculating exclusive or inclusive checkout tax', () => {
      const lines = [
        { subtotalPaise: 100000, discountPaise: 10000, taxRatePercent: 5 },
        { subtotalPaise: 200000, discountPaise: 20000, taxRatePercent: 12 },
      ];
      const exclusive = computeAuthoritativeTotalsPaise({
        subtotalPaise: 300000,
        discountPaise: 30000,
        storeConfig: { ...DEFAULT_STORE_CHECKOUT_CONFIG, isTaxInclusive: false, taxRatePercent: 18 },
        taxableItems: lines,
      });
      expect(exclusive.taxPaise).toBe(26100);
      expect(exclusive.totalAmountPaise).toBe(296100);

      const inclusive = computeAuthoritativeTotalsPaise({
        subtotalPaise: 300000,
        discountPaise: 30000,
        storeConfig: { ...DEFAULT_STORE_CHECKOUT_CONFIG, isTaxInclusive: true, taxRatePercent: 18 },
        taxableItems: lines,
      });
      expect(inclusive.taxPaise).toBe(0);
      expect(inclusive.includedTaxPaise).toBe(23572);
      expect(inclusive.totalAmountPaise).toBe(270000);
    });

    it('uses the product override consistently in cart, summary, quote, and the saved order snapshot', async () => {
      const deps = makeCheckoutDeps({
        variantPrice: 1000,
        isTaxInclusive: false,
        taxRatePercent: 18,
        productTaxRatePercent: 5,
        hsnCode: '6205',
      });
      const cart = await new GetCartUseCase(
        deps.cartRepo, deps.variantRepo, deps.productRepo, deps.offerRepo, deps.getStoreConfig
      ).execute('user-1');
      const summary = await new GetCheckoutSummaryUseCase(
        deps.cartRepo, deps.variantRepo, deps.productRepo, deps.offerRepo, deps.getStoreConfig
      ).execute('user-1');
      const quote = await new QuoteCheckoutUseCase(deps.cartRepo, deps.pricingService).execute({ userId: 'user-1' });
      const order = await deps.placeOrder.execute({
        userId: 'user-1',
        data: { addressId: 'addr-1', paymentMethod: 'COD' },
      });

      expect(cart.taxAmount).toBe(50);
      expect(summary.taxAmount).toBe(50);
      expect(quote.tax).toBe(50);
      expect(quote.items[0].taxRatePercent).toBe(5);
      expect(order.tax).toBe(50);
      expect(order.items[0]).toEqual(expect.objectContaining({ hsnCode: '6205', taxRatePercent: 5 }));
    });

    it('computes identical exclusive and inclusive GST rate & amounts without double taxation', async () => {
      // Exclusive 18% on ₹3,999 -> tax ₹719.82, total ₹4,718.82
      const excl = makeCheckoutDeps({ variantPrice: 3999, isTaxInclusive: false, taxRatePercent: 18 });
      const cartExcl = await new GetCartUseCase(excl.cartRepo, excl.variantRepo, excl.productRepo, excl.offerRepo, excl.getStoreConfig).execute('user-1');
      const sumExcl = await new GetCheckoutSummaryUseCase(excl.cartRepo, excl.variantRepo, excl.productRepo, excl.offerRepo, excl.getStoreConfig).execute('user-1');
      const quoteExcl = await new QuoteCheckoutUseCase(excl.cartRepo, excl.pricingService).execute({ userId: 'user-1' });

      expect(cartExcl.taxAmount).toBe(719.82);
      expect(cartExcl.taxRatePercent).toBe(18);
      expect(cartExcl.finalAmount).toBe(4718.82);
      expect(sumExcl.taxAmount).toBe(719.82);
      expect(sumExcl.total).toBe(4718.82);
      expect(quoteExcl.tax).toBe(719.82);
      expect(quoteExcl.totalAmount).toBe(4718.82);

      // Inclusive 18% on ₹3,999 -> tax 0, includedTaxAmount ₹610.02, total ₹3,999
      const incl = makeCheckoutDeps({ variantPrice: 3999, isTaxInclusive: true, taxRatePercent: 18, codMaxLimit: 5000 });
      const quoteIncl = await new QuoteCheckoutUseCase(incl.cartRepo, incl.pricingService).execute({ userId: 'user-1' });
      expect(quoteIncl.tax).toBe(0);
      expect(quoteIncl.includedTaxAmount).toBe(610.02);
      expect(quoteIncl.taxRatePercent).toBe(18);
      expect(quoteIncl.totalAmount).toBe(3999);

      const orderIncl = await incl.placeOrder.execute({
        userId: 'user-1',
        data: { addressId: 'addr-1', paymentMethod: 'COD' },
      });
      expect(orderIncl.tax).toBe(0);
      expect(orderIncl.totalAmount).toBe(3999);
      expect(orderIncl.pricingSnapshot?.taxRatePercent).toBe(18);
      expect(orderIncl.pricingSnapshot?.isTaxInclusive).toBe(true);
    });
  });

  describe('3. Store Settings Secret Redaction, RBAC & Shiprocket Status', () => {
    it('strips shiprocket credentials from public store_config and enforces manage_settings on shiprocket-status & updates', async () => {
      const sanitized = sanitizeStoreConfigForResponse({
        storeName: 'YOX',
        legalName: 'YOX Private Limited',
        gstin: '32AABCY9876Q1ZB',
        pan: 'AABCY9876Q',
        invoicePrefix: 'PRIVATE-PREFIX',
        shiprocket: { email: 'secret@yox.com', password: 'super-secret-password' },
        codMaxLimit: 2000,
      });
      expect((sanitized as any).shiprocket).toBeUndefined();
      expect(sanitized.pan).toBe('');
      expect(sanitized.gstin).toBe('');
      expect(sanitized.legalName).toBe('');
      expect(sanitized.invoicePrefix).not.toBe('PRIVATE-PREFIX');
      expect(sanitized.codMaxLimit).toBe(2000);

      const app = express();
      app.use(express.json());
      let currentUser: any = { id: 'cust-1', role: 'customer', permissions: [] };
      app.use((req: any, _res, next) => {
        req.user = currentUser;
        next();
      });

      const controller = new SettingsController();
      app.get('/api/v1/settings/shiprocket-status', requirePermission('manage_settings'), (req, res) =>
        controller.getShiprocketStatus(req, res)
      );
      app.get('/api/v1/settings/:key', (req, res) => controller.getSetting(req, res));
      app.put('/api/v1/settings/:key', requirePermission('manage_settings'), (req, res) =>
        controller.updateSetting(req, res)
      );

      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const baseUrl = `http://127.0.0.1:${(server.address() as any).port}`;

      const mockedSettingDoc = {
        key: 'store_config',
        value: {
          storeName: 'YOX',
          codMaxLimit: 2000,
          shiprocket: { email: 'secret@yox.com', password: 'secret-password', pickupLocation: 'Kannur' },
        },
      };
      const findSpy = jest.spyOn(SettingsModel, 'findOne').mockReturnValue({
        ...mockedSettingDoc,
        lean: async () => mockedSettingDoc,
        exec: async () => mockedSettingDoc,
      } as any);
      const updSpy = jest.spyOn(SettingsModel, 'findOneAndUpdate').mockImplementation((async (_f: any, u: any) => ({
        key: 'store_config',
        value: u.value,
      })) as any);
      const auditSpy = jest.spyOn(AuditLogService, 'getInstance').mockReturnValue({
        record: jest.fn(async () => {}),
      } as any);

      try {
        // Public GET /store_config must NEVER leak shiprocket credentials
        const pubRes = await fetch(`${baseUrl}/api/v1/settings/store_config`);
        expect(pubRes.status).toBe(200);
        const pubBody: any = await pubRes.json();
        expect(pubBody.data.shiprocket).toBeUndefined();

        // Customer blocked from /shiprocket-status (403) and PUT /store_config (403)
        const custSr = await fetch(`${baseUrl}/api/v1/settings/shiprocket-status`);
        expect(custSr.status).toBe(403);
        const custPut = await fetch(`${baseUrl}/api/v1/settings/store_config`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ value: { codMaxLimit: 99999 } }),
        });
        expect(custPut.status).toBe(403);

        // Admin allowed on /shiprocket-status (no secrets exposed) and PUT /store_config
        currentUser = { id: 'admin-1', role: 'admin', permissions: ['*'] };
        const adminSr = await fetch(`${baseUrl}/api/v1/settings/shiprocket-status`);
        expect(adminSr.status).toBe(200);
        expect(adminSr.headers.get('cache-control')).toContain('no-store');
        const srBody: any = await adminSr.json();
        expect(srBody.data.credentialsConfigured).toBe(true);
        expect(srBody.data.pickupLocation).toBe('Kannur');
        expect(JSON.stringify(srBody)).not.toContain('secret-password');

        // Mass-assignment unknown key rejected (400)
        const badPut = await fetch(`${baseUrl}/api/v1/settings/store_config`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ value: { shiprocket: { email: 'hack@evil.com' } } }),
        });
        expect(badPut.status).toBe(400);

        // Valid admin update succeeds and omits shiprocket from response
        const okPut = await fetch(`${baseUrl}/api/v1/settings/store_config`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ value: { codMaxLimit: 2000, taxRatePercent: 18, isTaxInclusive: false } }),
        });
        expect(okPut.status).toBe(200);
        const okBody: any = await okPut.json();
        expect(okBody.data.codMaxLimit).toBe(2000);
        expect(okBody.data.shiprocket).toBeUndefined();
      } finally {
        findSpy.mockRestore();
        updSpy.mockRestore();
        auditSpy.mockRestore();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });
  });
});
