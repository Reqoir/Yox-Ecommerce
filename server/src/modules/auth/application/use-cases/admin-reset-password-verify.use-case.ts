/**
 * @file admin-reset-password-verify.use-case.ts
 * @layer Application › Use Cases
 *
 * Verifies registered mobile number + MSG91 OTP for Administrator & Staff password reset.
 * Explicitly restricted to Admin/Staff accounts; storefront customers use passwordless OTP sign-in.
 */

import crypto from 'crypto';
import { ApiError } from '@shared/utils/api-error.util';
import { IUserRepository } from '../../../users/domain/repositories/user.repository.interface';
import { IRoleRepository } from '../../../roles/domain/repositories/role.repository.interface';
import {
  AdminResetPasswordVerifyRequestDTO,
  AdminResetPasswordVerifyResponseDTO,
  AdminCandidateAccountInfo,
} from '../dtos/admin-reset-password.dto';
import { signResetToken } from '@shared/utils/jwt.helper';
import { msg91OtpService } from '../../infrastructure/services/msg91-otp.service';
import { maskEmail } from './login-phone.use-case';
import { getRedisClient } from '@core/infrastructure/database/redis/client';
import { env } from '@core/infrastructure/config/env';

export class AdminResetPasswordVerifyUseCase {
  constructor(
    private readonly userRepository: IUserRepository,
    private readonly roleRepository?: IRoleRepository
  ) {}

  public async execute(
    data: AdminResetPasswordVerifyRequestDTO
  ): Promise<AdminResetPasswordVerifyResponseDTO> {
    const rawPhone = data.phone.trim();
    const filterEmail = data.email ? data.email.trim().toLowerCase() : null;

    // 1. Verify OTP token with MSG91
    await msg91OtpService.verifyToken(data.verificationToken, rawPhone);

    // 2. Look up all active Admin / Staff accounts linked to this mobile number
    const users = await this.userRepository.findAllByPhone(rawPhone);
    const activeUsers = users.filter((u) => u.canLogin());

    const privilegedCandidates: Array<{ user: any; roleName: string }> = [];
    let hasCustomerOnly = false;

    for (const u of activeUsers) {
      const isPrimaryAdmin = u.email?.toLowerCase() === 'admin@yox.com';
      let roleName = isPrimaryAdmin ? 'ADMIN' : '';
      let isPrivileged = isPrimaryAdmin;

      if (u.roleId && this.roleRepository) {
        try {
          const role = await this.roleRepository.findById(u.roleId);
          if (role) {
            roleName = role.name || roleName;
            if (
              role.name.toUpperCase() !== 'CUSTOMER' ||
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

      if (isPrivileged) {
        if (!filterEmail || u.email?.toLowerCase() === filterEmail) {
          privilegedCandidates.push({ user: u, roleName: roleName || 'STAFF' });
        }
      } else {
        hasCustomerOnly = true;
      }
    }

    if (privilegedCandidates.length === 0) {
      if (hasCustomerOnly && !filterEmail) {
        throw ApiError.forbidden(
          'Customer accounts sign in using Mobile OTP on the storefront. Only Admin and Staff accounts can reset a dashboard password.'
        );
      }
      throw ApiError.notFound(
        filterEmail
          ? 'No active admin or staff account matches this work email and mobile number.'
          : 'No active administrator or staff account found with this mobile number.'
      );
    }

    // 3. Issue short-lived (15m), single-use reset token backed by Redis
    const jti = crypto.randomUUID();
    const candidateIds = privilegedCandidates.map((entry) => entry.user.id);

    try {
      const redis = getRedisClient();
      if (redis && redis.status === 'ready') {
        await redis.set(`admin_pwd_reset:${jti}`, candidateIds.join(','), 'EX', 900);
      } else if (env.NODE_ENV === 'production') {
        throw ApiError.internal('Unable to process password reset request at this time. Please try again.');
      }
    } catch (err: any) {
      if (err instanceof ApiError) throw err;
      if (env.NODE_ENV === 'production') {
        throw ApiError.internal('Unable to process password reset request at this time. Please try again.');
      }
    }

    const resetToken = signResetToken({
      sub: candidateIds[0],
      jti,
      phone: rawPhone,
      candidateIds,
      purpose: 'admin_phone_password_reset',
    });

    const formatCandidate = (entry: { user: any; roleName: string }): AdminCandidateAccountInfo => ({
      id: entry.user.id,
      fullName: entry.user.fullName,
      maskedEmail: maskEmail(entry.user.email),
      roleName: entry.roleName,
      createdAt: entry.user.createdAt,
    });

    if (privilegedCandidates.length > 1) {
      return {
        multipleAccounts: true,
        resetToken,
        accounts: privilegedCandidates.map(formatCandidate),
      };
    }

    return {
      multipleAccounts: false,
      resetToken,
      user: formatCandidate(privilegedCandidates[0]),
    };
  }
}
