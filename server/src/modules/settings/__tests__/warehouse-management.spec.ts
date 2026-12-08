import http from 'node:http';
import express from 'express';
import { settingsRoutes } from '../presentation/routes/settings.routes';
import { WarehouseModel } from '../infrastructure/models/warehouse.model';
import { SettingsModel } from '../infrastructure/models/settings.model';
import { ShipmentModel } from '../../shipments/infrastructure/models/shipment.model';
import { RoleRepository } from '../../roles/infrastructure/repositories/role.repository';
import { AuditLogService } from '../../audit-logs/application/services/audit-log.service';
import { ShiprocketService } from '../../shipments/infrastructure/services/shiprocket.service';
import { WarehouseService, buildWarehouseSnapshot } from '../application/services/warehouse.service';
import { createWarehouseSchema } from '../presentation/validators/warehouse.validator';
import { ApproveReturnUseCase } from '../../returns/application/use-cases/return.use-cases';
import { Return } from '../../returns/domain/entities/return.entity';
import { ValidationError } from '@core/domain/errors/validation.error';
import { NotificationService } from '../../notifications/application/services/notification.service';

jest.mock('../../../core/infrastructure/database/redis/connection', () => ({
  isRedisConnected: () => false,
}));

jest.mock('../../../presentation/http/middleware/require-auth.middleware', () => ({
  requireAuth: (req: any, res: any, next: any) => {
    const authHeader = req.headers['x-test-user'];
    if (!authHeader) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }
    req.user = JSON.parse(String(authHeader));
    next();
  },
  optionalAuth: (req: any, _res: any, next: any) => {
    const authHeader = req.headers['x-test-user'];
    if (authHeader) req.user = JSON.parse(String(authHeader));
    next();
  },
}));

describe('Warehouse Management, Shiprocket Verification & Store Settings Security', () => {
  const validKannurInput = {
    displayName: '  Kannur Primary Warehouse  ',
    pickupNickname: '  warehouse  ',
    companyName: 'YOX INTERNATIONAL PVT LTD',
    contactPerson: 'Savad PK',
    contactPhone: '+91 88918 10649',
    addressLine1: 'Room No. 44-958, 2nd Floor, Chovva Co-operative Rural Bank Limited Building',
    addressLine2: 'Mele Chovva',
    city: 'Kannur',
    district: 'Kannur',
    state: 'Kerala',
    postalCode: '670006',
    country: 'India',
    isPrimary: true,
    isActive: true,
  };

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('1. Strict DTO Validation & Mass Assignment Protection', () => {
    it('trims valid Kannur warehouse fields and normalizes Indian phone', () => {
      const parsed = createWarehouseSchema.safeParse(validKannurInput);
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        expect(parsed.data.displayName).toBe('Kannur Primary Warehouse');
        expect(parsed.data.pickupNickname).toBe('warehouse');
        expect(parsed.data.contactPhone).toBe('8891810649');
        expect(parsed.data.postalCode).toBe('670006');
      }
    });

    it('rejects invalid PIN codes, invalid phones, short addresses, and mass-assigned verificationStatus', () => {
      expect(createWarehouseSchema.safeParse({ ...validKannurInput, postalCode: '012345' }).success).toBe(false);
      expect(createWarehouseSchema.safeParse({ ...validKannurInput, contactPhone: '12345' }).success).toBe(false);
      expect(createWarehouseSchema.safeParse({ ...validKannurInput, addressLine1: 'Short' }).success).toBe(false);
      expect(
        createWarehouseSchema.safeParse({
          ...validKannurInput,
          verificationStatus: 'VERIFIED',
        }).success
      ).toBe(false);
    });
  });

  describe('2. Shiprocket Verification Status Accuracy', () => {
    const makeWarehouseDoc = (overrides: Record<string, any> = {}) => {
      const doc: any = {
        _id: '507f1f77bcf86cd799439011',
        displayName: 'Kannur Primary Warehouse',
        pickupNickname: 'warehouse',
        companyName: 'YOX INTERNATIONAL PVT LTD',
        contactPerson: 'Savad PK',
        contactPhone: '8891810649',
        addressLine1: 'Room No. 44-958, 2nd Floor, Chovva Co-operative Rural Bank Limited Building',
        addressLine2: 'Mele Chovva',
        city: 'Kannur',
        district: 'Kannur',
        state: 'Kerala',
        postalCode: '670006',
        country: 'India',
        isPrimary: true,
        isActive: true,
        verificationStatus: 'NOT_VERIFIED',
        lastVerifiedAt: null,
        verificationMessage: null,
        verifiedShiprocketLocationId: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        save: jest.fn().mockResolvedValue(undefined),
        ...overrides,
      };
      return doc;
    };

    it('reports CREDENTIALS_NOT_CONFIGURED when Shiprocket env credentials are missing', async () => {
      const prevEmail = process.env['SHIPROCKET_EMAIL'];
      const prevPass = process.env['SHIPROCKET_PASSWORD'];
      process.env['SHIPROCKET_EMAIL'] = '';
      process.env['SHIPROCKET_PASSWORD'] = '';

      const doc = makeWarehouseDoc();
      jest.spyOn(WarehouseModel, 'findById').mockResolvedValue(doc as any);

      try {
        const res = await WarehouseService.verifyWithShiprocket('507f1f77bcf86cd799439011');
        expect(res.verificationStatus).toBe('CREDENTIALS_NOT_CONFIGURED');
        expect(res.lastVerifiedAt).not.toBeNull();
      } finally {
        process.env['SHIPROCKET_EMAIL'] = prevEmail;
        process.env['SHIPROCKET_PASSWORD'] = prevPass;
      }
    });

    it('marks VERIFIED only when Shiprocket pickup_location and pin_code match', async () => {
      const prevEmail = process.env['SHIPROCKET_EMAIL'];
      const prevPass = process.env['SHIPROCKET_PASSWORD'];
      process.env['SHIPROCKET_EMAIL'] = 'sr-test@yox.test';
      process.env['SHIPROCKET_PASSWORD'] = 'sr-secret';

      const doc = makeWarehouseDoc();
      jest.spyOn(WarehouseModel, 'findById').mockResolvedValue(doc as any);
      jest.spyOn(ShiprocketService.getInstance(), 'getPickupLocations').mockResolvedValue([
        { id: 7788, pickup_location: 'warehouse', pin_code: '670006', city: 'Kannur' },
      ]);

      try {
        const res = await WarehouseService.verifyWithShiprocket('507f1f77bcf86cd799439011');
        expect(res.verificationStatus).toBe('VERIFIED');
        expect(res.verifiedShiprocketLocationId).toBe('7788');
      } finally {
        process.env['SHIPROCKET_EMAIL'] = prevEmail;
        process.env['SHIPROCKET_PASSWORD'] = prevPass;
      }
    });

    it('marks VERIFICATION_FAILED on nickname or PIN mismatch and VERIFICATION_UNAVAILABLE on API outage', async () => {
      const prevEmail = process.env['SHIPROCKET_EMAIL'];
      const prevPass = process.env['SHIPROCKET_PASSWORD'];
      process.env['SHIPROCKET_EMAIL'] = 'sr-test@yox.test';
      process.env['SHIPROCKET_PASSWORD'] = 'sr-secret';

      const doc = makeWarehouseDoc();
      jest.spyOn(WarehouseModel, 'findById').mockResolvedValue(doc as any);
      jest
        .spyOn(ShiprocketService.getInstance(), 'getPickupLocations')
        .mockResolvedValueOnce([{ id: 7788, pickup_location: 'other_hub', pin_code: '670006', city: 'Kannur' }])
        .mockRejectedValueOnce(new Error('ETIMEDOUT'));

      try {
        const mismatch = await WarehouseService.verifyWithShiprocket('507f1f77bcf86cd799439011');
        expect(mismatch.verificationStatus).toBe('VERIFICATION_FAILED');

        const outage = await WarehouseService.verifyWithShiprocket('507f1f77bcf86cd799439011');
        expect(outage.verificationStatus).toBe('VERIFICATION_UNAVAILABLE');
      } finally {
        process.env['SHIPROCKET_EMAIL'] = prevEmail;
        process.env['SHIPROCKET_PASSWORD'] = prevPass;
      }
    });
  });

  describe('3. Shiprocket Order Booking & Snapshot Preservation', () => {
    it('sends active primary warehouse pickupNickname and blocks booking when no primary warehouse exists', async () => {
      const prevEmail = process.env['SHIPROCKET_EMAIL'];
      const prevPass = process.env['SHIPROCKET_PASSWORD'];
      process.env['SHIPROCKET_EMAIL'] = 'sr-test@yox.test';
      process.env['SHIPROCKET_PASSWORD'] = 'sr-secret';

      const sr = ShiprocketService.getInstance();
      jest.spyOn(sr as any, 'getCredentials').mockResolvedValue({
        email: 'sr-test@yox.test',
        password: 'sr-secret',
        pickupLocation: 'warehouse',
      });
      const requestSpy = jest.spyOn(sr as any, 'request').mockResolvedValue({
        order_id: 1001,
        shipment_id: 2001,
        status: 'NEW',
        status_code: 1,
      });

      const primaryWhSpy = jest.spyOn(WarehouseService, 'getActivePrimaryWarehouse');
      primaryWhSpy.mockResolvedValueOnce({
        id: 'wh-1',
        displayName: 'Kannur Primary Warehouse',
        pickupNickname: 'warehouse',
        companyName: 'YOX INTERNATIONAL PVT LTD',
        contactPerson: 'Savad PK',
        contactPhone: '8891810649',
        addressLine1: 'Room No. 44-958, Chovva Bank Building',
        addressLine2: 'Mele Chovva',
        city: 'Kannur',
        district: 'Kannur',
        state: 'Kerala',
        postalCode: '670006',
        country: 'India',
        isPrimary: true,
        isActive: true,
        verificationStatus: 'VERIFIED',
        lastVerifiedAt: null,
        verificationMessage: null,
        verifiedShiprocketLocationId: '7788',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      try {
        await sr.createAdhocOrder({
          orderNumber: 'YOX-TEST-1',
          orderDate: new Date(),
          customerName: 'Test Buyer',
          customerEmail: 'buyer@test.com',
          customerPhone: '9876543210',
          shippingAddress: {
            address: '100 Marine Drive Mumbai',
            city: 'Mumbai',
            state: 'Maharashtra',
            postalCode: '400001',
          },
          items: [{ name: 'Shirt', sku: 'SH-1', units: 1, selling_price: 999 }],
          paymentMethod: 'Prepaid',
          subtotal: 999,
        });

        expect(requestSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            url: '/orders/create/adhoc',
            data: expect.objectContaining({ pickup_location: 'warehouse' }),
          })
        );

        // Missing primary warehouse must fail safely instead of using hardcoded defaults
        primaryWhSpy.mockResolvedValueOnce(null);
        await expect(
          sr.createAdhocOrder({
            orderNumber: 'YOX-TEST-2',
            orderDate: new Date(),
            customerName: 'Test Buyer',
            customerEmail: 'buyer@test.com',
            customerPhone: '9876543210',
            shippingAddress: {
              address: '100 Marine Drive Mumbai',
              city: 'Mumbai',
              state: 'Maharashtra',
              postalCode: '400001',
            },
            items: [{ name: 'Shirt', sku: 'SH-1', units: 1, selling_price: 999 }],
            paymentMethod: 'Prepaid',
            subtotal: 999,
          })
        ).rejects.toThrow(/No active primary pickup warehouse/i);
      } finally {
        process.env['SHIPROCKET_EMAIL'] = prevEmail;
        process.env['SHIPROCKET_PASSWORD'] = prevPass;
      }
    });

    it('creates immutable warehouse snapshot independent of later warehouse edits', () => {
      const wh = {
        id: 'wh-1',
        displayName: 'Kannur Primary Warehouse',
        pickupNickname: 'warehouse',
        companyName: 'YOX INTERNATIONAL PVT LTD',
        contactPerson: 'Savad PK',
        contactPhone: '8891810649',
        addressLine1: 'Room No. 44-958',
        addressLine2: 'Mele Chovva',
        city: 'Kannur',
        district: 'Kannur',
        state: 'Kerala',
        postalCode: '670006',
        country: 'India',
        isPrimary: true,
        isActive: true,
        verificationStatus: 'VERIFIED' as const,
        lastVerifiedAt: null,
        verificationMessage: null,
        verifiedShiprocketLocationId: null,
        createdAt: '',
        updatedAt: '',
      };
      const snap = buildWarehouseSnapshot(wh);
      wh.pickupNickname = 'changed_hub';
      expect(snap.pickupNickname).toBe('warehouse');
      expect(snap.postalCode).toBe('670006');
    });
  });

  describe('4. Warehouse HTTP Endpoints RBAC, Audit Logs & Public Isolation', () => {
    it('enforces 401/403 RBAC, blocks deactivating primary/active-shipment warehouse, and logs audit without secrets', async () => {
      const app = express();
      app.use(express.json());
      app.use('/api/v1/settings', settingsRoutes);

      jest.spyOn(RoleRepository.prototype, 'findById').mockImplementation(async (id: string) => {
        if (id === 'staff-no-perm' || id === 'CUSTOMER') {
          return { name: id === 'CUSTOMER' ? 'CUSTOMER' : 'STAFF', hasPermission: () => false } as any;
        }
        return { name: 'ADMIN', hasPermission: () => true } as any;
      });
      const auditSpy = jest.fn().mockResolvedValue(undefined);
      jest.spyOn(AuditLogService, 'getInstance').mockReturnValue({ record: auditSpy } as any);
      jest.spyOn(WarehouseService, 'listWarehouses').mockResolvedValue([]);
      jest.spyOn(SettingsModel, 'findOne').mockResolvedValue({ key: 'store_config', value: { storeName: 'YOX', storeAddress: 'Studio Addr' } } as any);

      const server = await new Promise<http.Server>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      const { port } = server.address() as any;
      const base = `http://127.0.0.1:${port}/api/v1/settings`;

      try {
        // 401 unauthenticated
        const unauth = await fetch(`${base}/warehouses`);
        expect(unauth.status).toBe(401);

        // 403 customer
        const cust = await fetch(`${base}/warehouses`, {
          headers: { 'x-test-user': JSON.stringify({ id: 'c1', role: 'CUSTOMER' }) },
        });
        expect(cust.status).toBe(403);

        // 403 unauthorized staff
        const staff = await fetch(`${base}/warehouses`, {
          headers: { 'x-test-user': JSON.stringify({ id: 's1', role: 'staff-no-perm' }) },
        });
        expect(staff.status).toBe(403);

        // 200 authorized admin with Cache-Control: no-store
        const admin = await fetch(`${base}/warehouses`, {
          headers: { 'x-test-user': JSON.stringify({ id: 'a1', role: 'ADMIN' }) },
        });
        expect(admin.status).toBe(200);
        expect(admin.headers.get('cache-control')).toContain('no-store');

        // Public store_config never exposes warehouses or secrets
        const pub = await fetch(`${base}/store_config`);
        const pubJson: any = await pub.json();
        expect(pubJson.data.warehouses).toBeUndefined();
        expect(pubJson.data.shiprocket).toBeUndefined();

        // Deactivating warehouse with active shipments blocked (422)
        jest.spyOn(WarehouseModel, 'findById').mockResolvedValue({
          _id: '507f1f77bcf86cd799439011',
          isPrimary: false,
          isActive: true,
        } as any);
        jest.spyOn(ShipmentModel, 'countDocuments').mockResolvedValue(2 as any);

        const deactRes = await fetch(`${base}/warehouses/507f1f77bcf86cd799439011/status`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            'x-test-user': JSON.stringify({ id: 'a1', role: 'ADMIN' }),
          },
          body: JSON.stringify({ isActive: false }),
        });
        expect(deactRes.status).toBe(422);
      } finally {
        server.close();
      }
    });
  });

  describe('5. Reverse Pickup Validation & Fallback Removal', () => {
    const makeReturnOrder = () => ({
      id: 'ord-1',
      orderNumber: 'YOX-RET-100',
      userId: 'cust-1',
      placedAt: new Date(),
      shippingAddress: {
        fullName: 'Buyer Name',
        phone: '9876543210',
        streetAddress: '100 Marine Drive Mumbai',
        addressLine2: '',
        city: 'Mumbai',
        state: 'Maharashtra',
        postalCode: '400001',
      },
      items: [{ variantId: 'var-1', productName: 'Oxford Shirt', sku: 'OXF-1', unitPrice: 1200, quantity: 1 }],
    });

    const makeReturnRepo = () => {
      const entity = Return.reconstitute({
        id: 'ret-1',
        orderId: 'ord-1',
        orderItemId: 'var-1',
        userId: 'cust-1',
        quantity: 1,
        reason: 'Size issue',
        images: ['/img1.jpg'],
        status: 'REQUESTED',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      return {
        findById: jest.fn().mockResolvedValue(entity),
        save: jest.fn().mockImplementation(async (r: any) => r),
      };
    };

    it('rejects ShiprocketService.createReturnOrder when warehouseAddress is missing or incomplete and never calls Shiprocket', async () => {
      const sr = ShiprocketService.getInstance();
      const requestSpy = jest.spyOn(sr as any, 'request').mockResolvedValue({});

      await expect(
        sr.createReturnOrder({
          orderNumber: 'YOX-RET-1',
          customerAddress: {
            name: 'Buyer Name',
            phone: '9876543210',
            address: '100 Marine Drive Mumbai',
            city: 'Mumbai',
            state: 'Maharashtra',
            postalCode: '400001',
          },
          items: [{ name: 'Shirt', sku: 'S1', units: 1, selling_price: 999 }],
          subtotal: 999,
        })
      ).rejects.toThrow(ValidationError);

      await expect(
        sr.createReturnOrder({
          orderNumber: 'YOX-RET-2',
          warehouseAddress: {
            name: 'YOX',
            phone: '123',
            address: 'Bad',
            city: 'Kannur',
            state: 'Kerala',
            postalCode: '000000',
          },
          customerAddress: {
            name: 'Buyer Name',
            phone: '9876543210',
            address: '100 Marine Drive Mumbai',
            city: 'Mumbai',
            state: 'Maharashtra',
            postalCode: '400001',
          },
          items: [{ name: 'Shirt', sku: 'S1', units: 1, selling_price: 999 }],
          subtotal: 999,
        })
      ).rejects.toThrow(ValidationError);

      expect(requestSpy).not.toHaveBeenCalled();
    });

    it('uses custom return pickup address when returnUsePrimaryWarehouse is false and rejects when missing', async () => {
      jest.spyOn(NotificationService.getInstance(), 'notify').mockResolvedValue(undefined as any);
      const sr = ShiprocketService.getInstance();
      const retSpy = jest.spyOn(sr, 'createAndAssignReturnOrder').mockResolvedValue({
        returnOrderId: 11,
        returnShipmentId: 22,
        status: 'RETURN_INITIATED',
        awbCode: 'AWB-RET-1',
        courierName: 'Delhivery',
      });
      const orderRepo = { findById: jest.fn().mockResolvedValue(makeReturnOrder()) };
      const useCase = new ApproveReturnUseCase(makeReturnRepo() as any, orderRepo as any);

      jest.spyOn(SettingsModel, 'findOne').mockReturnValue({
        lean: jest.fn().mockResolvedValue({
          value: {
            returnUsePrimaryWarehouse: false,
            returnPickupAddress: {
              companyName: 'YOX Returns Hub',
              contactPerson: 'Return Desk',
              contactPhone: '9876501234',
              addressLine1: 'Plot 12, Industrial Estate, Kochi',
              city: 'Kochi',
              state: 'Kerala',
              postalCode: '682001',
            },
          },
        }),
      } as any);

      await useCase.execute('ret-1');
      expect(retSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          warehouseAddress: expect.objectContaining({
            name: 'Return Desk',
            postalCode: '682001',
            city: 'Kochi',
          }),
        })
      );

      // Missing custom address must fail and not call Shiprocket
      retSpy.mockClear();
      jest.spyOn(SettingsModel, 'findOne').mockReturnValue({
        lean: jest.fn().mockResolvedValue({
          value: { returnUsePrimaryWarehouse: false, returnPickupAddress: null },
        }),
      } as any);
      const useCaseMissing = new ApproveReturnUseCase(makeReturnRepo() as any, orderRepo as any);
      await expect(useCaseMissing.execute('ret-1')).rejects.toThrow(ValidationError);
      expect(retSpy).not.toHaveBeenCalled();
    });

    it('uses active primary warehouse when returnUsePrimaryWarehouse is true and rejects when missing', async () => {
      jest.spyOn(NotificationService.getInstance(), 'notify').mockResolvedValue(undefined as any);
      const sr = ShiprocketService.getInstance();
      const retSpy = jest.spyOn(sr, 'createAndAssignReturnOrder').mockResolvedValue({
        returnOrderId: 12,
        returnShipmentId: 23,
        status: 'RETURN_INITIATED',
        awbCode: 'AWB-RET-2',
        courierName: 'Delhivery',
      });
      const orderRepo = { findById: jest.fn().mockResolvedValue(makeReturnOrder()) };
      jest.spyOn(SettingsModel, 'findOne').mockReturnValue({
        lean: jest.fn().mockResolvedValue({ value: { returnUsePrimaryWarehouse: true } }),
      } as any);
      const primarySpy = jest.spyOn(WarehouseService, 'getActivePrimaryWarehouse').mockResolvedValueOnce({
        id: 'wh-1',
        displayName: 'Kannur Primary Warehouse',
        pickupNickname: 'warehouse',
        companyName: 'YOX INTERNATIONAL PVT LTD',
        contactPerson: 'Savad PK',
        contactPhone: '8891810649',
        addressLine1: 'Room No. 44-958, Chovva Bank Building',
        addressLine2: 'Mele Chovva',
        city: 'Kannur',
        district: 'Kannur',
        state: 'Kerala',
        postalCode: '670006',
        country: 'India',
        isPrimary: true,
        isActive: true,
        verificationStatus: 'VERIFIED',
        lastVerifiedAt: null,
        verificationMessage: null,
        verifiedShiprocketLocationId: null,
        createdAt: '',
        updatedAt: '',
      });

      const useCase = new ApproveReturnUseCase(makeReturnRepo() as any, orderRepo as any);
      await useCase.execute('ret-1');
      expect(retSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          warehouseAddress: expect.objectContaining({
            name: 'Savad PK',
            postalCode: '670006',
          }),
        })
      );

      // Missing primary warehouse must fail and not call Shiprocket
      retSpy.mockClear();
      primarySpy.mockResolvedValueOnce(null);
      const useCaseNoWh = new ApproveReturnUseCase(makeReturnRepo() as any, orderRepo as any);
      await expect(useCaseNoWh.execute('ret-1')).rejects.toThrow(ValidationError);
      expect(retSpy).not.toHaveBeenCalled();
    });
  });

  describe('6. Primary Warehouse Partial Unique Index & Concurrency Conflict Handling', () => {
    it('defines uniq_primary_warehouse partial unique index on WarehouseModel', () => {
      const indexes = WarehouseModel.schema.indexes();
      const primaryIdx = indexes.find(([fields]) => fields.isPrimary === 1);
      expect(primaryIdx).toBeDefined();
      expect(primaryIdx?.[1]).toEqual(
        expect.objectContaining({
          unique: true,
          partialFilterExpression: { isPrimary: true },
          name: 'uniq_primary_warehouse',
        })
      );
    });

    it('maps MongoDB duplicate-key 11000 on concurrent setPrimaryWarehouse / createWarehouse to 409 Conflict', async () => {
      jest.spyOn(WarehouseModel, 'countDocuments').mockResolvedValue(1 as any);
      jest.spyOn(WarehouseModel, 'findOne').mockReturnValue({ lean: jest.fn().mockResolvedValue(null) } as any);
      jest.spyOn(WarehouseModel, 'updateMany').mockResolvedValue({} as any);
      jest.spyOn(WarehouseModel, 'create').mockRejectedValue({
        code: 11000,
        keyPattern: { isPrimary: 1 },
        message: 'E11000 duplicate key error index: uniq_primary_warehouse',
      });

      await expect(WarehouseService.createWarehouse({ ...validKannurInput })).rejects.toMatchObject({
        statusCode: 409,
      });

      jest.spyOn(WarehouseModel, 'findById').mockResolvedValue({
        _id: '507f1f77bcf86cd799439011',
        displayName: 'Secondary',
        pickupNickname: 'sec_wh',
        isPrimary: false,
        isActive: true,
        save: jest.fn().mockRejectedValue({
          code: 11000,
          keyPattern: { isPrimary: 1 },
          message: 'E11000 duplicate key error index: uniq_primary_warehouse',
        }),
      } as any);

      await expect(WarehouseService.setPrimaryWarehouse('507f1f77bcf86cd799439011')).rejects.toMatchObject({
        statusCode: 409,
      });
    });
  });
});
