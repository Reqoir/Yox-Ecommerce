/**
 * @file audit-log.controller.ts
 * @layer Presentation › Controllers
 */

import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { ApiResponse } from '@shared/utils/api-response.util';
import { validateRequest } from '@shared/utils/validation.helper';
import { GetAuditLogsUseCase, GetAuditLogByIdUseCase, GetResourceAuditLogsUseCase } from '../../application/use-cases/audit-log.use-cases';

const auditLogQuerySchema = z.object({
  actorId: z.string().trim().max(100).optional(),
  actorRole: z.string().trim().max(100).optional(),
  action: z.string().trim().max(100).optional(),
  resourceType: z.string().trim().max(100).optional(),
  resourceId: z.string().trim().max(100).optional(),
  dateFrom: z.string().trim().max(50).optional(),
  dateTo: z.string().trim().max(50).optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(1000).optional().default(20),
});

export class AuditLogController {
  constructor(
    private readonly getAuditLogsUseCase: GetAuditLogsUseCase,
    private readonly getAuditLogByIdUseCase: GetAuditLogByIdUseCase,
    private readonly getResourceAuditLogsUseCase: GetResourceAuditLogsUseCase
  ) {}

  getAuditLogs = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const validQuery = validateRequest(req, auditLogQuerySchema as any, 'query') as any;
      const result = await this.getAuditLogsUseCase.execute(validQuery);
      ApiResponse.success(res, result, 'Audit logs retrieved successfully');
    } catch (error) {
      next(error);
    }
  };

  getAuditLogById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { id } = req.params;
      const result = await this.getAuditLogByIdUseCase.execute(id);
      ApiResponse.success(res, result, 'Audit log detail retrieved successfully');
    } catch (error) {
      next(error);
    }
  };

  getResourceAuditLogs = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { resourceType, resourceId } = req.params;
      const result = await this.getResourceAuditLogsUseCase.execute({ resourceType, resourceId });
      ApiResponse.success(res, result, `Audit logs for ${resourceType}:${resourceId} retrieved successfully`);
    } catch (error) {
      next(error);
    }
  };
}
