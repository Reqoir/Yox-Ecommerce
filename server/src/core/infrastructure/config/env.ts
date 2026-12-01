/**
 * @file env.ts
 * @layer Infrastructure › Config
 *
 * Single source of truth for all environment variables.
 * Validates env at startup using Zod — the server will crash fast if any
 * required variable is missing or malformed.
 *
 * Usage: import { env } from '@config/env';
 */

import { z } from 'zod';

const envSchema = z.object({
  // ── Application ────────────────────────────────────────────────────────────
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  API_VERSION: z.string().default('v1'),
  CLIENT_URL: z.string().url().default('http://localhost:3000'),
  ALLOWED_ORIGINS: z
    .string()
    .default('http://localhost:3000')
    .transform((val) => val.split(',').map((s) => s.trim())),

  // ── MongoDB ────────────────────────────────────────────────────────────────
  MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),
  MONGODB_TEST_URI: z.string().optional(),

  // ── Redis ──────────────────────────────────────────────────────────────────
  REDIS_HOST: z.string().default('localhost'),
  REDIS_PORT: z.coerce.number().int().positive().default(6379),
  REDIS_PASSWORD: z.string().optional().transform((val) => (val && val.trim().length > 0 ? val : undefined)),
  REDIS_DB: z.coerce.number().int().nonnegative().default(0),

  // ── JWT ────────────────────────────────────────────────────────────────────
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
  JWT_RESET_SECRET: z.string().min(32, 'JWT_RESET_SECRET must be at least 32 characters'),
  JWT_ACCESS_EXPIRES_IN: z.string().default('7d'),
  JWT_REFRESH_EXPIRES_IN: z.string().default('30d'),
  JWT_RESET_EXPIRES_IN: z.string().default('15m'),

  // ── Cloudinary ────────────────────────────────────────────────────────────
  CLOUDINARY_CLOUD_NAME: z.string().min(1, 'CLOUDINARY_CLOUD_NAME is required'),
  CLOUDINARY_API_KEY: z.string().min(1, 'CLOUDINARY_API_KEY is required'),
  CLOUDINARY_API_SECRET: z.string().min(1, 'CLOUDINARY_API_SECRET is required'),

  // ── Logging ────────────────────────────────────────────────────────────────
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('debug'),

  // ── Rate Limiting ─────────────────────────────────────────────────────────
  RATE_LIMIT_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((val) => val === 'true'),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(900_000), // 15 mins
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(300),
  AUTH_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(900_000), // 15 mins
  AUTH_RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(15),
  PAYMENT_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000), // 1 min
  PAYMENT_RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(30),
  UPLOAD_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(900_000), // 15 mins
  UPLOAD_RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(30),
  REPORTS_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000), // 1 min
  REPORTS_RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(20),

  // ── Bcrypt ────────────────────────────────────────────────────────────────
  BCRYPT_SALT_ROUNDS: z.coerce.number().int().min(10).max(15).default(12),

  // ── Razorpay ──────────────────────────────────────────────────────────────
  RAZORPAY_KEY_ID: z.string().default(''),
  RAZORPAY_KEY_SECRET: z.string().default(''),
  RAZORPAY_WEBHOOK_SECRET: z.string().default(''),

  // ── MSG91 OTP Widget ───────────────────────────────────────────────────────
  MSG91_AUTH_KEY: z.string().default(''),
  MSG91_WIDGET_ID: z.string().default(''),

  // ── Shiprocket ─────────────────────────────────────────────────────────────
  SHIPROCKET_EMAIL: z.string().default(''),
  SHIPROCKET_PASSWORD: z.string().default(''),
  SHIPROCKET_WEBHOOK_SECRET: z.string().default(''),
  SHIPROCKET_PICKUP_LOCATION_NAME: z.string().default('warehouse'),
  SHIPROCKET_PICKUP_POSTCODE: z.string().default('400051'),

  // ── Audit Outbox ──────────────────────────────────────────────────────────
  AUDIT_OUTBOX_DIR: z.string().optional(),

  // ── Token Replay Protection Pepper ─────────────────────────────────────────
  TOKEN_REPLAY_PEPPER: z
    .string()
    .trim()
    .min(32, 'TOKEN_REPLAY_PEPPER must be at least 32 characters')
    .refine((val) => new Set(val).size >= 8, {
      message: 'TOKEN_REPLAY_PEPPER must have sufficient entropy (at least 8 unique characters)',
    })
    .optional(),
}).refine(
  (data) => {
    if (data.NODE_ENV === 'production') {
      return (
        typeof data.TOKEN_REPLAY_PEPPER === 'string' &&
        data.TOKEN_REPLAY_PEPPER.trim().length >= 32 &&
        new Set(data.TOKEN_REPLAY_PEPPER.trim()).size >= 8
      );
    }
    return true;
  },
  {
    message: 'TOKEN_REPLAY_PEPPER is mandatory in production (min 32 chars, >= 8 unique chars).',
    path: ['TOKEN_REPLAY_PEPPER'],
  }
);

export type Env = z.infer<typeof envSchema>;

/**
 * Validate an arbitrary environment dictionary against envSchema (used for startup & tests).
 */
export const validateEnv = (rawEnv: Record<string, unknown>) => envSchema.safeParse(rawEnv);

/**
 * Parse and validate environment variables.
 * Throws a descriptive error on startup if validation fails.
 */
const parseEnv = (): Env => {
  const parsed = envSchema.safeParse(process.env);

  if (!parsed.success) {
    const errors = parsed.error.flatten().fieldErrors;
    const messages = Object.entries(errors)
      .map(([key, msgs]) => `  ✗ ${key}: ${msgs?.join(', ')}`)
      .join('\n');

    throw new Error(`\n[Env Validation Failed]\n${messages}\n`);
  }

  return parsed.data;
};

export const env: Env = parseEnv();

export const isDev = (): boolean => env.NODE_ENV === 'development';
export const isProd = (): boolean => env.NODE_ENV === 'production';
export const isTest = (): boolean => env.NODE_ENV === 'test';
