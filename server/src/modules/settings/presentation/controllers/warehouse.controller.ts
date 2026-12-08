/**
 * @file warehouse.controller.ts
 * @layer Presentation › Controllers
 */

import { Request, Response } from 'express';
import { WarehouseService } from '../../application/services/warehouse.service';
import {
  createWarehouseSchema,
  updateWarehouseSchema,
  warehouseStatusSchema,
} from '../validators/warehouse.validator';
import { AuditLogService } from '../../../audit-logs/application/services/audit-log.service';

function setNoStoreHeaders(res: Response): void {
  if (typeof res.setHeader === 'function') {
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('Pragma', 'no-cache');
  }
}

function handleError(res: Response, err: any, fallbackMessage: string): void {
  const status = typeof err?.statusCode === 'number' ? err.statusCode : 500;
  res.status(status).json({
    success: false,
    message: status < 500 && err?.message ? err.message : fallbackMessage,
  });
}

async function recordWarehouseAudit(
  req: Request,
  action: string,
  warehouseId: string,
  description: string,
  before: any,
  after: any,
  changedFields?: string[]
): Promise<void> {
  try {
    await AuditLogService.getInstance()?.record(
      {
        actorId: (req.user as any)?.id || 'ADMIN',
        actorRole: (req.user as any)?.role || 'ADMIN',
        action,
        resourceType: 'Warehouse',
        resourceId: warehouseId,
        description,
        before,
        after,
        metadata: changedFields ? { changedFields } : undefined,
      },
      req
    );
  } catch (auditErr: any) {
    console.error('[AuditLog] Failed to record warehouse audit log:', auditErr?.message);
  }
}

export class WarehouseController {
  public async listWarehouses(_req: Request, res: Response): Promise<void> {
    setNoStoreHeaders(res);
    try {
      const warehouses = await WarehouseService.listWarehouses();
      res.status(200).json({ success: true, data: warehouses });
    } catch (err) {
      handleError(res, err, 'Failed to load pickup warehouses');
    }
  }

  public async createWarehouse(req: Request, res: Response): Promise<void> {
    setNoStoreHeaders(res);
    const parsed = createWarehouseSchema.safeParse(req.body);
    if (!parsed.success) {
      const issues = parsed.error.issues || [];
      res.status(400).json({
        success: false,
        message: issues[0]?.message || 'Invalid warehouse data',
        errors: issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
      });
      return;
    }

    try {
      const created = await WarehouseService.createWarehouse(parsed.data);
      await recordWarehouseAudit(
        req,
        'WAREHOUSE_CREATED',
        created.id,
        `Created pickup warehouse "${created.displayName}" (${created.pickupNickname})`,
        null,
        created,
        Object.keys(parsed.data)
      );
      res.status(201).json({ success: true, data: created });
    } catch (err) {
      handleError(res, err, 'Failed to create pickup warehouse');
    }
  }

  public async updateWarehouse(req: Request, res: Response): Promise<void> {
    setNoStoreHeaders(res);
    const parsed = updateWarehouseSchema.safeParse(req.body);
    if (!parsed.success) {
      const issues = parsed.error.issues || [];
      res.status(400).json({
        success: false,
        message: issues[0]?.message || 'Invalid warehouse update data',
        errors: issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
      });
      return;
    }

    try {
      const { before, after, changedFields } = await WarehouseService.updateWarehouse(req.params.id, parsed.data);
      await recordWarehouseAudit(
        req,
        'WAREHOUSE_UPDATED',
        after.id,
        `Updated pickup warehouse "${after.displayName}" (${after.pickupNickname})`,
        before,
        after,
        changedFields
      );
      res.status(200).json({ success: true, data: after });
    } catch (err) {
      handleError(res, err, 'Failed to update pickup warehouse');
    }
  }

  public async setPrimaryWarehouse(req: Request, res: Response): Promise<void> {
    setNoStoreHeaders(res);
    try {
      const { before, after } = await WarehouseService.setPrimaryWarehouse(req.params.id);
      await recordWarehouseAudit(
        req,
        'WAREHOUSE_SET_PRIMARY',
        after.id,
        `Set pickup warehouse "${after.displayName}" (${after.pickupNickname}) as primary`,
        before,
        after,
        ['isPrimary', 'isActive']
      );
      res.status(200).json({ success: true, data: after });
    } catch (err) {
      handleError(res, err, 'Failed to set primary pickup warehouse');
    }
  }

  public async setWarehouseStatus(req: Request, res: Response): Promise<void> {
    setNoStoreHeaders(res);
    const parsed = warehouseStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message || 'Invalid warehouse status payload',
      });
      return;
    }

    try {
      const { before, after } = await WarehouseService.setWarehouseStatus(req.params.id, parsed.data.isActive);
      await recordWarehouseAudit(
        req,
        'WAREHOUSE_STATUS_UPDATED',
        after.id,
        `${after.isActive ? 'Activated' : 'Deactivated'} pickup warehouse "${after.displayName}"`,
        before,
        after,
        ['isActive']
      );
      res.status(200).json({ success: true, data: after });
    } catch (err) {
      handleError(res, err, 'Failed to update warehouse status');
    }
  }

  public async verifyWarehouse(req: Request, res: Response): Promise<void> {
    setNoStoreHeaders(res);
    try {
      const result = await WarehouseService.verifyWithShiprocket(req.params.id);
      await recordWarehouseAudit(
        req,
        result.verificationStatus === 'VERIFIED' ? 'WAREHOUSE_VERIFIED' : 'WAREHOUSE_VERIFICATION_CHECKED',
        result.id,
        `Shiprocket verification for "${result.displayName}" (${result.pickupNickname}): ${result.verificationStatus}`,
        null,
        {
          id: result.id,
          pickupNickname: result.pickupNickname,
          verificationStatus: result.verificationStatus,
          lastVerifiedAt: result.lastVerifiedAt,
          verificationMessage: result.verificationMessage,
        },
        ['verificationStatus', 'lastVerifiedAt', 'verificationMessage']
      );
      res.status(200).json({ success: true, data: result });
    } catch (err) {
      handleError(res, err, 'Failed to verify warehouse with Shiprocket');
    }
  }
}
