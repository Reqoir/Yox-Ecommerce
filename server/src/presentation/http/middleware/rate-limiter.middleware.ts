/**
 * @file rate-limiter.middleware.ts
 * @layer Presentation › HTTP › Middleware
 *
 * Multi-tier API Rate Limiting.
 * Protects against brute-force attacks, denial of service (DoS), credential
 * stuffing, web scraping, and expensive computational resource exhaustion.
 *
 * Implements defense-in-depth:
 * 1. Global Limiter: Protects entire API suite against flood traffic.
 * 2. Auth Limiter: High-security threshold for login, register, password-reset.
 * 3. Payment Limiter: Protection for checkout, order creation, and payment verification.
 * 4. Upload Limiter: Protection for image & file uploads to prevent storage/bandwidth abuse.
 * 5. Reports Limiter: Protection for heavy analytical database queries.
 */

import rateLimit, {
  type RateLimitRequestHandler,
  type Store,
  type ClientRateLimitInfo,
} from 'express-rate-limit';
import type { Request, Response, NextFunction } from 'express';
import { env } from '../../../core/infrastructure/config/env';
import { ApiResponse } from '../../../shared/utils/api-response.util';
import { HttpStatus } from '../../../shared/constants/http-status.constants';
import { logger } from '../../../shared/logger/logger';
import { getRedisClient } from '../../../core/infrastructure/database/redis/client';

interface RateLimiterConfig {
  name: string;
  windowMs: number;
  limit: number;
  message: string;
  byUser?: boolean;
  failClosed?: boolean;
}

/**
 * Distributed Redis Store for express-rate-limit with PM2 cluster synchronization
 * via atomic Redis Lua scripts, and fail-closed protection for sensitive endpoints.
 */
export class RedisRateLimitStore implements Store {
  prefix: string;
  windowMs: number;
  failClosed: boolean;
  forceFailClosed: boolean = false;
  localFallback: Map<string, { totalHits: number; resetTime: Date }>;

  // Atomic Lua script guaranteeing zero race condition between INCR and PEXPIRE
  private static readonly INCR_LUA_SCRIPT = `
    local current = redis.call('INCR', KEYS[1])
    local ttl = redis.call('PTTL', KEYS[1])
    if ttl < 0 then
      redis.call('PEXPIRE', KEYS[1], ARGV[1])
      ttl = tonumber(ARGV[1])
    end
    return { current, ttl }
  `;

  private static readonly DECR_LUA_SCRIPT = `
    local current = redis.call('DECR', KEYS[1])
    if current <= 0 then
      redis.call('DEL', KEYS[1])
      return 0
    end
    return current
  `;

  constructor(prefix: string, windowMs: number, failClosed: boolean = false) {
    this.prefix = prefix;
    this.windowMs = windowMs;
    this.failClosed = failClosed;
    this.localFallback = new Map();
  }

  public setForceFailClosed(value: boolean): void {
    this.forceFailClosed = value;
  }

  public isFailClosedRequired(): boolean {
    return this.failClosed && (this.forceFailClosed || env.NODE_ENV === 'production');
  }

  async increment(key: string): Promise<ClientRateLimitInfo> {
    const redisKey = `ratelimit:${this.prefix}:${key}`;
    try {
      const client = getRedisClient();
      if (client && client.status === 'ready') {
        const result = (await client.eval(
          RedisRateLimitStore.INCR_LUA_SCRIPT,
          1,
          redisKey,
          String(this.windowMs)
        )) as [number, number];

        if (Array.isArray(result) && result.length >= 2) {
          const totalHits = Number(result[0]);
          const ttlMs = Math.max(0, Number(result[1]));
          const resetTime = new Date(Date.now() + ttlMs);
          return { totalHits, resetTime };
        }
      } else if (this.isFailClosedRequired()) {
        throw new Error('Redis connection is not ready for sensitive rate-limited endpoint.');
      }
    } catch (err: any) {
      logger.warn(
        { err: err?.message, prefix: this.prefix },
        'Redis rate limit atomic evaluation failed'
      );
      if (this.isFailClosedRequired()) {
        // Sensitive endpoints fail closed: no silent in-memory bypass in production
        throw new Error('Distributed rate limiting service unavailable for sensitive endpoint.');
      }
    }

    // In-memory fallback (only permitted for non-sensitive endpoints or during local development/tests)
    const now = Date.now();
    const existing = this.localFallback.get(key);
    if (!existing || existing.resetTime.getTime() <= now) {
      const info = { totalHits: 1, resetTime: new Date(now + this.windowMs) };
      this.localFallback.set(key, info);
      return info;
    }
    existing.totalHits += 1;
    return { totalHits: existing.totalHits, resetTime: existing.resetTime };
  }

  async decrement(key: string): Promise<void> {
    const redisKey = `ratelimit:${this.prefix}:${key}`;
    try {
      const client = getRedisClient();
      if (client && client.status === 'ready') {
        await client.eval(RedisRateLimitStore.DECR_LUA_SCRIPT, 1, redisKey);
      }
    } catch {}
    const existing = this.localFallback.get(key);
    if (existing && existing.totalHits > 0) {
      existing.totalHits -= 1;
    }
  }

  async resetKey(key: string): Promise<void> {
    const redisKey = `ratelimit:${this.prefix}:${key}`;
    try {
      const client = getRedisClient();
      if (client && client.status === 'ready') {
        await client.del(redisKey);
      }
    } catch {}
    this.localFallback.delete(key);
  }
}

/**
 * Factory to generate uniform, security-hardened rate limiters.
 */
export const createRateLimiter = (config: RateLimiterConfig): RateLimitRequestHandler => {
  const { name, windowMs, limit, message, byUser = false, failClosed = false } = config;
  const store = new RedisRateLimitStore(name, windowMs, failClosed);

  return rateLimit({
    windowMs,
    limit,
    store,
    passOnStoreError: !failClosed,
    standardHeaders: true, // draft-6 / draft-7 RateLimit-* headers
    legacyHeaders: false, // disable deprecated X-RateLimit-* headers
    skip: () => !env.RATE_LIMIT_ENABLED,
    keyGenerator: (req: Request) => {
      // For user-authenticated endpoints, prioritize user ID so NAT/corporate proxy users don't share limits
      if (byUser && (req as any).user?.id) {
        return `user:${(req as any).user.id}`;
      }
      return req.ip || req.socket.remoteAddress || 'unknown';
    },
    handler: (req: Request, res: Response, _next: NextFunction, options) => {
      const retryAfterSeconds = Math.ceil(windowMs / 1000);
      const minutesRemaining = Math.ceil(retryAfterSeconds / 60);

      logger.warn(
        {
          limiter: name,
          ip: req.ip,
          method: req.method,
          url: req.originalUrl,
          userId: (req as any).user?.id,
          userAgent: req.headers['user-agent'],
          limit: options.limit,
          windowMs,
        },
        `[Security] Rate limit exceeded on ${name} limiter: ${req.method} ${req.originalUrl}`
      );

      return ApiResponse.error(
        res,
        message,
        HttpStatus.TOO_MANY_REQUESTS,
        [
          {
            field: 'rateLimit',
            message: `Rate limit of ${limit} requests per ${minutesRemaining} minute(s) exceeded. Please wait before trying again.`,
          },
        ]
      );
    },
  });
};

/**
 * 1. Global Limiter
 * Applied across all /api/v1 routes to guard against scraping, DDoS, and general flood traffic.
 */
export const globalLimiter = createRateLimiter({
  name: 'Global',
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.RATE_LIMIT_MAX_REQUESTS,
  message: 'Too many requests to the API. Please slow down and try again shortly.',
});

/**
 * 2. Auth Limiter
 * Applied to login, register, forgot-password, and reset-password.
 * Prevents password dictionary attacks, credential stuffing, and bot registration swarms.
 */
export const authLimiter = createRateLimiter({
  name: 'Auth',
  windowMs: env.AUTH_RATE_LIMIT_WINDOW_MS,
  limit: env.AUTH_RATE_LIMIT_MAX_REQUESTS,
  failClosed: true,
  message: 'Too many authentication attempts. For your security, this action has been temporarily blocked.',
});

/**
 * 3. Payment & Checkout Limiter
 * Applied to payment creation, verification, and refunds.
 * Prevents card testing, bot scalping, duplicate payment race conditions, and webhook abuse.
 */
export const paymentLimiter = createRateLimiter({
  name: 'Payment',
  windowMs: env.PAYMENT_RATE_LIMIT_WINDOW_MS,
  limit: env.PAYMENT_RATE_LIMIT_MAX_REQUESTS,
  byUser: true,
  failClosed: true,
  message: 'Too many payment requests processed in a short time. Please wait a moment before trying again.',
});

/**
 * 4. Upload Limiter
 * Applied to file/image upload routes.
 * Prevents denial-of-service via storage burnout, memory spiking, and Cloudinary quota exhaustion.
 */
export const uploadLimiter = createRateLimiter({
  name: 'Upload',
  windowMs: env.UPLOAD_RATE_LIMIT_WINDOW_MS,
  limit: env.UPLOAD_RATE_LIMIT_MAX_REQUESTS,
  byUser: true,
  message: 'Upload request quota exceeded. Please wait before uploading more files.',
});

/**
 * 5. Reports & Analytics Limiter
 * Applied to heavy aggregations and export endpoints.
 * Protects database CPU/memory from compute-heavy query bombardment.
 */
export const reportsLimiter = createRateLimiter({
  name: 'Reports',
  windowMs: env.REPORTS_RATE_LIMIT_WINDOW_MS,
  limit: env.REPORTS_RATE_LIMIT_MAX_REQUESTS,
  byUser: true,
  message: 'Too many analytics or report queries generated. Please wait a minute before requesting more reports.',
});

/**
 * 6. Admin Phone Change Limiter
 * Applied to administrator mobile number change workflow (initiate, verify-current, request-new, verify-new).
 * Prevents password brute force, OTP flooding, and session exhaustion.
 */
export const adminPhoneChangeLimiter = createRateLimiter({
  name: 'AdminPhoneChange',
  windowMs: 15 * 60 * 1000, // 15 minutes window
  limit: 15,                // Max 15 attempts per 15 minutes
  byUser: true,
  failClosed: true,
  message: 'Too many administrator phone change attempts. Please wait 15 minutes before trying again.',
});

export const warehouseVerifyLimiter = createRateLimiter({
  name: 'WarehouseVerify',
  windowMs: 5 * 60 * 1000,
  limit: 15,
  byUser: true,
  failClosed: false,
  message: 'Too many warehouse verification requests. Please wait a few minutes before retrying.',
});

export const invoiceLimiter = createRateLimiter({
  name: 'Invoice',
  windowMs: 5 * 60 * 1000,
  limit: 60,
  byUser: true,
  failClosed: false,
  message: 'Too many invoice requests. Please wait a few minutes before trying again.',
});

