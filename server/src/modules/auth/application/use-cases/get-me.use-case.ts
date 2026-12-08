import { IUserRepository } from '../../../users/domain/repositories/user.repository.interface';
import { IRoleRepository } from '../../../roles/domain/repositories/role.repository.interface';
import { ApiError } from '@shared/utils/api-error.util';
import { LoginResponseDTO } from '../dtos/login.dto';

export class GetMeUseCase {
  constructor(
    private readonly userRepository: IUserRepository,
    private readonly roleRepository: IRoleRepository
  ) {}

  public async execute(userId: string): Promise<{ user: LoginResponseDTO['user'] }> {
    const user = await this.userRepository.findById(userId);
    if (!user) {
      throw ApiError.unauthorized('User not found');
    }

    if (!user.canLogin()) {
      throw ApiError.unauthorized('Your account has been deactivated or suspended');
    }

    const roleStr = String(user.roleId || '').trim();
    const roleUpper = roleStr.toUpperCase();
    let permissions: string[] = [];
    let roleName = 'CUSTOMER';

    if (roleUpper === 'ADMIN' || roleUpper === 'SUPER_ADMIN') {
      roleName = roleUpper;
      permissions = ['*'];
    } else if (roleStr) {
      const role = await this.roleRepository.findById(roleStr).catch(() => null);
      if (role) {
        roleName = role.name.toUpperCase();
        permissions =
          roleName === 'ADMIN' || roleName === 'SUPER_ADMIN'
            ? Array.from(new Set([...(role.permissions || []), '*']))
            : [...(role.permissions || [])];
      }
    }

    return {
      user: {
        id: user.id,
        fullName: user.fullName,
        email: user.email,
        roleId: user.roleId,
        role: roleName,
        permissions,
      }
    };
  }
}
