/**
 * @file order.controller.ts
 * @layer Presentation › Controllers
 */

import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { HttpStatus } from '../../../../shared/constants/http-status.constants';
import { ApiResponse } from '../../../../shared/utils/api-response.util';
import { validateRequest } from '../../../../shared/utils/validation.helper';
import { RoleRepository } from '../../../roles/infrastructure/repositories/role.repository';
import { placeOrderSchema, orderListQuerySchema } from '../../application/validators/order.validator';

const updateOrderStatusBodySchema = z.object({
  status: z.string().trim().min(1, 'Order status is required'),
  notes: z.string().max(500).optional(),
  trackingNumber: z.string().max(150).optional(),
  deliveryPartnerId: z.string().max(100).optional(),
});

const updatePaymentStatusBodySchema = z.object({
  paymentStatus: z.string().trim().min(1, 'Payment status is required'),
  transactionId: z.string().max(150).optional(),
  notes: z.string().max(500).optional(),
});

const shipOrderBodySchema = z.object({
  trackingNumber: z.string().max(150).optional(),
  deliveryPartnerId: z.string().max(100).optional(),
  courierName: z.string().max(100).optional(),
  skipShiprocket: z.boolean().optional(),
}).passthrough();
import {
  PlaceOrderUseCase,
  GetAllOrdersUseCase,
  GetOrderByIdUseCase,
  CancelOrderUseCase,
  ConfirmOrderUseCase,
  PackOrderUseCase,
  ShipOrderUseCase,
  OutForDeliveryUseCase,
  DeliverOrderUseCase,
  UpdateOrderStatusUseCase,
  UpdateOrderPaymentStatusUseCase,
} from '../../application/use-cases/order.use-cases';

const roleRepository = new RoleRepository();

export class OrderController {
  constructor(
    private readonly placeOrderUseCase: PlaceOrderUseCase,
    private readonly getAllOrdersUseCase: GetAllOrdersUseCase,
    private readonly getOrderByIdUseCase: GetOrderByIdUseCase,
    private readonly cancelOrderUseCase: CancelOrderUseCase,
    private readonly confirmOrderUseCase: ConfirmOrderUseCase,
    private readonly packOrderUseCase: PackOrderUseCase,
    private readonly shipOrderUseCase: ShipOrderUseCase,
    private readonly outForDeliveryUseCase: OutForDeliveryUseCase,
    private readonly deliverOrderUseCase: DeliverOrderUseCase,
    private readonly updateOrderStatusUseCase: UpdateOrderStatusUseCase,
    private readonly updateOrderPaymentStatusUseCase: UpdateOrderPaymentStatusUseCase
  ) {}

  private async checkIsAdmin(req: Request): Promise<boolean> {
    if (!req.user || !req.user.role) return false;
    const userRoleStr = String(req.user.role || '').toLowerCase();
    if (userRoleStr === 'admin' || userRoleStr === 'super_admin') {
      return true;
    }
    try {
      const role = await roleRepository.findById(req.user.role);
      if (
        role &&
        (role.name.toUpperCase() === 'ADMIN' ||
          role.name.toUpperCase() === 'SUPER_ADMIN' ||
          role.hasPermission('manage_orders') ||
          role.hasPermission('*'))
      ) {
        return true;
      }
    } catch (e) {
      // fallback false
    }
    return false;
  }

  placeOrder = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.id;
      const isAdmin = await this.checkIsAdmin(req);
      const parsedBody = placeOrderSchema.parse(req.body);
      const order = await this.placeOrderUseCase.execute({
        userId,
        data: {
          ...parsedBody,
          couponId: parsedBody.couponId ?? undefined,
          notes: parsedBody.notes ?? undefined,
        },
        isAdmin,
      });
      ApiResponse.success(res, order, 'Order placed successfully', HttpStatus.CREATED);
    } catch (error) {
      next(error);
    }
  };

  getAllOrders = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.id;
      const isAdmin = await this.checkIsAdmin(req);
      const validQuery = orderListQuerySchema.parse(req.query);
      const effectiveLimit = isAdmin ? validQuery.limit : Math.min(validQuery.limit, 100);
      const query = {
        ...validQuery,
        limit: effectiveLimit,
        userId: (!isAdmin || (isAdmin && !validQuery.all && !validQuery.userId)) ? userId : (validQuery.userId || req.query.userId),
        isAdmin,
      };
      const result = await this.getAllOrdersUseCase.execute(query);
      ApiResponse.success(res, result, 'Orders retrieved successfully');
    } catch (error) {
      next(error);
    }
  };

  getOrderById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.id;
      const isAdmin = await this.checkIsAdmin(req);
      const order = await this.getOrderByIdUseCase.execute({ id: req.params.id as string, userId, isAdmin });
      ApiResponse.success(res, order, 'Order details retrieved successfully');
    } catch (error) {
      next(error);
    }
  };

  cancelOrder = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.id;
      const isAdmin = await this.checkIsAdmin(req);
      const actor = req.user ? { id: req.user.id, role: req.user.role, email: req.user.email } : undefined;
      const order = await this.cancelOrderUseCase.execute({ id: req.params.id as string, userId, isAdmin, data: req.body, actor });
      ApiResponse.success(res, order, 'Order cancelled successfully');
    } catch (error) {
      next(error);
    }
  };

  confirmOrder = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user ? { id: req.user.id, role: req.user.role, email: req.user.email } : undefined;
      const order = await this.confirmOrderUseCase.execute({ id: req.params.id as string, actor });
      ApiResponse.success(res, order, 'Order status updated to CONFIRMED');
    } catch (error) {
      next(error);
    }
  };

  packOrder = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user ? { id: req.user.id, role: req.user.role, email: req.user.email } : undefined;
      const order = await this.packOrderUseCase.execute({ id: req.params.id as string, actor });
      ApiResponse.success(res, order, 'Order status updated to PACKED');
    } catch (error) {
      next(error);
    }
  };

  shipOrder = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const validBody = validateRequest(req, shipOrderBodySchema as any, 'body') as any;
      const actor = req.user ? { id: req.user.id, role: req.user.role, email: req.user.email } : undefined;
      const order = await this.shipOrderUseCase.execute({ id: req.params.id as string, data: validBody, actor });
      ApiResponse.success(res, order, 'Order status updated to SHIPPED');
    } catch (error) {
      next(error);
    }
  };

  outForDelivery = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user ? { id: req.user.id, role: req.user.role, email: req.user.email } : undefined;
      const order = await this.outForDeliveryUseCase.execute({ id: req.params.id as string, actor });
      ApiResponse.success(res, order, 'Order status updated to OUT_FOR_DELIVERY');
    } catch (error) {
      next(error);
    }
  };

  deliverOrder = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user ? { id: req.user.id, role: req.user.role, email: req.user.email } : undefined;
      const order = await this.deliverOrderUseCase.execute({ id: req.params.id as string, actor });
      ApiResponse.success(res, order, 'Order status updated to DELIVERED');
    } catch (error) {
      next(error);
    }
  };

  updateStatus = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const validBody = validateRequest(req, updateOrderStatusBodySchema as any, 'body') as any;
      const actor = req.user ? { id: req.user.id, role: req.user.role, email: req.user.email } : undefined;
      const order = await this.updateOrderStatusUseCase.execute({ id: req.params.id as string, data: validBody, actor });
      ApiResponse.success(res, order, 'Order status updated successfully');
    } catch (error) {
      next(error);
    }
  };

  updatePaymentStatus = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const validBody = validateRequest(req, updatePaymentStatusBodySchema as any, 'body') as {
        paymentStatus: string;
        transactionId?: string;
        notes?: string;
      };
      const actor = req.user ? { id: req.user.id, role: req.user.role, email: req.user.email } : undefined;
      const { paymentStatus, transactionId, notes } = validBody;
      const order = await this.updateOrderPaymentStatusUseCase.execute({
        id: req.params.id as string,
        paymentStatus,
        transactionId,
        notes,
        actor,
      });
      ApiResponse.success(res, order, 'Order payment status updated successfully');
    } catch (error) {
      next(error);
    }
  };
}
