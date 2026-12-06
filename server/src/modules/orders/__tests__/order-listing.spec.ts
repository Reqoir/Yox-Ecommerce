/**
 * @file order-listing.spec.ts
 * @description Tests for order list query validation, role-based limit enforcement,
 * and pagination metadata in OrderController & GetAllOrdersUseCase.
 */

import { orderListQuerySchema } from '../application/validators/order.validator';
import { GetAllOrdersUseCase } from '../application/use-cases/order.use-cases';
import { OrderController } from '../presentation/controllers/order.controller';
import { Order } from '../domain/entities/order.entity';
import { IOrderRepository } from '../domain/repositories/order.repository.interface';

function makeSampleOrder(index = 1): Order {
  return Order.reconstitute({
    id: `order-${index}`,
    orderNumber: `YOX-2026-${100000 + index}`,
    userId: `user-${index}`,
    subtotal: 1999,
    discount: 0,
    shippingCharge: 0,
    tax: 0,
    totalAmount: 1999,
    paymentMethod: 'COD',
    paymentStatus: 'PENDING',
    orderStatus: 'PLACED',
    shippingAddress: {
      fullName: 'Test Customer',
      phone: '9876543210',
      streetAddress: '123 Test Street',
      city: 'Kannur',
      state: 'Kerala',
      country: 'India',
      postalCode: '670001',
    },
    items: [
      {
        productId: 'prod-1',
        variantId: 'var-1',
        productName: 'Classic Shirt',
        sku: 'SKU-1',
        quantity: 1,
        unitPrice: 1999,
        discount: 0,
        subtotal: 1999,
      },
    ],
    placedAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
  });
}

function createMockOrderRepo(total = 250): jest.Mocked<IOrderRepository> {
  return {
    save: jest.fn(),
    findById: jest.fn(),
    findByOrderNumber: jest.fn(),
    findByUserId: jest.fn(async (_userId, query) => ({
      data: [makeSampleOrder(1)],
      total: Math.min(total, 15),
      ...((query && {}) || {}),
    })),
    findAllOrders: jest.fn(async () => ({
      data: [makeSampleOrder(1), makeSampleOrder(2)],
      total,
    })),
    delete: jest.fn(),
  };
}

describe('Order Listing Validator, Controller & Pagination', () => {
  describe('orderListQuerySchema', () => {
    it('accepts valid limits including 1, default 20, 150, 200, and 500', () => {
      expect(orderListQuerySchema.parse({}).limit).toBe(20);
      expect(orderListQuerySchema.parse({ limit: '1' }).limit).toBe(1);
      expect(orderListQuerySchema.parse({ limit: '150' }).limit).toBe(150);
      expect(orderListQuerySchema.parse({ limit: '200' }).limit).toBe(200);
      expect(orderListQuerySchema.parse({ limit: '500' }).limit).toBe(500);
    });

    it('rejects limits below 1, above 500, or non-integers', () => {
      expect(() => orderListQuerySchema.parse({ limit: '0' })).toThrow('Limit must be at least 1');
      expect(() => orderListQuerySchema.parse({ limit: '-5' })).toThrow('Limit must be at least 1');
      expect(() => orderListQuerySchema.parse({ limit: '501' })).toThrow('Limit cannot exceed 500');
      expect(() => orderListQuerySchema.parse({ limit: '12.5' })).toThrow('Limit must be a whole number');
    });
  });

  describe('GetAllOrdersUseCase', () => {
    it('returns accurate pagination metadata for admin queries (e.g., total 450, limit 200 -> 3 pages)', async () => {
      const repo = createMockOrderRepo(450);
      const useCase = new GetAllOrdersUseCase(repo);

      const res = await useCase.execute({ page: 1, limit: 200, isAdmin: true, all: 'true' });

      expect(repo.findAllOrders).toHaveBeenCalledWith(
        expect.objectContaining({ page: 1, limit: 200, isAdmin: true }),
      );
      expect(res.total).toBe(450);
      expect(res.page).toBe(1);
      expect(res.limit).toBe(200);
      expect(res.totalPages).toBe(3);
      expect(res.data).toHaveLength(2);
    });

    it('caps non-admin queries to 100 and returns totalPages >= 1 even when total is 0', async () => {
      const repo = createMockOrderRepo(0);
      repo.findByUserId.mockResolvedValue({ data: [], total: 0 });
      const useCase = new GetAllOrdersUseCase(repo);

      const res = await useCase.execute({ userId: 'user-1', isAdmin: false, page: 1, limit: 250 });

      expect(repo.findByUserId).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({ page: 1, limit: 100 }),
      );
      expect(res.total).toBe(0);
      expect(res.totalPages).toBe(1);
      expect(res.limit).toBe(100);
    });
  });

  describe('OrderController.getAllOrders', () => {
    it('allows admin requests with limit=150 and limit=200 without validation errors', async () => {
      const getAllOrdersUseCase = {
        execute: jest.fn(async () => ({
          data: [makeSampleOrder(1).toJSON()],
          total: 150,
          page: 1,
          limit: 150,
          totalPages: 1,
        })),
      } as any;

      const controller = new OrderController(
        {} as any,
        getAllOrdersUseCase,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      const req = {
        user: { id: 'admin-1', role: 'admin' },
        query: { all: 'true', page: '1', limit: '150' },
      } as any;
      const res = {
        status: jest.fn().mockReturnThis(),
        json: jest.fn().mockReturnThis(),
      } as any;
      const next = jest.fn();

      await controller.getAllOrders(req, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(getAllOrdersUseCase.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          limit: 150,
          isAdmin: true,
        }),
      );
      expect(res.status).toHaveBeenCalledWith(200);
    });

    it('caps non-admin requests at limit=100 and scopes query to the authenticated user', async () => {
      const getAllOrdersUseCase = {
        execute: jest.fn(async () => ({
          data: [],
          total: 0,
          page: 1,
          limit: 100,
          totalPages: 1,
        })),
      } as any;

      const controller = new OrderController(
        {} as any,
        getAllOrdersUseCase,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      const req = {
        user: { id: 'cust-1', role: 'customer' },
        query: { all: 'true', page: '1', limit: '200' },
      } as any;
      const res = {
        status: jest.fn().mockReturnThis(),
        json: jest.fn().mockReturnThis(),
      } as any;
      const next = jest.fn();

      await controller.getAllOrders(req, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(getAllOrdersUseCase.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          limit: 100,
          userId: 'cust-1',
          isAdmin: false,
        }),
      );
    });
  });
});
