/**
 * @file app.ts
 * @layer Presentation › HTTP
 *
 * Express application factory.
 * Configures all middleware — no routes here except the root router.
 * Routes are mounted in server.ts after DB connections are established.
 */

import express, { type Application } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import pinoHttp from 'pino-http';
import cookieParser from 'cookie-parser';
import { globalLimiter } from './middleware/rate-limiter.middleware';
import { csrfProtection } from './middleware/csrf.middleware';

import { env } from '../../core/infrastructure/config/env';
import { rootRouter } from './routes/index';
import { notFoundHandler } from './middleware/not-found.middleware';
import { errorHandler } from './middleware/error-handler.middleware';
import { ApiError } from '../../shared/utils/api-error.util';
import { API_PREFIX } from '../../shared/constants/app.constants';
import { logger } from '../../shared/logger/logger';

export const createApp = (): Application => {
  const app: Application = express();

  // ── Trust proxy (for load balancers / Docker) ─────────────────────────────
  app.set('trust proxy', 1);

  // ── Security ──────────────────────────────────────────────────────────────
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );

  // ── CORS ──────────────────────────────────────────────────────────────────
  const corsAllowedOrigins = new Set<string>(
    [...(Array.isArray(env.ALLOWED_ORIGINS) ? env.ALLOWED_ORIGINS : []), env.CLIENT_URL]
      .filter((o): o is string => typeof o === 'string' && o.trim().length > 0)
      .map((o) => {
        try {
          return new URL(o.trim()).origin;
        } catch {
          return o.trim();
        }
      })
  );

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (corsAllowedOrigins.has(origin)) return callback(null, true);
        if (env.NODE_ENV === 'development') {
          return callback(null, true);
        }
        return callback(ApiError.forbidden('Not allowed by CORS'));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: [
        'Content-Type',
        'Authorization',
        'X-Auth-Scope',
        'X-Request-ID',
        'X-Razorpay-Signature',
        'X-Razorpay-Event-Id',
        'x-api-key',
      ],
    }),
  );

  // ── Global Rate Limiting ──────────────────────────────────────────────────
  app.use(globalLimiter);

  // ── Body Parsing & Cookies ────────────────────────────────────────────────
  app.use(
    express.json({
      limit: '10mb',
      verify: (req: any, _res, buf) => {
        if (req.originalUrl && req.originalUrl.includes('/webhook/razorpay')) {
          req.rawBody = buf;
        }
      },
    }),
  );
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));
  app.use(cookieParser());
  app.use(csrfProtection);

  // ── Compression ───────────────────────────────────────────────────────────
  app.use(
    compression({
      filter: (req, res) => {
        if (req.headers.accept === 'text/event-stream') {
          return false;
        }
        return compression.filter(req, res);
      },
    }),
  );

  // ── HTTP Request Logging ──────────────────────────────────────────────────
  app.use(
    pinoHttp({
      logger,
      customLogLevel(_req, res) {
        if (res.statusCode >= 500) return 'error';
        if (res.statusCode >= 400) return 'warn';
        return 'info';
      },
      customSuccessMessage(req, res) {
        return `${req.method} ${req.url} ${res.statusCode}`;
      },
      // Don't log health check requests to reduce noise
      autoLogging: {
        ignore: (req) => req.url === `${API_PREFIX}/${env.API_VERSION}/health`,
      },
    }),
  );

  // ── Routes ────────────────────────────────────────────────────────────────
  app.use(`${API_PREFIX}/${env.API_VERSION}`, rootRouter);

  // ── 404 Handler ───────────────────────────────────────────────────────────
  app.use(notFoundHandler);

  // ── Global Error Handler (must be last) ───────────────────────────────────
  app.use(errorHandler);

  return app;
};
