/**
 * @file csrf.middleware.ts
 * @layer Presentation › HTTP › Middleware
 * @description Defense-in-depth CSRF Protection for cookie-authenticated endpoints.
 * Validates Origin and Referer headers against permitted origins on state-changing requests,
 * preventing cross-site ambient credential attacks while allowing legitimate web and API clients.
 */

import type { Request, Response, NextFunction } from 'express';
import { env } from '../../../core/infrastructure/config/env';
import { HttpStatus } from '../../../shared/constants/http-status.constants';
import { ApiResponse } from '../../../shared/utils/api-response.util';
import { logger } from '../../../shared/logger/logger';
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
  ADMIN_ACCESS_TOKEN_COOKIE,
  ADMIN_REFRESH_TOKEN_COOKIE,
} from '../../../shared/utils/cookie.helper';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Normalizes an origin or referer string to its canonical protocol + host origin (e.g. "https://yoxfashion.com").
 */
export function extractCanonicalOrigin(headerVal?: string | null): string | null {
  if (!headerVal || typeof headerVal !== 'string') return null;
  try {
    const parsed = new URL(headerVal.trim());
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

/**
 * Determines whether a canonical origin is permitted by the application configuration.
 */
export function isAllowedOrigin(origin: string): boolean {
  const normOrigin = origin.toLowerCase().trim();

  // In production, explicitly reject localhost or loopback addresses, even if misconfigured in env
  if (env.NODE_ENV === 'production') {
    if (
      normOrigin.includes('localhost') ||
      normOrigin.includes('127.0.0.1') ||
      normOrigin.includes('0.0.0.0') ||
      normOrigin.includes('[::1]')
    ) {
      return false;
    }
  }

  const allowed = new Set<string>();

  // Add configured allowed origins
  if (Array.isArray(env.ALLOWED_ORIGINS)) {
    for (const o of env.ALLOWED_ORIGINS) {
      const canonical = extractCanonicalOrigin(o);
      if (canonical) allowed.add(canonical.toLowerCase());
    }
  }

  // Add client URL if configured
  if (env.CLIENT_URL) {
    const clientCanonical = extractCanonicalOrigin(env.CLIENT_URL);
    if (clientCanonical) allowed.add(clientCanonical.toLowerCase());
  }

  // In development and test, also permit standard localhost storefront and admin ports
  if (env.NODE_ENV === 'development' || env.NODE_ENV === 'test') {
    allowed.add('http://localhost:3000');
    allowed.add('http://localhost:3001');
    allowed.add('http://localhost:5000');
    allowed.add('http://127.0.0.1:3000');
    allowed.add('http://127.0.0.1:3001');
  }

  return allowed.has(normOrigin);
}

/**
 * CSRF Protection Middleware:
 * Protects cookie-authenticated state-changing operations (POST, PUT, PATCH, DELETE).
 */
export const csrfProtection = (req: Request, res: Response, next: NextFunction): void => {
  // 1. Safe methods (GET, HEAD, OPTIONS) do not mutate state
  if (SAFE_METHODS.has(req.method)) {
    return next();
  }

  // 2. Narrow webhook exemptions: match exact pathname (ignoring query strings)
  // Public machine-to-machine webhooks authenticate via cryptographic HMAC signatures, not cookies
  const rawPath = (req.originalUrl || req.url || '').split('?')[0];
  if (
    rawPath === '/api/v1/payments/webhook/razorpay' ||
    rawPath === '/payments/webhook/razorpay' ||
    rawPath === '/api/v1/shipments/webhook/shiprocket' ||
    rawPath === '/shipments/webhook/shiprocket' ||
    rawPath === '/api/v1/shipments/webhook/courier' ||
    rawPath === '/shipments/webhook/courier'
  ) {
    return next();
  }

  // 3. If request uses pure Authorization: Bearer header (no cookies), it is an API caller immune to browser ambient cookie CSRF
  const hasBearerAuth = Boolean(
    req.headers.authorization && req.headers.authorization.startsWith('Bearer ')
  );

  const hasAuthCookies = Boolean(
    req.cookies &&
      (req.cookies[ACCESS_TOKEN_COOKIE] ||
        req.cookies[REFRESH_TOKEN_COOKIE] ||
        req.cookies[ADMIN_ACCESS_TOKEN_COOKIE] ||
        req.cookies[ADMIN_REFRESH_TOKEN_COOKIE] ||
        req.cookies['accessToken'] ||
        req.cookies['refreshToken'])
  );

  // If request has no cookies and sends Bearer token, it is a non-cookie API request
  if (hasBearerAuth && !hasAuthCookies) {
    return next();
  }

  // 4. Verify Origin header
  const rawOrigin = req.headers.origin;
  if (rawOrigin) {
    const canonicalOrigin = extractCanonicalOrigin(rawOrigin);
    if (!canonicalOrigin || !isAllowedOrigin(canonicalOrigin)) {
      logger.warn(
        { origin: rawOrigin, method: req.method, url: req.originalUrl, ip: req.ip },
        '[CSRF Security] Blocked state-changing request from unauthorized Origin'
      );
      ApiResponse.error(
        res,
        'Cross-Site Request Forgery blocked: Unauthorized request origin',
        HttpStatus.FORBIDDEN
      );
      return;
    }
    return next();
  }

  // 5. Fallback: Verify Referer header if Origin was omitted by browser
  const rawReferer = req.headers.referer;
  if (rawReferer) {
    const canonicalReferer = extractCanonicalOrigin(rawReferer);
    if (!canonicalReferer || !isAllowedOrigin(canonicalReferer)) {
      logger.warn(
        { referer: rawReferer, method: req.method, url: req.originalUrl, ip: req.ip },
        '[CSRF Security] Blocked state-changing request from unauthorized Referer'
      );
      ApiResponse.error(
        res,
        'Cross-Site Request Forgery blocked: Unauthorized request referer',
        HttpStatus.FORBIDDEN
      );
      return;
    }
    return next();
  }

  // 6. If request is authenticated via cookies but provides NEITHER Origin nor Referer,
  // reject immediately to prevent no-referrer CSRF attacks
  if (hasAuthCookies) {
    logger.warn(
      { method: req.method, url: req.originalUrl, ip: req.ip },
      '[CSRF Security] Blocked cookie-authenticated state-changing request missing both Origin and Referer'
    );
    ApiResponse.error(
      res,
      'Cross-Site Request Forgery blocked: Missing required Origin or Referer header on authenticated request',
      HttpStatus.FORBIDDEN
    );
    return;
  }

  // 7. Check Sec-Fetch-Site header as defense-in-depth: reject cross-site requests
  const secFetchSite = req.headers['sec-fetch-site'];
  if (secFetchSite && secFetchSite === 'cross-site') {
    logger.warn(
      { secFetchSite, method: req.method, url: req.originalUrl, ip: req.ip },
      '[CSRF Security] Blocked cross-site request identified via Sec-Fetch-Site'
    );
    ApiResponse.error(
      res,
      'Cross-Site Request Forgery blocked: Cross-site request rejected',
      HttpStatus.FORBIDDEN
    );
    return;
  }

  // If unauthenticated state-changing request without browser Origin/Referer (e.g. testing tools), permit
  return next();
};
