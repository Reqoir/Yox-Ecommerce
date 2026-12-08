/**
 * @file return.controller.ts
 * @layer Presentation › Controllers
 */

import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { HttpStatus } from '../../../../shared/constants/http-status.constants';
import { ApiResponse } from '../../../../shared/utils/api-response.util';
import { validateRequest } from '../../../../shared/utils/validation.helper';
import { RoleRepository } from '../../../roles/infrastructure/repositories/role.repository';

const rejectReturnBodySchema = z.object({
  reason: z.string().trim().min(1).max(500).optional(),
  rejectionReason: z.string().trim().min(1).max(500).optional(),
}).passthrough();

const schedulePickupBodySchema = z.object({
  pickupDate: z.string().optional(),
  pickupTimeSlot: z.string().max(100).optional(),
  pickupAgentName: z.string().max(100).optional(),
  pickupAgentPhone: z.string().max(30).optional(),
});

const inspectReturnBodySchema = z.object({
  inspectionResult: z.enum(['RESELLABLE', 'DAMAGED']),
});

const processReturnRefundBodySchema = z.object({
  refundAmount: z.number().positive('Refund amount must be greater than 0').optional(),
  refundMethod: z.string().max(100).optional(),
  refundTransactionId: z.string().max(150).optional(),
  notes: z.string().max(500).optional(),
});
import {
  CreateReturnUseCase,
  SubmitReturnShipmentUseCase,
  GetUserReturnsUseCase,
  GetReturnByIdUseCase,
  ApproveReturnUseCase,
  RejectReturnUseCase,
  ScheduleReturnPickupUseCase,
  ReceiveReturnUseCase,
  InspectReturnUseCase,
  ProcessRefundDirectUseCase,
  GetAllReturnsUseCase,
} from '../../application/use-cases/return.use-cases';

export class ReturnController {
  constructor(
    private readonly createReturnUseCase: CreateReturnUseCase,
    private readonly submitReturnShipmentUseCase: SubmitReturnShipmentUseCase,
    private readonly getUserReturnsUseCase: GetUserReturnsUseCase,
    private readonly getReturnByIdUseCase: GetReturnByIdUseCase,
    private readonly approveReturnUseCase: ApproveReturnUseCase,
    private readonly rejectReturnUseCase: RejectReturnUseCase,
    private readonly scheduleReturnPickupUseCase: ScheduleReturnPickupUseCase,
    private readonly receiveReturnUseCase: ReceiveReturnUseCase,
    private readonly inspectReturnUseCase: InspectReturnUseCase,
    private readonly processRefundDirectUseCase: ProcessRefundDirectUseCase,
    private readonly getAllReturnsUseCase: GetAllReturnsUseCase
  ) {}

  createReturn = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.id;
      const result = await this.createReturnUseCase.execute({ userId, data: req.body });
      ApiResponse.success(res, result, 'Return request submitted successfully', HttpStatus.CREATED);
    } catch (error) {
      next(error);
    }
  };

  submitShipment = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.id;
      const result = await this.submitReturnShipmentUseCase.execute({
        id: req.params.id as string,
        userId,
        data: req.body,
      });
      ApiResponse.success(res, result, 'Return shipment and refund details submitted successfully');
    } catch (error) {
      next(error);
    }
  };

  getUserReturns = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.id;
      const returns = await this.getUserReturnsUseCase.execute(userId);
      ApiResponse.success(res, returns, 'User returns retrieved');
    } catch (error) {
      next(error);
    }
  };

  getReturnById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.id;
      let isAdmin = false;
      const roleStr = String(req.user?.role || '').toUpperCase();
      if (roleStr === 'ADMIN' || roleStr === 'SUPER_ADMIN' || ((req.user as any)?.permissions || []).includes('*')) {
        isAdmin = true;
      } else if (req.user?.role) {
        try {
          const role = await new RoleRepository().findById(req.user.role);
          if (
            role &&
            (role.name.toUpperCase() === 'ADMIN' ||
              role.name.toUpperCase() === 'SUPER_ADMIN' ||
              role.hasPermission('*') ||
              role.hasPermission('manage_orders') ||
              role.hasPermission('manage_returns'))
          ) {
            isAdmin = true;
          }
        } catch {
          // fallback false
        }
      }
      const result = await this.getReturnByIdUseCase.execute({ id: req.params.id as string, userId, isAdmin });
      ApiResponse.success(res, result, 'Return details retrieved');
    } catch (error) {
      next(error);
    }
  };

  approveReturn = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user ? { id: req.user.id, role: req.user.role, email: req.user.email } : undefined;
      const result = await this.approveReturnUseCase.execute({ id: req.params.id as string, actor });
      ApiResponse.success(res, result, 'Return approved');
    } catch (error) {
      next(error);
    }
  };

  rejectReturn = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const validBody = validateRequest(req, rejectReturnBodySchema as any, 'body') as any;
      const actor = req.user ? { id: req.user.id, role: req.user.role, email: req.user.email } : undefined;
      const result = await this.rejectReturnUseCase.execute({ id: req.params.id as string, data: validBody, actor });
      ApiResponse.success(res, result, 'Return rejected');
    } catch (error) {
      next(error);
    }
  };

  schedulePickup = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const validBody = validateRequest(req, schedulePickupBodySchema as any, 'body') as any;
      const result = await this.scheduleReturnPickupUseCase.execute({ id: req.params.id as string, data: validBody });
      ApiResponse.success(res, result, 'Return pickup scheduled');
    } catch (error) {
      next(error);
    }
  };

  receiveReturn = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.receiveReturnUseCase.execute(req.params.id as string);
      ApiResponse.success(res, result, 'Return marked as received');
    } catch (error) {
      next(error);
    }
  };

  inspectReturn = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const validBody = validateRequest(req, inspectReturnBodySchema as any, 'body') as any;
      const result = await this.inspectReturnUseCase.execute({ id: req.params.id as string, data: validBody });
      ApiResponse.success(res, result, 'Return inspection recorded and inventory updated');
    } catch (error) {
      next(error);
    }
  };

  processRefund = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const validBody = validateRequest(req, processReturnRefundBodySchema as any, 'body') as any;
      const actor = req.user ? { id: req.user.id, role: req.user.role, email: req.user.email } : undefined;
      const result = await this.processRefundDirectUseCase.execute({ id: req.params.id as string, data: validBody, actor });
      ApiResponse.success(res, result, 'Refund issued successfully');
    } catch (error) {
      next(error);
    }
  };

  getAllReturns = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const querySchema = z.object({
        page: z.coerce.number().int().min(1).max(10000).optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
        status: z
          .enum([
            'REQUESTED',
            'APPROVED',
            'REJECTED',
            'PICKUP_SCHEDULED',
            'PICKED_UP',
            'RECEIVED',
            'INSPECTED',
            'REFUND_INITIATED',
            'REFUNDED',
            'COMPLETED',
            'CANCELLED',
          ])
          .optional(),
        userId: z.string().trim().regex(/^[0-9a-fA-F]{24}$/).optional(),
        orderId: z.string().trim().regex(/^[0-9a-fA-F]{24}$/).optional(),
      });
      const validQuery = validateRequest(req, querySchema, 'query');
      const result = await this.getAllReturnsUseCase.execute(validQuery);
      ApiResponse.success(res, result, 'Returns list retrieved');
    } catch (error) {
      next(error);
    }
  };
}
