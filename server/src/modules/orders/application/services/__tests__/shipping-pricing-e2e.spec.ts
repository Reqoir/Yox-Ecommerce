import http from 'http';
import express from 'express';
import {
  calculateShippingCharge,
  resolveShippingMode,
} from '../shipping-pricing.service';
import { CheckoutPricingService } from '../checkout-pricing.service';
import { GetCartUseCase } from '../../../../cart/application/use-cases/cart.use-cases';
import { GetCheckoutSummaryUseCase } from '../../../../checkout/application/use-cases/get-checkout-summary.use-case';
import { Cart } from '../../../../cart/domain/entities/cart.entity';
import { Offer } from '../../../../offers/domain/entities/offer.entity';
import { Order } from '../../../domain/entities/order.entity';
import { OrderModel } from '../../../infrastructure/models/order.model';
import { OrderRepository } from '../../../infrastructure/repositories/order.repository';
import { Payment } from '../../../../payments/domain/entities/payment.entity';
import { VerifyRazorpayPaymentUseCase } from '../../../../payments/application/use-cases/payment.use-cases';
import { HandleRazorpayWebhookUseCase } from '../../../../payments/application/use-cases/razorpay-webhook.use-case';
import { storeConfigSchema } from '../../../../settings/presentation/validators/settings.validator';
import { SettingsController } from '../../../../settings/presentation/controllers/settings.controller';
import { SettingsModel } from '../../../../settings/infrastructure/models/settings.model';
import { OrderController } from '../../../presentation/controllers/order.controller';
import { PaymentController } from '../../../../payments/presentation/controllers/payment.controller';
import { errorHandler } from '../../../../../presentation/http/middleware/error-handler.middleware';
import { requirePermission } from '../../../../../presentation/http/middleware/require-permission.middleware';
import { ConflictError } from '@core/application/errors/application.error';
import { ValidationError } from '@core/domain/errors/validation.error';
import { NotificationService } from '../../../../notifications/application/services/notification.service';

jest.spyOn(NotificationService, 'getInstance').mockReturnValue({
  notify: jest.fn(async () => {}),
} as any);

describe('Shipping Modes, Cart/Checkout Consistency, Order Protection & Payment E2E', () => {
  describe('1. Explicit Shipping Modes & Backward Compatibility', () => {
    it('supports FREE_ALL, FREE_ABOVE_THRESHOLD, and FLAT_FEE modes accurately', () => {
      // Mode A: FREE_ALL always charges ₹0 even if threshold/fee have numbers
      const freeAll = calculateShippingCharge(250, {
        shippingMode: 'FREE_ALL',
        freeShippingThreshold: 699,
        standardShippingFee: 99,
      });
      expect(freeAll.shippingMode).toBe('FREE_ALL');
      expect(freeAll.shippingCharge).toBe(0);
      expect(freeAll.rule).toBe('FREE_ALL_ORDERS');

      // Mode B: FREE_ABOVE_THRESHOLD charges below threshold, ₹0 at/above threshold
      const below = calculateShippingCharge(698.99, {
        shippingMode: 'FREE_ABOVE_THRESHOLD',
        freeShippingThreshold: 699,
        standardShippingFee: 99,
      });
      expect(below.shippingCharge).toBe(99);
      expect(below.rule).toBe('STANDARD_FEE_APPLIED');

      const atThreshold = calculateShippingCharge(699, {
        shippingMode: 'FREE_ABOVE_THRESHOLD',
        freeShippingThreshold: 699,
        standardShippingFee: 99,
      });
      expect(atThreshold.shippingCharge).toBe(0);
      expect(atThreshold.rule).toBe('FREE_THRESHOLD_MET');

      // Mode C: FLAT_FEE charges standardShippingFee regardless of high subtotal
      const flatHigh = calculateShippingCharge(5000, {
        shippingMode: 'FLAT_FEE',
        freeShippingThreshold: 699,
        standardShippingFee: 99,
      });
      expect(flatHigh.shippingMode).toBe('FLAT_FEE');
      expect(flatHigh.shippingCharge).toBe(99);
      expect(flatHigh.shippingChargePaise).toBe(9900);
      expect(flatHigh.remainingForFreeShipping).toBe(0);
      expect(flatHigh.rule).toBe('FLAT_FEE_APPLIED');

      // FLAT_FEE with zero fee -> ₹0
      const flatZero = calculateShippingCharge(500, {
        shippingMode: 'FLAT_FEE',
        freeShippingThreshold: 0,
        standardShippingFee: 0,
      });
      expect(flatZero.shippingCharge).toBe(0);
      expect(flatZero.rule).toBe('ZERO_FEE_CONFIGURED');
    });

    it('preserves backward compatibility for legacy store_config without shippingMode', () => {
      expect(resolveShippingMode({ freeShippingThreshold: 699, standardShippingFee: 99 })).toBe('FREE_ABOVE_THRESHOLD');
      expect(resolveShippingMode({ freeShippingThreshold: 0, standardShippingFee: 99 })).toBe('FREE_ALL');
      expect(resolveShippingMode({ freeShippingThreshold: 0, standardShippingFee: 0 })).toBe('FREE_ALL');
    });

    it('rejects invalid shipping modes and FREE_ABOVE_THRESHOLD with zero threshold', () => {
      expect(
        storeConfigSchema.safeParse({
          shippingMode: 'INVALID_MODE',
          freeShippingThreshold: 699,
          standardShippingFee: 99,
        }).success
      ).toBe(false);

      expect(
        storeConfigSchema.safeParse({
          shippingMode: 'FREE_ABOVE_THRESHOLD',
          freeShippingThreshold: 0,
          standardShippingFee: 99,
        }).success
      ).toBe(false);

      expect(
        storeConfigSchema.safeParse({
          shippingMode: 'FLAT_FEE',
          standardShippingFee: 75,
        }).success
      ).toBe(true);
    });
  });

  describe('2. Cart vs. Checkout Consistency (Offers, Coupons, Quantities & Config Changes)', () => {
    function buildCatalogAndOffers(options: {
      variantPrice: number;
      autoDiscountAmount?: number;
      couponCode?: string;
      couponDiscount?: number;
      shippingConfig?: { shippingMode?: 'FREE_ALL' | 'FREE_ABOVE_THRESHOLD' | 'FLAT_FEE'; freeShippingThreshold: number; standardShippingFee: number };
      quantity?: number;
    }) {
      let currentShippingConfig = options.shippingConfig ?? {
        shippingMode: 'FREE_ABOVE_THRESHOLD' as const,
        freeShippingThreshold: 699,
        standardShippingFee: 99,
      };
      let currentQty = options.quantity ?? 1;

      const autoOffer = options.autoDiscountAmount
        ? Offer.reconstitute({
            id: 'offer-auto-1',
            title: 'Auto ₹150 Off',
            code: null,
            offerType: 'PRODUCT',
            discountType: 'FLAT',
            discountValue: options.autoDiscountAmount,
            applicableProductIds: ['prod-1'],
            applicableCategoryIds: [],
            applicableBrandIds: [],
            isLimitedTime: false,
            priority: 10,
            isActive: true,
          })
        : null;

      const couponOffer = options.couponCode
        ? Offer.reconstitute({
            id: 'offer-coupon-1',
            title: 'Coupon Save',
            code: options.couponCode,
            offerType: 'CELEBRATION',
            discountType: 'FLAT',
            discountValue: options.couponDiscount ?? 100,
            applicableProductIds: [],
            applicableCategoryIds: [],
            applicableBrandIds: [],
            isLimitedTime: false,
            priority: 5,
            isActive: true,
          })
        : null;

      const cart = Cart.create({
        userId: 'user-1',
        items: [{ variantId: 'var-1', quantity: currentQty, price: options.variantPrice, subtotal: options.variantPrice * currentQty }],
        couponId: couponOffer ? couponOffer.id : null,
        discountAmount: couponOffer ? (options.couponDiscount ?? 100) : 0,
      });

      const cartRepo: any = {
        findByUserId: jest.fn(async () => cart),
        save: jest.fn(async (c: Cart) => c),
      };
      const variantRepo: any = {
        findById: jest.fn(async () => ({
          id: 'var-1',
          productId: 'prod-1',
          title: 'Oxford Shirt',
          sku: 'OXF-1',
          color: 'White',
          size: 'M',
          price: options.variantPrice,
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
        })),
      };
      const offerRepo: any = {
        findActive: jest.fn(async () => (autoOffer ? [autoOffer] : [])),
        findById: jest.fn(async (id: string) => (couponOffer && couponOffer.id === id ? couponOffer : null)),
        findByCode: jest.fn(async (code: string) => (couponOffer && couponOffer.code === code ? couponOffer : null)),
      };

      const getStoreConfig = async () => ({
        maintenanceMode: false,
        codEnabled: true,
        codMaxLimit: 5000,
        isTaxInclusive: true,
        taxRatePercent: 18,
        ...currentShippingConfig,
      });

      const getCartUseCase = new GetCartUseCase(cartRepo, variantRepo, productRepo, offerRepo, getStoreConfig);
      const getCheckoutSummary = new GetCheckoutSummaryUseCase(cartRepo, variantRepo, productRepo, offerRepo, getStoreConfig);
      const pricingService = new CheckoutPricingService({
        variantRepo,
        productRepo,
        offerRepo,
        getStoreConfig,
        countUserCouponUsage: async () => 0,
      });

      return {
        cart,
        getCartUseCase,
        getCheckoutSummary,
        pricingService,
        setShippingConfig: (cfg: typeof currentShippingConfig) => {
          currentShippingConfig = cfg;
        },
        setQuantity: (qty: number) => {
          cart.updateItemQuantity('var-1', qty);
        },
      };
    }

    it('charges ₹99 in both Cart and Checkout when automatic discount drops eligible subtotal below threshold (₹799 - ₹150 = ₹649 < ₹699)', async () => {
      const ctx = buildCatalogAndOffers({ variantPrice: 799, autoDiscountAmount: 150 });
      const cartRes = await ctx.getCartUseCase.execute('user-1');
      const summaryRes = await ctx.getCheckoutSummary.execute('user-1');
      const quoteRes = await ctx.pricingService.calculateCheckoutPricing({
        userId: 'user-1',
        items: [{ variantId: 'var-1', quantity: 1 }],
      });

      expect(cartRes.eligibleShippingSubtotal).toBe(649);
      expect(cartRes.shippingFee).toBe(99);
      expect(cartRes.finalAmount).toBe(748);

      expect(summaryRes.shippingAmount).toBe(99);
      expect(summaryRes.total).toBe(748);

      expect(quoteRes.eligibleShippingSubtotal).toBe(649);
      expect(quoteRes.shippingCharge).toBe(99);
      expect(quoteRes.totalAmount).toBe(748);
    });

    it('keeps shipping at ₹0 in both Cart and Checkout when automatic discount remains above threshold (₹999 - ₹150 = ₹849 >= ₹699)', async () => {
      const ctx = buildCatalogAndOffers({ variantPrice: 999, autoDiscountAmount: 150 });
      const cartRes = await ctx.getCartUseCase.execute('user-1');
      const summaryRes = await ctx.getCheckoutSummary.execute('user-1');

      expect(cartRes.eligibleShippingSubtotal).toBe(849);
      expect(cartRes.shippingFee).toBe(0);
      expect(cartRes.finalAmount).toBe(849);
      expect(summaryRes.shippingAmount).toBe(0);
      expect(summaryRes.total).toBe(849);
    });

    it('applies automatic offer + coupon consistently without double-counting and updates when quantity or config changes', async () => {
      const ctx = buildCatalogAndOffers({
        variantPrice: 799,
        autoDiscountAmount: 150,
        couponCode: 'SAVE100',
        couponDiscount: 100,
      });

      // 1x ₹799 - ₹150 auto - ₹100 coupon = ₹549 eligible -> ₹99 shipping -> ₹648 total
      const cart1 = await ctx.getCartUseCase.execute('user-1');
      const sum1 = await ctx.getCheckoutSummary.execute('user-1');
      const quote1 = await ctx.pricingService.calculateCheckoutPricing({
        userId: 'user-1',
        items: [{ variantId: 'var-1', quantity: 1 }],
        couponId: 'SAVE100',
      });
      expect(cart1.eligibleShippingSubtotal).toBe(549);
      expect(cart1.shippingFee).toBe(99);
      expect(cart1.finalAmount).toBe(648);
      expect(sum1.total).toBe(648);
      expect(quote1.discount).toBe(250);
      expect(quote1.totalAmount).toBe(648);

      // Increase quantity to 2: (2 * 649) - 100 coupon = 1198 >= 699 -> ₹0 shipping
      ctx.setQuantity(2);
      const cart2 = await ctx.getCartUseCase.execute('user-1');
      const sum2 = await ctx.getCheckoutSummary.execute('user-1');
      expect(cart2.eligibleShippingSubtotal).toBe(1198);
      expect(cart2.shippingFee).toBe(0);
      expect(sum2.shippingAmount).toBe(0);
      expect(sum2.total).toBe(1198);

      // Switch admin shipping mode to FLAT_FEE (₹75) -> reflected immediately on Cart & Checkout
      ctx.setShippingConfig({ shippingMode: 'FLAT_FEE', freeShippingThreshold: 699, standardShippingFee: 75 });
      const cart3 = await ctx.getCartUseCase.execute('user-1');
      const sum3 = await ctx.getCheckoutSummary.execute('user-1');
      expect(cart3.shippingMode).toBe('FLAT_FEE');
      expect(cart3.shippingFee).toBe(75);
      expect(cart3.finalAmount).toBe(1273);
      expect(sum3.shippingAmount).toBe(75);
      expect(sum3.total).toBe(1273);
    });
  });

  describe('3. Razorpay Verify & Webhook with Paid Shipping', () => {
    function makePaymentDeps() {
      const order = Order.reconstitute({
        id: '507f1f77bcf86cd799439011',
        orderNumber: 'YOX-2026-100001',
        userId: 'user-1',
        subtotal: 499,
        discount: 0,
        shippingCharge: 99,
        tax: 0,
        totalAmount: 598,
        paymentMethod: 'RAZORPAY',
        paymentStatus: 'PENDING',
        orderStatus: 'PLACED',
        placedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
        shippingAddress: {
          fullName: 'Test',
          phone: '9876543210',
          streetAddress: '100 St',
          city: 'Mumbai',
          state: 'MH',
          country: 'India',
          postalCode: '400001',
        },
        items: [
          {
            variantId: 'var-1',
            productId: 'prod-1',
            productName: 'Oxford Shirt',
            sku: 'OXF-1',
            color: 'White',
            size: 'M',
            quantity: 1,
            unitPrice: 499,
            discount: 0,
            subtotal: 499,
          },
        ],
        pricingSnapshot: {
          eligibleShippingSubtotal: 499,
          shippingMode: 'FREE_ABOVE_THRESHOLD',
          freeShippingThreshold: 699,
          standardShippingFee: 99,
          shippingRule: 'STANDARD_FEE_APPLIED',
          currency: 'INR',
          calculatedAt: new Date(),
        },
      });

      const payment = Payment.reconstitute({
        id: '507f1f77bcf86cd799439022',
        orderId: order.id,
        userId: 'user-1',
        amount: 598,
        paymentMethod: 'RAZORPAY',
        paymentStatus: 'PENDING',
        gatewayOrderId: 'rzp_order_1',
        refundedAmount: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const orderRepo: any = {
        findById: jest.fn(async () => order),
        save: jest.fn(async (o: Order) => o),
        atomicMarkPaid: jest.fn(async () => {
          order.updatePaymentStatus('PAID', 'pay_rzp_1');
          return order;
        }),
      };
      const paymentRepo: any = {
        findByOrderId: jest.fn(async () => payment),
        findByGatewayOrderId: jest.fn(async () => payment),
        findByTransactionId: jest.fn(async () => null),
        atomicMarkPaid: jest.fn(async () => payment),
      };
      const cartRepo: any = {
        findByUserId: jest.fn(async () => null),
        save: jest.fn(async (c: any) => c),
      };

      const seenEvents = new Set<string>();
      const deduplicator: any = {
        recordIfNew: jest.fn(async ({ eventId }: any) => {
          if (seenEvents.has(eventId)) return false;
          seenEvents.add(eventId);
          return true;
        }),
        markProcessed: jest.fn(async () => {}),
        markFailed: jest.fn(async () => {}),
      };

      const rzpState = { amount: 59800, currency: 'INR', status: 'captured', sigValid: true };
      const razorpayService: any = {
        verifyPaymentSignature: jest.fn(() => rzpState.sigValid),
        verifyWebhookSignature: jest.fn(() => rzpState.sigValid),
        fetchPayment: jest.fn(async () => ({
          id: 'pay_rzp_1',
          order_id: 'rzp_order_1',
          amount: rzpState.amount,
          currency: rzpState.currency,
          status: rzpState.status,
        })),
      };

      return { order, orderRepo, paymentRepo, cartRepo, deduplicator, razorpayService, rzpState };
    }

    it('verifies Razorpay payment when paid paise matches totalAmount including shipping (59800) and rejects mismatched amount or currency', async () => {
      const deps = makePaymentDeps();
      const verify = new VerifyRazorpayPaymentUseCase(deps.orderRepo, deps.cartRepo, deps.razorpayService, deps.paymentRepo);

      // Mismatched amount (client only paid ₹499 = 49900 paise, skipping ₹99 shipping)
      deps.rzpState.amount = 49900;
      await expect(
        verify.execute({
          userId: 'user-1',
          orderId: deps.order.id,
          razorpayOrderId: 'rzp_order_1',
          razorpayPaymentId: 'pay_rzp_1',
          razorpaySignature: 'sig',
        })
      ).rejects.toThrow(ValidationError);

      // Wrong currency (USD instead of INR)
      deps.rzpState.amount = 59800;
      deps.rzpState.currency = 'USD';
      await expect(
        verify.execute({
          userId: 'user-1',
          orderId: deps.order.id,
          razorpayOrderId: 'rzp_order_1',
          razorpayPaymentId: 'pay_rzp_1',
          razorpaySignature: 'sig',
        })
      ).rejects.toThrow(ValidationError);

      // Exact match: 59800 paise INR
      deps.rzpState.currency = 'INR';
      const verified = await verify.execute({
        userId: 'user-1',
        orderId: deps.order.id,
        razorpayOrderId: 'rzp_order_1',
        razorpayPaymentId: 'pay_rzp_1',
        razorpaySignature: 'sig',
      });
      expect(verified.paymentStatus).toBe('PAID');
      expect(verified.shippingCharge).toBe(99);
      expect(verified.totalAmount).toBe(598);
    });

    it('processes Razorpay webhook with paid shipping and deduplicates repeated webhook events', async () => {
      const deps = makePaymentDeps();
      const webhook = new HandleRazorpayWebhookUseCase(
        deps.orderRepo,
        deps.cartRepo,
        deps.paymentRepo,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        deps.razorpayService,
        {} as any,
        deps.deduplicator
      );

      const payload = {
        id: 'evt_1',
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_rzp_1',
              order_id: 'rzp_order_1',
              amount: 59800,
              currency: 'INR',
              status: 'captured',
            },
          },
        },
      };

      const first = await webhook.execute({
        rawBody: JSON.stringify(payload),
        signature: 'sig',
      });
      expect(first.received).toBe(true);
      expect(first.duplicate).toBeUndefined();

      const dup = await webhook.execute({
        rawBody: JSON.stringify(payload),
        signature: 'sig',
      });
      expect(dup.received).toBe(true);
      expect(dup.duplicate).toBe(true);
    });
  });

  describe('4. Order Financial Snapshot Protection', () => {
    it('marks financial fields immutable on OrderModel schema and strips them on OrderRepository.save() updates', async () => {
      for (const path of ['subtotal', 'discount', 'shippingCharge', 'tax', 'totalAmount', 'pricingSnapshot']) {
        expect((OrderModel.schema.path(path) as any)?.options?.immutable).toBe(true);
      }

      const spy = jest.spyOn(OrderModel, 'findByIdAndUpdate').mockImplementation(((_id: any, update: any) => {
        // Verify stripped payload never attempts to overwrite financial snapshot or shippingCharge
        expect(update.$set).toBeDefined();
        expect(update.$set.shippingCharge).toBeUndefined();
        expect(update.$set.totalAmount).toBeUndefined();
        expect(update.$set.subtotal).toBeUndefined();
        expect(update.$set.discount).toBeUndefined();
        expect(update.$set.tax).toBeUndefined();
        expect(update.$set.pricingSnapshot).toBeUndefined();
        return {
          exec: async () => ({
            _id: '507f1f77bcf86cd799439011',
            orderNumber: 'YOX-2026-100001',
            userId: 'user-1',
            subtotal: 499,
            discount: 0,
            shippingCharge: 99,
            tax: 0,
            totalAmount: 598,
            paymentMethod: 'COD',
            paymentStatus: 'PENDING',
            orderStatus: 'SHIPPED',
            shippingAddress: {
              fullName: 'T',
              phone: '9876543210',
              streetAddress: '100 St',
              city: 'Mumbai',
              state: 'MH',
              country: 'India',
              postalCode: '400001',
            },
            items: [],
            placedAt: new Date(),
            pricingSnapshot: {
              eligibleShippingSubtotal: 499,
              shippingMode: 'FREE_ABOVE_THRESHOLD',
              freeShippingThreshold: 699,
              standardShippingFee: 99,
              shippingRule: 'STANDARD_FEE_APPLIED',
              currency: 'INR',
              calculatedAt: new Date(),
            },
          }),
        } as any;
      }) as any);

      const repo = new OrderRepository();
      const order = Order.reconstitute({
        id: '507f1f77bcf86cd799439011',
        orderNumber: 'YOX-2026-100001',
        userId: 'user-1',
        subtotal: 499,
        discount: 0,
        shippingCharge: 99,
        tax: 0,
        totalAmount: 598,
        paymentMethod: 'COD',
        paymentStatus: 'PENDING',
        orderStatus: 'PLACED',
        placedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
        shippingAddress: {
          fullName: 'T',
          phone: '9876543210',
          streetAddress: '100 St',
          city: 'Mumbai',
          state: 'MH',
          country: 'India',
          postalCode: '400001',
        },
        items: [],
        pricingSnapshot: {
          eligibleShippingSubtotal: 499,
          shippingMode: 'FREE_ABOVE_THRESHOLD',
          freeShippingThreshold: 699,
          standardShippingFee: 99,
          shippingRule: 'STANDARD_FEE_APPLIED',
          currency: 'INR',
          calculatedAt: new Date(),
        },
      });
      order.updateStatus('SHIPPED', 'AWB assigned');
      const saved = await repo.save(order);
      expect(saved.shippingCharge).toBe(99);
      expect(saved.totalAmount).toBe(598);
      expect(saved.pricingSnapshot?.standardShippingFee).toBe(99);
      spy.mockRestore();
    });
  });

  describe('5. API Authorization & HTTP 409 Stale Pricing', () => {
    it('blocks customer from updating shipping settings (403), allows admin (200), rejects invalid settings (400), and returns 409 on stale shipping', async () => {
      const app = express();
      app.use(express.json());

      let currentUser: any = { id: 'cust-1', role: 'customer', permissions: [] };
      app.use((req: any, _res, next) => {
        req.user = currentUser;
        next();
      });

      const settingsController = new SettingsController();
      app.put('/api/v1/settings/:key', requirePermission('manage_settings'), (req, res) =>
        settingsController.updateSetting(req, res)
      );

      const orderController = new OrderController(
        {
          execute: async () => {
            throw new ConflictError('Order pricing or shipping charges have changed.');
          },
        } as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any
      );
      app.post('/api/v1/orders', orderController.placeOrder);

      const paymentController = new PaymentController(
        {} as any,
        {} as any,
        {
          execute: async () => {
            throw new ConflictError('Order pricing or shipping charges have changed.');
          },
        } as any,
        {} as any,
        {} as any,
        {} as any
      );
      app.post('/api/v1/payments/create-order', paymentController.createRazorpayOrder);
      app.use(errorHandler as any);

      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const port = (server.address() as any).port;
      const baseUrl = `http://127.0.0.1:${port}`;

      try {
        // 1) Customer receives 403
        const custRes = await fetch(`${baseUrl}/api/v1/settings/store_config`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ value: { shippingMode: 'FLAT_FEE', standardShippingFee: 99 } }),
        });
        expect(custRes.status).toBe(403);

        // 2) Admin with invalid config receives 400
        currentUser = { id: 'admin-1', role: 'admin', permissions: ['*'] };
        const badRes = await fetch(`${baseUrl}/api/v1/settings/store_config`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ value: { shippingMode: 'FREE_ABOVE_THRESHOLD', freeShippingThreshold: 0, standardShippingFee: 99 } }),
        });
        expect(badRes.status).toBe(400);

        // 3) Admin with valid config receives 200
        const findSpy = jest.spyOn(SettingsModel, 'findOne').mockResolvedValue(null as any);
        const updSpy = jest.spyOn(SettingsModel, 'findOneAndUpdate').mockImplementation((async (_f: any, u: any) => ({
          key: 'store_config',
          value: u.value,
        })) as any);
        const okRes = await fetch(`${baseUrl}/api/v1/settings/store_config`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ value: { shippingMode: 'FREE_ABOVE_THRESHOLD', freeShippingThreshold: 699, standardShippingFee: 99 } }),
        });
        expect(okRes.status).toBe(200);
        const okBody: any = await okRes.json();
        expect(okBody.data.shippingMode).toBe('FREE_ABOVE_THRESHOLD');
        findSpy.mockRestore();
        updSpy.mockRestore();

        // 4) Stale shipping returns HTTP 409 on both COD and Razorpay endpoints
        const order409 = await fetch(`${baseUrl}/api/v1/orders`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            paymentMethod: 'COD',
            shippingAddress: { fullName: 'Test User', phone: '9876543210', streetAddress: '100 St', city: 'Mumbai', state: 'MH', postalCode: '400001' },
            expectedShippingCharge: 0,
            expectedTotalAmount: 499,
          }),
        });
        expect(order409.status).toBe(409);

        const rzp409 = await fetch(`${baseUrl}/api/v1/payments/create-order`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            shippingAddress: { fullName: 'Test User', phone: '9876543210', streetAddress: '100 St', city: 'Mumbai', state: 'MH', postalCode: '400001' },
            expectedShippingCharge: 0,
            expectedTotalAmount: 499,
          }),
        });
        expect(rzp409.status).toBe(409);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });
  });
});
