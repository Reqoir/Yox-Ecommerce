/**
 * @file require-auth.middleware.ts
 * @layer Presentation › HTTP › Middleware
 *
 * Middleware to protect routes that require authentication.
 * Extracts JWT from cookies (or Authorization header), verifies it, and attaches the payload to req.user.
 */

import { Request, Response, NextFunction } from 'express';
import { verifyAccessToken } from '@shared/utils/jwt.helper';
import { ApiError } from '@shared/utils/api-error.util';
import {
  ACCESS_TOKEN_COOKIE,
  ADMIN_ACCESS_TOKEN_COOKIE,
} from '@shared/utils/cookie.helper';
import { logger } from '@shared/logger/logger';
import { UserModel } from '../../../modules/users/infrastructure/models/user.model';
import { RoleModel } from '../../../modules/roles/infrastructure/models/role.model';
import { getRedisClient } from '../../../core/infrastructure/database/redis/client';

async function resolveRolePermissions(roleId?: string | null): Promise<string[]> {
  if (!roleId) return [];
  const roleStr = String(roleId).trim();
  const upper = roleStr.toUpperCase();
  if (upper === 'ADMIN' || upper === 'SUPER_ADMIN') {
    return ['*'];
  }
  if (!/^[0-9a-fA-F]{24}$/.test(roleStr)) {
    return [];
  }
  try {
    const roleDoc = await RoleModel.findById(roleStr).select('name permissions').lean();
    if (!roleDoc) return [];
    const roleName = String(roleDoc.name || '').toUpperCase();
    if (roleName === 'ADMIN' || roleName === 'SUPER_ADMIN') {
      return Array.from(new Set([...(roleDoc.permissions || []), '*']));
    }
    return Array.isArray(roleDoc.permissions) ? roleDoc.permissions : [];
  } catch {
    return [];
  }
}

export const requireAuth = async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
  try {
    let token: string | undefined;

    const isAdminScope = String(req.headers['x-auth-scope'] || '').toLowerCase() === 'admin';

    // 1. Short-lived Single-Use SSE Ticket (Takes priority over ambient cookies so admin SSE doesn't pick up a customer cookie)
    if (req.query && typeof req.query.ticket === 'string' && req.query.ticket.trim().length > 0) {
      const ticket = req.query.ticket.trim();
      try {
        const redis = getRedisClient();
        const ticketKey = `sse_ticket:${ticket}`;
        let ticketUserId: string | null = null;
        if (typeof (redis as any).getdel === 'function') {
          try {
            ticketUserId = await (redis as any).getdel(ticketKey);
          } catch {
            const lua = "local val = redis.call('GET', KEYS[1]) if val then redis.call('DEL', KEYS[1]) end return val";
            ticketUserId = (await redis.eval(lua, 1, ticketKey)) as string | null;
          }
        } else {
          const lua = "local val = redis.call('GET', KEYS[1]) if val then redis.call('DEL', KEYS[1]) end return val";
          ticketUserId = (await redis.eval(lua, 1, ticketKey)) as string | null;
        }

        if (ticketUserId) {
          const userDoc = await UserModel.findById(ticketUserId)
            .select('status deletedAt roleId email tokenVersion')
            .lean();
          if (
            userDoc &&
            !userDoc.deletedAt &&
            userDoc.status !== 'SUSPENDED' &&
            userDoc.status !== 'INACTIVE'
          ) {
            const permissions = await resolveRolePermissions(userDoc.roleId);
            req.user = {
              id: ticketUserId,
              email: userDoc.email || '',
              role: userDoc.roleId || '',
              permissions,
            } as any;
            return next();
          }
        }
      } catch (err: any) {
        logger.warn({ err: err.message }, 'Failed to validate SSE ticket');
      }
    }

    // 2. Authorization Header (Bearer Token)
    if (req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
      token = req.headers.authorization.split(' ')[1];
    }
    // 3. Secure HttpOnly Cookie (Scoped by admin vs customer storefront)
    if (!token && req.cookies) {
      if (isAdminScope) {
        token = req.cookies[ADMIN_ACCESS_TOKEN_COOKIE];
      } else {
        token = req.cookies[ACCESS_TOKEN_COOKIE] || req.cookies['accessToken'];
      }
    }

    // SEC-HIGH-003: Raw JWT in URL query parameters is strictly forbidden
    if (!token) {
      throw ApiError.unauthorized('Authentication required. Please log in.');
    }

    // 3. Verify token
    let decoded: any;
    try {
      decoded = verifyAccessToken(token);
    } catch (error: any) {
      logger.warn(`Invalid JWT token: ${error.message}`);
      throw ApiError.unauthorized('Invalid or expired token. Please log in again.');
    }

    // 4. Real-time active account check in database
    // Ensures suspended or removed staff members are locked out immediately on their very next request!
    const userDoc = await UserModel.findById(decoded.sub).select('status deletedAt roleId email tokenVersion').lean();

    if (!userDoc || userDoc.deletedAt) {
      throw ApiError.unauthorized('Account has been removed. Access revoked.');
    }

    if (userDoc.status === 'SUSPENDED' || userDoc.status === 'INACTIVE') {
      throw ApiError.unauthorized('Your staff account has been suspended by the administrator. Access revoked.');
    }

    // 5. Token Version Check: exact equality check prevents replay of revoked sessions
    const currentDocVersion = (userDoc as any).tokenVersion ?? 0;
    const tokenVersion = (decoded as any).tokenVersion ?? 0;
    if (tokenVersion !== currentDocVersion) {
      throw ApiError.unauthorized('Session has been revoked due to a password change or security update. Please log in again.');
    }

    // 6. Attach user payload (including resolved permissions) to request
    const resolvedRole = userDoc.roleId || decoded.role;
    const permissions = await resolveRolePermissions(resolvedRole);
    req.user = {
      id: decoded.sub,
      email: userDoc.email || decoded.email,
      role: resolvedRole,
      permissions,
    } as any;

    next();
  } catch (error) {
    next(error);
  }
};

export const optionalAuth = (req: Request, _res: Response, next: NextFunction): void => {
  try {
    let token: string | undefined;

    const isAdminScope = String(req.headers['x-auth-scope'] || '').toLowerCase() === 'admin';

    if (req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
      token = req.headers.authorization.split(' ')[1];
    } else if (req.cookies) {
      if (isAdminScope) {
        token = req.cookies[ADMIN_ACCESS_TOKEN_COOKIE];
      } else if (req.cookies[ACCESS_TOKEN_COOKIE] || req.cookies['accessToken']) {
        token = req.cookies[ACCESS_TOKEN_COOKIE] || req.cookies['accessToken'];
      }
    }

    if (!token) {
      return next();
    }

    try {
      const decoded = verifyAccessToken(token);
      req.user = {
        id: decoded.sub,
        email: decoded.email,
        role: decoded.role,
      };
    } catch {
      // Ignore invalid token in optionalAuth
    }

    next();
  } catch {
    next();
  }
};
