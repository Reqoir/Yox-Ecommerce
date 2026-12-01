/**
 * @file delete-role.use-case.ts
 * @layer Application › Use Cases
 */

import { IUseCase } from '@core/application/use-cases/base.use-case.interface';
import { NotFoundError, ValidationError } from '@core/application/errors/application.error';
import { IRoleRepository } from '../../domain/repositories/role.repository.interface';
import { IUserRepository } from '../../../users/domain/repositories/user.repository.interface';
import { AuditLogService } from '../../../audit-logs/application/services/audit-log.service';

export class DeleteRoleUseCase implements IUseCase<string, void> {
  constructor(
    private readonly roleRepository: IRoleRepository,
    private readonly userRepository: IUserRepository,
  ) {}

  public async execute(id: string): Promise<void> {
    const role = await this.roleRepository.findById(id);
    if (!role) {
      throw new NotFoundError('Role not found');
    }

    if (role.isSystem) {
      throw new ValidationError('Cannot delete a system role');
    }

    const usersWithRole = await this.userRepository.findAll({ roleId: id, limit: 1 } as any);
    if (usersWithRole.data.length > 0) {
      throw new ValidationError('Cannot delete role as it is assigned to one or more users');
    }

    await this.roleRepository.delete(id);

    // Record audit log for role deletion
    try {
      await AuditLogService.getInstance()?.record({
        actorId: 'ADMIN',
        actorRole: 'ADMIN',
        action: 'ROLE_DELETED',
        resourceType: 'Role',
        resourceId: id,
        description: `Deleted custom role "${role.name}" (ID: ${id})`,
        before: { name: role.name, permissions: role.permissions, level: role.level },
      });
    } catch (auditErr: any) {
      console.error('[AuditLog] Failed to record role deletion audit log:', auditErr?.message);
    }
  }
}
