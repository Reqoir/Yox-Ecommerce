/**
 * @file shipment-weight.spec.ts
 * @description Tests for item weight snapshotting, grams-to-kg parcel calculation,
 * and forwarding real weight to Shiprocket forward & return courier APIs.
 */

import { calculateWeightKgFromItems, resolveOrderWeightKg } from '../application/utils/shipment-weight.util';
import { CheckoutPricingService } from '../../orders/application/services/checkout-pricing.service';
import { ConfirmOrderUseCase } from '../../orders/application/use-cases/order.use-cases';
import { Order } from '../../orders/domain/entities/order.entity';
import { ProductVariant } from '../../products/domain/entities/product-variant.entity';
import { ShiprocketService } from '../infrastructure/services/shiprocket.service';
import { NotificationService } from '../../notifications/application/services/notification.service';
import { AuditLogService } from '../../audit-logs/application/services/audit-log.service';

describe('Shipment Weight Calculation & Courier Integration', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('calculateWeightKgFromItems()', () => {
    it('converts grams to kg accurately across multiple items and quantities', () => {
      const kg = calculateWeightKgFromItems([
        { variantId: 'v1', quantity: 2, weight: 250 }, // 500g
        { variantId: 'v2', quantity: 1, weight: 450 }, // 450g
      ]);
      expect(kg).toBe(0.95);
    });

    it('enforces the 0.2 kg minimum courier floor for very light parcels', () => {
      const kg = calculateWeightKgFromItems([{ variantId: 'v1', quantity: 1, weight: 100 }]);
      expect(kg).toBe(0.2);
    });

    it('falls back to catalog variantWeightMap when order item lacks snapshot weight', () => {
      const variantWeights = new Map<string, number | null>([['v1', 350]]);
      const kg = calculateWeightKgFromItems([{ variantId: 'v1', quantity: 2, weight: null }], variantWeights);
      expect(kg).toBe(0.7);
    });

    it('falls back to 500g (0.5 kg) per item when neither snapshot nor catalog weight is set', () => {
      const kg = calculateWeightKgFromItems([{ variantId: 'v1', quantity: 3, weight: null }]);
      expect(kg).toBe(1.5);
      expect(calculateWeightKgFromItems([])).toBe(0.5);
    });
  });

  describe('CheckoutPricingService snapshot', () => {
    it('captures variant.weight (grams) onto OrderItemSnapshot at checkout', async () => {
      const variant = ProductVariant.reconstitute({
        id: 'var-1',
        productId: 'prod-1',
        sku: 'YOX-SHIRT-M',
        title: 'Oxford Shirt - M',
        color: 'White',
        size: 'M',
        price: 1499,
        stock: 20,
        lowStockThreshold: 5,
        weight: 320,
        images: ['https://example.com/shirt.jpg'],
        isDefault: true,
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const pricingService = new CheckoutPricingService({
        variantRepo: {
          findById: jest.fn(async () => variant),
        } as any,
        getStoreConfig: async () => ({
          maintenanceMode: false,
          codEnabled: true,
          codMaxLimit: 5000,
          isTaxInclusive: true,
          taxRatePercent: 18,
        }),
      });

      const result = await pricingService.calculateCheckoutPricing({
        userId: 'user-1',
        items: [{ variantId: 'var-1', quantity: 2 }],
      });

      expect(result.items).toHaveLength(1);
      expect(result.items[0].weight).toBe(320);
    });
  });

  describe('ConfirmOrderUseCase -> ShiprocketService.createAdhocOrder', () => {
    it('forwards total parcel weight in kg (from snapshotted item weights) to Shiprocket', async () => {
      const order = Order.reconstitute({
        id: 'order-1',
        orderNumber: 'YOX-2026-100999',
        userId: 'user-1',
        subtotal: 3498,
        discount: 0,
        shippingCharge: 0,
        tax: 0,
        totalAmount: 3498,
        paymentMethod: 'COD',
        paymentStatus: 'PENDING',
        orderStatus: 'PLACED',
        shippingAddress: {
          fullName: 'Ziyam Test',
          phone: '9876543210',
          streetAddress: '123 Fashion Street',
          city: 'Kannur',
          state: 'Kerala',
          country: 'India',
          postalCode: '670001',
        },
        items: [
          {
            productId: 'p1',
            variantId: 'v1',
            productName: 'Shirt',
            sku: 'SKU-1',
            quantity: 2,
            unitPrice: 999,
            discount: 0,
            subtotal: 1998,
            weight: 250,
          },
          {
            productId: 'p2',
            variantId: 'v2',
            productName: 'Trouser',
            sku: 'SKU-2',
            quantity: 1,
            unitPrice: 1500,
            discount: 0,
            subtotal: 1500,
            weight: 450,
          },
        ],
        placedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const orderRepo = {
        findById: jest.fn(async () => order),
        findByOrderNumber: jest.fn(),
        save: jest.fn(async (o: Order) => o),
      } as any;

      const shipmentRepo = {
        findByOrderId: jest.fn(async () => null),
        save: jest.fn(async (s: any) => s),
      } as any;

      const srInstance = ShiprocketService.getInstance();
      const createAdhocSpy = jest.spyOn(srInstance, 'createAdhocOrder').mockResolvedValue({
        orderId: 9001,
        shipmentId: 8001,
        status: 'NEW',
        statusCode: 1,
      });
      jest.spyOn(srInstance, 'assignAwb').mockResolvedValue({
        awbCode: 'AWB123',
        courierName: 'Delhivery',
        courierCompanyId: 1,
      });
      jest.spyOn(srInstance, 'requestPickup').mockResolvedValue({
        pickupStatus: 1,
      });
      jest.spyOn(srInstance, 'generateLabel').mockResolvedValue('https://example.com/label.pdf');
      jest.spyOn(srInstance, 'printInvoice').mockResolvedValue('https://example.com/invoice.pdf');
      jest.spyOn(NotificationService.getInstance(), 'notify').mockResolvedValue(undefined as any);
      jest.spyOn(AuditLogService, 'getInstance').mockReturnValue(null);

      const confirmUseCase = new ConfirmOrderUseCase(orderRepo, shipmentRepo);
      await confirmUseCase.execute({ id: 'order-1' });

      expect(createAdhocSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          orderNumber: 'YOX-2026-100999',
          weight: 0.95,
        }),
      );
    });
  });

  describe('resolveOrderWeightKg & ShiprocketService.createReturnOrder', () => {
    it('sends resolved return weight in kg when creating a Shiprocket return order', async () => {
      const returnWeightKg = await resolveOrderWeightKg([
        { variantId: 'v2', quantity: 2, weight: 450 },
      ]);
      expect(returnWeightKg).toBe(0.9);

      const srInstance = ShiprocketService.getInstance();
      const requestSpy = jest
        .spyOn(srInstance as any, 'request')
        .mockResolvedValue({ order_id: 7001, shipment_id: 6001, status: 'RETURN_INITIATED' });

      await srInstance.createReturnOrder({
        orderNumber: 'YOX-2026-100999',
        warehouseAddress: {
          name: 'Savad PK',
          phone: '8891810649',
          address: 'Room No. 44-958, Chovva Bank Building',
          city: 'Kannur',
          state: 'Kerala',
          postalCode: '670006',
        },
        customerAddress: {
          name: 'Ziyam Test',
          phone: '9876543210',
          address: '123 Fashion Street',
          city: 'Kannur',
          state: 'Kerala',
          postalCode: '670001',
        },
        items: [{ name: 'Trouser', sku: 'SKU-2', units: 2, selling_price: 1500 }],
        subtotal: 3000,
        weight: returnWeightKg,
      });

      expect(requestSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          method: 'post',
          url: '/orders/create/return',
          data: expect.objectContaining({
            weight: 0.9,
          }),
        }),
      );
    });
  });
});
