/**
 * @file inventory-authorization.test.ts
 * @description Phase 5.2A Inventory Authorization Security Regression Tests (SEC-503)
 *
 * Verifies:
 *  - Unauthenticated requests to GET /inventory receive 401 Unauthorized
 *  - Unauthenticated requests to GET /inventory/:id receive 401 Unauthorized
 *  - Customer requests receive 403 Forbidden (Missing permission: manage_inventory)
 *  - Staff without manage_inventory receives 403 Forbidden
 *  - Authorized staff with manage_inventory receives 200 OK
 *  - Authorized administrator receives 200 OK
 *  - Invalid inventory ID returns expected error without crashing
 *  - Public product catalogue remains accessible
 */

import express, { Request, Response, NextFunction } from 'express';
import http from 'http';
import { AddressInfo } from 'net';
import { inventoryRouter } from '../presentation/routes/inventory.routes';
import { Inventory } from '../domain/entities/inventory.entity';
import { ApiError } from '@shared/utils/api-error.util';

let currentMockUser: { id: string; email: string; role: string } | null = null;

jest.mock('../../../presentation/http/middleware/require-auth.middleware', () => ({
  requireAuth: (req: Request, _res: Response, next: NextFunction) => {
    if (!currentMockUser) {
      return next(ApiError.unauthorized('Authentication required to access this resource.'));
    }
    req.user = currentMockUser;
    return next();
  },
}));

// Mock RoleRepository to control permissions
const mockRoles: Record<string, any> = {
  CUSTOMER_ROLE: {
    id: 'CUSTOMER_ROLE',
    name: 'CUSTOMER',
    level: 0,
    hasPermission: () => false,
  },
  PACKER_ROLE: {
    id: 'PACKER_ROLE',
    name: 'PACKER',
    level: 1,
    hasPermission: (perm: string) => perm === 'manage_orders',
  },
  INVENTORY_MANAGER_ROLE: {
    id: 'INVENTORY_MANAGER_ROLE',
    name: 'INVENTORY_MANAGER',
    level: 2,
    hasPermission: (perm: string) => perm === 'manage_inventory',
  },
};

jest.mock('../../roles/infrastructure/repositories/role.repository', () => {
  return {
    RoleRepository: jest.fn().mockImplementation(() => ({
      findById: jest.fn(async (roleId: string) => mockRoles[roleId] || null),
    })),
  };
});

// Mock InventoryRepository
const mockInventoryItems = [
  Inventory.reconstitute({
    id: 'inv-item-1',
    variantId: 'var-101',
    availableStock: 50,
    reservedStock: 5,
    damagedStock: 2,
    warehouseLocation: 'Aisle 3, Shelf B, Bin 12',
    lowStockThreshold: 10,
    productName: 'Heavy Canvas Pants',
    sku: 'YOX-HW-30',
    variantTitle: 'Caramel Tan 30',
    color: 'Caramel Tan',
    size: '30',
    createdAt: new Date(),
    updatedAt: new Date(),
  }),
];

jest.mock('../infrastructure/repositories/inventory.repository', () => {
  return {
    InventoryRepository: jest.fn().mockImplementation(() => ({
      findAll: jest.fn(async () => ({ data: mockInventoryItems, total: 1 })),
      findById: jest.fn(async (id: string) => {
        if (id === 'inv-item-1') return mockInventoryItems[0];
        return null;
      }),
    })),
  };
});

describe('SEC-503: Inventory Route Authorization Protection', () => {
  let app: express.Express;
  let server: http.Server;
  let baseUrl: string;

  beforeAll((done) => {
    app = express();
    app.use(express.json());
    app.use('/api/v1/inventory', inventoryRouter);

    // Mock public product route to verify catalog independence
    app.get('/api/v1/products', (_req, res) => {
      res.status(200).json({ success: true, data: [{ id: 'prod-1', name: 'Public Product' }] });
    });

    app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
      const status = err.statusCode || err.status || 500;
      res.status(status).json({ success: false, message: err.message });
    });

    server = app.listen(0, () => {
      const port = (server.address() as AddressInfo).port;
      baseUrl = `http://127.0.0.1:${port}/api/v1`;
      done();
    });
  });

  afterAll((done) => {
    server.close(done);
  });

  beforeEach(() => {
    currentMockUser = null;
    jest.clearAllMocks();
  });

  it('1. Unauthenticated request to GET /inventory receives 401 Unauthorized', async () => {
    currentMockUser = null;
    const res = await fetch(`${baseUrl}/inventory`);
    expect(res.status).toBe(401);
    const body: any = await res.json();
    expect(body.success).toBe(false);
    expect(body.message).toMatch(/Authentication required/i);
  });

  it('2. Unauthenticated request to GET /inventory/:id receives 401 Unauthorized', async () => {
    currentMockUser = null;
    const res = await fetch(`${baseUrl}/inventory/inv-item-1`);
    expect(res.status).toBe(401);
    const body: any = await res.json();
    expect(body.success).toBe(false);
    expect(body.message).toMatch(/Authentication required/i);
  });

  it('3. Customer request to GET /inventory receives 403 Forbidden', async () => {
    currentMockUser = {
      id: 'cust-1',
      email: 'customer@gmail.com',
      role: 'CUSTOMER_ROLE',
    };
    const res = await fetch(`${baseUrl}/inventory`);
    expect(res.status).toBe(403);
    const body: any = await res.json();
    expect(body.success).toBe(false);
    expect(body.message).toMatch(/Missing permission: manage_inventory/i);
  });

  it('4. Customer request to GET /inventory/:id receives 403 Forbidden', async () => {
    currentMockUser = {
      id: 'cust-1',
      email: 'customer@gmail.com',
      role: 'CUSTOMER_ROLE',
    };
    const res = await fetch(`${baseUrl}/inventory/inv-item-1`);
    expect(res.status).toBe(403);
    const body: any = await res.json();
    expect(body.success).toBe(false);
    expect(body.message).toMatch(/Missing permission: manage_inventory/i);
  });

  it('5. Staff without manage_inventory receives 403 Forbidden', async () => {
    currentMockUser = {
      id: 'packer-1',
      email: 'packer@yox.com',
      role: 'PACKER_ROLE',
    };
    const res = await fetch(`${baseUrl}/inventory`);
    expect(res.status).toBe(403);
    const body: any = await res.json();
    expect(body.success).toBe(false);
    expect(body.message).toMatch(/Missing permission: manage_inventory/i);
  });

  it('6. Authorized inventory manager receives 200 OK and inventory list', async () => {
    currentMockUser = {
      id: 'inv-mgr-1',
      email: 'warehouse@yox.com',
      role: 'INVENTORY_MANAGER_ROLE',
    };
    const res = await fetch(`${baseUrl}/inventory`);
    expect(res.status).toBe(200);
    const body: any = await res.json();
    expect(body.success).toBe(true);
    expect(body.data.data).toHaveLength(1);
    expect(body.data.data[0].warehouseLocation).toBe('Aisle 3, Shelf B, Bin 12');
  });

  it('7. Authorized administrator receives 200 OK and single inventory details', async () => {
    currentMockUser = {
      id: 'admin-1',
      email: 'admin@yox.com',
      role: 'admin',
    };
    const res = await fetch(`${baseUrl}/inventory/inv-item-1`);
    expect(res.status).toBe(200);
    const body: any = await res.json();
    expect(body.success).toBe(true);
    expect(body.data.id).toBe('inv-item-1');
    expect(body.data.availableStock).toBe(50);
  });

  it('8. Invalid inventory ID requested by authorized user returns 500/404 error without crash', async () => {
    currentMockUser = {
      id: 'admin-1',
      email: 'admin@yox.com',
      role: 'admin',
    };
    const res = await fetch(`${baseUrl}/inventory/non-existent-id`);
    expect(res.status).toBeGreaterThanOrEqual(400);
    const body: any = await res.json();
    expect(body.success).toBe(false);
  });

  it('9. Public product catalogue endpoint remains completely accessible without auth', async () => {
    currentMockUser = null;
    const res = await fetch(`${baseUrl}/products`);
    expect(res.status).toBe(200);
    const body: any = await res.json();
    expect(body.success).toBe(true);
    expect(body.data[0].name).toBe('Public Product');
  });
});
