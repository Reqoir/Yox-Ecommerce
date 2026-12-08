/**
 * @file admin-audit-fixes.spec.ts
 * @description Comprehensive regression test suite verifying all fixes from the full-stack Admin Panel audit.
 */

import { Types } from 'mongoose';
import { UserRepository } from '../users/infrastructure/repositories/user.repository';
import { UserModel } from '../users/infrastructure/models/user.model';
import { UserController } from '../users/presentation/controllers/user.controller';
import { UpdateUserRoleUseCase } from '../users/application/use-cases/update-user-role.use-case';
import { UpdateProfileUseCase } from '../users/application/use-cases/update-profile.use-case';
import { User, UserStatus } from '../users/domain/entities/user.entity';
import { Role } from '../roles/domain/entities/role.entity';
import { RoleModel } from '../roles/infrastructure/models/role.model';
import { UpdateProductUseCase } from '../products/application/use-cases/product.use-cases';
import { ProductRepository } from '../products/infrastructure/repositories/product.repository';
import { ProductModel } from '../products/infrastructure/models/product.model';
import { CategoryModel } from '../categories/infrastructure/models/category.model';
import { BrandModel } from '../brands/infrastructure/models/brand.model';
import { Product } from '../products/domain/entities/product.entity';
import { ProductVariant } from '../products/domain/entities/product-variant.entity';
import { AdjustStockUseCase } from '../inventory/application/use-cases/inventory.use-cases';
import { Inventory } from '../inventory/domain/entities/inventory.entity';
import { Order } from '../orders/domain/entities/order.entity';
import { createOfferSchema, updateOfferSchema } from '../offers/application/dtos/offer.dto';
import { UpdateOfferUseCase } from '../offers/application/use-cases/offer.use-cases';
import { OfferRepository } from '../offers/infrastructure/repositories/offer.repository';
import { OfferModel } from '../offers/infrastructure/models/offer.model';
import { Offer } from '../offers/domain/entities/offer.entity';
import { AuditLogRepository } from '../audit-logs/infrastructure/repositories/audit-log.repository';
import { AuditLogModel } from '../audit-logs/infrastructure/models/audit-log.model';
import { GetDashboardStatsUseCase } from '../analytics/application/use-cases/get-dashboard-stats.use-case';
import { GetSalesReportUseCase } from '../reports/application/use-cases/get-sales-report.use-case';
import { PaymentReportService } from '../payment-reports/infrastructure/services/payment-report.service';
import {
  MarkNotificationReadUseCase,
  DeleteNotificationUseCase,
} from '../notifications/application/use-cases/notification.use-cases';
import { Notification } from '../notifications/domain/entities/notification.entity';
import { NotificationService } from '../notifications/application/services/notification.service';
import { AuditLogService } from '../audit-logs/application/services/audit-log.service';
import { OrderModel } from '../orders/infrastructure/models/order.model';
import {
  setAuthCookies,
  clearAuthCookies,
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
  ADMIN_ACCESS_TOKEN_COOKIE,
  ADMIN_REFRESH_TOKEN_COOKIE,
} from '@shared/utils/cookie.helper';
import { signAccessToken } from '@shared/utils/jwt.helper';
import { requireAuth } from '../../presentation/http/middleware/require-auth.middleware';
import { csrfProtection } from '../../presentation/http/middleware/csrf.middleware';
import { ConfirmOrderUseCase } from '../orders/application/use-cases/order.use-cases';
import { OrderRepository } from '../orders/infrastructure/repositories/order.repository';
import { TrackShipmentUseCase } from '../shipments/application/use-cases/shipment.use-cases';
import { ShiprocketService } from '../shipments/infrastructure/services/shiprocket.service';
import { Shipment } from '../shipments/domain/entities/shipment.entity';
import { ProcessRefundDirectUseCase } from '../returns/application/use-cases/return.use-cases';
import { Return } from '../returns/domain/entities/return.entity';
import { GetMeUseCase } from '../auth/application/use-cases/get-me.use-case';
import { GetProfileUseCase } from '../users/application/use-cases/get-profile.use-case';
import { GetAllRolesUseCase } from '../roles/application/use-cases/get-all-roles.use-case';
import { GetSalesChartUseCase } from '../analytics/application/use-cases/get-sales-chart.use-case';
import { GetAuditLogsUseCase } from '../audit-logs/application/use-cases/audit-log.use-cases';
import { categoryListQuerySchema } from '../categories/presentation/validators/category.validator';
import * as redisClientModule from '../../core/infrastructure/database/redis/client';

describe('Admin Audit Regression Suite', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  // ---------------------------------------------------------------------------
  // 1. Auth, Cookies, RBAC & User Security
  // ---------------------------------------------------------------------------
  describe('Auth Cookies & Middleware Scoping', () => {
    it('sets and clears scoped admin cookies independently of storefront cookies', () => {
      const cookiesSet: Record<string, any> = {};
      const cookiesCleared: Array<{ name: string; options: any }> = [];
      const mockRes: any = {
        cookie: jest.fn((name: string, val: string, options: any) => {
          cookiesSet[name] = { val, options };
        }),
        clearCookie: jest.fn((name: string, options: any) => {
          cookiesCleared.push({ name, options });
        }),
      };

      setAuthCookies(mockRes, 'admin-access', 'admin-refresh', 'admin');
      expect(cookiesSet[ADMIN_ACCESS_TOKEN_COOKIE]?.val).toBe('admin-access');
      expect(cookiesSet[ADMIN_REFRESH_TOKEN_COOKIE]?.val).toBe('admin-refresh');
      expect(cookiesSet[ACCESS_TOKEN_COOKIE]).toBeUndefined();

      clearAuthCookies(mockRes, 'admin');
      const clearedNames = cookiesCleared.map((c) => c.name);
      expect(clearedNames).toContain(ADMIN_ACCESS_TOKEN_COOKIE);
      expect(clearedNames).toContain(ADMIN_REFRESH_TOKEN_COOKIE);
      expect(clearedNames).not.toContain(ACCESS_TOKEN_COOKIE);
      expect(clearedNames).not.toContain(REFRESH_TOKEN_COOKIE);
    });

    it('reads admin_access_token when X-Auth-Scope: admin is sent and attaches resolved Role permissions', async () => {
      const adminId = new Types.ObjectId().toString();
      const staffRoleId = new Types.ObjectId().toString();
      const adminToken = signAccessToken({
        sub: adminId,
        email: 'ops@yox.com',
        role: staffRoleId,
        tokenVersion: 2,
      });
      const customerToken = signAccessToken({
        sub: new Types.ObjectId().toString(),
        email: 'customer@yox.com',
        role: new Types.ObjectId().toString(),
        tokenVersion: 0,
      });

      jest.spyOn(UserModel, 'findById').mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue({
            _id: adminId,
            email: 'ops@yox.com',
            roleId: staffRoleId,
            status: 'ACTIVE',
            deletedAt: null,
            tokenVersion: 2,
          }),
        }),
      } as any);

      jest.spyOn(RoleModel, 'findById').mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue({
            _id: staffRoleId,
            name: 'OPERATIONS_MANAGER',
            permissions: ['manage_orders', 'view_reports'],
          }),
        }),
      } as any);

      const req: any = {
        headers: { 'x-auth-scope': 'admin' },
        cookies: {
          [ACCESS_TOKEN_COOKIE]: customerToken,
          [ADMIN_ACCESS_TOKEN_COOKIE]: adminToken,
        },
        query: {},
      };
      const next = jest.fn();

      await requireAuth(req, {} as any, next);

      expect(next).toHaveBeenCalledWith();
      expect(req.user).toEqual({
        id: adminId,
        email: 'ops@yox.com',
        role: staffRoleId,
        permissions: ['manage_orders', 'view_reports'],
      });
    });
  });

  describe('UserRepository.findAll role scoping & UserController RBAC isolation', () => {
    it('combines query.roleId with excludeRoleIds using $and instead of overwriting excludeRoleIds', async () => {
      let capturedFilter: any = null;
      const chain: any = {
        sort: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue([]),
      };
      (jest.spyOn(UserModel, 'find') as unknown as jest.SpyInstance).mockImplementation((filter: any) => {
        capturedFilter = filter;
        return chain;
      });
      jest.spyOn(UserModel, 'countDocuments').mockReturnValue({
        exec: jest.fn().mockResolvedValue(0),
      } as any);

      const repo = new UserRepository();
      await repo.findAll({
        roleId: 'CUSTOMER_ROLE_ID',
        excludeRoleIds: ['CUSTOMER_ROLE_ID'],
      });

      expect(capturedFilter).toBeTruthy();
      expect(Array.isArray(capturedFilter.$and)).toBe(true);
      expect(capturedFilter.$and).toEqual(
        expect.arrayContaining([
          { roleId: { $nin: ['CUSTOMER_ROLE_ID'] } },
          { roleId: 'CUSTOMER_ROLE_ID' },
        ])
      );
    });

    it('blocks manage_users-only actor from escalating roles or suspending staff, and blocks manage_staff-only from deleting customers', async () => {
      const supportRoleId = new Types.ObjectId().toString();
      const hrRoleId = new Types.ObjectId().toString();
      const customerRoleId = new Types.ObjectId().toString();
      const staffTargetId = new Types.ObjectId().toString();
      const customerTargetId = new Types.ObjectId().toString();

      const customerSupportRole = Role.reconstitute({
        id: supportRoleId,
        name: 'CUSTOMER_SUPPORT',
        permissions: ['manage_users'],
        level: 80,
        isSystem: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const hrRole = Role.reconstitute({
        id: hrRoleId,
        name: 'HR_ADMIN',
        permissions: ['manage_staff'],
        level: 80,
        isSystem: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const customerRole = Role.reconstitute({
        id: customerRoleId,
        name: 'CUSTOMER',
        permissions: [],
        level: 0,
        isSystem: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const staffRole = Role.reconstitute({
        id: 'STAFF_ROLE',
        name: 'CATALOG_EDITOR',
        permissions: ['manage_products'],
        level: 40,
        isSystem: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const staffTarget = User.reconstitute({
        id: staffTargetId,
        fullName: 'Staff User',
        email: 'staff@yox.com',
        password: 'hash',
        roleId: 'STAFF_ROLE',
        isEmailVerified: true,
        isPhoneVerified: false,
        status: UserStatus.ACTIVE,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const customerTarget = User.reconstitute({
        id: customerTargetId,
        fullName: 'Customer User',
        email: 'cust@example.com',
        password: 'hash',
        roleId: customerRoleId,
        isEmailVerified: true,
        isPhoneVerified: true,
        status: UserStatus.ACTIVE,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const roleRepo: any = {
        findById: jest.fn(async (id: string) => {
          if (id === supportRoleId) return customerSupportRole;
          if (id === hrRoleId) return hrRole;
          if (id === customerRoleId) return customerRole;
          if (id === 'STAFF_ROLE') return staffRole;
          return null;
        }),
      };
      const userRepo: any = {
        findById: jest.fn(async (id: string) => {
          if (id === staffTargetId) return staffTarget;
          if (id === customerTargetId) return customerTarget;
          return null;
        }),
      };

      const controller = new UserController(
        {} as any,
        {} as any,
        {} as any,
        { execute: jest.fn() } as any,
        {} as any,
        { execute: jest.fn() } as any,
        { execute: jest.fn() } as any,
        {} as any,
        userRepo,
        undefined,
        roleRepo
      );

      // 1) manage_users-only actor tries to call updateRole
      const nextRoleErr = jest.fn();
      await controller.updateRole(
        {
          user: { id: 'actor-support', email: 'support@yox.com', role: supportRoleId },
          params: { id: customerTargetId },
          body: { roleId: 'STAFF_ROLE', email: 'cust@example.com' },
        } as any,
        {} as any,
        nextRoleErr
      );
      expect(nextRoleErr.mock.calls[0][0].statusCode).toBe(403);

      // 2) manage_users-only actor tries to suspend a staff account
      const nextStatusErr = jest.fn();
      await controller.updateStatus(
        {
          user: { id: 'actor-support', email: 'support@yox.com', role: supportRoleId },
          params: { id: staffTargetId },
          body: { status: 'SUSPENDED' },
        } as any,
        {} as any,
        nextStatusErr
      );
      expect(nextStatusErr.mock.calls[0][0].statusCode).toBe(403);

      // 3) manage_staff-only actor tries to delete a customer account
      const nextDeleteErr = jest.fn();
      await controller.delete(
        {
          user: { id: 'actor-hr', email: 'hr@yox.com', role: hrRoleId },
          params: { id: customerTargetId },
        } as any,
        {} as any,
        nextDeleteErr
      );
      expect(nextDeleteErr.mock.calls[0][0].statusCode).toBe(403);
    });

    it('hashes password on UpdateUserRoleUseCase customer-to-staff promotion', async () => {
      const custId = new Types.ObjectId().toString();
      const customerUser = User.reconstitute({
        id: custId,
        fullName: 'Phone Customer',
        email: '9876543210@user.yox.internal',
        phone: '+919876543210',
        password: 'old-random-password-hash',
        roleId: 'CUST_ROLE',
        isEmailVerified: false,
        isPhoneVerified: true,
        status: UserStatus.ACTIVE,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const userRepo: any = {
        findById: jest.fn().mockResolvedValue(customerUser),
        findByEmail: jest.fn().mockResolvedValue(null),
        update: jest.fn(async (_id: string, entity: User) => entity),
      };
      const roleRepo: any = {
        findById: jest.fn().mockResolvedValue(
          Role.reconstitute({
            id: 'STAFF_ROLE',
            name: 'MANAGER',
            permissions: ['manage_orders'],
            level: 75,
            isSystem: false,
            createdAt: new Date(),
            updatedAt: new Date(),
          })
        ),
      };

      const useCase = new UpdateUserRoleUseCase(userRepo, roleRepo);
      const result = await useCase.execute({
        userId: custId,
        roleId: 'STAFF_ROLE',
        email: 'newstaff@yox.com',
        password: 'NewStaff@Password1',
      });

      const savedEntity: User = userRepo.update.mock.calls[0][1];
      expect(savedEntity.password).not.toBe('NewStaff@Password1');
      expect(savedEntity.password).not.toBe('old-random-password-hash');
      expect(savedEntity.email).toBe('newstaff@yox.com');
      expect((result as any).password).toBeUndefined();
    });

    it('prevents changing or clearing the primary admin@yox.com email via UpdateProfileUseCase', async () => {
      const owner = User.reconstitute({
        id: 'owner-1',
        fullName: 'Store Owner',
        email: 'admin@yox.com',
        phone: '9999999999',
        password: 'hash',
        roleId: 'ADMIN',
        isEmailVerified: true,
        isPhoneVerified: true,
        status: UserStatus.ACTIVE,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const userRepo: any = {
        findById: jest.fn().mockResolvedValue(owner),
      };
      const useCase = new UpdateProfileUseCase(userRepo);

      await expect(
        useCase.execute('owner-1', { email: 'hijacked@evil.com' })
      ).rejects.toThrow(/primary System Administrator email cannot be changed/i);
    });
  });

  // ---------------------------------------------------------------------------
  // 2. Catalog, Variants, Inventory & Notifications
  // ---------------------------------------------------------------------------
  describe('Catalog, Variants & Inventory Integrity', () => {
    it('preserves existing variant IDs by id/SKU during UpdateProductUseCase and respects zero lowStockThreshold', async () => {
      const existingProduct = Product.reconstitute({
        id: 'prod-1',
        name: 'Linen Shirt',
        slug: 'linen-shirt',
        isFeatured: false,
        isActive: true,
        salesCount: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const existingVariantA = ProductVariant.reconstitute({
        id: 'var-keep-1',
        productId: 'prod-1',
        sku: 'SHIRT-BLK-M',
        title: 'Black M',
        color: 'Black',
        size: 'M',
        price: 1299,
        stock: 15,
        lowStockThreshold: 5,
        images: [],
        isDefault: true,
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const existingVariantB = ProductVariant.reconstitute({
        id: 'var-remove-2',
        productId: 'prod-1',
        sku: 'SHIRT-WHT-L',
        title: 'White L',
        color: 'White',
        size: 'L',
        price: 1299,
        stock: 10,
        lowStockThreshold: 5,
        images: [],
        isDefault: false,
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const productRepo: any = {
        findById: jest.fn().mockResolvedValue(existingProduct),
        findBySlug: jest.fn().mockResolvedValue(null),
        save: jest.fn(async (p: Product) => p),
      };
      const variantRepo: any = {
        findByProductId: jest.fn().mockResolvedValue([existingVariantA, existingVariantB]),
        saveMany: jest.fn(async (vars: ProductVariant[]) => vars),
        delete: jest.fn().mockResolvedValue(undefined),
      };

      const useCase = new UpdateProductUseCase(productRepo, variantRepo);
      await useCase.execute({
        id: 'prod-1',
        data: {
          variants: [
            {
              id: 'var-keep-1',
              sku: 'SHIRT-BLK-M',
              title: 'Black Medium',
              color: 'Black',
              size: 'M',
              price: 1399,
              stock: 20,
              lowStockThreshold: 0,
              images: [],
              isDefault: true,
              isActive: true,
            },
          ],
        },
      });

      const savedVariants: ProductVariant[] = variantRepo.saveMany.mock.calls[0][0];
      expect(savedVariants).toHaveLength(1);
      expect(savedVariants[0].id).toBe('var-keep-1');
      expect(savedVariants[0].lowStockThreshold).toBe(0);
      expect(variantRepo.delete).toHaveBeenCalledTimes(1);
      expect(variantRepo.delete).toHaveBeenCalledWith('var-remove-2');
    });

    it('sanitizes invalid ObjectIds in ProductRepository.getFilterFacets to prevent NoSQL injection', async () => {
      let capturedCountFilter: any = null;
      jest.spyOn(ProductModel, 'countDocuments').mockImplementation((filter: any) => {
        capturedCountFilter = filter;
        return { exec: jest.fn().mockResolvedValue(0) } as any;
      });
      jest.spyOn(ProductModel, 'aggregate').mockResolvedValue([]);
      jest.spyOn(ProductModel, 'find').mockReturnValue({
        select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([]) }),
      } as any);
      jest.spyOn(CategoryModel, 'find').mockReturnValue({
        select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([]) }),
      } as any);
      jest.spyOn(BrandModel, 'find').mockReturnValue({
        select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([]) }),
      } as any);

      const repo = new ProductRepository();
      await repo.getFilterFacets({
        categoryId: { $ne: null },
        brandId: 'not-an-objectid',
      });

      expect(capturedCountFilter).toEqual({ isActive: true });
    });

    it('sets exact stock count on ADJUSTMENT in AdjustStockUseCase and logs positive delta magnitude', async () => {
      const inv = Inventory.reconstitute({
        id: 'inv-1',
        variantId: 'var-1',
        availableStock: 10,
        reservedStock: 2,
        damagedStock: 0,
        lowStockThreshold: 5,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const inventoryRepo: any = {
        findById: jest.fn().mockResolvedValue(inv),
        save: jest.fn(async (entity: Inventory) => entity),
      };
      const stockLogRepo: any = {
        save: jest.fn(async (log: any) => log),
      };
      const notificationRepo: any = {
        create: jest.fn(),
        save: jest.fn(async (n: any) => n),
        findUnreadLowStockByInventoryId: jest.fn().mockResolvedValue(null),
      };

      const useCase = new AdjustStockUseCase(inventoryRepo, stockLogRepo, notificationRepo);
      const res = await useCase.execute({
        id: 'inv-1',
        data: { type: 'ADJUSTMENT', amount: 4, reason: 'Physical stock count' },
      });

      expect(res.inventory.availableStock).toBe(4);
      expect(res.log.previousStock).toBe(10);
      expect(res.log.newStock).toBe(4);
      expect(res.log.amount).toBe(6);
    });

    it('allows permitted staff to mark and delete broadcast notifications while still blocking customers', async () => {
      const broadcast = Notification.create({
        userId: null,
        type: 'NEW_ORDER',
        title: 'New Order Placed',
        message: 'Order #YOX-100',
        metadata: null,
      });

      const notificationRepo: any = {
        findById: jest.fn().mockResolvedValue(broadcast),
        save: jest.fn(async (n: Notification) => n),
        delete: jest.fn().mockResolvedValue(undefined),
      };

      const markUseCase = new MarkNotificationReadUseCase(notificationRepo);
      const deleteUseCase = new DeleteNotificationUseCase(notificationRepo);

      await expect(
        markUseCase.execute({ id: 'notif-1', userId: 'cust-1', isAdmin: false, allowedTypes: [] })
      ).rejects.toThrow(/not authorised/i);

      await expect(
        markUseCase.execute({
          id: 'notif-1',
          userId: 'staff-1',
          isAdmin: false,
          allowedTypes: ['NEW_ORDER', 'ORDER_CANCELLED'],
        })
      ).resolves.toMatchObject({ isRead: true });

      await expect(
        deleteUseCase.execute({ id: 'notif-1', userId: 'cust-1', isAdmin: false, allowedTypes: [] })
      ).rejects.toThrow(/not authorised/i);

      await expect(
        deleteUseCase.execute({
          id: 'notif-1',
          userId: 'staff-1',
          isAdmin: false,
          allowedTypes: ['NEW_ORDER'],
        })
      ).resolves.toBeUndefined();
      expect(notificationRepo.delete).toHaveBeenCalledWith('notif-1');
    });
  });

  // ---------------------------------------------------------------------------
  // 3. Orders, Offers, Audit Logs, Analytics & Reports
  // ---------------------------------------------------------------------------
  describe('Orders, Offers, Audit Logs & Reporting Precision', () => {
    it('allows Order.outForDelivery from CONFIRMED, PACKED, or SHIPPED', () => {
      for (const startStatus of ['CONFIRMED', 'PACKED', 'SHIPPED'] as const) {
        const order = Order.reconstitute({
          id: `ord-${startStatus}`,
          orderNumber: `YOX-${startStatus}`,
          userId: 'user-1',
          subtotal: 1000,
          discount: 0,
          shippingCharge: 0,
          tax: 0,
          totalAmount: 1000,
          paymentMethod: 'COD',
          paymentStatus: 'PENDING',
          orderStatus: startStatus,
          shippingAddress: {
            fullName: 'Test User',
            phone: '9999999999',
            streetAddress: '123 Street',
            city: 'Kochi',
            state: 'KL',
            country: 'India',
            postalCode: '682001',
          },
          items: [],
          placedAt: new Date(),
          createdAt: new Date(),
          updatedAt: new Date(),
        });

        order.outForDelivery();
        expect(order.orderStatus).toBe('OUT_FOR_DELIVERY');
        expect(order.outForDeliveryAt).toBeInstanceOf(Date);
      }
    });

    it('rejects percentage discounts > 100% and javascript: banner URLs in Offer validation, and ignores mass-assigned usedCount', async () => {
      const badPct = createOfferSchema.safeParse({
        title: 'Bad Offer',
        offerType: 'CELEBRATION',
        discountType: 'PERCENTAGE',
        discountValue: 150,
      });
      expect(badPct.success).toBe(false);

      const badUrl = updateOfferSchema.safeParse({
        banner: {
          imageUrl: 'javascript:alert(1)',
          showOnHome: true,
          position: 'HERO',
        },
      });
      expect(badUrl.success).toBe(false);

      const existing = Offer.reconstitute({
        id: 'offer-1',
        title: 'Old Title',
        offerType: 'CELEBRATION',
        discountType: 'PERCENTAGE',
        discountValue: 10,
        applicableProductIds: [],
        applicableCategoryIds: [],
        applicableBrandIds: [],
        isLimitedTime: false,
        priority: 1,
        isActive: true,
        usedCount: 7,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const offerRepo: any = {
        findById: jest.fn().mockResolvedValue(existing),
        findByCode: jest.fn().mockResolvedValue(null),
        save: jest.fn(async (o: Offer) => o),
      };

      const updateOffer = new UpdateOfferUseCase(offerRepo);
      const res = await updateOffer.execute({
        id: 'offer-1',
        data: {
          title: 'New Title',
          usedCount: 0,
        } as any,
      });

      const savedOffer: Offer = offerRepo.save.mock.calls[0][0];
      expect(savedOffer.title).toBe('New Title');
      expect(savedOffer.usedCount).toBe(7);
      expect(res.title).toBe('New Title');
    });

    it('includes storewide offers with empty targeting arrays in OfferRepository.findOffersForProduct', async () => {
      let capturedFilter: any = null;
      const chain: any = {
        sort: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue([]),
      };
      (jest.spyOn(OfferModel, 'find') as unknown as jest.SpyInstance).mockImplementation((filter: any) => {
        capturedFilter = filter;
        return chain;
      });

      const repo = new OfferRepository();
      await repo.findOffersForProduct('prod-123', 'cat-1', 'brand-1');

      const orBranch = capturedFilter.$and.find((clause: any) => Array.isArray(clause.$or) && clause.$or.some((c: any) => c.applicableProductIds === 'prod-123'));
      expect(orBranch).toBeTruthy();
      expect(orBranch.$or).toEqual(
        expect.arrayContaining([
          { applicableProductIds: 'prod-123' },
          {
            applicableProductIds: { $size: 0 },
            applicableCategoryIds: { $size: 0 },
            applicableBrandIds: { $size: 0 },
          },
          { applicableCategoryIds: 'cat-1' },
          { applicableBrandIds: 'brand-1' },
        ])
      );
    });

    it('handles Date instances and expands YYYY-MM-DD dateTo to end-of-day in AuditLogRepository.find', async () => {
      let capturedQuery: any = null;
      const chain: any = {
        sort: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue([]),
      };
      (jest.spyOn(AuditLogModel, 'find') as unknown as jest.SpyInstance).mockImplementation((q: any) => {
        capturedQuery = q;
        return chain;
      });
      jest.spyOn(AuditLogModel, 'countDocuments').mockReturnValue({
        exec: jest.fn().mockResolvedValue(0),
      } as any);

      const repo = new AuditLogRepository();
      await repo.find({
        dateFrom: new Date('2026-01-01T00:00:00.000Z'),
        dateTo: '2026-01-31' as any,
      });

      expect(capturedQuery.createdAt.$gte).toEqual(new Date('2026-01-01T00:00:00.000Z'));
      expect(capturedQuery.createdAt.$lte).toEqual(new Date('2026-01-31T23:59:59.999Z'));
    });

    it('excludes unpaid Razorpay PENDING sessions in Dashboard stats & Sales Report, and excludes custom non-CUSTOMER roles from totalCustomers', async () => {
      let capturedCustomerFilter: any = null;
      const orderAggregatePipelines: any[] = [];

      jest.spyOn(RoleModel, 'findOne').mockReturnValue({
        lean: jest.fn().mockResolvedValue({ _id: 'role-cust', name: 'CUSTOMER' }),
      } as any);
      jest.spyOn(RoleModel, 'find').mockReturnValue({
        lean: jest.fn().mockResolvedValue([
          { _id: 'role-admin', name: 'ADMIN' },
          { _id: 'role-ops', name: 'OPERATIONS' },
        ]),
      } as any);
      jest.spyOn(UserModel, 'countDocuments').mockImplementation((filter: any) => {
        if (!capturedCustomerFilter) capturedCustomerFilter = filter;
        return Promise.resolve(42) as any;
      });
      jest.spyOn(UserModel, 'find').mockReturnValue({
        select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([]) }),
      } as any);
      jest.spyOn(ProductModel, 'countDocuments').mockResolvedValue(10 as any);
      jest.spyOn(OrderModel, 'countDocuments').mockResolvedValue(5 as any);
      jest.spyOn(OrderModel, 'aggregate').mockImplementation((pipeline: any) => {
        orderAggregatePipelines.push(pipeline);
        return Promise.resolve([]) as any;
      });
      jest.spyOn(OrderModel, 'find').mockReturnValue({
        sort: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue([]),
      } as any);

      const dashboardUseCase = new GetDashboardStatsUseCase();
      await dashboardUseCase.execute();

      expect(capturedCustomerFilter.$or).toEqual(
        expect.arrayContaining([
          { roleId: { $in: ['role-cust', 'CUSTOMER_ROLE_ID', 'CUSTOMER'] } },
          { roleId: { $nin: ['role-admin', 'role-ops'] } },
        ])
      );
      expect(orderAggregatePipelines[0][0].$match).toMatchObject({
        orderStatus: { $nin: ['CANCELLED', 'RETURNED'] },
        paymentStatus: { $nin: ['FAILED', 'REFUNDED'] },
        $nor: [{ paymentMethod: 'RAZORPAY', paymentStatus: 'PENDING' }],
      });

      const salesPipelines: any[] = [];
      jest.spyOn(OrderModel, 'aggregate').mockImplementation((pipeline: any) => {
        salesPipelines.push(pipeline);
        return Promise.resolve([
          {
            grossRevenue: 2000,
            netRevenue: 1500,
            totalOrders: 2,
            netOrdersCount: 1,
            totalTax: 100,
            totalShipping: 0,
            totalDiscounts: 0,
          },
        ]) as any;
      });

      const salesReport = await new GetSalesReportUseCase().execute({});
      expect(salesReport.summary.averageOrderValue).toBe(1500);
      expect(salesPipelines[0][0].$match.$nor).toEqual([
        { paymentMethod: 'RAZORPAY', paymentStatus: 'PENDING' },
      ]);
      expect(salesPipelines[2][0].$match.orderStatus).toEqual({ $ne: 'CANCELLED' });
    });

    it('applies method and status filters to PaymentReportService.getBreakdown and includes full YYYY-MM-DD end day', async () => {
      const capturedMatches: any[] = [];
      jest.spyOn(OrderModel, 'aggregate').mockImplementation((pipeline: any) => {
        capturedMatches.push(pipeline[0].$match);
        return Promise.resolve([]) as any;
      });

      const service = new PaymentReportService();
      await service.getBreakdown({
        dateFrom: '2026-02-01',
        dateTo: '2026-02-05',
        method: 'razorpay',
        status: 'paid',
      });

      expect(capturedMatches).toHaveLength(2);
      expect(capturedMatches[0]).toEqual({
        placedAt: {
          $gte: new Date('2026-02-01'),
          $lte: new Date('2026-02-05T23:59:59.999Z'),
        },
        paymentMethod: 'RAZORPAY',
        paymentStatus: 'PAID',
      });
    });
  });

  // ---------------------------------------------------------------------------
  // 4. Order, Shiprocket, Return/Refund, SSE & Hardening Flows
  // ---------------------------------------------------------------------------
  describe('Order, Shiprocket, Return/Refund & Infrastructure Fixes', () => {
    it('blocks admin cancellation of DELIVERED and RETURNED orders while preserving SHIPPED override', async () => {
      const makeOrder = (status: any) =>
        Order.reconstitute({
          id: new Types.ObjectId().toString(),
          orderNumber: `YOX-${status}`,
          userId: 'user-1',
          subtotal: 1000,
          discount: 0,
          shippingCharge: 0,
          tax: 0,
          totalAmount: 1000,
          paymentMethod: 'COD',
          paymentStatus: 'PAID',
          orderStatus: status,
          shippingAddress: {
            fullName: 'Test User',
            phone: '9999999999',
            streetAddress: '123 Street',
            city: 'Kochi',
            state: 'KL',
            country: 'India',
            postalCode: '682001',
          },
          items: [],
          placedAt: new Date(),
          createdAt: new Date(),
          updatedAt: new Date(),
        });

      expect(() => makeOrder('DELIVERED').cancel({ reason: 'mistake', isAdmin: true })).toThrow(/already DELIVERED/i);
      expect(() => makeOrder('RETURNED').cancel({ reason: 'mistake', isAdmin: true })).toThrow(/already RETURNED/i);

      const shippedOrder = makeOrder('SHIPPED');
      shippedOrder.cancel({ reason: 'carrier damaged parcel', isAdmin: true });
      expect(shippedOrder.orderStatus).toBe('CANCELLED');

      const orderId = new Types.ObjectId().toString();
      jest.spyOn(OrderModel, 'findById').mockReturnValue({
        select: jest.fn().mockReturnValue({ lean: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({ paymentStatus: 'PAID' }) }) }),
      } as any);
      let capturedAtomicFilter: any = null;
      jest.spyOn(OrderModel, 'findOneAndUpdate').mockImplementation((filter: any) => {
        capturedAtomicFilter = filter;
        return { exec: jest.fn().mockResolvedValue(null) } as any;
      });
      await new OrderRepository().atomicCancelOrder(orderId, { reason: 'test', isAdmin: true });
      expect(capturedAtomicFilter.orderStatus).toEqual({ $nin: ['DELIVERED', 'CANCELLED', 'RETURNED'] });
    });

    it('prevents duplicate Shiprocket bookings in ConfirmOrderUseCase and sends accurate subtotal/discount/shipping', async () => {
      const orderAlreadyBooked = Order.reconstitute({
        id: 'ord-sr-1',
        orderNumber: 'YOX-SR-1',
        userId: 'user-1',
        subtotal: 2000,
        discount: 200,
        shippingCharge: 50,
        tax: 0,
        totalAmount: 1850,
        paymentMethod: 'COD',
        paymentStatus: 'PENDING',
        orderStatus: 'CONFIRMED',
        shiprocketOrderId: 998877,
        shippingAddress: {
          fullName: 'Test User',
          phone: '9999999999',
          streetAddress: '123 Street Way',
          city: 'Kochi',
          state: 'KL',
          country: 'India',
          postalCode: '682001',
        },
        items: [],
        placedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const sr = ShiprocketService.getInstance();
      const createSpy = jest.spyOn(sr, 'createAdhocOrder').mockResolvedValue({
        orderId: 123,
        shipmentId: 456,
        status: 'NEW',
        statusCode: 1,
      });
      jest.spyOn(sr, 'assignAwb').mockResolvedValue({
        awbCode: 'AWB-TEST',
        courierName: 'Delhivery',
        courierCompanyId: 1,
      });
      jest.spyOn(sr, 'requestPickup').mockResolvedValue({ pickupStatus: 1 });
      jest.spyOn(sr, 'generateLabel').mockResolvedValue(null);
      jest.spyOn(sr, 'printInvoice').mockResolvedValue(null);
      jest.spyOn(NotificationService.getInstance(), 'notify').mockResolvedValue(undefined as any);
      jest.spyOn(AuditLogService, 'getInstance').mockReturnValue(null);
      const { InvoiceService } = await import('../invoices/application/services/invoice.service');
      jest.spyOn(InvoiceService, 'getExistingInvoice').mockResolvedValue({ invoiceNumber: 'YOX-2026-27-000001' } as any);
      jest.spyOn(InvoiceService, 'issueCreditNoteForOrder').mockResolvedValue({ invoiceNumber: 'YOX-CN-2026-27-000001' } as any);

      const confirmUseCase = new ConfirmOrderUseCase(
        {
          findById: jest.fn().mockResolvedValue(orderAlreadyBooked),
          findByOrderNumber: jest.fn(),
          save: jest.fn(async (o) => o),
        } as any,
        { findByOrderId: jest.fn(), save: jest.fn() } as any
      );
      await confirmUseCase.execute({ id: 'ord-sr-1' });
      expect(createSpy).not.toHaveBeenCalled();

      const freshOrder = Order.reconstitute({
        ...orderAlreadyBooked.toJSON(),
        id: 'ord-sr-2',
        orderNumber: 'YOX-SR-2',
        orderStatus: 'PLACED',
        shiprocketOrderId: null,
        items: [
          {
            productId: 'p1',
            variantId: 'v1',
            productName: 'Shirt',
            sku: 'SKU-1',
            quantity: 2,
            unitPrice: 1000,
            discount: 0,
            subtotal: 2000,
            weight: 300,
          },
        ],
      });
      await new ConfirmOrderUseCase(
        {
          findById: jest.fn().mockResolvedValue(freshOrder),
          findByOrderNumber: jest.fn(),
          save: jest.fn(async (o) => o),
        } as any,
        { findByOrderId: jest.fn().mockResolvedValue(null), save: jest.fn(async (s) => s) } as any
      ).execute({ id: 'ord-sr-2' });

      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          subtotal: 2000,
          totalDiscount: 200,
          shippingCharges: 50,
        })
      );
    });

    it('keeps COD paymentStatus PENDING when TrackShipmentUseCase syncs DELIVERED from Shiprocket', async () => {
      const codOrder = Order.reconstitute({
        id: 'ord-cod-trk',
        orderNumber: 'YOX-COD-1',
        userId: 'cust-1',
        subtotal: 1200,
        discount: 0,
        shippingCharge: 0,
        tax: 0,
        totalAmount: 1200,
        paymentMethod: 'COD',
        paymentStatus: 'PENDING',
        orderStatus: 'OUT_FOR_DELIVERY',
        shippingAddress: {
          fullName: 'Cust',
          phone: '9999999999',
          streetAddress: 'Street 12345',
          city: 'Kochi',
          state: 'KL',
          country: 'India',
          postalCode: '682001',
        },
        items: [],
        placedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const shipment = Shipment.reconstitute({
        id: 'ship-1',
        orderId: 'ord-cod-trk',
        trackingNumber: 'AWB-COD-1',
        awbCode: 'AWB-COD-1',
        status: 'OUT_FOR_DELIVERY',
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      jest.spyOn(ShiprocketService.getInstance(), 'trackByAwb').mockResolvedValue({
        trackingNumber: 'AWB-COD-1',
        currentStatus: 'DELIVERED',
        scans: [],
      });

      const orderRepo: any = {
        findByOrderNumber: jest.fn().mockResolvedValue(codOrder),
        findById: jest.fn().mockResolvedValue(codOrder),
        save: jest.fn(async (o) => o),
      };
      const shipmentRepo: any = {
        findByOrderId: jest.fn().mockResolvedValue(shipment),
        save: jest.fn(async (s) => s),
      };

      await new TrackShipmentUseCase(shipmentRepo, orderRepo).execute({
        trackingNumber: 'YOX-COD-1',
        userId: 'cust-1',
        isAdmin: false,
      });

      expect(codOrder.orderStatus).toBe('DELIVERED');
      expect(codOrder.paymentStatus).toBe('PENDING');
    });

    it('calls atomicCompleteRefundReservation in ProcessRefundDirectUseCase on completion', async () => {
      const paidOrder = Order.reconstitute({
        id: 'ord-ret-1',
        orderNumber: 'YOX-RET-1',
        userId: 'cust-1',
        subtotal: 1500,
        discount: 0,
        shippingCharge: 0,
        tax: 0,
        totalAmount: 1500,
        paymentMethod: 'COD',
        paymentStatus: 'PAID',
        orderStatus: 'DELIVERED',
        shippingAddress: {
          fullName: 'Cust',
          phone: '9999999999',
          streetAddress: 'Street 12345',
          city: 'Kochi',
          state: 'KL',
          country: 'India',
          postalCode: '682001',
        },
        items: [{ id: 'item-1', productId: 'p1', variantId: 'var-1', productName: 'Tee', sku: 'S1', quantity: 1, unitPrice: 1500, discount: 0, subtotal: 1500 }],
        placedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const ret = Return.reconstitute({
        id: 'ret-complete-1',
        orderId: 'ord-ret-1',
        orderItemId: 'var-1',
        userId: 'cust-1',
        quantity: 1,
        reason: 'DAMAGED',
        status: 'REFUND_PENDING',
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      jest.spyOn(NotificationService.getInstance(), 'notify').mockResolvedValue(undefined as any);
      jest.spyOn(AuditLogService, 'getInstance').mockReturnValue(null);
      const { InvoiceService } = await import('../invoices/application/services/invoice.service');
      jest.spyOn(InvoiceService, 'getExistingInvoice').mockResolvedValue({ invoiceNumber: 'YOX-2026-27-000001' } as any);
      jest.spyOn(InvoiceService, 'issueCreditNoteForOrder').mockResolvedValue({ invoiceNumber: 'YOX-CN-2026-27-000001' } as any);

      const completeSpy = jest.fn().mockResolvedValue(undefined);
      const returnRepo: any = {
        findById: jest.fn().mockResolvedValue(ret),
        findByOrderId: jest.fn().mockResolvedValue([ret]),
        save: jest.fn(async (r) => r),
      };
      const orderRepo: any = {
        findById: jest.fn().mockResolvedValue(paidOrder),
        save: jest.fn(async (o) => o),
        atomicReserveRefundAmount: jest.fn().mockResolvedValue(true),
        atomicConfirmRefundReservation: jest.fn().mockResolvedValue(true),
        atomicCompleteRefundReservation: completeSpy,
        atomicReleaseRefundReservation: jest.fn(),
      };
      const refundRepo: any = {
        findByReturnId: jest.fn().mockResolvedValue(null),
        findByOrderId: jest.fn().mockResolvedValue([]),
        save: jest.fn(async (r) => r),
      };

      const res = await new ProcessRefundDirectUseCase(returnRepo, orderRepo, undefined, refundRepo).execute({
        id: 'ret-complete-1',
        data: { refundAmount: 1500 },
      });

      expect(res.status).toBe('REFUNDED');
      expect(completeSpy).toHaveBeenCalledWith('ord-ret-1', 1500, 'return:ret-complete-1');
    });

    it('prioritizes valid SSE ?ticket= over ambient storefront cookies and falls back to Lua when getdel errors', async () => {
      const adminId = new Types.ObjectId().toString();
      const customerToken = signAccessToken({
        sub: new Types.ObjectId().toString(),
        email: 'customer@yox.com',
        role: 'CUST_ROLE',
        tokenVersion: 0,
      });

      jest.spyOn(redisClientModule, 'getRedisClient').mockReturnValue({
        getdel: jest.fn().mockRejectedValue(new Error('ERR unknown command')),
        eval: jest.fn().mockResolvedValue(adminId),
      } as any);

      jest.spyOn(UserModel, 'findById').mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue({
            _id: adminId,
            email: 'admin@yox.com',
            roleId: 'ADMIN',
            status: 'ACTIVE',
            deletedAt: null,
          }),
        }),
      } as any);

      const req: any = {
        headers: {},
        cookies: { [ACCESS_TOKEN_COOKIE]: customerToken },
        query: { ticket: 'sse-ticket-123' },
      };
      const next = jest.fn();

      await requireAuth(req, {} as any, next);

      expect(next).toHaveBeenCalledWith();
      expect(req.user).toEqual({
        id: adminId,
        email: 'admin@yox.com',
        role: 'ADMIN',
        permissions: ['*'],
      });
    });

    it('resolves ADMIN role cleanly in GetMeUseCase & GetProfileUseCase, requests limit=100 in GetAllRolesUseCase, exempts courier webhook in CSRF, and preserves dateTo string in GetAuditLogsUseCase', async () => {
      const owner = User.reconstitute({
        id: 'owner-id',
        fullName: 'Owner',
        email: 'admin@yox.com',
        password: 'hash',
        roleId: 'ADMIN',
        isEmailVerified: true,
        isPhoneVerified: true,
        status: UserStatus.ACTIVE,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const roleRepo: any = {
        findById: jest.fn().mockRejectedValue(new Error('CastError')),
        findAll: jest.fn().mockResolvedValue({ data: [], meta: { totalItems: 0 } }),
      };
      const userRepo: any = { findById: jest.fn().mockResolvedValue(owner) };

      const meRes = await new GetMeUseCase(userRepo, roleRepo).execute('owner-id');
      expect(meRes.user.role).toBe('ADMIN');
      expect(meRes.user.permissions).toEqual(['*']);

      const profRes = await new GetProfileUseCase(userRepo, roleRepo).execute('owner-id');
      expect(profRes.permissions).toEqual(['*']);

      await new GetAllRolesUseCase(roleRepo).execute();
      expect(roleRepo.findAll).toHaveBeenCalledWith({ limit: 100 });

      const csrfNext = jest.fn();
      csrfProtection(
        {
          method: 'POST',
          originalUrl: '/api/v1/shipments/webhook/courier',
          headers: { origin: 'https://external-courier.example.com' },
          cookies: {},
        } as any,
        {} as any,
        csrfNext
      );
      expect(csrfNext).toHaveBeenCalledWith();

      const auditRepo: any = { find: jest.fn().mockResolvedValue({ data: [], total: 0, page: 1, limit: 20, totalPages: 1 }) };
      await new GetAuditLogsUseCase(auditRepo).execute({ dateTo: '2026-03-31' });
      expect(auditRepo.find).toHaveBeenCalledWith(expect.objectContaining({ dateTo: '2026-03-31' }));

      expect(categoryListQuerySchema.parse({ isActive: 'all' }).isActive).toBeUndefined();
      expect(categoryListQuerySchema.parse({ isActive: 'true' }).isActive).toBe(true);

      jest.spyOn(OrderModel, 'aggregate').mockResolvedValue([] as any);
      const chart = await new GetSalesChartUseCase().execute(9999);
      expect(chart.length).toBeLessThanOrEqual(367);
    });
  });
});
