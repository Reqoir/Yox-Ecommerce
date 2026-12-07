import express from 'express';
import http from 'http';
import { createApp } from '../../presentation/http/app';
import { csrfProtection } from '../../presentation/http/middleware/csrf.middleware';
import { ADMIN_ACCESS_TOKEN_COOKIE } from '../../shared/utils/cookie.helper';
import { env } from '../../core/infrastructure/config/env';

describe('CORS X-Auth-Scope & Admin CSRF Security Regression', () => {
  let server: http.Server;
  let baseUrl: string;
  let origOrigins: string[];

  beforeAll(async () => {
    origOrigins = [...env.ALLOWED_ORIGINS];
    if (!env.ALLOWED_ORIGINS.includes('https://admin.yoxfashion.com')) {
      env.ALLOWED_ORIGINS.push('https://admin.yoxfashion.com');
    }
    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    env.ALLOWED_ORIGINS.splice(0, env.ALLOWED_ORIGINS.length, ...origOrigins);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('allows OPTIONS preflight with X-Auth-Scope header for an allowed admin origin', async () => {
    const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://admin.yoxfashion.com',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type, x-auth-scope',
      },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('https://admin.yoxfashion.com');
    const allowHeaders = (res.headers.get('access-control-allow-headers') || '').toLowerCase();
    expect(allowHeaders).toContain('x-auth-scope');
    expect(res.headers.get('access-control-allow-credentials')).toBe('true');
  });

  it('rejects disallowed origin in production mode', async () => {
    const prevEnv = env.NODE_ENV;
    (env as any).NODE_ENV = 'production';
    try {
      const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://evil-attacker.example.com',
          'Access-Control-Request-Method': 'POST',
        },
      });
      expect(res.headers.get('access-control-allow-origin')).toBeNull();
    } finally {
      (env as any).NODE_ENV = prevEnv;
    }
  });

  it('blocks state-changing requests authenticated with admin_access_token cookie when Origin and Referer are missing', () => {
    const app = express();
    app.use((req: any, _res, next) => {
      req.cookies = { [ADMIN_ACCESS_TOKEN_COOKIE]: 'admin-jwt-token' };
      next();
    });
    app.use(csrfProtection);
    app.post('/test', (_req, res) => res.status(200).json({ ok: true }));

    let statusCode = 0;
    let body: any = null;
    const mockReq: any = {
      method: 'POST',
      originalUrl: '/api/v1/roles',
      headers: {},
      cookies: { [ADMIN_ACCESS_TOKEN_COOKIE]: 'admin-jwt-token' },
      ip: '127.0.0.1',
    };
    const mockRes: any = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(payload: any) {
        body = payload;
        return this;
      },
    };
    const nextFn = jest.fn();

    csrfProtection(mockReq, mockRes, nextFn);
    expect(nextFn).not.toHaveBeenCalled();
    expect(statusCode).toBe(403);
    expect(body?.message).toMatch(/Cross-Site Request Forgery blocked/i);
  });
});
