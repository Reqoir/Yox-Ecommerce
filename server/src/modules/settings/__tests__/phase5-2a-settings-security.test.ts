/**
 * @file phase5-2a-settings-security.test.ts
 * @description Phase 5.2A Settings Cache & Authorization Security Regression Tests (SEC-501)
 *
 * Verifies:
 *  - Public setting retrieved without authentication (200 OK)
 *  - Public setting cached and returned with X-Cache: HIT
 *  - Administrator retrieving an internal setting (200 OK with Cache-Control: no-store, private)
 *  - Unauthenticated caller requesting that same internal setting (401 Unauthorized)
 *  - Customer requesting an internal setting (403 Forbidden)
 *  - Staff member without manage_settings requesting an internal setting (403 Forbidden)
 *  - Previously cached internal response in Redis is NEVER served to unauthorized callers
 */

import express, { Request, Response, NextFunction } from 'express';
import http from 'http';
import { AddressInfo } from 'net';
import { settingsRoutes } from '../presentation/routes/settings.routes';
import { ApiError } from '@shared/utils/api-error.util';

// Mock Redis client in-memory
const redisStore = new Map<string, string>();

jest.mock('../../../core/infrastructure/database/redis/connection', () => ({
  isRedisConnected: jest.fn(() => true),
}));

jest.mock('../../../core/infrastructure/database/redis/client', () => ({
  getRedisClient: jest.fn(() => ({
    get: jest.fn(async (key: string) => redisStore.get(key) || null),
    set: jest.fn(async (key: string, val: string) => {
      redisStore.set(key, val);
      return 'OK';
    }),
    del: jest.fn(async (...keys: string[]) => {
      let count = 0;
      for (const k of keys) {
        if (redisStore.delete(k)) count++;
      }
      return count;
    }),
    keys: jest.fn(async (pattern: string) => {
      const regex = new RegExp(`^${pattern.replace('*', '.*')}$`);
      return Array.from(redisStore.keys()).filter((k) => regex.test(k));
    }),
  })),
}));

let currentMockUser: { id: string; email: string; role: string } | null = null;

jest.mock('../../../presentation/http/middleware/require-auth.middleware', () => ({
  requireAuth: (req: Request, _res: Response, next: NextFunction) => {
    if (!currentMockUser) {
      return next(ApiError.unauthorized('Authentication required. Please log in.'));
    }
    req.user = currentMockUser;
    return next();
  },
  optionalAuth: (req: Request, _res: Response, next: NextFunction) => {
    if (currentMockUser) {
      req.user = currentMockUser;
    }
    return next();
  },
}));

// Mock SettingsModel findOne
const mockSettingsDb: Record<string, any> = {
  store_config: {
    key: 'store_config',
    value: {
      storeName: "YOX Men's Fashion",
      legalName: 'YOX Fashion Private Limited',
      gstin: '32AABCY9876Q1ZB',
      pan: 'AABCY9876Q',
      invoicePrefix: 'PRIVATE-PREFIX',
      supportEmail: 'support@yox.com',
      shiprocket: { password: 'must-not-return' },
    },
  },
  internal_tax_secrets: {
    key: 'internal_tax_secrets',
    value: { taxApiKey: 'SECRET_TAX_KEY_9999', internalAuditScore: 98 },
  },
};

jest.mock('../infrastructure/models/settings.model', () => ({
  SettingsModel: {
    findOne: jest.fn(({ key }: { key: string }) => {
      const setting = mockSettingsDb[key] || null;
      return Object.assign(Promise.resolve(setting), {
        lean: jest.fn(async () => setting),
      });
    }),
  },
}));

describe('SEC-501: Settings Cache Authorization & Protection', () => {
  let app: express.Express;
  let server: http.Server;
  let baseUrl: string;

  beforeAll((done) => {
    app = express();
    app.use(express.json());
    app.use('/api/v1/settings', settingsRoutes);
    app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
      const status = err.statusCode || err.status || 500;
      res.status(status).json({ success: false, message: err.message });
    });

    server = app.listen(0, () => {
      const port = (server.address() as AddressInfo).port;
      baseUrl = `http://127.0.0.1:${port}/api/v1/settings`;
      done();
    });
  });

  afterAll((done) => {
    server.close(done);
  });

  beforeEach(() => {
    redisStore.clear();
    currentMockUser = null;
    jest.clearAllMocks();
  });

  it('1. Public setting is retrieved without authentication (200 OK)', async () => {
    currentMockUser = null; // Unauthenticated
    const res = await fetch(`${baseUrl}/store_config`);
    expect(res.status).toBe(200);
    const body: any = await res.json();
    expect(body.success).toBe(true);
    expect(body.data.storeName).toBe("YOX Men's Fashion");
  });

  it('2. Public setting is cached and subsequent request returns X-Cache: HIT', async () => {
    currentMockUser = null;
    // First request: MISS and writes to Redis
    const res1 = await fetch(`${baseUrl}/store_config`);
    expect(res1.status).toBe(200);
    expect(res1.headers.get('x-cache')).toBe('MISS');

    // Second request: HIT from Redis
    const res2 = await fetch(`${baseUrl}/store_config`);
    expect(res2.status).toBe(200);
    expect(res2.headers.get('x-cache')).toBe('HIT');
    const body: any = await res2.json();
    expect(body.data.storeName).toBe("YOX Men's Fashion");
  });

  it('keeps PAN and configured invoice identity out of the public config and protects the full admin view', async () => {
    currentMockUser = null;
    const publicResponse = await fetch(`${baseUrl}/store_config`);
    const publicBody: any = await publicResponse.json();
    expect(publicResponse.status).toBe(200);
    expect(publicBody.data.pan).toBe('');
    expect(publicBody.data.gstin).toBe('');
    expect(publicBody.data.legalName).toBe('');
    expect(publicBody.data.invoicePrefix).not.toBe('PRIVATE-PREFIX');

    const denied = await fetch(`${baseUrl}/store-config/admin`);
    expect(denied.status).toBe(401);

    currentMockUser = { id: 'admin-1', email: 'admin@yox.com', role: 'admin' };
    const adminResponse = await fetch(`${baseUrl}/store-config/admin`);
    const adminBody: any = await adminResponse.json();
    expect(adminResponse.status).toBe(200);
    expect(adminResponse.headers.get('cache-control')).toContain('no-store');
    expect(adminBody.data.pan).toBe('AABCY9876Q');
    expect(adminBody.data.invoicePrefix).toBe('PRIVATE-PREFIX');
    expect(adminBody.data.shiprocket).toBeUndefined();
  });

  it('3. Administrator with manage_settings retrieves internal setting (200 OK with no-store headers)', async () => {
    currentMockUser = {
      id: 'admin-1',
      email: 'admin@yox.com',
      role: 'admin',
    };

    const res = await fetch(`${baseUrl}/internal_tax_secrets`);
    expect(res.status).toBe(200);
    const cacheControl = res.headers.get('cache-control');
    expect(cacheControl).toContain('no-store');
    expect(cacheControl).toContain('private');

    const body: any = await res.json();
    expect(body.success).toBe(true);
    expect(body.data.taxApiKey).toBe('SECRET_TAX_KEY_9999');

    // Verify Redis did NOT store the internal secret under settings
    const cachedEntries = Array.from(redisStore.keys());
    const internalCache = cachedEntries.find((k) => k.includes('internal_tax_secrets'));
    expect(internalCache).toBeUndefined();
  });

  it('4. Unauthenticated caller requesting that same internal setting receives 401 Unauthorized', async () => {
    currentMockUser = null; // Unauthenticated
    const res = await fetch(`${baseUrl}/internal_tax_secrets`);
    expect(res.status).toBe(401);
    const body: any = await res.json();
    expect(body.success).toBe(false);
    expect(body.message).toMatch(/Authentication required/i);
  });

  it('5. Customer requesting an internal setting receives 403 Forbidden', async () => {
    currentMockUser = {
      id: 'cust-1',
      email: 'customer@gmail.com',
      role: 'CUSTOMER_ROLE_ID',
    };

    const res = await fetch(`${baseUrl}/internal_tax_secrets`);
    expect(res.status).toBe(403);
    const body: any = await res.json();
    expect(body.success).toBe(false);
    expect(body.message).toMatch(/Access denied/i);
  });

  it('6. Staff member without manage_settings receives 403 Forbidden', async () => {
    currentMockUser = {
      id: 'staff-1',
      email: 'packer@yox.com',
      role: 'PACKER_ROLE_ID',
    };

    const res = await fetch(`${baseUrl}/internal_tax_secrets`);
    expect(res.status).toBe(403);
    const body: any = await res.json();
    expect(body.success).toBe(false);
    expect(body.message).toMatch(/Access denied/i);
  });

  it('7. CRITICAL: Even if Redis contains a poisoned/pre-cached internal setting, unauthorized callers NEVER receive it', async () => {
    // Artificially simulate an older poisoned Redis entry matching the exact URL
    const urlKey = 'settings:/api/v1/settings/internal_tax_secrets';
    redisStore.set(
      urlKey,
      JSON.stringify({
        success: true,
        data: { taxApiKey: 'EXPOSED_SECRET_IN_CACHE' },
      })
    );

    // Unauthenticated caller: Stopped by settingsAuthGuard before cache lookup
    currentMockUser = null;
    const resUnauth = await fetch(`${baseUrl}/internal_tax_secrets`);
    expect(resUnauth.status).toBe(401);
    const bodyUnauth: any = await resUnauth.json();
    expect(bodyUnauth.data).toBeUndefined();
    expect(bodyUnauth.success).toBe(false);

    // Customer caller: Stopped by settingsAuthGuard before cache lookup
    currentMockUser = {
      id: 'cust-1',
      email: 'customer@gmail.com',
      role: 'CUSTOMER_ROLE_ID',
    };
    const resCust = await fetch(`${baseUrl}/internal_tax_secrets`);
    expect(resCust.status).toBe(403);
    const bodyCust: any = await resCust.json();
    expect(bodyCust.data).toBeUndefined();
    expect(bodyCust.success).toBe(false);
  });
});
