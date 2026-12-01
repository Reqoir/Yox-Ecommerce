/**
 * @file create-role.use-case.ts
 * @layer Application › Use Cases
 */

import { IUseCase } from '@core/application/use-cases/base.use-case.interface';
import { ConflictError } from '@core/application/errors/application.error';
import { IRoleRepository } from '../../domain/repositories/role.repository.interface';
import { Role } from '../../domain/entities/role.entity';
import { CreateRoleRequestDTO, RoleDTO } from '../dtos/role.dto';
import { AuditLogService } from '../../../audit-logs/application/services/audit-log.service';

export class CreateRoleUseCase implements IUseCase<CreateRoleRequestDTO, RoleDTO> {
  constructor(private readonly roleRepository: IRoleRepository) {}

  public async execute(input: CreateRoleRequestDTO): Promise<RoleDTO> {
    const existing = await this.roleRepository.findByName(input.name.toUpperCase().trim());
    if (existing) {
      throw new ConflictError(`Role with name ${input.name} already exists`);
    }

    const role = Role.create(input);
    const savedRole = await this.roleRepository.create(role);

    // Record audit log for role creation
    try {
      await AuditLogService.getInstance()?.record({
        actorId: (input as any).actorId || 'ADMIN',
        actorRole: 'ADMIN',
        action: 'ROLE_CREATED',
        resourceType: 'Role',
        resourceId: savedRole.id,
        description: `Created new role "${savedRole.name}" with permissions: ${savedRole.permissions.join(', ')}`,
        after: { name: savedRole.name, permissions: savedRole.permissions, level: savedRole.level },
      });
    } catch (auditErr: any) {
      console.error('[AuditLog] Failed to record role creation audit log:', auditErr?.message);
    }

    return {
      id: savedRole.id,
      name: savedRole.name,
      description: savedRole.description || null,
      permissions: savedRole.permissions,
      level: savedRole.level,
      isSystem: savedRole.isSystem,
      createdAt: savedRole.createdAt,
      updatedAt: savedRole.updatedAt,
    };
  }
}
