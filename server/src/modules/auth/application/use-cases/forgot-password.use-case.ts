import crypto from 'crypto';
import { IUserRepository } from '../../../users/domain/repositories/user.repository.interface';
import { signResetToken } from '@shared/utils/jwt.helper';
import { getRedisClient } from '@core/infrastructure/database/redis/client';

export class ForgotPasswordUseCase {
  constructor(private readonly userRepository: IUserRepository) {}

  public async execute(email: string): Promise<{ message: string }> {
    const user = await this.userRepository.findByEmail(email.toLowerCase().trim());

    const successMessage =
      'If that email address is in our database, we will send you an email to reset your password.';

    if (!user || !user.canLogin()) {
      return { message: successMessage };
    }

    const jti = crypto.randomUUID();
    try {
      const redis = getRedisClient();
      await redis.set(`pwd_reset:${jti}`, user.id, 'EX', 900);
    } catch {
      throw new Error('Unable to process password reset request at this time. Please try again.');
    }

    const resetToken = signResetToken({ sub: user.id, jti });
    void resetToken;

    return { message: successMessage };
  }
}
