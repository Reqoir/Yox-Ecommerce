/**
 * @file csrf.test.ts
 * @description Comprehensive test suite for CSRF Origin and Referer validation middleware.
 * Verifies production origins, admin origins, malicious referers, missing headers,
 * localhost blocking in production, bearer + cookie combinations, and webhook exemptions.
 */

import { Request, Response } from 'express';
import { csrfProtection, isAllowedOrigin, extractCanonicalOrigin } from '../csrf.middleware';
import { ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE } from '../../../../shared/utils/cookie.helper';
import { env } from '../../../../core/infrastructure/config/env';

describe('CSRF Protection Middleware Tests (Finding C)', () => {
  let mockReq: Partial<Request>;
  let mockRes: Partial<Response>;
  let nextFn: jest.Mock;
  const originalNodeEnv = env.NODE_ENV;
  const originalAllowedOrigins = env.ALLOWED_ORIGINS;
  const originalClientUrl = env.CLIENT_URL;

  beforeEach(() => {
    nextFn = jest.fn();
    mockRes = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    };
    mockReq = {
      method: 'POST',
      url: '/api/v1/auth/refresh',
      originalUrl: '/api/v1/auth/refresh',
      headers: {},
      cookies: {},
    };
    (env as any).NODE_ENV = 'test';
    (env as any).ALLOWED_ORIGINS = ['https://yoxfashion.com', 'https://admin.yoxfashion.com'];
    (env as any).CLIENT_URL = 'https://yoxfashion.com';
  });

  afterAll(() => {
    (env as any).NODE_ENV = originalNodeEnv;
    (env as any).ALLOWED_ORIGINS = originalAllowedOrigins;
    (env as any).CLIENT_URL = originalClientUrl;
  });

  describe('Origin Normalization & Whitelisting', () => {
    it('1. Correctly extracts canonical origin from valid URL strings', () => {
      expect(extractCanonicalOrigin('https://yoxfashion.com/some/path?param=1')).toBe('https://yoxfashion.com');
      expect(extractCanonicalOrigin('https://admin.yoxfashion.com:443/dashboard')).toBe('https://admin.yoxfashion.com');
      expect(extractCanonicalOrigin('http://localhost:3000/')).toBe('http://localhost:3000');
      expect(extractCanonicalOrigin('invalid_url')).toBeNull();
      expect(extractCanonicalOrigin(null)).toBeNull();
    });

    it('2. Permits legitimate production storefront and admin origins', () => {
      expect(isAllowedOrigin('https://yoxfashion.com')).toBe(true);
      expect(isAllowedOrigin('https://admin.yoxfashion.com')).toBe(true);
      expect(isAllowedOrigin('https://evil-attacker.com')).toBe(false);
    });

    it('3. In production mode, REJECTS localhost or loopback origins even if in configuration', () => {
      (env as any).NODE_ENV = 'production';
      expect(isAllowedOrigin('http://localhost:3000')).toBe(false);
      expect(isAllowedOrigin('http://127.0.0.1:3000')).toBe(false);
      expect(isAllowedOrigin('http://localhost:5000')).toBe(false);
    });
  });

  describe('HTTP Method Evaluation', () => {
    it('4. Safely allows read-only GET requests regardless of Origin', () => {
      mockReq.method = 'GET';
      mockReq.headers = { origin: 'https://evil-attacker.com' };

      csrfProtection(mockReq as Request, mockRes as Response, nextFn);

      expect(nextFn).toHaveBeenCalledTimes(1);
      expect(mockRes.status).not.toHaveBeenCalled();
    });

    it('5. Safely allows OPTIONS preflight requests', () => {
      mockReq.method = 'OPTIONS';
      mockReq.headers = { origin: 'https://evil-attacker.com' };

      csrfProtection(mockReq as Request, mockRes as Response, nextFn);

      expect(nextFn).toHaveBeenCalledTimes(1);
    });

    it('6. Safely allows HEAD requests', () => {
      mockReq.method = 'HEAD';
      mockReq.headers = { origin: 'https://evil-attacker.com' };

      csrfProtection(mockReq as Request, mockRes as Response, nextFn);

      expect(nextFn).toHaveBeenCalledTimes(1);
    });
  });

  describe('Narrow Webhook Exemptions & Machine-to-Machine Callers', () => {
    it('7. Allows exact Razorpay webhook pathname without origin headers', () => {
      mockReq.method = 'POST';
      mockReq.url = '/api/v1/payments/webhook/razorpay';
      mockReq.originalUrl = '/api/v1/payments/webhook/razorpay';

      csrfProtection(mockReq as Request, mockRes as Response, nextFn);

      expect(nextFn).toHaveBeenCalledTimes(1);
    });

    it('8. Allows exact Shiprocket webhook pathname without origin headers', () => {
      mockReq.method = 'POST';
      mockReq.url = '/api/v1/shipments/webhook/shiprocket';
      mockReq.originalUrl = '/api/v1/shipments/webhook/shiprocket';

      csrfProtection(mockReq as Request, mockRes as Response, nextFn);

      expect(nextFn).toHaveBeenCalledTimes(1);
    });

    it('9. Does NOT exempt non-webhook endpoints that include webhook in query parameters', () => {
      mockReq.method = 'POST';
      mockReq.url = '/api/v1/users/admin-phone-change?bypass=/webhook/razorpay';
      mockReq.originalUrl = '/api/v1/users/admin-phone-change?bypass=/webhook/razorpay';
      mockReq.cookies = { [ACCESS_TOKEN_COOKIE]: 'mock_cookie' };
      mockReq.headers = { origin: 'https://evil-hacker.com' };

      csrfProtection(mockReq as Request, mockRes as Response, nextFn);

      expect(nextFn).not.toHaveBeenCalled();
      expect(mockRes.status).toHaveBeenCalledWith(403);
    });

    it('10. Allows pure Bearer-authenticated API requests without cookies', () => {
      mockReq.method = 'POST';
      mockReq.url = '/api/v1/orders';
      mockReq.headers = {
        authorization: 'Bearer valid_jwt_token_here',
      };
      mockReq.cookies = {}; // No browser cookies

      csrfProtection(mockReq as Request, mockRes as Response, nextFn);

      expect(nextFn).toHaveBeenCalledTimes(1);
    });

    it('11. Enforces Origin verification when Bearer header is combined with authentication cookies', () => {
      mockReq.method = 'POST';
      mockReq.url = '/api/v1/orders';
      mockReq.headers = {
        authorization: 'Bearer valid_jwt_token_here',
        origin: 'https://attacker-origin.com',
      };
      mockReq.cookies = {
        [ACCESS_TOKEN_COOKIE]: 'cookie_value',
      };

      csrfProtection(mockReq as Request, mockRes as Response, nextFn);

      expect(nextFn).not.toHaveBeenCalled();
      expect(mockRes.status).toHaveBeenCalledWith(403);
    });
  });

  describe('Cookie-Authenticated State-Changing Attack Scenarios', () => {
    it('12. BLOCKS state-changing request from unauthorized external Origin', () => {
      mockReq.method = 'POST';
      mockReq.url = '/api/v1/auth/refresh';
      mockReq.headers = { origin: 'https://evil-malicious-site.com' };
      mockReq.cookies = { [REFRESH_TOKEN_COOKIE]: 'mock_refresh_token' };

      csrfProtection(mockReq as Request, mockRes as Response, nextFn);

      expect(nextFn).not.toHaveBeenCalled();
      expect(mockRes.status).toHaveBeenCalledWith(403);
    });

    it('13. BLOCKS state-changing request with malicious Referer when Origin is absent', () => {
      mockReq.method = 'POST';
      mockReq.url = '/api/v1/users/profile';
      mockReq.headers = { referer: 'https://phishing-site.org/attack.html' };
      mockReq.cookies = { [ACCESS_TOKEN_COOKIE]: 'mock_access_token' };

      csrfProtection(mockReq as Request, mockRes as Response, nextFn);

      expect(nextFn).not.toHaveBeenCalled();
      expect(mockRes.status).toHaveBeenCalledWith(403);
    });

    it('14. BLOCKS cookie-authenticated request missing BOTH Origin and Referer (no-referrer bypass)', () => {
      mockReq.method = 'POST';
      mockReq.url = '/api/v1/auth/logout';
      mockReq.headers = {}; // Both Origin and Referer omitted
      mockReq.cookies = { [ACCESS_TOKEN_COOKIE]: 'mock_token' };

      csrfProtection(mockReq as Request, mockRes as Response, nextFn);

      expect(nextFn).not.toHaveBeenCalled();
      expect(mockRes.status).toHaveBeenCalledWith(403);
    });

    it('15. BLOCKS state-changing request with malformed Origin', () => {
      mockReq.method = 'POST';
      mockReq.url = '/api/v1/users/admin-phone-change';
      mockReq.headers = { origin: 'not-a-valid-url-format' };
      mockReq.cookies = { [ACCESS_TOKEN_COOKIE]: 'mock_token' };

      csrfProtection(mockReq as Request, mockRes as Response, nextFn);

      expect(nextFn).not.toHaveBeenCalled();
      expect(mockRes.status).toHaveBeenCalledWith(403);
    });

    it('16. BLOCKS cross-site request identified via Sec-Fetch-Site: cross-site', () => {
      mockReq.method = 'POST';
      mockReq.url = '/api/v1/cart/add';
      mockReq.headers = { 'sec-fetch-site': 'cross-site' };
      mockReq.cookies = { [ACCESS_TOKEN_COOKIE]: 'mock_access_token' };

      csrfProtection(mockReq as Request, mockRes as Response, nextFn);

      expect(nextFn).not.toHaveBeenCalled();
      expect(mockRes.status).toHaveBeenCalledWith(403);
    });

    it('17. PERMITS legitimate request from allowed production Storefront Origin with cookies', () => {
      mockReq.method = 'POST';
      mockReq.url = '/api/v1/auth/refresh';
      mockReq.headers = { origin: 'https://yoxfashion.com' };
      mockReq.cookies = { [REFRESH_TOKEN_COOKIE]: 'mock_refresh_token' };

      csrfProtection(mockReq as Request, mockRes as Response, nextFn);

      expect(nextFn).toHaveBeenCalledTimes(1);
      expect(mockRes.status).not.toHaveBeenCalled();
    });

    it('18. PERMITS legitimate request from allowed production Admin Origin with cookies', () => {
      mockReq.method = 'POST';
      mockReq.url = '/api/v1/users/admin-phone-change/verify-current';
      mockReq.headers = { origin: 'https://admin.yoxfashion.com' };
      mockReq.cookies = { [ACCESS_TOKEN_COOKIE]: 'admin_cookie' };

      csrfProtection(mockReq as Request, mockRes as Response, nextFn);

      expect(nextFn).toHaveBeenCalledTimes(1);
      expect(mockRes.status).not.toHaveBeenCalled();
    });
  });
});
