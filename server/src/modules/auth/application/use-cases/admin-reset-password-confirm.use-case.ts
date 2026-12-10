/**
 * @file admin-reset-password-confirm.use-case.ts
 * @layer Application › Use Cases
 *
 * Finalizes password reset for a verified Administrator or Staff account after mobile OTP verification.
 */

import { ApiError } from '@shared/utils/api-error.util';
import { IUserRepository } from '../../../users/domain/repositories/user.repository.interface';
import { IRoleRepository } from '../../../roles/domain/repositories/role.repository.interface';
import {
  AdminResetPasswordConfirmRequestDTO,
  AdminResetPasswordResponseDTO,
} from '../dtos/admin-reset-password.dto';
import { verifyResetToken } from '@shared/utils/jwt.helper';
import { hashPassword } from '@shared/utils/password.helper';
import { getRedisClient } from '@core/infrastructure/database/redis/client';
import { env } from '@core/infrastructure/config/env';
import { AuditLogService } from '../../../audit-logs/application/services/audit-log.service';
import { AuditAction } from '../../../audit-logs/domain/entities/audit-log.entity';

export class AdminResetPasswordConfirmUseCase {
  constructor(
    private readonly userRepository: IUserRepository,
    private readonly roleRepository?: IRoleRepository
  ) {}

  public async execute(
    data: AdminResetPasswordConfirmRequestDTO
  ): Promise<AdminResetPasswordResponseDTO> {
    if (!data.resetToken || !data.userId || !data.newPassword) {
      throw ApiError.badRequest('Reset token, account ID, and new password are required');
    }

    if (data.newPassword.length < 8 || data.newPassword.length > 128) {
      throw ApiError.badRequest('Password must be between 8 and 128 characters.');
    }

    // 1. Fail closed in production when Redis is unavailable
    const redis = (() => {
      try {
        return getRedisClient();
      } catch {
        return null;
      }
    })();
    const isRedisReady = Boolean(redis && redis.status === 'ready');
    if (!isRedisReady && env.NODE_ENV === 'production') {
      throw ApiError.internal('Unable to validate password reset session at this time. Please try again.');
    }

    // 2. Verify short-lived reset token
    let payload: any;
    try {
      payload = verifyResetToken(data.resetToken);
    } catch {
      throw ApiError.unauthorized('Password reset session has expired. Please verify your mobile number again.');
    }

    if (
      payload.purpose !== 'admin_phone_password_reset' ||
      !Array.isArray(payload.candidateIds) ||
      !payload.jti
    ) {
      throw ApiError.unauthorized('Invalid admin password reset session. Please try again.');
    }

    const redisKey = `admin_pwd_reset:${payload.jti}`;
    if (isRedisReady && redis) {
      const existing = await redis.get(redisKey);
      if (!existing) {
        throw ApiError.unauthorized('This password reset session has already been used or expired.');
      }
    }

    // 3. Validate candidate membership before consuming session token
    if (!payload.candidateIds.includes(data.userId)) {
      throw ApiError.forbidden('Selected account does not belong to this verified mobile session.');
    }

    const user = await this.userRepository.findById(data.userId);
    if (!user) {
      throw ApiError.notFound('Selected account was not found.');
    }

    if (!user.canLogin()) {
      throw ApiError.unauthorized('Your account has been deactivated or suspended.');
    }

    // 4. Confirm the target account is Admin or Staff (never a storefront CUSTOMER)
    const isPrimaryAdmin = user.email?.toLowerCase() === 'admin@yox.com';
    let roleName = isPrimaryAdmin ? 'ADMIN' : 'STAFF';
    let isPrivileged = isPrimaryAdmin;

    if (user.roleId && this.roleRepository) {
      try {
        const role = await this.roleRepository.findById(user.roleId);
        if (role) {
          roleName = role.name.toUpperCase();
          if (
            roleName !== 'CUSTOMER' ||
            role.level > 0 ||
            role.permissions.includes('*')
          ) {
            isPrivileged = true;
          }
        }
      } catch {
        // fallback cleanly
      }
    }

    if (!isPrivileged) {
      throw ApiError.forbidden('Only administrator and staff passwords can be reset via this workflow.');
    }

    // 5. Hash password first, then atomically consume reset session right before update
    const hashedPassword = await hashPassword(data.newPassword);

    if (isRedisReady && redis) {
      const consumed = await redis.del(redisKey);
      if (consumed === 0) {
        throw ApiError.unauthorized('This password reset session has already been used or expired.');
      }
    } else if (env.NODE_ENV === 'production') {
      throw ApiError.internal('Unable to validate password reset session at this time. Please try again.');
    }

    user.updatePassword(hashedPassword);
    await this.userRepository.update(user.id, user);

    try {
      await AuditLogService.getInstance()?.recordCritical({
        actorId: user.id,
        actorEmail: user.email || null,
        actorRole: roleName,
        action: AuditAction.USER_UPDATED,
        resourceType: 'USER',
        resourceId: user.id,
        description: `${roleName === 'ADMIN' ? 'Administrator' : 'Staff'} password reset completed via mobile OTP verification`,
        metadata: {
          method: 'mobile_otp',
        },
      });
    } catch {
      // non-blocking audit failure
    }

    return {
      message: 'Password updated successfully! You can now sign in with your new password.',
    };
  }
}
