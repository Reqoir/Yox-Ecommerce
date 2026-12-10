/**
 * @file forgot-reset-password.spec.ts
 * @description Tests for Admin & Staff mobile OTP password recovery,
 * single-use token protection, customer exclusion, role accuracy, and token rotation.
 */

import { User, UserStatus } from '../../users/domain/entities/user.entity';
import { AdminResetPasswordVerifyUseCase } from '../application/use-cases/admin-reset-password-verify.use-case';
import { AdminResetPasswordConfirmUseCase } from '../application/use-cases/admin-reset-password-confirm.use-case';
import { ResetPasswordPhoneConfirmUseCase } from '../application/use-cases/reset-password-phone-confirm.use-case';
import { ChangePasswordUseCase } from '../application/use-cases/change-password.use-case';
import { msg91OtpService } from '../infrastructure/services/msg91-otp.service';
import * as redisClientModule from '@core/infrastructure/database/redis/client';
import { signResetToken, verifyAccessToken } from '@shared/utils/jwt.helper';
import { hashPassword } from '@shared/utils/password.helper';
import { AuditLogService } from '../../audit-logs/application/services/audit-log.service';
import { env } from '@config/env';

describe('Admin & Staff Mobile OTP Forgot Password & Change Password Hardening', () => {
  let redisMap: Map<string, string>;

  beforeEach(() => {
    redisMap = new Map<string, string>();
    const mockRedis: any = {
      status: 'ready',
      set: jest.fn(async (key: string, val: string) => {
        redisMap.set(key, val);
        return 'OK';
      }),
      get: jest.fn(async (key: string) => redisMap.get(key) ?? null),
      del: jest.fn(async (key: string) => (redisMap.delete(key) ? 1 : 0)),
      getdel: jest.fn(async (key: string) => {
        const val = redisMap.get(key) ?? null;
        redisMap.delete(key);
        return val;
      }),
    };
    jest.spyOn(redisClientModule, 'getRedisClient').mockReturnValue(mockRedis);
    jest.spyOn(AuditLogService, 'getInstance').mockReturnValue({
      record: jest.fn(),
      recordCritical: jest.fn(),
    } as any);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('allows Staff & Admin mobile OTP verification while blocking pure storefront Customers', async () => {
    jest.spyOn(msg91OtpService, 'verifyToken').mockResolvedValue({
      verified: true,
      identifier: '919876543210',
    });

    const staff = User.reconstitute({
      id: 'staff-1',
      fullName: 'Meera Manager',
      email: 'meera.manager@yox.com',
      phone: '9876543210',
      password: 'hash',
      roleId: 'role-mgr',
      isEmailVerified: true,
      isPhoneVerified: true,
      status: UserStatus.ACTIVE,
      tokenVersion: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const customer = User.reconstitute({
      id: 'cust-1',
      fullName: 'Store Customer',
      email: 'cust@example.com',
      phone: '9876543211',
      password: 'hash',
      roleId: 'role-cust',
      isEmailVerified: false,
      isPhoneVerified: true,
      status: UserStatus.ACTIVE,
      tokenVersion: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const roleRepo: any = {
      findById: jest.fn(async (id: string) =>
        id === 'role-mgr'
          ? { id: 'role-mgr', name: 'MANAGER', level: 50, permissions: ['manage_orders'] }
          : { id: 'role-cust', name: 'CUSTOMER', level: 0, permissions: [] }
      ),
    };

    // Staff verify succeeds with maskedEmail
    const verifyUC = new AdminResetPasswordVerifyUseCase(
      { findAllByPhone: jest.fn(async () => [staff]) } as any,
      roleRepo
    );
    const verified = await verifyUC.execute({ phone: '919876543210', verificationToken: 'tok_staff' });
    expect(verified.multipleAccounts).toBe(false);
    expect(verified.user?.id).toBe('staff-1');
    expect(verified.user?.maskedEmail).toBe('m***r@yox.com');
    expect((verified.user as any).email).toBeUndefined();
    expect(verified.user?.roleName).toBe('MANAGER');

    // Customer-only phone rejected
    const verifyCustUC = new AdminResetPasswordVerifyUseCase(
      { findAllByPhone: jest.fn(async () => [customer]) } as any,
      roleRepo
    );
    await expect(
      verifyCustUC.execute({ phone: '919876543211', verificationToken: 'tok_cust' })
    ).rejects.toThrow('Customer accounts sign in using Mobile OTP');
  });

  it('completes Admin/Staff password reset once without premature token burn, increments tokenVersion, and blocks replay', async () => {
    const admin = User.reconstitute({
      id: 'admin-1',
      fullName: 'Primary Admin',
      email: 'admin@yox.com',
      phone: '9876543210',
      password: 'old',
      roleId: 'role-admin',
      isEmailVerified: true,
      isPhoneVerified: true,
      status: UserStatus.ACTIVE,
      tokenVersion: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const jti = 'adm-jti-1';
    redisMap.set(`admin_pwd_reset:${jti}`, 'admin-1');
    const resetToken = signResetToken({
      sub: 'admin-1',
      jti,
      phone: '919876543210',
      candidateIds: ['admin-1'],
      purpose: 'admin_phone_password_reset',
    });

    const confirmUC = new AdminResetPasswordConfirmUseCase(
      {
        findById: jest.fn(async (id: string) => (id === 'admin-1' ? admin : null)),
        update: jest.fn(async (_id: string, u: User) => u),
      } as any,
      {
        findById: jest.fn(async () => ({ id: 'role-admin', name: 'ADMIN', level: 100, permissions: ['*'] })),
      } as any
    );

    // Mismatched candidate ID must NOT burn the Redis reset session
    await expect(
      confirmUC.execute({ resetToken, userId: 'other-id', newPassword: 'StrongPassword123!' })
    ).rejects.toThrow('Selected account does not belong');
    expect(redisMap.has(`admin_pwd_reset:${jti}`)).toBe(true);

    // Valid confirm succeeds, updates tokenVersion, consumes key, and blocks replay
    const res = await confirmUC.execute({
      resetToken,
      userId: 'admin-1',
      newPassword: 'StrongPassword123!',
    });
    expect(res.message).toContain('Password updated successfully');
    expect(admin.tokenVersion).toBe(2);
    expect(redisMap.has(`admin_pwd_reset:${jti}`)).toBe(false);

    await expect(
      confirmUC.execute({ resetToken, userId: 'admin-1', newPassword: 'AnotherPassword123!' })
    ).rejects.toThrow('already been used or expired');
  });

  it('fails closed in production when Redis is unavailable during Admin OTP reset confirm', async () => {
    const origEnv = env.NODE_ENV;
    (env as any).NODE_ENV = 'production';
    jest.spyOn(redisClientModule, 'getRedisClient').mockReturnValue({ status: 'reconnecting' } as any);

    try {
      const confirmUC = new AdminResetPasswordConfirmUseCase({} as any);
      const token = signResetToken({
        sub: 'admin-1',
        jti: 'jti-prod',
        candidateIds: ['admin-1'],
        purpose: 'admin_phone_password_reset',
      });
      await expect(
        confirmUC.execute({ resetToken: token, userId: 'admin-1', newPassword: 'StrongPassword123!' })
      ).rejects.toThrow('Unable to validate password reset session');
    } finally {
      (env as any).NODE_ENV = origEnv;
    }
  });

  it('does NOT burn customer phone OTP reset token on wrong userId, then consumes atomically on valid confirm', async () => {
    const customer = User.reconstitute({
      id: 'cust-1',
      fullName: 'Neha',
      email: 'neha@example.com',
      phone: '9876543210',
      password: 'old',
      roleId: 'role-cust',
      isEmailVerified: true,
      isPhoneVerified: true,
      status: UserStatus.ACTIVE,
      tokenVersion: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const jti = 'phone-jti-1';
    redisMap.set(`pwd_reset_phone:${jti}`, 'cust-1');
    const resetToken = signResetToken({
      sub: 'cust-1',
      jti,
      phone: '9876543210',
      candidateIds: ['cust-1'],
      purpose: 'phone_password_reset',
    });

    const confirmUC = new ResetPasswordPhoneConfirmUseCase(
      {
        findById: jest.fn(async (id: string) => (id === 'cust-1' ? customer : null)),
        update: jest.fn(async (_id: string, u: User) => u),
      } as any,
      {
        findById: jest.fn(async () => ({ id: 'role-cust', name: 'CUSTOMER', level: 0, permissions: [] })),
      } as any
    );

    await expect(
      confirmUC.execute({
        resetToken,
        userId: 'other-user',
        newPassword: 'ValidPassword123!',
      })
    ).rejects.toThrow('Selected account does not belong');
    expect(redisMap.has(`pwd_reset_phone:${jti}`)).toBe(true);

    const ok = await confirmUC.execute({
      resetToken,
      userId: 'cust-1',
      newPassword: 'ValidPassword123!',
    });
    expect(ok.message).toContain('Password has been reset successfully');
    expect(customer.tokenVersion).toBe(1);
    expect(redisMap.has(`pwd_reset_phone:${jti}`)).toBe(false);
  });

  it('ChangePasswordUseCase logs real Staff role and rotates tokens with incremented tokenVersion', async () => {
    const oldHash = await hashPassword('OldPassword123!');
    const staff = User.reconstitute({
      id: 'staff-cp-1',
      fullName: 'Vikram Editor',
      email: 'vikram@yox.com',
      phone: '9876543210',
      password: oldHash,
      roleId: 'role-editor',
      isEmailVerified: true,
      isPhoneVerified: true,
      status: UserStatus.ACTIVE,
      tokenVersion: 4,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const auditRecord = jest.fn();
    jest.spyOn(AuditLogService, 'getInstance').mockReturnValue({ record: auditRecord } as any);

    const changeUC = new ChangePasswordUseCase(
      {
        findById: jest.fn(async () => staff),
        update: jest.fn(async (_id: string, u: User) => u),
      } as any,
      {
        findById: jest.fn(async () => ({ id: 'role-editor', name: 'EDITOR', level: 25, permissions: [] })),
      } as any
    );

    const res = await changeUC.execute('staff-cp-1', {
      currentPassword: 'OldPassword123!',
      newPassword: 'NewPassword456!',
      confirmPassword: 'NewPassword456!',
    });

    expect(staff.tokenVersion).toBe(5);
    const decoded = verifyAccessToken(res.accessToken);
    expect(decoded.tokenVersion).toBe(5);
    expect(decoded.sub).toBe('staff-cp-1');
    expect(auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({ actorRole: 'EDITOR' })
    );
  });
});
