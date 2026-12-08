/**
 * @file get-profile.use-case.ts
 * @layer Application
 *
 * Use Case to fetch a user's own profile.
 */

import { ApiError } from '@shared/utils/api-error.util';
import { IUserRepository } from '../../domain/repositories/user.repository.interface';
import { User } from '../../domain/entities/user.entity';
import { IRoleRepository } from '../../../roles/domain/repositories/role.repository.interface';

export class GetProfileUseCase {
  constructor(
    private readonly userRepository: IUserRepository,
    private readonly roleRepository: IRoleRepository
  ) {}

  public async execute(userId: string): Promise<{ user: User; permissions: string[] }> {
    const user = await this.userRepository.findById(userId);
    
    if (!user) {
      throw ApiError.notFound('User profile not found');
    }

    const roleStr = String(user.roleId || '').trim();
    const roleUpper = roleStr.toUpperCase();
    let permissions: string[] = [];

    if (roleUpper === 'ADMIN' || roleUpper === 'SUPER_ADMIN') {
      permissions = ['*'];
    } else if (roleStr) {
      const role = await this.roleRepository.findById(roleStr).catch(() => null);
      if (role) {
        const nameUpper = role.name.toUpperCase();
        permissions =
          nameUpper === 'ADMIN' || nameUpper === 'SUPER_ADMIN'
            ? Array.from(new Set([...(role.permissions || []), '*']))
            : [...(role.permissions || [])];
      }
    }

    return { user, permissions };
  }
}
