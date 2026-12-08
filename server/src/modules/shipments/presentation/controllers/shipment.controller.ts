/**
 * @file shipment.controller.ts
 * @layer Presentation › Controllers
 */

import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { validateRequest } from '../../../../shared/utils/validation.helper';
import { HttpStatus } from '../../../../shared/constants/http-status.constants';
import { ApiResponse } from '../../../../shared/utils/api-response.util';
import { ApiError } from '../../../../shared/utils/api-error.util';
import { RoleRepository } from '../../../roles/infrastructure/repositories/role.repository';
import {
  CreateShipmentUseCase,
  GetShipmentByIdUseCase,
  GetShipmentByOrderUseCase,
  TrackShipmentUseCase,
  UpdateShipmentStatusUseCase,
  GetAllShipmentsUseCase,
  SyncCourierStatusUseCase,
  GenerateShipmentLabelUseCase,
  GenerateShipmentInvoiceUseCase,
  HandleShiprocketWebhookUseCase,
} from '../../application/use-cases/shipment.use-cases';

const roleRepository = new RoleRepository();

const createShipmentBodySchema = z.object({
  orderId: z.string().trim().min(1, 'orderId is required').max(100),
  deliveryPartnerId: z.string().trim().max(150).optional().nullable(),
  trackingNumber: z.string().trim().max(150).optional().nullable(),
  estimatedDeliveryDate: z.union([z.string(), z.date()]).optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
});

const updateShipmentStatusBodySchema = z.object({
  status: z.enum([
    'PENDING',
    'READY_TO_SHIP',
    'SHIPPED',
    'IN_TRANSIT',
    'OUT_FOR_DELIVERY',
    'DELIVERED',
    'DELIVERY_FAILED',
    'RETURNED_TO_SELLER',
  ]),
  trackingNumber: z.string().trim().max(150).optional(),
  deliveryPartnerId: z.string().trim().max(150).optional(),
  notes: z.string().trim().max(500).optional(),
});

export class ShipmentController {
  constructor(
    private readonly createShipmentUseCase: CreateShipmentUseCase,
    private readonly getShipmentByIdUseCase: GetShipmentByIdUseCase,
    private readonly getShipmentByOrderUseCase: GetShipmentByOrderUseCase,
    private readonly trackShipmentUseCase: TrackShipmentUseCase,
    private readonly updateShipmentStatusUseCase: UpdateShipmentStatusUseCase,
    private readonly getAllShipmentsUseCase: GetAllShipmentsUseCase,
    private readonly syncCourierStatusUseCase?: SyncCourierStatusUseCase,
    private readonly generateShipmentLabelUseCase?: GenerateShipmentLabelUseCase,
    private readonly generateShipmentInvoiceUseCase?: GenerateShipmentInvoiceUseCase,
    private readonly handleShiprocketWebhookUseCase?: HandleShiprocketWebhookUseCase
  ) {}

  private async isShipmentAdmin(req: Request): Promise<boolean> {
    const userRoleStr = String(req.user?.role || '').toUpperCase();
    if (
      userRoleStr === 'ADMIN' ||
      userRoleStr === 'SUPER_ADMIN' ||
      ((req.user as any)?.permissions || []).includes('*')
    ) {
      return true;
    }
    if (req.user?.role) {
      try {
        const role = await roleRepository.findById(req.user.role);
        if (
          role &&
          (role.name.toUpperCase() === 'ADMIN' ||
            role.name.toUpperCase() === 'SUPER_ADMIN' ||
            role.hasPermission('*') ||
            role.hasPermission('manage_shipments') ||
            role.hasPermission('manage_orders'))
        ) {
          return true;
        }
      } catch {
        // fallback false
      }
    }
    return false;
  }

  createShipment = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const validBody = validateRequest(req, createShipmentBodySchema as any, 'body') as any;
      const shipment = await this.createShipmentUseCase.execute(validBody);
      ApiResponse.success(res, shipment, 'Shipment created successfully', HttpStatus.CREATED);
    } catch (error) {
      next(error);
    }
  };

  getShipmentById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user?.id;
      if (!userId) {
        throw ApiError.unauthorized('Authentication required.');
      }
      const isAdmin = await this.isShipmentAdmin(req);
      const shipment = await this.getShipmentByIdUseCase.execute({
        id: req.params.id as string,
        userId,
        isAdmin,
      });
      ApiResponse.success(res, shipment, 'Shipment details retrieved');
    } catch (error) {
      next(error);
    }
  };

  getShipmentByOrder = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user?.id;
      if (!userId) {
        throw ApiError.unauthorized('Authentication required.');
      }
      const isAdmin = await this.isShipmentAdmin(req);
      const shipment = await this.getShipmentByOrderUseCase.execute({
        orderId: req.params.orderId as string,
        userId,
        isAdmin,
      });
      ApiResponse.success(
        res,
        shipment,
        shipment ? 'Shipment details for order retrieved' : 'No shipment record found for this order'
      );
    } catch (error) {
      next(error);
    }
  };

  trackShipment = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user?.id;
      if (!userId) {
        throw ApiError.unauthorized('Authentication required to track orders. Please log in.');
      }

      const isAdmin = await this.isShipmentAdmin(req);

      const shipment = await this.trackShipmentUseCase.execute({
        trackingNumber: req.params.trackingNumber as string,
        userId,
        isAdmin,
      });

      ApiResponse.success(res, shipment, 'Shipment tracking info retrieved');
    } catch (error) {
      next(error);
    }
  };

  syncCourierStatus = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!this.syncCourierStatusUseCase) {
        throw new Error('Sync courier status service not configured');
      }
      const shipment = await this.syncCourierStatusUseCase.execute(req.params.orderId as string);
      ApiResponse.success(res, shipment, 'Courier tracking status synced successfully');
    } catch (error) {
      next(error);
    }
  };

  generateLabel = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!this.generateShipmentLabelUseCase) {
        throw new Error('Generate shipment label service not configured');
      }
      const result = await this.generateShipmentLabelUseCase.execute(req.params.orderId as string);
      ApiResponse.success(res, result, 'Shipping label generated successfully');
    } catch (error) {
      next(error);
    }
  };

  generateInvoice = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!this.generateShipmentInvoiceUseCase) {
        throw new Error('Generate shipment invoice service not configured');
      }
      const userId = req.user?.id;
      if (!userId) {
        throw ApiError.unauthorized('Authentication required.');
      }
      const isAdmin = await this.isShipmentAdmin(req);
      const result = await this.generateShipmentInvoiceUseCase.execute({
        orderId: req.params.orderId as string,
        userId,
        isAdmin,
      });
      ApiResponse.success(res, result, 'Shipping invoice generated successfully');
    } catch (error) {
      next(error);
    }
  };

  handleShiprocketWebhook = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!this.handleShiprocketWebhookUseCase) {
        res.status(200).json({ success: true });
        return;
      }
      const apiKey = req.headers['x-api-key'] as string | undefined;
      const result = await this.handleShiprocketWebhookUseCase.execute({
        payload: req.body,
        apiKey,
      });
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  updateStatus = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const validBody = validateRequest(req, updateShipmentStatusBodySchema as any, 'body') as any;
      const shipment = await this.updateShipmentStatusUseCase.execute({
        id: req.params.id as string,
        data: validBody,
      });
      ApiResponse.success(res, shipment, 'Shipment status updated successfully');
    } catch (error) {
      next(error);
    }
  };

  getAllShipments = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const querySchema = z.object({
        page: z.coerce.number().int().min(1).max(10000).optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
        status: z
          .enum([
            'PENDING',
            'PICKED_UP',
            'IN_TRANSIT',
            'OUT_FOR_DELIVERY',
            'DELIVERED',
            'FAILED',
            'RETURNED',
            'CANCELLED',
          ])
          .optional(),
        orderId: z.string().trim().regex(/^[0-9a-fA-F]{24}$/).optional(),
      });
      const validQuery = validateRequest(req, querySchema, 'query');
      const result = await this.getAllShipmentsUseCase.execute(validQuery);
      ApiResponse.success(res, result, 'Shipments retrieved successfully');
    } catch (error) {
      next(error);
    }
  };
}
